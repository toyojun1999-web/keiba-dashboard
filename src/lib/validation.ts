import { DEFAULT_WEIGHTS } from "../data/defaultRaces";
import { createId } from "./parser";
import { clampScore } from "./scoring";
import type { BackupFile, Horse, Race, Surface, Weights } from "../types";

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
  };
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
}

/**
 * 旧形式（レース配列）と新形式（全データバックアップ）の両方を受け付ける。
 */
export function parseImportData(value: unknown): ImportResult | null {
  const racesFromArray = normalizeRaces(value);
  if (racesFromArray) return { races: racesFromArray, weights: null };

  if (isRecord(value)) {
    const races = normalizeRaces(value.races);
    if (races) {
      return {
        races,
        weights: value.weights ? normalizeWeights(value.weights) : null,
      };
    }
  }
  return null;
}

export function createBackup(races: Race[], weights: Weights): BackupFile {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    races,
    weights,
  };
}

export function mergeRaces(existing: Race[], imported: Race[]): Race[] {
  const importedMap = new Map(imported.map((r) => [r.id, r]));
  const existingIds = new Set(existing.map((r) => r.id));
  const newOnes = imported.filter((r) => !existingIds.has(r.id));
  const updatedExisting = existing.map((r) => importedMap.get(r.id) || r);
  return [...newOnes, ...updatedExisting];
}
