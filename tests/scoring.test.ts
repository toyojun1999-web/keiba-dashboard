import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS } from "../src/data/defaultRaces";
import { calcHorseScore, getMark, oddsScore, rankHorses } from "../src/lib/scoring";
import type { Horse } from "../src/types";

const horse = (partial: Partial<Horse>): Horse => ({
  id: "h1",
  num: 1,
  name: "テスト馬",
  jockey: "騎手A",
  odds: 3.2,
  recentForm: 92,
  distanceFit: 90,
  jockeyScore: 88,
  ...partial,
});

describe("oddsScore", () => {
  it("decreases as odds rise", () => {
    expect(oddsScore(2)).toBeGreaterThan(oddsScore(10));
    expect(oddsScore(10)).toBeGreaterThan(oddsScore(100));
  });

  it("clamps to the 0-100 range", () => {
    expect(oddsScore(1)).toBe(100);
    expect(oddsScore(100000)).toBe(0);
  });
});

describe("calcHorseScore", () => {
  it("matches the legacy weighted formula", () => {
    // oddsScore(3.2) = 100 - log10(3.2)*55 ≒ 72.2
    // (72.2*25 + 92*35 + 90*25 + 88*15) / 100 ≒ 86.0
    expect(calcHorseScore(horse({}), DEFAULT_WEIGHTS)).toBeCloseTo(86.0, 1);
  });

  it("handles all-zero weights without dividing by zero", () => {
    const score = calcHorseScore(horse({}), {
      odds: 0,
      recentForm: 0,
      distanceFit: 0,
      jockeyScore: 0,
    });
    expect(Number.isFinite(score)).toBe(true);
  });
});

describe("rankHorses", () => {
  it("sorts by score descending", () => {
    const ranked = rankHorses(
      [
        horse({ id: "low", num: 2, odds: 20, recentForm: 50, distanceFit: 50, jockeyScore: 50 }),
        horse({ id: "high", num: 1 }),
      ],
      DEFAULT_WEIGHTS,
    );
    expect(ranked[0].id).toBe("high");
  });
});

describe("getMark", () => {
  it("assigns ◎○▲△ to the top four", () => {
    expect([0, 1, 2, 3, 4].map((i) => getMark(i).label)).toEqual(["◎", "○", "▲", "△", "-"]);
  });
});
