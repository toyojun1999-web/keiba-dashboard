import type { FeatureWeights, ModelParams, Race, Weights } from "../types";

export const DEFAULT_WEIGHTS: Weights = {
  odds: 25,
  recentForm: 35,
  distanceFit: 25,
  jockeyScore: 15,
};

// 初期サンプルデータ（個人利用・テスト用）。実在レースのデータではない。
export const DEFAULT_RACES: Race[] = [
  {
    id: "r1",
    date: "2026-12-27",
    postTime: "15:45",
    course: "中山",
    raceNo: "11R",
    name: "グランプリ特別（サンプル）",
    distance: 2500,
    surface: "芝",
    horses: [
      { id: "h1", num: 1, name: "サンプルスター", jockey: "騎手A", odds: 3.2, recentForm: 92, distanceFit: 90, jockeyScore: 88 },
      { id: "h2", num: 2, name: "キタノウインド", jockey: "騎手B", odds: 5.4, recentForm: 86, distanceFit: 85, jockeyScore: 84 },
      { id: "h3", num: 3, name: "ミナミエクスプレス", jockey: "騎手C", odds: 7.8, recentForm: 80, distanceFit: 88, jockeyScore: 79 },
      { id: "h4", num: 4, name: "トウキョウフラッシュ", jockey: "騎手D", odds: 12.5, recentForm: 75, distanceFit: 72, jockeyScore: 81 },
      { id: "h5", num: 5, name: "シルバーアロー", jockey: "騎手E", odds: 18.0, recentForm: 70, distanceFit: 78, jockeyScore: 72 },
      { id: "h6", num: 6, name: "ゴールドサンライズ", jockey: "騎手F", odds: 2.8, recentForm: 89, distanceFit: 82, jockeyScore: 90 },
    ],
  },
  {
    id: "r2",
    date: "2026-12-27",
    postTime: "15:30",
    course: "阪神",
    raceNo: "11R",
    name: "ウインターカップ（サンプル）",
    distance: 1600,
    surface: "芝",
    horses: [
      { id: "h7", num: 1, name: "ハルノカゼ", jockey: "騎手G", odds: 4.1, recentForm: 88, distanceFit: 91, jockeyScore: 85 },
      { id: "h8", num: 2, name: "スピードキング", jockey: "騎手H", odds: 2.9, recentForm: 90, distanceFit: 84, jockeyScore: 88 },
      { id: "h9", num: 3, name: "ライトニング", jockey: "騎手I", odds: 9.6, recentForm: 78, distanceFit: 82, jockeyScore: 76 },
      { id: "h10", num: 4, name: "オーシャンブルー", jockey: "騎手J", odds: 14.2, recentForm: 72, distanceFit: 75, jockeyScore: 74 },
    ],
  },
  {
    id: "r3",
    date: "2026-12-28",
    postTime: "15:05",
    course: "東京",
    raceNo: "10R",
    name: "ダートチャレンジ（サンプル）",
    distance: 1400,
    surface: "ダ",
    horses: [
      { id: "h11", num: 1, name: "パワーブルドーザー", jockey: "騎手K", odds: 3.5, recentForm: 87, distanceFit: 89, jockeyScore: 83 },
      { id: "h12", num: 2, name: "サンドストーム", jockey: "騎手L", odds: 6.2, recentForm: 83, distanceFit: 86, jockeyScore: 80 },
      { id: "h13", num: 3, name: "ブラックホース", jockey: "騎手M", odds: 10.8, recentForm: 76, distanceFit: 80, jockeyScore: 75 },
    ],
  },
];


export const DEFAULT_FEATURE_WEIGHTS: FeatureWeights = {
  recentForm: 30,
  distanceFit: 20,
  courseFit: 15,
  rest: 10,
  jockey: 15,
  weightChange: 5,
  manual: 5,
};

export const DEFAULT_MODEL_PARAMS: ModelParams = { a: 1.0, b: 0.3 };
export const DEFAULT_BANKROLL = 10000;
export const MODEL_VERSION = "phase2-v1";
