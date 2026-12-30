import type {
  FeatureWeights,
  Horse,
  ModelParams,
  PastPerformance,
  Race,
  Weights,
} from "../types";
import { calcFundamental, type FundamentalResult } from "./features";
import {
  expectedValue,
  marketProbabilities,
  modelProbabilities,
  placeCountForField,
  placeProbabilities,
} from "./probability";
import { calcHorseScore } from "./scoring";

export interface HorsePrediction {
  horse: Horse;
  score: number; // 従来スコア（Phase 1 の計算式のまま）
  fundamental: FundamentalResult;
  marketProb: number;
  modelProb: number;
  placeProb: number;
  expectedValue: number;
  edge: number;
}

export function buildPredictions(
  race: Race,
  weights: Weights,
  featureWeights: FeatureWeights,
  params: ModelParams,
  pastPerformances: PastPerformance[],
): HorsePrediction[] {
  const fundamentals = race.horses.map((h) =>
    calcFundamental(race, h, pastPerformances, featureWeights),
  );
  const market = marketProbabilities(race.horses.map((h) => h.odds));
  const model = modelProbabilities(
    market,
    fundamentals.map((f) => f.score),
    params,
  );
  const place = placeProbabilities(model, placeCountForField(race.horses.length));
  return race.horses
    .map((horse, i) => ({
      horse,
      score: calcHorseScore(horse, weights),
      fundamental: fundamentals[i],
      marketProb: market[i],
      modelProb: model[i],
      placeProb: place[i],
      expectedValue: expectedValue(model[i], horse.odds),
      edge: model[i] - market[i],
    }))
    .sort((a, b) => b.modelProb - a.modelProb || a.horse.num - b.horse.num);
}
