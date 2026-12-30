import type { Horse, Weights } from "../types";

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function oddsScore(odds: number): number {
  const oddsVal = Math.max(1.0, Number(odds) || 10);
  return clampScore(100 - Math.log10(oddsVal) * 55);
}

/**
 * 従来スコア。旧単一HTML版と同一の計算式を維持する（参考表示）。
 * 勝率・期待値は lib/probability.ts と lib/prediction.ts で別途計算する。
 */
export function calcHorseScore(horse: Horse, weights: Weights): number {
  const totalWeight =
    weights.odds + weights.recentForm + weights.distanceFit + weights.jockeyScore || 1;
  const raw =
    oddsScore(horse.odds) * weights.odds +
    clampScore(Number(horse.recentForm) || 0) * weights.recentForm +
    clampScore(Number(horse.distanceFit) || 0) * weights.distanceFit +
    clampScore(Number(horse.jockeyScore) || 0) * weights.jockeyScore;
  return Math.round((raw / totalWeight) * 10) / 10;
}

export interface RankedHorse extends Horse {
  score: number;
}

export function rankHorses(horses: Horse[], weights: Weights): RankedHorse[] {
  return horses
    .map((h) => ({ ...h, score: calcHorseScore(h, weights) }))
    .sort((a, b) => b.score - a.score || a.num - b.num);
}

export function getMark(rank: number): { label: string; cls: string } {
  if (rank === 0) return { label: "◎", cls: "bg-rose-100 text-rose-700 border-rose-300" };
  if (rank === 1) return { label: "○", cls: "bg-amber-100 text-amber-700 border-amber-300" };
  if (rank === 2) return { label: "▲", cls: "bg-sky-100 text-sky-700 border-sky-300" };
  if (rank === 3) return { label: "△", cls: "bg-emerald-100 text-emerald-700 border-emerald-300" };
  return { label: "-", cls: "bg-slate-100 text-slate-500 border-slate-200" };
}
