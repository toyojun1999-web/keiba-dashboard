import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEATURE_WEIGHTS,
  DEFAULT_RACES,
  DEFAULT_WEIGHTS,
} from "../src/data/defaultRaces";
import { mergePastPerformances, parsePastPerformanceCsv } from "../src/lib/csv";
import { calcFundamental } from "../src/lib/features";
import { parseShutubaText } from "../src/lib/parser";
import { buildPredictions } from "../src/lib/prediction";
import {
  expectedValue,
  kellyAmount,
  kellyFraction,
  marketProbabilities,
  modelProbabilities,
  placeCountForField,
  placeProbabilities,
} from "../src/lib/probability";
import { KeibaDatabase, addSnapshot, deleteSnapshot, loadState } from "../src/lib/storage";
import { createBackup, parseImportData } from "../src/lib/validation";
import {
  calibrationBins,
  collectVerifiedRaces,
  estimateParams,
  logLoss,
  topPickStats,
  walkForward,
  type VerifiedRace,
} from "../src/lib/verification";
import type {
  PastPerformance,
  PredictionSnapshot,
  Race,
  RaceMeta,
  RaceResult,
} from "../src/types";

const meta: RaceMeta = {
  date: "2026-12-27",
  postTime: "15:45",
  course: "中山",
  raceNo: "11R",
  name: "テストレース",
  distance: 2000,
  surface: "芝",
};

describe("probability", () => {
  it("market probabilities sum to 1 and remove overround", () => {
    const probs = marketProbabilities([2.0, 4.0, 4.0]);
    expect(probs.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 10);
    expect(probs[0]).toBeCloseTo(0.5, 10);
  });

  it("model probabilities sum to 1", () => {
    const market = marketProbabilities([2.8, 3.2, 5.4, 12.5, 18.0]);
    const model = modelProbabilities(market, [90, 85, 70, 60, 50], { a: 1.0, b: 0.3 });
    expect(model.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 10);
  });

  it("a=1,b=0 reproduces market probabilities exactly", () => {
    const market = marketProbabilities([2.8, 3.2, 5.4, 12.5]);
    const model = modelProbabilities(market, [90, 10, 50, 50], { a: 1, b: 0 });
    model.forEach((p, i) => expect(p).toBeCloseTo(market[i], 12));
  });

  it("higher fundamental score raises model probability when b>0", () => {
    const market = marketProbabilities([4.0, 4.0]);
    const model = modelProbabilities(market, [90, 50], { a: 1, b: 0.3 });
    expect(model[0]).toBeGreaterThan(model[1]);
  });

  it("place probabilities are monotonic in win probability and bounded", () => {
    const win = [0.4, 0.3, 0.15, 0.1, 0.05];
    const place = placeProbabilities(win, 3);
    for (let i = 1; i < place.length; i++) {
      expect(place[i - 1]).toBeGreaterThan(place[i]);
    }
    place.forEach((p) => {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    });
    // 3着以内に入る馬は3頭なので合計は3
    expect(place.reduce((s, v) => s + v, 0)).toBeCloseTo(3, 6);
  });

  it("place count depends on field size", () => {
    expect(placeCountForField(18)).toBe(3);
    expect(placeCountForField(7)).toBe(2);
    expect(placeCountForField(4)).toBe(1);
  });

  it("expected value and kelly are capped", () => {
    expect(expectedValue(0.5, 3.0)).toBeCloseTo(0.5, 10);
    expect(kellyFraction(0.5, 3.0)).toBe(0.02); // 上限2%
    expect(kellyFraction(0.1, 3.0)).toBe(0);
    expect(kellyAmount(0.5, 3.0, 10000)).toBe(200);
    expect(kellyAmount(0.5, 3.0, 0)).toBe(0);
  });
});

function past(partial: Partial<PastPerformance>): PastPerformance {
  return {
    id: `pp-${Math.random()}`,
    horseName: "テスト馬",
    date: "2026-11-01",
    course: "東京",
    surface: "芝",
    distance: 2000,
    finish: 1,
    fieldSize: 16,
    ...partial,
  };
}

describe("features", () => {
  const race: Race = {
    id: "r",
    date: "2026-12-27",
    postTime: "15:45",
    course: "中山",
    raceNo: "11R",
    name: "テスト",
    distance: 2000,
    surface: "芝",
    horses: [
      {
        id: "h1",
        num: 1,
        name: "テスト馬",
        jockey: "騎手A",
        odds: 3.0,
        recentForm: 80,
        distanceFit: 80,
        jockeyScore: 80,
      },
    ],
  };

  it("missing past data falls back to manual scores with zero completeness", () => {
    const result = calcFundamental(race, race.horses[0], [], DEFAULT_FEATURE_WEIGHTS);
    expect(result.dataCompleteness).toBe(0);
    const recent = result.elements.find((e) => e.key === "recentForm")!;
    expect(recent.score).toBe(80); // 手入力の近走評価
    expect(recent.hasData).toBe(false);
  });

  it("winning past performances raise the fundamental score", () => {
    const records = [
      past({ date: "2026-12-01", finish: 1 }),
      past({ date: "2026-11-01", finish: 2 }),
      past({ date: "2026-10-01", finish: 1 }),
    ];
    const result = calcFundamental(race, race.horses[0], records, DEFAULT_FEATURE_WEIGHTS);
    expect(result.score).toBeGreaterThan(70);
    expect(result.dataCompleteness).toBeGreaterThan(0.7);
    expect(result.pastCount).toBe(3);
  });

  it("ignores performances on or after the race date (no leakage)", () => {
    const records = [past({ date: "2026-12-27", finish: 1 }), past({ date: "2027-01-05" })];
    const result = calcFundamental(race, race.horses[0], records, DEFAULT_FEATURE_WEIGHTS);
    expect(result.pastCount).toBe(0);
    expect(result.dataCompleteness).toBe(0);
  });
});

describe("csv import", () => {
  it("parses Japanese headers and reports bad rows", () => {
    const text = [
      "馬名,日付,競馬場,R,馬場,距離,着順,頭数,騎手",
      "テスト馬,2026-11-29,東京,11R,芝,2400,2,16,騎手A",
      "悪い馬,2026/13/40,東京,11R,芝,2400,2,16,騎手B",
      "着順超過,2026-11-29,東京,11R,ダート,1600,20,16,騎手C",
    ].join("\n");
    const result = parsePastPerformanceCsv(text);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({ horseName: "テスト馬", finish: 2, surface: "芝" });
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain("3行目");
  });

  it("parses English headers and quoted cells", () => {
    const text = [
      "horseName,date,course,surface,distance,finish,fieldSize",
      '"テスト,馬",2026/11/29,Tokyo,turf,2400,1,16',
    ].join("\n");
    const result = parsePastPerformanceCsv(text);
    expect(result.errors).toEqual([]);
    expect(result.records[0].horseName).toBe("テスト,馬");
    expect(result.records[0].date).toBe("2026-11-29");
  });

  it("rejects missing required columns", () => {
    const result = parsePastPerformanceCsv("馬名,日付\nテスト馬,2026-11-29");
    expect(result.records).toEqual([]);
    expect(result.errors[0]).toContain("必須列");
  });

  it("merges without duplicates", () => {
    const { records } = parsePastPerformanceCsv(
      "馬名,日付,競馬場,馬場,距離,着順,頭数\nテスト馬,2026-11-29,東京,芝,2400,2,16",
    );
    const first = mergePastPerformances([], records);
    const second = mergePastPerformances(first.merged, records);
    expect(first.added).toBe(1);
    expect(second.added).toBe(0);
    expect(second.merged).toHaveLength(1);
  });
});

describe("parser phase2 fields", () => {
  it("captures sexAge and weightCarried", () => {
    const race = parseShutubaText(
      ["サンプルスター", "牡5", "サンプルスターのデータベース", "騎手A 57.0\t3.2", "2人気"].join("\n"),
      meta,
    );
    expect(race.horses[0].sexAge).toBe("牡5");
    expect(race.horses[0].weightCarried).toBe(57.0);
  });
});

function makeSnapshot(
  raceId: string,
  winnerIdx: number,
  createdAt = "2026-12-27T06:00:00.000Z",
): { snapshot: PredictionSnapshot; result: RaceResult } {
  const entries = [0.5, 0.3, 0.2].map((p, i) => ({
    horseId: `${raceId}-h${i}`,
    num: i + 1,
    name: `馬${i}`,
    odds: [2.0, 3.3, 5.0][i],
    score: 80 - i * 5,
    fundamentalScore: 90 - i * 20,
    marketProb: p,
    modelProb: p,
    placeProb: Math.min(1, p * 2),
    expectedValue: p * [2.0, 3.3, 5.0][i] - 1,
    dataCompleteness: 0.8,
  }));
  return {
    snapshot: {
      id: `snap-${raceId}`,
      raceId,
      raceDate: "2026-12-27",
      createdAt,
      modelVersion: "phase2-v1",
      params: { a: 1, b: 0.3 },
      weights: { ...DEFAULT_WEIGHTS },
      entries,
    },
    result: {
      raceId,
      finishOrder: [`${raceId}-h${winnerIdx}`],
      payouts: { win: { [`${raceId}-h${winnerIdx}`]: [200, 330, 500][winnerIdx] } },
      recordedAt: "2026-12-27T07:00:00.000Z",
    },
  };
}

describe("verification", () => {
  it("collects only races with both snapshot and result, latest snapshot wins", () => {
    const a = makeSnapshot("r1", 0);
    const older = { ...a.snapshot, id: "snap-old", createdAt: "2026-12-27T05:00:00.000Z" };
    const noResult = makeSnapshot("r2", 1);
    const verified = collectVerifiedRaces(
      [older, a.snapshot, noResult.snapshot],
      [a.result],
    );
    expect(verified).toHaveLength(1);
    expect(verified[0].snapshot.id).toBe("snap-r1");
  });

  it("computes log loss and top pick stats", () => {
    const races: VerifiedRace[] = [0, 0, 1, 2].map((winner, i) => {
      const { snapshot, result } = makeSnapshot(`r${i}`, winner);
      return collectVerifiedRaces([snapshot], [result])[0];
    });
    const loss = logLoss(races, (e) => e.modelProb)!;
    const expected =
      (-Math.log(0.5) * 2 - Math.log(0.3) - Math.log(0.2)) / 4;
    expect(loss).toBeCloseTo(expected, 10);
    const top = topPickStats(races);
    expect(top.bets).toBe(4);
    expect(top.hits).toBe(2);
    expect(top.roi).toBeCloseTo(1.0, 10); // 200円×2 / 400円
  });

  it("calibration bins count entries", () => {
    const { snapshot, result } = makeSnapshot("r1", 0);
    const verified = collectVerifiedRaces([snapshot], [result]);
    const bins = calibrationBins(verified);
    const total = bins.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(3);
    const topBin = bins.find((b) => b.label === "50%以上")!;
    expect(topBin.actualRate).toBe(1);
  });

  it("estimates params by grid search and walk-forward splits in time order", () => {
    const races: VerifiedRace[] = Array.from({ length: 20 }, (_, i) => {
      const { snapshot, result } = makeSnapshot(`r${i}`, i % 3 === 2 ? 1 : 0);
      return collectVerifiedRaces([snapshot], [result])[0];
    });
    const estimate = estimateParams(races)!;
    expect(estimate.sampleSize).toBe(20);
    expect(estimate.params.a).toBeGreaterThanOrEqual(0.6);
    expect(estimate.params.b).toBeGreaterThanOrEqual(0);
    const wf = walkForward(races)!;
    expect(wf.trainSize).toBe(10);
    expect(wf.testSize).toBe(10);
    expect(wf.testLogLossMarket).not.toBeNull();
  });
});

describe("prediction integration", () => {
  it("builds predictions sorted by model probability summing to 1", () => {
    const race = structuredClone(DEFAULT_RACES[0]);
    const predictions = buildPredictions(
      race,
      DEFAULT_WEIGHTS,
      DEFAULT_FEATURE_WEIGHTS,
      { a: 1, b: 0.3 },
      [],
    );
    const total = predictions.reduce((s, p) => s + p.modelProb, 0);
    expect(total).toBeCloseTo(1, 10);
    for (let i = 1; i < predictions.length; i++) {
      expect(predictions[i - 1].modelProb).toBeGreaterThanOrEqual(predictions[i].modelProb);
    }
  });
});

describe("storage and backup phase2", () => {
  it("stores snapshots in Dexie v2 and deletes them", async () => {
    const database = new KeibaDatabase(`keiba-phase2-${Date.now()}`);
    try {
      const { snapshot } = makeSnapshot("r1", 0);
      await addSnapshot(snapshot, database);
      const state = await loadState(database);
      expect(state.snapshots).toHaveLength(1);
      expect(state.snapshots[0].entries[0].odds).toBe(2.0);
      await deleteSnapshot(snapshot.id, database);
      const after = await loadState(database);
      expect(after.snapshots).toHaveLength(0);
    } finally {
      database.close();
      await database.delete();
    }
  });

  it("backup v2 round-trips phase2 data and old backup still imports", () => {
    const { snapshot, result } = makeSnapshot("r1", 0);
    const backup = createBackup(structuredClone(DEFAULT_RACES), DEFAULT_WEIGHTS, {
      pastPerformances: [past({})],
      results: [result],
      snapshots: [snapshot],
      featureWeights: DEFAULT_FEATURE_WEIGHTS,
      modelParams: { a: 1.1, b: 0.4 },
      bankroll: 30000,
    });
    expect(backup.version).toBe(2);
    const imported = parseImportData(backup)!;
    expect(imported.snapshots).toHaveLength(1);
    expect(imported.results).toHaveLength(1);
    expect(imported.pastPerformances).toHaveLength(1);
    expect(imported.modelParams).toEqual({ a: 1.1, b: 0.4 });
    expect(imported.bankroll).toBe(30000);

    const oldBackup = {
      version: 1,
      exportedAt: "2026-12-30T00:00:00.000Z",
      races: structuredClone(DEFAULT_RACES),
      weights: DEFAULT_WEIGHTS,
    };
    const oldImported = parseImportData(oldBackup)!;
    expect(oldImported.races).toHaveLength(DEFAULT_RACES.length);
    expect(oldImported.snapshots).toBeNull();
  });
});

describe("race entry csv import", () => {
  const sample = [
    "race_id,date,postTime,course,raceNo,raceName,distance,surface,id,num,name,jockey,odds,recentForm,distanceFit,jockeyScore",
    "r_20261228_nakayama_10r,2026-12-28,14:50,中山,10R,未設定（中山ダ1800m）,1800,ダ,h14,14,ミスターキャンベラ,横山武,1.8,94,96,90",
    "r_20261228_nakayama_10r,2026-12-28,14:50,中山,10R,未設定（中山ダ1800m）,1800,ダ,h18,18,ロングウェイホーム,モレイ,6.8,76,78,94",
    "r_20261228_nakayama_10r,2026-12-28,14:50,中山,10R,未設定（中山ダ1800m）,1800,ダ,h2,2,ヴァナルガンド,菊沢,209.3,66,80,58",
  ].join("\n");

  it("detects race entry csv separately from past performance csv", async () => {
    const { detectCsvKind } = await import("../src/lib/csv");
    expect(detectCsvKind(sample)).toBe("race");
    expect(
      detectCsvKind("馬名,日付,競馬場,馬場,距離,着順,頭数\nテスト馬,2026-11-29,東京,芝,2400,2,16"),
    ).toBe("past");
  });

  it("parses race_id format into a race with manual scores", async () => {
    const { parseRaceEntryCsv } = await import("../src/lib/csv");
    const { races, errors } = parseRaceEntryCsv(sample);
    expect(errors).toEqual([]);
    expect(races).toHaveLength(1);
    expect(races[0].id).toBe("r_20261228_nakayama_10r");
    expect(races[0].course).toBe("中山");
    expect(races[0].raceNo).toBe("10R");
    expect(races[0].surface).toBe("ダ");
    expect(races[0].distance).toBe(1800);
    expect(races[0].horses).toHaveLength(3);
    // 馬番順に並ぶ
    expect(races[0].horses.map((h) => h.num)).toEqual([2, 14, 18]);
    const fav = races[0].horses.find((h) => h.num === 14)!;
    expect(fav.recentForm).toBe(94);
    expect(fav.distanceFit).toBe(96);
    expect(fav.jockeyScore).toBe(90);
  });

  it("manual scores drive fundamental score and predictions without past data", async () => {
    const { parseRaceEntryCsv } = await import("../src/lib/csv");
    const { races } = parseRaceEntryCsv(sample);
    const preds = buildPredictions(
      races[0],
      DEFAULT_WEIGHTS,
      DEFAULT_FEATURE_WEIGHTS,
      { a: 1.0, b: 0.3 },
      [],
    );
    expect(preds[0].horse.name).toBe("ミスターキャンベラ");
    expect(preds.reduce((s, p) => s + p.modelProb, 0)).toBeCloseTo(1, 10);
    const fav = preds.find((p) => p.horse.num === 14)!;
    const longshot = preds.find((p) => p.horse.num === 2)!;
    expect(fav.fundamental.score).toBeGreaterThan(longshot.fundamental.score);
    expect(fav.fundamental.dataCompleteness).toBe(0);
    const recent = fav.fundamental.elements.find((e) => e.key === "recentForm")!;
    expect(recent.score).toBe(94);
    expect(recent.hasData).toBe(false);
  });

  it("defaults missing scores to 80 and reports bad rows", async () => {
    const { parseRaceEntryCsv } = await import("../src/lib/csv");
    const text = [
      "race_id,date,course,raceNo,distance,surface,num,name,jockey,odds",
      "r1,2026-12-28,中山,10R,1800,ダ,1,テスト馬,騎手A,3.5",
      "r1,2026-12-28,中山,10R,1800,ダ,2,,騎手B,0.5",
    ].join("\n");
    const { races, errors } = parseRaceEntryCsv(text);
    expect(races[0].horses).toHaveLength(1);
    expect(races[0].horses[0].recentForm).toBe(80);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("3行目");
  });
});

describe("horse database paste format", () => {
  const sample = `馬名
最終
オッズ
本紙
田沼
騎手
斤量
前走
2走前
イノキのデータベース
ミスターメロディ
イノキ
コイクレナイ
(タイキシャトル)
美浦・岩戸
小菅誠
築紫洋
自
中3週
---.- (**人気)
牡5 栗
丸山
1-0-1-4
未定
12/06  中京 12R
2勝
鳴海特別
ハンデ
5
16頭
4番
15人気
ダ1400
左
重
1:23.4
丸山元気
54.0
504kg
(+6)
前
35.6
- - 12 14
後
36.1
H
マーゴットサンズ
(0.7)
後方詰め
10/11  東京 12R
2勝クラス
定量
9
16頭
11番
13人気
ダ1300
左
良
1:18.4
菊沢一樹
58.0
498kg
(-6)
前
36.6
- - 8 10
後
35.9
H
オカメノコイ
(0.6)
流れ込む
全場ダ	1	0	1	12
中山ダ1200m	1	0	0	2
エチャケナのデータベース
ドレフォン
エチャケナ
エフティマイア
(フジキセキ)
美浦・金成
吉野英子
ハクレイファーム
自
中12週
---.- (**人気)
牝6 鹿
○○
-
未定
3ヵ月休養
鉄砲 [0.0.0.3]
10/03  東京 12R
2勝クラス
定量
16
16頭
2番
13人気
ダ1400
左
良
1:26.5
伊藤工真
56.0
470kg
(+8)
前
35.8
- - 5 5
後
39.0
H
マジッククッキー
(4.1)
時計ＯＶ
01/11  中山 12R
2勝クラス
定量
5
16頭
6番
11人気
ダ1200
右
良
1:12.0
伊藤工真
56.0
452kg
(-2)
前
34.5
-
出
 - 10 11
後
37.5
H
スプランドゥール
(1.1)
直線差詰
11/16  東京 7R
2勝クラス
定量
8
16頭
1番
10人気
ダ1400
左
良
1:25.3
北村宏司
56.0
454kg
(+2)
前
36.5
- - 8 7
後
36.6
M
メイショウハチロー
(1.1)
中位流込
全場ダ	2	1	1	10
中山ダ1200m	0	0	0	2
重不ダ	1	0	0`;

  const meta2027: RaceMeta = {
    date: "2027-01-04",
    postTime: "15:45",
    course: "中山",
    raceNo: "11R",
    name: "テストレース",
    distance: 2000,
    surface: "芝",
  };

  it("detects and parses horses with past performances", async () => {
    const { isHorseDatabaseText, parseHorseDatabaseText } = await import(
      "../src/lib/horseDatabase"
    );
    expect(isHorseDatabaseText(sample)).toBe(true);
    const result = parseHorseDatabaseText(sample, meta2027)!;
    expect(result.race.horses).toHaveLength(2);
    // 集計行から今回の条件を推定
    expect(result.race.course).toBe("中山");
    expect(result.race.surface).toBe("ダ");
    expect(result.race.distance).toBe(1200);

    const inoki = result.race.horses[0];
    expect(inoki.name).toBe("イノキ");
    expect(inoki.sexAge).toBe("牡5");
    expect(inoki.jockey).toBe("丸山");
    expect(inoki.trainer).toBe("岩戸");
    expect(inoki.odds).toBe(10.0); // 未定は仮置き
    const echakena = result.race.horses[1];
    expect(echakena.jockey).toBe("未定");

    const inokiPast = result.pastPerformances.filter((p) => p.horseName === "イノキ");
    expect(inokiPast).toHaveLength(2);
    expect(inokiPast[0]).toMatchObject({
      date: "2026-12-06",
      course: "中京",
      raceNo: "12R",
      surface: "ダ",
      distance: 1400,
      going: "重",
      finish: 5,
      fieldSize: 16,
      popularity: 15,
      jockey: "丸山元気",
      weightCarried: 54.0,
      marginSec: 0.7,
    });
    expect(inokiPast[0].timeSec).toBeCloseTo(83.4, 5);

    // 年の推定: 10/03 -> 01/11 -> 11/16 と遡る
    const echakenaPast = result.pastPerformances.filter((p) => p.horseName === "エチャケナ");
    expect(echakenaPast.map((p) => p.date)).toEqual([
      "2026-10-03",
      "2026-01-11",
      "2025-11-16",
    ]);
    expect(result.warnings.some((w) => w.includes("オッズ未定"))).toBe(true);
  });

  it("past performances drive fundamental score and completeness", async () => {
    const { parseHorseDatabaseText } = await import("../src/lib/horseDatabase");
    const result = parseHorseDatabaseText(sample, meta2027)!;
    const preds = buildPredictions(
      result.race,
      DEFAULT_WEIGHTS,
      DEFAULT_FEATURE_WEIGHTS,
      { a: 1.0, b: 0.3 },
      result.pastPerformances,
    );
    expect(preds.reduce((s, p) => s + p.modelProb, 0)).toBeCloseTo(1, 10);
    for (const p of preds) {
      expect(p.fundamental.pastCount).toBeGreaterThan(0);
      expect(p.fundamental.dataCompleteness).toBeGreaterThan(0.5);
    }
  });

  it("returns null for non-database text", async () => {
    const { parseHorseDatabaseText } = await import("../src/lib/horseDatabase");
    expect(parseHorseDatabaseText("ただのテキスト", meta2027)).toBeNull();
  });
});
