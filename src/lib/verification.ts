import type { ModelParams, PredictionSnapshot, RaceResult, SnapshotEntry } from "../types";
import { modelProbabilities } from "./probability";

export interface VerifiedRace {
  snapshot: PredictionSnapshot;
  result: RaceResult;
  winner: SnapshotEntry;
  topPick: SnapshotEntry;
}

/**
 * 検証対象は「スナップショットがあり結果が入力されたレース」。
 * 同一レースに複数スナップショットがある場合は最新の1件だけを使う（二重計上防止）。
 */
export function collectVerifiedRaces(
  snapshots: PredictionSnapshot[],
  results: RaceResult[],
): VerifiedRace[] {
  const resultByRace = new Map(results.map((r) => [r.raceId, r]));
  const latestByRace = new Map<string, PredictionSnapshot>();
  for (const s of snapshots) {
    const current = latestByRace.get(s.raceId);
    if (!current || s.createdAt > current.createdAt) latestByRace.set(s.raceId, s);
  }
  const verified: VerifiedRace[] = [];
  for (const snapshot of latestByRace.values()) {
    const result = resultByRace.get(snapshot.raceId);
    if (!result || result.finishOrder.length === 0) continue;
    const winner = snapshot.entries.find((e) => e.horseId === result.finishOrder[0]);
    if (!winner || snapshot.entries.length === 0) continue;
    const topPick = [...snapshot.entries].sort((a, b) => b.modelProb - a.modelProb)[0];
    verified.push({ snapshot, result, winner, topPick });
  }
  return verified.sort((a, b) =>
    (a.snapshot.raceDate ?? a.snapshot.createdAt).localeCompare(
      b.snapshot.raceDate ?? b.snapshot.createdAt,
    ),
  );
}

const EPS = 1e-12;

export function logLoss(races: VerifiedRace[], pick: (e: SnapshotEntry) => number): number | null {
  if (races.length === 0) return null;
  const total = races.reduce((s, r) => s - Math.log(Math.max(EPS, pick(r.winner))), 0);
  return total / races.length;
}

export function brierScore(races: VerifiedRace[]): number | null {
  if (races.length === 0) return null;
  const total = races.reduce((s, r) => {
    return (
      s +
      r.snapshot.entries.reduce((sum, e) => {
        const y = e.horseId === r.winner.horseId ? 1 : 0;
        return sum + (e.modelProb - y) ** 2;
      }, 0)
    );
  }, 0);
  return total / races.length;
}

/** 単勝払戻（100円あたり）。未入力時は固定時オッズ×100で近似する。 */
export function winPayout(race: VerifiedRace, entry: SnapshotEntry): number {
  if (entry.horseId !== race.winner.horseId) return 0;
  return race.result.payouts?.win?.[entry.horseId] ?? entry.odds * 100;
}

export interface RoiStats {
  bets: number;
  hits: number;
  hitRate: number | null;
  roi: number | null; // 払戻合計 / 購入額合計
}

function roiStats(bets: { race: VerifiedRace; entry: SnapshotEntry }[]): RoiStats {
  const hits = bets.filter((b) => b.entry.horseId === b.race.winner.horseId).length;
  const payout = bets.reduce((s, b) => s + winPayout(b.race, b.entry), 0);
  return {
    bets: bets.length,
    hits,
    hitRate: bets.length > 0 ? hits / bets.length : null,
    roi: bets.length > 0 ? payout / (bets.length * 100) : null,
  };
}

export function topPickStats(races: VerifiedRace[]): RoiStats {
  return roiStats(races.map((race) => ({ race, entry: race.topPick })));
}

export function expectedValueStats(races: VerifiedRace[], threshold: number): RoiStats {
  const bets: { race: VerifiedRace; entry: SnapshotEntry }[] = [];
  for (const race of races) {
    for (const entry of race.snapshot.entries) {
      if (entry.expectedValue > threshold) bets.push({ race, entry });
    }
  }
  return roiStats(bets);
}

export interface CalibrationBin {
  label: string;
  count: number;
  avgProb: number | null;
  actualRate: number | null;
}

export function calibrationBins(races: VerifiedRace[]): CalibrationBin[] {
  const ranges: [number, number, string][] = [
    [0, 0.05, "0-5%"],
    [0.05, 0.1, "5-10%"],
    [0.1, 0.2, "10-20%"],
    [0.2, 0.3, "20-30%"],
    [0.3, 0.5, "30-50%"],
    [0.5, 1.01, "50%以上"],
  ];
  return ranges.map(([lo, hi, label]) => {
    let count = 0;
    let probSum = 0;
    let wins = 0;
    for (const race of races) {
      for (const e of race.snapshot.entries) {
        if (e.modelProb >= lo && e.modelProb < hi) {
          count++;
          probSum += e.modelProb;
          if (e.horseId === race.winner.horseId) wins++;
        }
      }
    }
    return {
      label,
      count,
      avgProb: count > 0 ? probSum / count : null,
      actualRate: count > 0 ? wins / count : null,
    };
  });
}

export interface OddsBandStats extends RoiStats {
  label: string;
  avgModelProb: number | null;
}

export function oddsBandStats(races: VerifiedRace[]): OddsBandStats[] {
  const ranges: [number, number, string][] = [
    [1, 3, "〜2.9倍"],
    [3, 5, "3.0-4.9倍"],
    [5, 10, "5.0-9.9倍"],
    [10, 20, "10-19.9倍"],
    [20, Infinity, "20倍以上"],
  ];
  return ranges.map(([lo, hi, label]) => {
    const bets: { race: VerifiedRace; entry: SnapshotEntry }[] = [];
    for (const race of races) {
      for (const entry of race.snapshot.entries) {
        if (entry.odds >= lo && entry.odds < hi) bets.push({ race, entry });
      }
    }
    const stats = roiStats(bets);
    return {
      label,
      ...stats,
      avgModelProb:
        bets.length > 0
          ? bets.reduce((s, b) => s + b.entry.modelProb, 0) / bets.length
          : null,
    };
  });
}

/** スナップショットの市場勝率と基礎スコアから、任意パラメータで勝率を再計算する。 */
export function recomputeProbs(snapshot: PredictionSnapshot, params: ModelParams): number[] {
  return modelProbabilities(
    snapshot.entries.map((e) => e.marketProb),
    snapshot.entries.map((e) => e.fundamentalScore),
    params,
  );
}

export function logLossWithParams(races: VerifiedRace[], params: ModelParams): number | null {
  if (races.length === 0) return null;
  let total = 0;
  for (const race of races) {
    const probs = recomputeProbs(race.snapshot, params);
    const idx = race.snapshot.entries.findIndex((e) => e.horseId === race.winner.horseId);
    total += -Math.log(Math.max(EPS, probs[idx] ?? EPS));
  }
  return total / races.length;
}

export interface ParamEstimate {
  params: ModelParams;
  logLoss: number;
  sampleSize: number;
}

/** a/b のグリッドサーチで対数損失を最小化する。 */
export function estimateParams(races: VerifiedRace[]): ParamEstimate | null {
  if (races.length === 0) return null;
  let best: ParamEstimate | null = null;
  for (let a = 0.6; a <= 1.4001; a += 0.1) {
    for (let b = 0; b <= 0.8001; b += 0.1) {
      const params = { a: Math.round(a * 10) / 10, b: Math.round(b * 10) / 10 };
      const loss = logLossWithParams(races, params);
      if (loss !== null && (best === null || loss < best.logLoss)) {
        best = { params, logLoss: loss, sampleSize: races.length };
      }
    }
  }
  return best;
}

export interface WalkForwardResult {
  trainSize: number;
  testSize: number;
  estimatedParams: ModelParams | null;
  testLogLossModel: number | null; // 推定パラメータ適用
  testLogLossMarket: number | null;
  testLogLossSnapshot: number | null; // 固定時点の推定勝率
}

/** 前半でパラメータ推定し、後半で評価するウォークフォワード検証。 */
export function walkForward(races: VerifiedRace[]): WalkForwardResult | null {
  if (races.length < 4) return null;
  const split = Math.floor(races.length / 2);
  const train = races.slice(0, split);
  const test = races.slice(split);
  const estimate = estimateParams(train);
  return {
    trainSize: train.length,
    testSize: test.length,
    estimatedParams: estimate?.params ?? null,
    testLogLossModel: estimate ? logLossWithParams(test, estimate.params) : null,
    testLogLossMarket: logLoss(test, (e) => e.marketProb),
    testLogLossSnapshot: logLoss(test, (e) => e.modelProb),
  };
}
