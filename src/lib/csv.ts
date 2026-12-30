import type { Horse, PastPerformance, Race, Surface } from "../types";
import { createId } from "./parser";
import { clampScore } from "./scoring";

export const PAST_CSV_TEMPLATE = [
  "馬名,日付,競馬場,R,馬場,距離,馬場状態,着順,頭数,着差秒,タイム秒,騎手,斤量,オッズ,人気",
  "サンプルスター,2026-11-29,東京,11R,芝,2400,良,2,16,0.2,145.2,騎手A,57.0,4.5,3",
  "サンプルスター,2026-10-26,京都,11R,芝,3000,良,1,18,0.0,185.0,騎手A,57.0,6.2,4",
].join("\n");

const HEADER_MAP: Record<string, keyof PastPerformance> = {
  馬名: "horseName", horsename: "horseName", horse: "horseName", name: "horseName",
  日付: "date", date: "date",
  競馬場: "course", course: "course",
  r: "raceNo", レース番号: "raceNo", raceno: "raceNo",
  馬場: "surface", surface: "surface", コース種別: "surface",
  距離: "distance", distance: "distance",
  馬場状態: "going", going: "going",
  着順: "finish", finish: "finish",
  頭数: "fieldSize", 出走頭数: "fieldSize", fieldsize: "fieldSize",
  着差秒: "marginSec", 着差: "marginSec", marginsec: "marginSec", margin: "marginSec",
  タイム秒: "timeSec", タイム: "timeSec", timesec: "timeSec", time: "timeSec",
  騎手: "jockey", jockey: "jockey",
  斤量: "weightCarried", weightcarried: "weightCarried",
  オッズ: "odds", odds: "odds",
  人気: "popularity", popularity: "popularity",
};

const REQUIRED: (keyof PastPerformance)[] = [
  "horseName", "date", "course", "surface", "distance", "finish", "fieldSize",
];

/** クォート対応の最小CSVパーサー。 */
export function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const src = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === "," || ch === "\t") { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n") { row.push(cell.trim()); cell = ""; rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c.length > 0));
}

function parseSurface(value: string): Surface | null {
  if (value === "芝" || /^turf$/i.test(value)) return "芝";
  if (value === "ダ" || value === "ダート" || /^dirt$/i.test(value)) return "ダ";
  return null;
}

function parseDate(value: string): string | null {
  const m = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return Number.isFinite(Date.parse(date)) ? date : null;
}

export interface CsvImportResult {
  records: PastPerformance[];
  errors: string[];
}

export function parsePastPerformanceCsv(text: string): CsvImportResult {
  const rows = splitCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) {
    return { records: [], errors: ["ヘッダー行とデータ行が必要です。"] };
  }
  const headers = rows[0].map((h) => HEADER_MAP[h.trim().toLowerCase()] ?? null);
  const missing = REQUIRED.filter((key) => !headers.includes(key));
  if (missing.length > 0) {
    return {
      records: [],
      errors: [`必須列が不足しています: ${missing.join(", ")}（テンプレートを参照してください）`],
    };
  }

  const records: PastPerformance[] = [];
  const errors: string[] = [];
  rows.slice(1).forEach((cols, idx) => {
    const line = idx + 2;
    const raw: Record<string, string> = {};
    headers.forEach((key, i) => {
      if (key) raw[key] = cols[i] ?? "";
    });
    const date = parseDate(raw.date ?? "");
    const surface = parseSurface(raw.surface ?? "");
    const distance = Number(raw.distance);
    const finish = Number(raw.finish);
    const fieldSize = Number(raw.fieldSize);
    const problems: string[] = [];
    if (!raw.horseName) problems.push("馬名が空");
    if (!date) problems.push("日付が不正（YYYY-MM-DD）");
    if (!raw.course) problems.push("競馬場が空");
    if (!surface) problems.push("馬場は芝/ダ");
    if (!Number.isFinite(distance) || distance <= 0) problems.push("距離が不正");
    if (!Number.isInteger(finish) || finish < 1) problems.push("着順が不正");
    if (!Number.isInteger(fieldSize) || fieldSize < 1) problems.push("頭数が不正");
    if (Number.isInteger(finish) && Number.isInteger(fieldSize) && finish > fieldSize) {
      problems.push("着順が頭数を超えている");
    }
    if (problems.length > 0) {
      errors.push(`${line}行目: ${problems.join("、")}`);
      return;
    }
    const optNum = (v: string | undefined) => {
      if (v === undefined || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    records.push({
      id: createId("pp"),
      horseName: raw.horseName,
      date: date!,
      course: raw.course,
      raceNo: raw.raceNo || undefined,
      surface: surface!,
      distance,
      going: raw.going || undefined,
      finish,
      fieldSize,
      marginSec: optNum(raw.marginSec),
      timeSec: optNum(raw.timeSec),
      jockey: raw.jockey || undefined,
      weightCarried: optNum(raw.weightCarried),
      odds: optNum(raw.odds),
      popularity: optNum(raw.popularity),
    });
  });
  return { records, errors };
}

export function pastPerformanceKey(p: PastPerformance): string {
  return [p.horseName, p.date, p.course, p.raceNo ?? "", p.finish].join("|");
}

/** 同一馬・同一日・同一競馬場の重複を取り除いて統合する。 */
export function mergePastPerformances(
  existing: PastPerformance[],
  imported: PastPerformance[],
): { merged: PastPerformance[]; added: number } {
  const keys = new Set(existing.map(pastPerformanceKey));
  const fresh = imported.filter((p) => !keys.has(pastPerformanceKey(p)));
  return { merged: [...existing, ...fresh], added: fresh.length };
}

/* ------------------------------------------------------------------ */
/* 出馬表CSV（レース＋出走馬）                                          */
/* race_id,date,postTime,course,raceNo,raceName,distance,surface,      */
/* id,num,name,jockey,odds,recentForm,distanceFit,jockeyScore          */
/* のような形式。1行=1頭、race_id（なければ日付+競馬場+R）で束ねる。   */
/* ------------------------------------------------------------------ */


export const RACE_CSV_TEMPLATE = [
  "race_id,date,postTime,course,raceNo,raceName,distance,surface,id,num,name,jockey,odds,recentForm,distanceFit,jockeyScore",
  "r_sample,2026-12-28,15:45,中山,11R,サンプルレース,2500,芝,h1,1,サンプルスター,騎手A,3.5,88,90,85",
  "r_sample,2026-12-28,15:45,中山,11R,サンプルレース,2500,芝,h2,2,サンプルムーン,騎手B,5.2,80,78,82",
].join("\n");

const RACE_HEADER_MAP: Record<string, string> = {
  race_id: "raceId", raceid: "raceId", レースid: "raceId",
  date: "date", 日付: "date", 開催日: "date",
  posttime: "postTime", 発走時刻: "postTime", 発走: "postTime",
  course: "course", 競馬場: "course",
  raceno: "raceNo", レース番号: "raceNo", r: "raceNo",
  racename: "raceName", レース名: "raceName",
  distance: "distance", 距離: "distance",
  surface: "surface", 馬場: "surface", コース種別: "surface",
  id: "horseId", 馬id: "horseId",
  num: "num", 馬番: "num", 番号: "num",
  name: "name", 馬名: "name", horsename: "name",
  jockey: "jockey", 騎手: "jockey",
  odds: "odds", オッズ: "odds", 単勝オッズ: "odds",
  recentform: "recentForm", 近走: "recentForm", 近走評価: "recentForm",
  distancefit: "distanceFit", 距離適性: "distanceFit",
  jockeyscore: "jockeyScore", 騎手評価: "jockeyScore",
  sexage: "sexAge", 性齢: "sexAge",
  weightcarried: "weightCarried", 斤量: "weightCarried",
  trainer: "trainer", 厩舎: "trainer", 調教師: "trainer",
  draw: "draw", 枠番: "draw", 枠: "draw",
  bodyweight: "bodyWeight", 馬体重: "bodyWeight",
  bodyweightdiff: "bodyWeightDiff", 馬体重増減: "bodyWeightDiff",
};

/** ヘッダー行からCSVの種類を判定する。 */
export function detectCsvKind(text: string): "race" | "past" | "unknown" {
  const rows = splitCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length === 0) return "unknown";
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const raceKeys = headers.map((h) => RACE_HEADER_MAP[h]).filter(Boolean);
  const pastKeys = headers.map((h) => HEADER_MAP[h]).filter(Boolean);
  // 着順・頭数があるものは過去走、出走馬スコアやrace_idがあるものは出馬表
  if (pastKeys.includes("finish") && pastKeys.includes("fieldSize")) return "past";
  if (
    raceKeys.includes("raceId") ||
    raceKeys.includes("recentForm") ||
    raceKeys.includes("distanceFit") ||
    raceKeys.includes("jockeyScore") ||
    (raceKeys.includes("num") && raceKeys.includes("odds"))
  ) {
    return "race";
  }
  if (pastKeys.length >= 4) return "past";
  return "unknown";
}

export interface RaceCsvImportResult {
  races: Race[];
  errors: string[];
}

function scoreOrDefault(value: string | undefined): number {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) ? clampScore(n) : 80;
}

export function parseRaceEntryCsv(text: string): RaceCsvImportResult {
  const rows = splitCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) {
    return { races: [], errors: ["ヘッダー行とデータ行が必要です。"] };
  }
  const headers = rows[0].map((h) => RACE_HEADER_MAP[h.trim().toLowerCase()] ?? null);
  const missing: string[] = [];
  if (!headers.includes("name")) missing.push("name（馬名）");
  if (!headers.includes("odds")) missing.push("odds（オッズ）");
  if (missing.length > 0) {
    return {
      races: [],
      errors: [`出馬表CSVの必須列が不足しています: ${missing.join(", ")}`],
    };
  }

  const errors: string[] = [];
  const raceMap = new Map<string, Race>();
  rows.slice(1).forEach((cols, idx) => {
    const line = idx + 2;
    const raw: Record<string, string> = {};
    headers.forEach((key, i) => {
      if (key) raw[key] = cols[i] ?? "";
    });
    const problems: string[] = [];
    if (!raw.name) problems.push("馬名が空");
    const odds = Number(raw.odds);
    if (!Number.isFinite(odds) || odds <= 1) problems.push("オッズが不正（1より大きい数値）");
    if (problems.length > 0) {
      errors.push(`${line}行目: ${problems.join("、")}`);
      return;
    }

    const date = parseDate(raw.date ?? "") ?? new Date().toISOString().slice(0, 10);
    const course = raw.course || "未設定";
    const raceNoRaw = raw.raceNo || "";
    const raceNo = raceNoRaw ? (/r$/i.test(raceNoRaw) ? raceNoRaw.toUpperCase() : `${raceNoRaw}R`) : "11R";
    const raceId = raw.raceId || `r_${date}_${course}_${raceNo}`;
    const surface = parseSurface(raw.surface ?? "") ?? "芝";
    const distanceNum = Number(String(raw.distance ?? "").replace(/[^0-9.]/g, ""));
    const distance = Number.isFinite(distanceNum) && distanceNum > 0 ? distanceNum : 2000;

    let race = raceMap.get(raceId);
    if (!race) {
      race = {
        id: raceId,
        date,
        postTime: raw.postTime || "15:45",
        course,
        raceNo,
        name: raw.raceName || `${course}${surface}${distance}m`,
        distance,
        surface,
        horses: [],
      };
      raceMap.set(raceId, race);
    }
    const numParsed = Number(raw.num);
    const num = Number.isInteger(numParsed) && numParsed > 0 ? numParsed : race.horses.length + 1;
    const optNum = (v: string | undefined) => {
      if (v === undefined || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const horse: Horse = {
      id: raw.horseId || `${raceId}_h${num}`,
      num,
      name: raw.name,
      jockey: raw.jockey || "",
      odds,
      recentForm: scoreOrDefault(raw.recentForm),
      distanceFit: scoreOrDefault(raw.distanceFit),
      jockeyScore: scoreOrDefault(raw.jockeyScore),
      sexAge: raw.sexAge || undefined,
      weightCarried: optNum(raw.weightCarried),
      trainer: raw.trainer || undefined,
      draw: optNum(raw.draw),
      bodyWeight: optNum(raw.bodyWeight),
      bodyWeightDiff: optNum(raw.bodyWeightDiff),
    };
    race.horses.push(horse);
  });

  const races = Array.from(raceMap.values()).map((race) => ({
    ...race,
    horses: [...race.horses].sort((a, b) => a.num - b.num),
  }));
  if (races.length === 0 && errors.length === 0) {
    errors.push("取り込めるレースがありませんでした。");
  }
  return { races, errors };
}
