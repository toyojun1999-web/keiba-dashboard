import type { ModelParams } from "../types";

export function marketProbabilities(oddsList: number[]): number[] {
  const inv = oddsList.map((o) => 1 / Math.max(1.01, Number(o) || 10));
  const total = inv.reduce((s, v) => s + v, 0) || 1;
  return inv.map((v) => v / total);
}

export function standardize(values: number[]): number[] {
  if (values.length === 0) return [];
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const sd = Math.sqrt(variance);
  if (!Number.isFinite(sd) || sd < 1e-9) return values.map(() => 0);
  return values.map((v) => (v - mean) / sd);
}

/** u_i = a*ln(marketProb_i) + b*z_i の softmax。a=1,b=0 で市場勝率と一致する。 */
export function modelProbabilities(
  marketProbs: number[],
  fundamentalScores: number[],
  params: ModelParams,
): number[] {
  const z = standardize(fundamentalScores);
  const utilities = marketProbs.map(
    (p, i) => params.a * Math.log(Math.max(1e-12, p)) + params.b * (z[i] ?? 0),
  );
  const max = Math.max(...utilities, 0);
  const exps = utilities.map((u) => Math.exp(u - max));
  const total = exps.reduce((s, v) => s + v, 0) || 1;
  return exps.map((v) => v / total);
}

/** 複勝の対象頭数（JRA想定）: 8頭以上=3着、5〜7頭=2着、4頭以下=1着まで。 */
export function placeCountForField(fieldSize: number): number {
  if (fieldSize >= 8) return 3;
  if (fieldSize >= 5) return 2;
  return 1;
}

/** Harville近似で上位 placeCount 着以内に入る確率を求める。 */
export function placeProbabilities(winProbs: number[], placeCount: number): number[] {
  const n = winProbs.length;
  const k = Math.max(1, Math.min(placeCount, n));
  return winProbs.map((pi, i) => {
    let prob = pi; // 1着
    if (k >= 2) {
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const denom = 1 - winProbs[j];
        if (denom > 1e-12) prob += winProbs[j] * (pi / denom);
      }
    }
    if (k >= 3) {
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const denom1 = 1 - winProbs[j];
        if (denom1 <= 1e-12) continue;
        for (let m = 0; m < n; m++) {
          if (m === i || m === j) continue;
          const denom2 = denom1 - winProbs[m];
          if (denom2 <= 1e-12) continue;
          prob += winProbs[j] * (winProbs[m] / denom1) * (pi / denom2);
        }
      }
    }
    return Math.min(1, Math.max(0, prob));
  });
}

export function expectedValue(modelProb: number, odds: number): number {
  return modelProb * Math.max(1.0, odds) - 1;
}

export const KELLY_CAP = 0.02;

/** ケリー比率（資金に対する割合）。0未満は0、上限2%でキャップする仮想目安。 */
export function kellyFraction(modelProb: number, odds: number, cap = KELLY_CAP): number {
  const o = Math.max(1.01, odds);
  const f = (modelProb * o - 1) / (o - 1);
  if (!Number.isFinite(f) || f <= 0) return 0;
  return Math.min(cap, f);
}

export function kellyAmount(modelProb: number, odds: number, bankroll: number): number {
  if (!Number.isFinite(bankroll) || bankroll <= 0) return 0;
  return Math.floor((bankroll * kellyFraction(modelProb, odds)) / 100) * 100;
}
