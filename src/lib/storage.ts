import Dexie, { type Table } from "dexie";
import { DEFAULT_RACES, DEFAULT_WEIGHTS } from "../data/defaultRaces";
import { normalizeRaces, normalizeWeights } from "./validation";
import type { Race, Weights } from "../types";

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

  constructor(name = "keiba-dashboard") {
    super(name);
    this.version(1).stores({
      races: "id, date, course",
      settings: "key",
    });
  }
}

export const db = new KeibaDatabase();

export interface LoadedState {
  races: Race[];
  weights: Weights;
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
  const [storedRaces, weightsRow, initializedRow] = await Promise.all([
    database.races.toArray(),
    database.settings.get("weights"),
    database.settings.get("initialized"),
  ]);

  if (initializedRow?.value === true || storedRaces.length > 0 || weightsRow) {
    return {
      races: storedRaces,
      weights: weightsRow ? normalizeWeights(weightsRow.value) : { ...DEFAULT_WEIGHTS },
      migratedFromLocalStorage: false,
    };
  }

  const legacy = readLegacyState();
  if (legacy) {
    await saveState(legacy.races, legacy.weights, database);
    return { ...legacy, migratedFromLocalStorage: true };
  }

  const initial = {
    races: structuredClone(DEFAULT_RACES),
    weights: { ...DEFAULT_WEIGHTS },
  };
  await saveState(initial.races, initial.weights, database);
  return { ...initial, migratedFromLocalStorage: false };
}
