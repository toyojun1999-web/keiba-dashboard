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

export interface BackupFile {
  version: 1;
  exportedAt: string;
  races: Race[];
  weights: Weights;
}

export type Page = "dashboard" | "detail" | "import" | "settings";
