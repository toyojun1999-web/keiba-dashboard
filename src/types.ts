export type Surface = "芝" | "ダ";

export interface Horse {
  id: string;
  num: number;
  name: string;
  jockey: string;
  odds: number;
  recentForm: number;
  distanceFit: number;
  jockeyScore: number;
  sexAge?: string;
  weightCarried?: number;
  trainer?: string;
  draw?: number;
  bodyWeight?: number;
  bodyWeightDiff?: number;
}

export interface Race {
  id: string;
  date: string;
  postTime: string;
  course: string;
  raceNo: string;
  name: string;
  distance: number;
  surface: Surface;
  horses: Horse[];
}

export interface Weights {
  odds: number;
  recentForm: number;
  distanceFit: number;
  jockeyScore: number;
}

export interface RaceMeta {
  date: string;
  postTime: string;
  course: string;
  raceNo: string;
  name: string;
  distance: number;
  surface: Surface;
}

export interface PastPerformance {
  id: string;
  horseName: string;
  date: string;
  course: string;
  raceNo?: string;
  surface: Surface;
  distance: number;
  going?: string;
  finish: number;
  fieldSize: number;
  marginSec?: number;
  timeSec?: number;
  jockey?: string;
  weightCarried?: number;
  odds?: number;
  popularity?: number;
}

export interface RaceResult {
  raceId: string;
  finishOrder: string[];
  payouts?: {
    win?: Record<string, number>;
    place?: Record<string, number>;
  };
  recordedAt: string;
}

export interface ModelParams {
  a: number;
  b: number;
}

export interface FeatureWeights {
  recentForm: number;
  distanceFit: number;
  courseFit: number;
  rest: number;
  jockey: number;
  weightChange: number;
  manual: number;
}

export interface SnapshotEntry {
  horseId: string;
  num: number;
  name: string;
  odds: number;
  score: number;
  fundamentalScore: number;
  marketProb: number;
  modelProb: number;
  placeProb: number;
  expectedValue: number;
  dataCompleteness: number;
}

export interface PredictionSnapshot {
  id: string;
  raceId: string;
  raceName?: string;
  raceDate?: string;
  createdAt: string;
  modelVersion: string;
  params: ModelParams;
  weights: Weights;
  featureWeights?: FeatureWeights;
  entries: SnapshotEntry[];
}

export interface BackupFile {
  version: 1 | 2;
  exportedAt: string;
  races: Race[];
  weights: Weights;
  pastPerformances?: PastPerformance[];
  results?: RaceResult[];
  snapshots?: PredictionSnapshot[];
  featureWeights?: FeatureWeights;
  modelParams?: ModelParams;
  bankroll?: number;
}

export type Page = "dashboard" | "detail" | "import" | "verification" | "settings";
