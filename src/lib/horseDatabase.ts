import type { Horse, PastPerformance, Race, RaceMeta, Surface } from "../types";
import { createId, toHalfWidth } from "./parser";

/**
 * 「○○のデータベース」形式（馬ごとに過去走が並ぶコピペ）のパーサー。
 *
 * 想定フォーマット（1頭分）:
 *   イノキのデータベース
 *   ミスターメロディ        … 父
 *   イノキ                  … 馬名
 *   コイクレナイ            … 母
 *   (タイキシャトル)        … 母父
 *   美浦・岩戸              … 厩舎
 *   …（馬主・生産者など）
 *   中3週
 *   ---.- (**人気)          … オッズ（未定の場合は ---.-）
 *   牡5 栗                  … 性齢・毛色
 *   丸山                    … 騎手（略称）
 *   1-0-1-4                 … 戦績
 *   未定                    … 斤量
 *   12/06  中京 12R         … ここから過去走
 *   …クラス・レース名…
 *   ハンデ
 *   5                       … 着順
 *   16頭
 *   4番
 *   15人気
 *   ダ1400
 *   左
 *   重                      … 馬場状態
 *   1:23.4                  … タイム
 *   丸山元気                … 騎手
 *   54.0                    … 斤量
 *   504kg (+6)              … 馬体重
 *   …上がり・通過順・勝ち馬・着差・短評…
 *   全場ダ 1 0 1 12         … 集計行（取り込まない）
 */

export interface HorseDatabaseParseResult {
  race: Race;
  pastPerformances: PastPerformance[];
  warnings: string[];
}

const COURSES = [
  "札幌", "函館", "福島", "新潟", "東京", "中山", "中京", "京都", "阪神", "小倉",
];

export function isHorseDatabaseText(text: string): boolean {
  return /^.+のデータベース\s*$/m.test(text) && /\d{2}\/\d{2}\s+\S+\s+\d{1,2}R/.test(text);
}

function parseTimeSec(value: string): number | undefined {
  const m = value.match(/^(\d+):(\d{2})\.(\d)$/);
  if (!m) return undefined;
  return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 10;
}

function inferPastDate(
  month: number,
  day: number,
  metaDate: string,
  previousDate: string | null,
): string {
  const metaYear = Number(metaDate.slice(0, 4)) || new Date().getFullYear();
  let year = metaYear;
  const fmt = (y: number) =>
    `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  // 過去走はレース日より前。未来になる場合は前年として扱う
  while (fmt(year) >= metaDate) year -= 1;
  // 過去走は新しい順に並ぶ。前の過去走より後になる場合は前年
  while (previousDate && fmt(year) > previousDate) year -= 1;
  return fmt(year);
}

interface PastChunk {
  month: number;
  day: number;
  course: string;
  raceNo: string;
  lines: string[];
}

function parsePastChunk(
  chunk: PastChunk,
  horseName: string,
  metaDate: string,
  previousDate: string | null,
): PastPerformance | null {
  const lines = chunk.lines;
  const fieldIdx = lines.findIndex((l) => /^\d+頭$/.test(l));
  if (fieldIdx < 1) return null;
  const fieldSize = Number(lines[fieldIdx].replace("頭", ""));
  // 着順は「NN頭」の直前の数字行
  let finish: number | null = null;
  for (let i = fieldIdx - 1; i >= 0; i--) {
    if (/^\d{1,2}$/.test(lines[i])) {
      finish = Number(lines[i]);
      break;
    }
  }
  if (!finish || !Number.isFinite(fieldSize) || fieldSize < 1) return null;

  const surfaceDist = lines
    .map((l) => l.match(/^(芝|ダ)(\d{3,4})$/))
    .find((m) => m !== null);
  if (!surfaceDist) return null;
  const surface = surfaceDist[1] as Surface;
  const distance = Number(surfaceDist[2]);

  const goingLine = lines.find((l) => /^(良|稍重|稍|重|不良|不)$/.test(l));
  const going =
    goingLine === "稍" ? "稍重" : goingLine === "不" ? "不良" : goingLine;

  const timeIdx = lines.findIndex((l) => /^\d+:\d{2}\.\d$/.test(l));
  const timeSec = timeIdx >= 0 ? parseTimeSec(lines[timeIdx]) : undefined;
  const jockey = timeIdx >= 0 ? lines[timeIdx + 1] : undefined;
  const weightLine =
    timeIdx >= 0 ? lines.slice(timeIdx + 1).find((l) => /^\d{2}\.\d$/.test(l)) : undefined;
  const popularityLine = lines.find((l) => /^\d+人気$/.test(l));
  const marginLine = lines.find((l) => /^\(\d+(?:\.\d+)?\)$/.test(l));
  const margin = marginLine ? Number(marginLine.slice(1, -1)) : undefined;

  return {
    id: createId("pp"),
    horseName,
    date: inferPastDate(chunk.month, chunk.day, metaDate, previousDate),
    course: chunk.course,
    raceNo: chunk.raceNo,
    surface,
    distance,
    going,
    finish,
    fieldSize,
    // 1着の括弧内は2着との差なので、着差としては0にする
    marginSec: finish === 1 ? 0 : margin,
    timeSec,
    jockey: jockey && !/^\d/.test(jockey) ? jockey : undefined,
    weightCarried: weightLine ? Number(weightLine) : undefined,
    popularity: popularityLine ? Number(popularityLine.replace("人気", "")) : undefined,
  };
}

export function parseHorseDatabaseText(
  rawText: string,
  meta: RaceMeta,
): HorseDatabaseParseResult | null {
  if (!isHorseDatabaseText(rawText)) return null;
  const normalized = toHalfWidth(String(rawText || "").replace(/\r\n?/g, "\n"));
  const lines = normalized
    .split("\n")
    .map((l) => l.replace(/ /g, " ").trim())
    .filter((l) => l.length > 0);

  // 「○○のデータベース」行で馬ごとに分割（先頭の見出し行は捨てる）
  const blocks: { name: string; lines: string[] }[] = [];
  for (const line of lines) {
    const m = line.match(/^(.+)のデータベース$/);
    if (m) {
      blocks.push({ name: m[1].trim(), lines: [] });
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1].lines.push(line);
    }
  }
  if (blocks.length === 0) return null;

  const warnings: string[] = [];
  const horses: Horse[] = [];
  const pastPerformances: PastPerformance[] = [];
  let oddsUndecided = 0;
  let jockeyUndecided = 0;

  // 集計行「中山ダ1200m」から今回の条件を推定する
  const detected: RaceMeta = { ...meta };
  const statsMatch = normalized.match(
    new RegExp(`(${COURSES.join("|")})(芝|ダ)(\\d{3,4})m`),
  );
  if (statsMatch) {
    detected.course = statsMatch[1];
    detected.surface = statsMatch[2] as Surface;
    detected.distance = Number(statsMatch[3]);
  }

  blocks.forEach((block, blockIdx) => {
    const bl = block.lines;
    const sexAgeIdx = bl.findIndex((l) => /^(牡|牝|セ|せん)\d{1,2}/.test(l));
    const sexAge =
      sexAgeIdx >= 0 ? bl[sexAgeIdx].match(/^(?:牡|牝|セ|せん)\d{1,2}/)?.[0] : undefined;
    const trainerLine = bl.find((l) => /^(美浦|栗東)・/.test(l));
    const trainer = trainerLine?.replace(/^(美浦|栗東)・/, "").trim();

    // オッズ行: "---.- (**人気)" または "3.5 (2人気)"
    let odds = 10.0;
    const oddsLine = bl.find((l) => /^[\d.-]+\s*\(.*人気\)$/.test(l));
    if (oddsLine) {
      const value = Number(oddsLine.match(/^([\d.]+)/)?.[1]);
      if (Number.isFinite(value) && value > 1) odds = value;
      else oddsUndecided += 1;
    } else {
      oddsUndecided += 1;
    }

    // 騎手は性齢行の次の行（略称）。○○ は未定
    let jockey = "未定";
    if (sexAgeIdx >= 0 && bl[sexAgeIdx + 1] && !/^\d/.test(bl[sexAgeIdx + 1])) {
      const candidate = bl[sexAgeIdx + 1];
      if (/^○+$/.test(candidate)) jockeyUndecided += 1;
      else jockey = candidate;
    } else {
      jockeyUndecided += 1;
    }

    // 斤量: 性齢行より後、最初の過去走より前の "56.0" 形式（未定の場合はなし）
    const firstPastIdx = bl.findIndex((l) => /^\d{2}\/\d{2}\s+\S+\s+\d{1,2}R$/.test(l));
    const headerLines = firstPastIdx >= 0 ? bl.slice(0, firstPastIdx) : bl;
    const weightLine = headerLines
      .slice(sexAgeIdx >= 0 ? sexAgeIdx + 1 : 0)
      .find((l) => /^\d{2}\.\d$/.test(l));

    horses.push({
      id: createId("h"),
      num: blockIdx + 1,
      name: block.name,
      jockey,
      odds,
      recentForm: 80,
      distanceFit: 80,
      jockeyScore: 80,
      sexAge,
      weightCarried: weightLine ? Number(weightLine) : undefined,
      trainer,
    });

    // 過去走を分割して解析。集計行（全場ダ等）以降は取り込まない
    const chunks: PastChunk[] = [];
    let current: PastChunk | null = null;
    for (const line of bl) {
      const start = line.match(/^(\d{2})\/(\d{2})\s+(\S+)\s+(\d{1,2}R)$/);
      if (start) {
        current = {
          month: Number(start[1]),
          day: Number(start[2]),
          course: start[3],
          raceNo: start[4],
          lines: [],
        };
        chunks.push(current);
        continue;
      }
      if (/^(全場|重不)/.test(line) || new RegExp(`^(${COURSES.join("|")})(芝|ダ)\\d{3,4}m`).test(line)) {
        current = null;
        continue;
      }
      if (current) current.lines.push(line);
    }

    let previousDate: string | null = null;
    for (const chunk of chunks) {
      const record = parsePastChunk(chunk, block.name, detected.date, previousDate);
      if (record) {
        pastPerformances.push(record);
        previousDate = record.date;
      }
    }
  });

  if (oddsUndecided > 0) {
    warnings.push(
      `オッズ未定の馬が${oddsUndecided}頭います（仮に10.0倍で計算）。オッズ確定後に詳細画面で修正してください。`,
    );
  }
  if (jockeyUndecided > 0) {
    warnings.push(`騎手未定の馬が${jockeyUndecided}頭います。`);
  }
  if (statsMatch) {
    warnings.push(
      `今回の条件は集計行から ${detected.course}${detected.surface}${detected.distance}m と推定しました。違う場合は取り込み前にレース情報を修正してください。`,
    );
  }

  return {
    race: {
      id: createId("r"),
      date: detected.date,
      postTime: detected.postTime || "15:45",
      course: detected.course || "中山",
      raceNo: detected.raceNo || "11R",
      name: detected.name || "貼り付けレース",
      distance: Number(detected.distance) || 2000,
      surface: detected.surface || "芝",
      horses,
    },
    pastPerformances,
    warnings,
  };
}
