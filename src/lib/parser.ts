import type { Horse, Race, RaceMeta } from "../types";

let idCounter = 0;

export function createId(prefix: string): string {
  idCounter += 1;
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${idCounter}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

export function toHalfWidth(str: string): string {
  return str.replace(/[Ａ-Ｚａ-ｚ０-９．]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

function defaultHorse(partial: Partial<Horse> & Pick<Horse, "num" | "name">): Horse {
  return {
    id: createId("h"),
    jockey: "未定",
    odds: 10.0,
    recentForm: 80,
    distanceFit: 80,
    jockeyScore: 80,
    ...partial,
  };
}

/**
 * 「馬名 / 性齢 / ○○のデータベース / 騎手 斤量\tオッズ / N人気」形式と
 * 従来の1行タブ区切り形式の両方に対応したパーサー。
 * Phase 1 では旧版の判定ロジックを維持し、型付けとテスト追加のみ行う。
 */
export function parseShutubaText(rawText: string, meta: RaceMeta): Race {
  const normalized = toHalfWidth(String(rawText || "").replace(/\r\n?/g, "\n"));
  const rawLines = normalized
    .split("\n")
    .map((l) => l.replace(/\u00a0/g, " ").trim())
    .filter((l) => l.length > 0);

  const detected: RaceMeta = { ...meta };
  const headerText = rawLines.slice(0, 5).join(" ");

  const raceNumMatch = headerText.match(/(\d{1,2}R)/);
  if (raceNumMatch) detected.raceNo = raceNumMatch[1];

  const courseDistMatch = headerText.match(/(芝|ダート|ダ)\s*(\d{3,4})m/);
  if (courseDistMatch) {
    detected.surface = courseDistMatch[1] === "芝" ? "芝" : "ダ";
    detected.distance = Number(courseDistMatch[2]);
  }

  const timeMatch = headerText.match(/(\d{1,2}:\d{2})発走/);
  if (timeMatch) detected.postTime = timeMatch[1];

  const horses: Horse[] = [];
  let pendingName: string | null = null;
  let pendingJockey = "未定";
  let pendingOdds: number | null = null;
  let pendingSexAge: string | undefined;
  let pendingWeightCarried: number | undefined;
  let pendingTrainer: string | undefined;
  let pendingBodyWeight: number | undefined;
  let pendingBodyWeightDiff: number | undefined;

  const isSexAgeLine = (line: string) => /^(?:牡|牝|セ|せん)\d{1,2}$/.test(line);
  const isDatabaseLine = (line: string) => line.endsWith("のデータベース");
  const isPopularityLine = (line: string) => /^\d+人気$/.test(line);
  const isNoiseLine = (line: string) =>
    line === "編集" ||
    line === "--" ||
    /^(枠|馬番|印|馬名|性齢|斤量|騎手|厩舎|オッズ|人気)([\s\t:：]|$)/.test(line);
  // レース情報のヘッダー行（例: 中山 11R 芝2500m 15:45発走）を馬名として拾わない
  const isHeaderLine = (line: string) =>
    /\d{1,2}R/.test(line) && /(芝|ダート|ダ)\s*\d{3,4}m|発走/.test(line);

  const flushPending = () => {
    if (!pendingName) return;
    horses.push(
      defaultHorse({
        num: horses.length + 1,
        name: pendingName,
        jockey: pendingJockey || "未定",
        odds: pendingOdds !== null ? Math.max(1.0, pendingOdds) : 10.0,
        sexAge: pendingSexAge,
        weightCarried: pendingWeightCarried,
        trainer: pendingTrainer,
        bodyWeight: pendingBodyWeight,
        bodyWeightDiff: pendingBodyWeightDiff,
      }),
    );
    pendingName = null;
    pendingJockey = "未定";
    pendingOdds = null;
    pendingSexAge = undefined;
    pendingWeightCarried = undefined;
    pendingTrainer = undefined;
    pendingBodyWeight = undefined;
    pendingBodyWeightDiff = undefined;
  };

  for (const line of rawLines) {
    if (isSexAgeLine(line)) {
      if (pendingName) pendingSexAge = line;
      continue;
    }
    if (isNoiseLine(line) || isDatabaseLine(line) || isHeaderLine(line)) continue;

    // 厩舎行（例: 美浦・田中 / 栗東・佐藤）
    const trainerMatch = line.match(/^(?:美浦|栗東)[・\s](.+)$/);
    if (pendingName && trainerMatch) {
      pendingTrainer = trainerMatch[1].trim();
      continue;
    }

    // 馬体重行（例: 480(+4) / 480kg(-2)）
    const bodyWeightMatch = line.match(/^(\d{3})(?:kg)?\(([+-]?\d+)\)$/);
    if (pendingName && bodyWeightMatch) {
      pendingBodyWeight = Number(bodyWeightMatch[1]);
      pendingBodyWeightDiff = Number(bodyWeightMatch[2]);
      continue;
    }

    if (isPopularityLine(line)) {
      flushPending();
      continue;
    }

    // 「騎手 斤量\tオッズ」または「騎手 斤量 オッズ」行
    const jockeyOddsMatch = line.match(
      /^(.+?)\s+(\d{2}(?:\.\d)?)(?:\t+|\s{2,}|\s+)(\d+(?:\.\d+)?)$/,
    );
    if (pendingName && jockeyOddsMatch) {
      pendingJockey = jockeyOddsMatch[1].trim() || "未定";
      pendingWeightCarried = Number(jockeyOddsMatch[2]);
      pendingOdds = Number(jockeyOddsMatch[3]);
      continue;
    }

    // タブ区切りの旧形式（馬名\t性齢 斤量 騎手 ... オッズ 人気）
    const legacyCols = line.includes("\t")
      ? line.split("\t").map((c) => c.trim()).filter(Boolean)
      : [];

    if (legacyCols.length >= 3 && !pendingName) {
      const numIndex = legacyCols.findIndex((c) => /^(?:[1-9]|1[0-8])$/.test(c));
      if (numIndex !== -1) {
        const num = Number(legacyCols[numIndex]);
        const rest = legacyCols.slice(numIndex + 1).join(" ");
        const sexAgeMatch = rest.match(/([牡牝セせん]\d{1,2})/);
        const name =
          sexAgeMatch && sexAgeMatch.index !== undefined
            ? rest.slice(0, sexAgeMatch.index).trim().split(/\s+/).pop() || "不明"
            : legacyCols[numIndex + 1] || "不明";
        const nums = Array.from(rest.matchAll(/\b(\d+(?:\.\d+)?)\b/g)).map((m) =>
          Number(m[1]),
        );
        const odds = nums.length >= 2 ? Math.max(1.0, nums[nums.length - 2]) : 10.0;
        const weightCarried = nums.find((n) => n >= 48 && n <= 65 && n !== odds);
        const bodyWeightMatch = rest.match(/(\d{3})(?:kg)?\(([+-]?\d+)\)/);
        horses.push(
          defaultHorse({
            num,
            name,
            odds,
            sexAge: sexAgeMatch ? sexAgeMatch[1] : undefined,
            weightCarried,
            bodyWeight: bodyWeightMatch ? Number(bodyWeightMatch[1]) : undefined,
            bodyWeightDiff: bodyWeightMatch ? Number(bodyWeightMatch[2]) : undefined,
          }),
        );
        continue;
      }
    }

    flushPending();
    pendingName = line;
  }

  flushPending();

  return {
    id: createId("r"),
    date: detected.date,
    postTime: detected.postTime || "15:45",
    course: detected.course || "中山",
    raceNo: detected.raceNo || "11R",
    name: detected.name || "貼り付けレース",
    distance: Number(detected.distance) || 2000,
    surface: detected.surface || "芝",
    horses,
  };
}
