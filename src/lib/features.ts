import type { FeatureWeights, Horse, PastPerformance, Race } from "../types";
import { clampScore } from "./scoring";

export type FeatureKey = keyof FeatureWeights;

export interface FeatureElement {
  key: FeatureKey;
  label: string;
  score: number; // 0-100。欠損時は中立値50
  weight: number;
  hasData: boolean;
  detail: string;
}

export interface FundamentalResult {
  score: number;
  dataCompleteness: number; // 0-1（手入力代替を除く要素の充足率）
  elements: FeatureElement[];
  pastCount: number;
}

const NEUTRAL = 50;

function runScore(p: PastPerformance): number {
  const denom = Math.max(1, p.fieldSize - 1);
  let score = 100 * (1 - (p.finish - 1) / denom);
  if (p.marginSec !== undefined && Number.isFinite(p.marginSec)) {
    score -= Math.min(20, Math.max(0, p.marginSec) * 4);
  }
  return clampScore(score);
}

function weightedAverage(items: { score: number; weight: number }[]): number {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return NEUTRAL;
  return clampScore(items.reduce((s, i) => s + i.score * i.weight, 0) / total);
}

function daysBetween(a: string, b: string): number | null {
  const da = Date.parse(a);
  const db = Date.parse(b);
  if (!Number.isFinite(da) || !Number.isFinite(db)) return null;
  return Math.round((db - da) / 86400000);
}

/**
 * オッズを含まない基礎スコアを計算する。
 * 未来データ混入を防ぐため、レース日より前の過去走だけを使う。
 */
export function calcFundamental(
  race: Race,
  horse: Horse,
  allPast: PastPerformance[],
  featureWeights: FeatureWeights,
): FundamentalResult {
  const before = allPast.filter((p) => p.date < race.date);
  const own = before
    .filter((p) => p.horseName === horse.name)
    .sort((a, b) => b.date.localeCompare(a.date));
  const elements: FeatureElement[] = [];

  // 近走成績: 直近5走、新しい走ほど重い
  const recent = own.slice(0, 5);
  elements.push({
    key: "recentForm",
    label: "近走成績",
    score:
      recent.length > 0
        ? weightedAverage(recent.map((p, i) => ({ score: runScore(p), weight: 5 - i })))
        : clampScore(horse.recentForm),
    weight: featureWeights.recentForm,
    hasData: recent.length > 0,
    detail:
      recent.length > 0
        ? `直近${recent.length}走から計算`
        : "過去走データなし（手入力の近走評価を使用）",
  });

  // 距離適性: 距離差で減衰させて加重
  elements.push({
    key: "distanceFit",
    label: "距離適性",
    score:
      own.length > 0
        ? weightedAverage(
            own.map((p) => ({
              score: runScore(p),
              weight: Math.exp(-Math.abs(p.distance - race.distance) / 400),
            })),
          )
        : clampScore(horse.distanceFit),
    weight: featureWeights.distanceFit,
    hasData: own.length > 0,
    detail:
      own.length > 0
        ? `${race.distance}m付近の成績を重視（${own.length}走）`
        : "過去走データなし（手入力の距離適性を使用）",
  });

  // コース・馬場適性: 同競馬場・同馬場を重視し、一致が少ないほど中立へ寄せる
  const courseItems = own.map((p) => ({
    score: runScore(p),
    weight: (p.course === race.course ? 2 : 0.3) * (p.surface === race.surface ? 1.5 : 0.4),
  }));
  const courseMatchCount = own.filter(
    (p) => p.course === race.course && p.surface === race.surface,
  ).length;
  elements.push({
    key: "courseFit",
    label: "コース・馬場適性",
    score: own.length > 0 ? weightedAverage(courseItems) : NEUTRAL,
    weight: featureWeights.courseFit,
    hasData: own.length > 0,
    detail:
      own.length > 0
        ? `${race.course}${race.surface}での出走 ${courseMatchCount}走`
        : "過去走データなし（中立値）",
  });

  // 休養
  const last = own[0];
  const restDays = last ? daysBetween(last.date, race.date) : null;
  let restScore = NEUTRAL;
  if (restDays !== null) {
    if (restDays < 7) restScore = 45;
    else if (restDays < 14) restScore = 65;
    else if (restDays <= 56) restScore = 85;
    else if (restDays <= 90) restScore = 70;
    else if (restDays <= 180) restScore = 55;
    else restScore = 40;
  }
  elements.push({
    key: "rest",
    label: "休養",
    score: restScore,
    weight: featureWeights.rest,
    hasData: restDays !== null,
    detail: restDays !== null ? `前走から${restDays}日` : "前走日不明（中立値）",
  });

  // 騎手評価: 蓄積データ内の勝率・複勝率を縮小推定（事前分布へ寄せる）
  const jockeyRuns = before.filter((p) => p.jockey && p.jockey === horse.jockey);
  let jockeyScore = clampScore(horse.jockeyScore);
  if (jockeyRuns.length > 0) {
    const priorN = 20;
    const wins = jockeyRuns.filter((p) => p.finish === 1).length;
    const places = jockeyRuns.filter((p) => p.finish <= 3).length;
    const winRate = (wins + 0.08 * priorN) / (jockeyRuns.length + priorN);
    const placeRate = (places + 0.25 * priorN) / (jockeyRuns.length + priorN);
    jockeyScore = clampScore(50 + (winRate - 0.08) * 300 + (placeRate - 0.25) * 80);
  }
  elements.push({
    key: "jockey",
    label: "騎手評価",
    score: jockeyScore,
    weight: featureWeights.jockey,
    hasData: jockeyRuns.length > 0,
    detail:
      jockeyRuns.length > 0
        ? `蓄積データ内 ${jockeyRuns.length}走（縮小推定）`
        : "騎手の過去走データなし（手入力の騎手評価を使用）",
  });

  // 斤量・馬体重変化
  const weightParts: number[] = [];
  const weightDetails: string[] = [];
  if (horse.bodyWeightDiff !== undefined && Number.isFinite(horse.bodyWeightDiff)) {
    weightParts.push(clampScore(70 - Math.min(30, Math.abs(horse.bodyWeightDiff) * 2)));
    weightDetails.push(`馬体重前走比 ${horse.bodyWeightDiff > 0 ? "+" : ""}${horse.bodyWeightDiff}kg`);
  }
  if (
    horse.weightCarried !== undefined &&
    last?.weightCarried !== undefined &&
    Number.isFinite(horse.weightCarried) &&
    Number.isFinite(last.weightCarried)
  ) {
    const diff = horse.weightCarried - last.weightCarried;
    weightParts.push(clampScore(60 - diff * 8));
    weightDetails.push(`斤量前走比 ${diff > 0 ? "+" : ""}${diff.toFixed(1)}kg`);
  }
  elements.push({
    key: "weightChange",
    label: "斤量・馬体重変化",
    score:
      weightParts.length > 0
        ? weightParts.reduce((s, v) => s + v, 0) / weightParts.length
        : NEUTRAL,
    weight: featureWeights.weightChange,
    hasData: weightParts.length > 0,
    detail: weightDetails.length > 0 ? weightDetails.join(" / ") : "変化データなし（中立値）",
  });

  // 手入力評価（代替）。コピペ直後の固定値も含むため、充足度には数えない
  const manualScore =
    (clampScore(horse.recentForm) + clampScore(horse.distanceFit) + clampScore(horse.jockeyScore)) /
    3;
  elements.push({
    key: "manual",
    label: "手入力評価（代替）",
    score: manualScore,
    weight: featureWeights.manual,
    hasData: false,
    detail: "近走・距離・騎手の手入力値の平均。充足度には含めない",
  });

  const totalWeight = elements.reduce((s, e) => s + e.weight, 0) || 1;
  const score =
    Math.round(
      (elements.reduce((s, e) => s + e.score * e.weight, 0) / totalWeight) * 10,
    ) / 10;
  const measurable = elements.filter((e) => e.key !== "manual");
  const measurableWeight = measurable.reduce((s, e) => s + e.weight, 0);
  const dataCompleteness =
    measurableWeight > 0
      ? measurable.filter((e) => e.hasData).reduce((s, e) => s + e.weight, 0) / measurableWeight
      : 0;

  return { score, dataCompleteness, elements, pastCount: own.length };
}
