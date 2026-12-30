import Dexie, { type Table } from "dexie";
import {
  DEFAULT_BANKROLL,
  DEFAULT_FEATURE_WEIGHTS,
  DEFAULT_MODEL_PARAMS,
  DEFAULT_RACES,
  DEFAULT_WEIGHTS,
} from "../data/defaultRaces";
import {
  normalizeFeatureWeights,
  normalizeModelParams,
  normalizePastPerformances,
  normalizeRaces,
  normalizeResults,
  normalizeSnapshots,
  normalizeWeights,
} from "./validation";
import type {
  FeatureWeights,
  ModelParams,
  PastPerformance,
  PredictionSnapshot,
  Race,
  RaceResult,
  Weights,
} from "../types";

export const LEGACY_STORAGE_KEYS = {
  races: "keiba_dashboard_races_v1",
  weights: "keiba_dashboard_weights_v1",
} as const;

interface SettingRow {
  key: string;
  value: unknown;
}

export class KeibaDatabase extends Dexie {
  races!: Table<Race, string>;
  settings!: Table<SettingRow, string>;
  pastPerformances!: Table<PastPerformance, string>;
  results!: Table<RaceResult, string>;
  snapshots!: Table<PredictionSnapshot, string>;

  constructor(name = "keiba-dashboard") {
    super(name);
    this.version(1).stores({
      races: "id, date, course",
      settings: "key",
    });
    // Phase 2: 過去走・結果・スナップショットを追加（既存データはそのまま）
    this.version(2).stores({
      races: "id, date, course",
      settings: "key",
      pastPerformances: "id, horseName, date",
      results: "raceId",
      snapshots: "id, raceId, createdAt",
    });
  }
}

export const db = new KeibaDatabase();

export interface LoadedState {
  races: Race[];
  weights: Weights;
  pastPerformances: PastPerformance[];
  results: RaceResult[];
  snapshots: PredictionSnapshot[];
  featureWeights: FeatureWeights;
  modelParams: ModelParams;
  bankroll: number;
  migratedFromLocalStorage: boolean;
}

function readLegacyState(): { races: Race[]; weights: Weights } | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const savedRaces = localStorage.getItem(LEGACY_STORAGE_KEYS.races);
    const savedWeights = localStorage.getItem(LEGACY_STORAGE_KEYS.weights);
    if (!savedRaces && !savedWeights) return null;
    const races = savedRaces ? normalizeRaces(JSON.parse(savedRaces)) : null;
    const weights = savedWeights
      ? normalizeWeights(JSON.parse(savedWeights))
      : { ...DEFAULT_WEIGHTS };
    if (!races) return null;
    return { races, weights };
  } catch {
    return null;
  }
}

export async function saveRaces(races: Race[], database: KeibaDatabase = db): Promise<void> {
  await database.transaction("rw", database.races, async () => {
    await database.races.clear();
    if (races.length > 0) await database.races.bulkPut(races);
  });
}

export async function saveWeights(weights: Weights, database: KeibaDatabase = db): Promise<void> {
  await database.settings.put({ key: "weights", value: weights });
}

export async function savePastPerformances(
  records: PastPerformance[],
  database: KeibaDatabase = db,
): Promise<void> {
  await database.transaction("rw", database.pastPerformances, async () => {
    await database.pastPerformances.clear();
    if (records.length > 0) await database.pastPerformances.bulkPut(records);
  });
}

export async function saveResults(
  results: RaceResult[],
  database: KeibaDatabase = db,
): Promise<void> {
  await database.transaction("rw", database.results, async () => {
    await database.results.clear();
    if (results.length > 0) await database.results.bulkPut(results);
  });
}

export async function saveSnapshots(
  snapshots: PredictionSnapshot[],
  database: KeibaDatabase = db,
): Promise<void> {
  await database.transaction("rw", database.snapshots, async () => {
    await database.snapshots.clear();
    if (snapshots.length > 0) await database.snapshots.bulkPut(snapshots);
  });
}

/** スナップショットは追加と削除のみ。編集用APIは用意しない（後出し禁止）。 */
export async function addSnapshot(
  snapshot: PredictionSnapshot,
  database: KeibaDatabase = db,
): Promise<void> {
  await database.snapshots.add(snapshot);
}

export async function deleteSnapshot(
  id: string,
  database: KeibaDatabase = db,
): Promise<void> {
  await database.snapshots.delete(id);
}

export async function saveSetting(
  key: "featureWeights" | "modelParams" | "bankroll",
  value: unknown,
  database: KeibaDatabase = db,
): Promise<void> {
  await database.settings.put({ key, value });
}

export async function saveState(
  races: Race[],
  weights: Weights,
  database: KeibaDatabase = db,
): Promise<void> {
  await database.transaction("rw", database.races, database.settings, async () => {
    await database.races.clear();
    if (races.length > 0) await database.races.bulkPut(races);
    await database.settings.put({ key: "weights", value: weights });
    await database.settings.put({ key: "initialized", value: true });
  });
}

/**
 * 初回起動時の優先順位:
 * 1. IndexedDB に既存データがあればそれを使う
 * 2. 旧版 localStorage データがあれば IndexedDB へ移行する
 * 3. どちらもなければサンプルデータで初期化する
 *
 * ユーザーが全レースを削除した状態を「未初期化」と誤認しないよう、
 * initialized フラグで区別する。
 */
export async function loadState(database: KeibaDatabase = db): Promise<LoadedState> {
  const [
    storedRaces,
    weightsRow,
    initializedRow,
    storedPast,
    storedResults,
    storedSnapshots,
    featureWeightsRow,
    modelParamsRow,
    bankrollRow,
  ] = await Promise.all([
    database.races.toArray(),
    database.settings.get("weights"),
    database.settings.get("initialized"),
    database.pastPerformances.toArray(),
    database.results.toArray(),
    database.snapshots.toArray(),
    database.settings.get("featureWeights"),
    database.settings.get("modelParams"),
    database.settings.get("bankroll"),
  ]);

  const phase2 = {
    pastPerformances: normalizePastPerformances(storedPast),
    results: normalizeResults(storedResults),
    snapshots: normalizeSnapshots(storedSnapshots),
    featureWeights: featureWeightsRow
      ? normalizeFeatureWeights(featureWeightsRow.value)
      : { ...DEFAULT_FEATURE_WEIGHTS },
    modelParams: modelParamsRow
      ? normalizeModelParams(modelParamsRow.value)
      : { ...DEFAULT_MODEL_PARAMS },
    bankroll:
      bankrollRow && Number.isFinite(Number(bankrollRow.value))
        ? Math.max(0, Number(bankrollRow.value))
        : DEFAULT_BANKROLL,
  };

  if (initializedRow?.value === true || storedRaces.length > 0 || weightsRow) {
    return {
      races: storedRaces,
      weights: weightsRow ? normalizeWeights(weightsRow.value) : { ...DEFAULT_WEIGHTS },
      ...phase2,
      migratedFromLocalStorage: false,
    };
  }

  const legacy = readLegacyState();
  if (legacy) {
    await saveState(legacy.races, legacy.weights, database);
    return { ...legacy, ...phase2, migratedFromLocalStorage: true };
  }

  const initial = {
    races: structuredClone(DEFAULT_RACES),
    weights: { ...DEFAULT_WEIGHTS },
  };
  await saveState(initial.races, initial.weights, database);
  return { ...initial, ...phase2, migratedFromLocalStorage: false };
}
