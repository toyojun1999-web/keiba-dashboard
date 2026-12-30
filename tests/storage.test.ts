import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_RACES, DEFAULT_WEIGHTS } from "../src/data/defaultRaces";
import {
  KeibaDatabase,
  LEGACY_STORAGE_KEYS,
  loadState,
  saveState,
} from "../src/lib/storage";
import { createBackup, mergeRaces, parseImportData } from "../src/lib/validation";

let dbCounter = 0;
const databases: KeibaDatabase[] = [];

function freshDb(): KeibaDatabase {
  dbCounter += 1;
  const database = new KeibaDatabase(`keiba-test-${dbCounter}`);
  databases.push(database);
  return database;
}

afterEach(async () => {
  while (databases.length > 0) {
    const database = databases.pop()!;
    database.close();
    await database.delete();
  }
  // Node 環境には localStorage がないため、テスト用に最小限の実装を置く
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

function installLocalStorage(entries: Record<string, string>) {
  const store = new Map(Object.entries(entries));
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  };
}

describe("loadState", () => {
  it("seeds sample data on first run", async () => {
    const state = await loadState(freshDb());
    expect(state.races).toHaveLength(DEFAULT_RACES.length);
    expect(state.weights).toEqual(DEFAULT_WEIGHTS);
    expect(state.migratedFromLocalStorage).toBe(false);
  });

  it("migrates legacy localStorage data into IndexedDB", async () => {
    const legacyRaces = [
      {
        id: "legacy1",
        date: "2026-12-27",
        postTime: "15:45",
        course: "中山",
        raceNo: "11R",
        name: "旧データ",
        distance: 2500,
        surface: "芝",
        horses: [
          {
            id: "lh1",
            num: 1,
            name: "旧馬",
            jockey: "騎手A",
            odds: 3.2,
            recentForm: 90,
            distanceFit: 90,
            jockeyScore: 90,
          },
        ],
      },
    ];
    installLocalStorage({
      [LEGACY_STORAGE_KEYS.races]: JSON.stringify(legacyRaces),
      [LEGACY_STORAGE_KEYS.weights]: JSON.stringify({ ...DEFAULT_WEIGHTS, odds: 40 }),
    });

    const database = freshDb();
    const state = await loadState(database);
    expect(state.migratedFromLocalStorage).toBe(true);
    expect(state.races[0].name).toBe("旧データ");
    expect(state.weights.odds).toBe(40);

    // 2回目は IndexedDB 側を読む
    const second = await loadState(database);
    expect(second.migratedFromLocalStorage).toBe(false);
    expect(second.races[0].name).toBe("旧データ");
  });

  it("keeps an intentionally empty race list empty", async () => {
    const database = freshDb();
    await saveState([], DEFAULT_WEIGHTS, database);
    const state = await loadState(database);
    expect(state.races).toEqual([]);
  });
});

describe("parseImportData", () => {
  it("accepts the legacy race-array format", () => {
    const result = parseImportData(structuredClone(DEFAULT_RACES));
    expect(result?.races).toHaveLength(DEFAULT_RACES.length);
    expect(result?.weights).toBeNull();
  });

  it("accepts the full backup format including weights", () => {
    const backup = createBackup(structuredClone(DEFAULT_RACES), {
      ...DEFAULT_WEIGHTS,
      odds: 50,
    });
    const result = parseImportData(backup);
    expect(result?.weights?.odds).toBe(50);
  });

  it("rejects malformed data", () => {
    expect(parseImportData({ hello: "world" })).toBeNull();
    expect(parseImportData("nope")).toBeNull();
    expect(parseImportData([])).toBeNull();
  });

  it("normalizes out-of-range values", () => {
    const result = parseImportData([
      {
        id: "x",
        date: "2026-01-01",
        postTime: "15:00",
        course: "東京",
        raceNo: "1R",
        name: "テスト",
        distance: 1600,
        surface: "芝",
        horses: [
          {
            id: "h",
            num: 1,
            name: "馬",
            jockey: "騎手",
            odds: 0.5,
            recentForm: 150,
            distanceFit: -10,
            jockeyScore: 80,
          },
        ],
      },
    ]);
    const imported = result!.races[0].horses[0];
    expect(imported.odds).toBe(1.0);
    expect(imported.recentForm).toBe(100);
    expect(imported.distanceFit).toBe(0);
  });
});

describe("mergeRaces", () => {
  it("adds new races and updates existing ids", () => {
    const existing = structuredClone(DEFAULT_RACES);
    const imported = structuredClone(DEFAULT_RACES.slice(0, 1));
    imported[0].name = "更新後";
    const merged = mergeRaces(existing, imported);
    expect(merged).toHaveLength(existing.length);
    expect(merged.find((r) => r.id === imported[0].id)?.name).toBe("更新後");
  });
});
