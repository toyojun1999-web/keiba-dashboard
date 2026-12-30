import type { PastPerformance, Surface } from "../types";
import { createId } from "./parser";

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
