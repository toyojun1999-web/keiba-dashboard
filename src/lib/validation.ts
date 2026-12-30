import { DEFAULT_FEATURE_WEIGHTS, DEFAULT_MODEL_PARAMS, DEFAULT_WEIGHTS } from "../data/defaultRaces";
import { createId } from "./parser";
import { clampScore } from "./scoring";
import type {
  BackupFile,
  FeatureWeights,
  Horse,
  ModelParams,
  PastPerformance,
  PredictionSnapshot,
  Race,
  RaceResult,
  SnapshotEntry,
  Surface,
  Weights,
} from "../types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toStringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

export function normalizeWeights(value: unknown): Weights {
  if (!isRecord(value)) return { ...DEFAULT_WEIGHTS };
  return {
    odds: Math.min(100, Math.max(0, toNumber(value.odds, DEFAULT_WEIGHTS.odds))),
    recentForm: Math.min(100, Math.max(0, toNumber(value.recentForm, DEFAULT_WEIGHTS.recentForm))),
    distanceFit: Math.min(100, Math.max(0, toNumber(value.distanceFit, DEFAULT_WEIGHTS.distanceFit))),
    jockeyScore: Math.min(100, Math.max(0, toNumber(value.jockeyScore, DEFAULT_WEIGHTS.jockeyScore))),
  };
}

export function normalizeHorse(value: unknown, index: number): Horse | null {
  if (!isRecord(value)) return null;
  const name = toStringValue(value.name, "");
  if (!name) return null;
  return {
    id: toStringValue(value.id, createId("h")),
    num: Math.max(1, Math.round(toNumber(value.num, index + 1))),
    name,
    jockey: toStringValue(value.jockey, "未定"),
    odds: Math.max(1.0, toNumber(value.odds, 10.0)),
    recentForm: clampScore(toNumber(value.recentForm, 80)),
    distanceFit: clampScore(toNumber(value.distanceFit, 80)),
    jockeyScore: clampScore(toNumber(value.jockeyScore, 80)),
    sexAge: typeof value.sexAge === "string" && value.sexAge ? value.sexAge : undefined,
    weightCarried: optionalNumber(value.weightCarried),
    trainer: typeof value.trainer === "string" && value.trainer ? value.trainer : undefined,
    draw: optionalNumber(value.draw),
    bodyWeight: optionalNumber(value.bodyWeight),
    bodyWeightDiff: optionalNumber(value.bodyWeightDiff),
  };
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function normalizeFeatureWeights(value: unknown): FeatureWeights {
  if (!isRecord(value)) return { ...DEFAULT_FEATURE_WEIGHTS };
  const pick = (key: keyof FeatureWeights) =>
    Math.min(100, Math.max(0, toNumber(value[key], DEFAULT_FEATURE_WEIGHTS[key])));
  return {
    recentForm: pick("recentForm"),
    distanceFit: pick("distanceFit"),
    courseFit: pick("courseFit"),
    rest: pick("rest"),
    jockey: pick("jockey"),
    weightChange: pick("weightChange"),
    manual: pick("manual"),
  };
}

export function normalizeModelParams(value: unknown): ModelParams {
  if (!isRecord(value)) return { ...DEFAULT_MODEL_PARAMS };
  return {
    a: Math.min(2, Math.max(0, toNumber(value.a, DEFAULT_MODEL_PARAMS.a))),
    b: Math.min(2, Math.max(0, toNumber(value.b, DEFAULT_MODEL_PARAMS.b))),
  };
}

export function normalizePastPerformance(value: unknown): PastPerformance | null {
  if (!isRecord(value)) return null;
  const horseName = toStringValue(value.horseName, "");
  const date = toStringValue(value.date, "");
  if (!horseName || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const finish = Math.round(toNumber(value.finish, 0));
  const fieldSize = Math.round(toNumber(value.fieldSize, 0));
  if (finish < 1 || fieldSize < 1 || finish > fieldSize) return null;
  return {
    id: toStringValue(value.id, createId("pp")),
    horseName,
    date,
    course: toStringValue(value.course, ""),
    raceNo: typeof value.raceNo === "string" && value.raceNo ? value.raceNo : undefined,
    surface: value.surface === "ダ" ? "ダ" : "芝",
    distance: Math.max(1, Math.round(toNumber(value.distance, 2000))),
    going: typeof value.going === "string" && value.going ? value.going : undefined,
    finish,
    fieldSize,
    marginSec: optionalNumber(value.marginSec),
    timeSec: optionalNumber(value.timeSec),
    jockey: typeof value.jockey === "string" && value.jockey ? value.jockey : undefined,
    weightCarried: optionalNumber(value.weightCarried),
    odds: optionalNumber(value.odds),
    popularity: optionalNumber(value.popularity),
  };
}

export function normalizePastPerformances(value: unknown): PastPerformance[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => normalizePastPerformance(v))
    .filter((v): v is PastPerformance => v !== null);
}

function normalizePayoutMap(value: unknown): Record<string, number> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeResult(value: unknown): RaceResult | null {
  if (!isRecord(value) || !Array.isArray(value.finishOrder)) return null;
  const raceId = toStringValue(value.raceId, "");
  const finishOrder = value.finishOrder.filter(
    (v): v is string => typeof v === "string" && v.length > 0,
  );
  if (!raceId || finishOrder.length === 0) return null;
  const payouts = isRecord(value.payouts)
    ? { win: normalizePayoutMap(value.payouts.win), place: normalizePayoutMap(value.payouts.place) }
    : undefined;
  return {
    raceId,
    finishOrder: Array.from(new Set(finishOrder)),
    payouts,
    recordedAt: toStringValue(value.recordedAt, new Date().toISOString()),
  };
}

export function normalizeResults(value: unknown): RaceResult[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => normalizeResult(v)).filter((v): v is RaceResult => v !== null);
}

function normalizeSnapshotEntry(value: unknown): SnapshotEntry | null {
  if (!isRecord(value)) return null;
  const horseId = toStringValue(value.horseId, "");
  if (!horseId) return null;
  return {
    horseId,
    num: Math.max(1, Math.round(toNumber(value.num, 1))),
    name: toStringValue(value.name, ""),
    odds: Math.max(1.0, toNumber(value.odds, 10)),
    score: toNumber(value.score, 0),
    fundamentalScore: toNumber(value.fundamentalScore, 50),
    marketProb: Math.min(1, Math.max(0, toNumber(value.marketProb, 0))),
    modelProb: Math.min(1, Math.max(0, toNumber(value.modelProb, 0))),
    placeProb: Math.min(1, Math.max(0, toNumber(value.placeProb, 0))),
    expectedValue: toNumber(value.expectedValue, 0),
    dataCompleteness: Math.min(1, Math.max(0, toNumber(value.dataCompleteness, 0))),
  };
}

export function normalizeSnapshot(value: unknown): PredictionSnapshot | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null;
  const raceId = toStringValue(value.raceId, "");
  const entries = value.entries
    .map((v) => normalizeSnapshotEntry(v))
    .filter((v): v is SnapshotEntry => v !== null);
  if (!raceId || entries.length === 0) return null;
  return {
    id: toStringValue(value.id, createId("snap")),
    raceId,
    raceName: typeof value.raceName === "string" ? value.raceName : undefined,
    raceDate: typeof value.raceDate === "string" ? value.raceDate : undefined,
    createdAt: toStringValue(value.createdAt, new Date().toISOString()),
    modelVersion: toStringValue(value.modelVersion, "phase2-v1"),
    params: normalizeModelParams(value.params),
    weights: normalizeWeights(value.weights),
    featureWeights: value.featureWeights
      ? normalizeFeatureWeights(value.featureWeights)
      : undefined,
    entries,
  };
}

export function normalizeSnapshots(value: unknown): PredictionSnapshot[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => normalizeSnapshot(v))
    .filter((v): v is PredictionSnapshot => v !== null);
}

export function normalizeRace(value: unknown): Race | null {
  if (!isRecord(value) || !Array.isArray(value.horses)) return null;
  const horses = value.horses
    .map((h, i) => normalizeHorse(h, i))
    .filter((h): h is Horse => h !== null);
  const surface: Surface = value.surface === "ダ" ? "ダ" : "芝";
  return {
    id: toStringValue(value.id, createId("r")),
    date: toStringValue(value.date, new Date().toISOString().slice(0, 10)),
    postTime: toStringValue(value.postTime, "15:45"),
    course: toStringValue(value.course, "中山"),
    raceNo: toStringValue(value.raceNo, "11R"),
    name: toStringValue(value.name, "無題レース"),
    distance: Math.max(1, Math.round(toNumber(value.distance, 2000))),
    surface,
    horses,
  };
}

export function normalizeRaces(value: unknown): Race[] | null {
  if (!Array.isArray(value)) return null;
  const races = value
    .map((r) => normalizeRace(r))
    .filter((r): r is Race => r !== null);
  return races.length > 0 ? races : null;
}

export interface ImportResult {
  races: Race[];
  weights: Weights | null;
  pastPerformances: PastPerformance[] | null;
  results: RaceResult[] | null;
  snapshots: PredictionSnapshot[] | null;
  featureWeights: FeatureWeights | null;
  modelParams: ModelParams | null;
  bankroll: number | null;
}

const EMPTY_IMPORT_EXTRAS = {
  pastPerformances: null,
  results: null,
  snapshots: null,
  featureWeights: null,
  modelParams: null,
  bankroll: null,
} as const;

/**
 * 旧形式（レース配列）と新形式（全データバックアップ）の両方を受け付ける。
 */
export function parseImportData(value: unknown): ImportResult | null {
  const racesFromArray = normalizeRaces(value);
  if (racesFromArray) return { races: racesFromArray, weights: null, ...EMPTY_IMPORT_EXTRAS };

  if (isRecord(value)) {
    const races = normalizeRaces(value.races);
    if (races) {
      return {
        races,
        weights: value.weights ? normalizeWeights(value.weights) : null,
        pastPerformances: Array.isArray(value.pastPerformances)
          ? normalizePastPerformances(value.pastPerformances)
          : null,
        results: Array.isArray(value.results) ? normalizeResults(value.results) : null,
        snapshots: Array.isArray(value.snapshots) ? normalizeSnapshots(value.snapshots) : null,
        featureWeights: value.featureWeights
          ? normalizeFeatureWeights(value.featureWeights)
          : null,
        modelParams: value.modelParams ? normalizeModelParams(value.modelParams) : null,
        bankroll:
          value.bankroll !== undefined && Number.isFinite(Number(value.bankroll))
            ? Math.max(0, Number(value.bankroll))
            : null,
      };
    }
  }
  return null;
}

export interface BackupExtras {
  pastPerformances?: PastPerformance[];
  results?: RaceResult[];
  snapshots?: PredictionSnapshot[];
  featureWeights?: FeatureWeights;
  modelParams?: ModelParams;
  bankroll?: number;
}

export function createBackup(
  races: Race[],
  weights: Weights,
  extras: BackupExtras = {},
): BackupFile {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    races,
    weights,
    pastPerformances: extras.pastPerformances ?? [],
    results: extras.results ?? [],
    snapshots: extras.snapshots ?? [],
    featureWeights: extras.featureWeights,
    modelParams: extras.modelParams,
    bankroll: extras.bankroll,
  };
}

export function mergeRaces(existing: Race[], imported: Race[]): Race[] {
  const importedMap = new Map(imported.map((r) => [r.id, r]));
  const existingIds = new Set(existing.map((r) => r.id));
  const newOnes = imported.filter((r) => !existingIds.has(r.id));
  const updatedExisting = existing.map((r) => importedMap.get(r.id) || r);
  return [...newOnes, ...updatedExisting];
}
