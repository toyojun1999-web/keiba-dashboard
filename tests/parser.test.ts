import { describe, expect, it } from "vitest";
import { parseShutubaText, toHalfWidth } from "../src/lib/parser";
import type { RaceMeta } from "../src/types";

const meta: RaceMeta = {
  date: "2026-12-27",
  postTime: "15:45",
  course: "中山",
  raceNo: "11R",
  name: "テストレース",
  distance: 2000,
  surface: "芝",
};

describe("toHalfWidth", () => {
  it("converts full-width alphanumeric characters", () => {
    expect(toHalfWidth("１１Ｒ ２５００ｍ")).toBe("11R 2500m");
  });
});

describe("parseShutubaText", () => {
  it("parses the multi-line shutuba format", () => {
    const race = parseShutubaText(
      [
        "中山 11R 芝2500m 15:45発走",
        "サンプルスター",
        "牡5",
        "サンプルスターのデータベース",
        "騎手A 57.0\t3.2",
        "2人気",
        "キタノウインド",
        "牝4",
        "キタノウインドのデータベース",
        "騎手B 55.0\t5.4",
        "3人気",
      ].join("\n"),
      meta,
    );

    expect(race.raceNo).toBe("11R");
    expect(race.surface).toBe("芝");
    expect(race.distance).toBe(2500);
    expect(race.postTime).toBe("15:45");
    expect(race.horses).toHaveLength(2);
    expect(race.horses[0]).toMatchObject({
      num: 1,
      name: "サンプルスター",
      jockey: "騎手A",
      odds: 3.2,
    });
    expect(race.horses[1]).toMatchObject({
      num: 2,
      name: "キタノウインド",
      jockey: "騎手B",
      odds: 5.4,
    });
  });

  it("detects dirt races from the header", () => {
    const race = parseShutubaText("東京 10R ダート1400m 15:05発走", meta);
    expect(race.surface).toBe("ダ");
    expect(race.distance).toBe(1400);
    expect(race.raceNo).toBe("10R");
  });

  it("returns no horses for empty input", () => {
    expect(parseShutubaText("", meta).horses).toEqual([]);
  });

  it("gives parsed horses unique ids", () => {
    const race = parseShutubaText(
      ["馬A", "牡4", "騎手A 57.0\t2.0", "1人気", "馬B", "牝4", "騎手B 55.0\t4.0", "2人気"].join(
        "\n",
      ),
      meta,
    );
    const ids = new Set(race.horses.map((h) => h.id));
    expect(ids.size).toBe(race.horses.length);
  });
});
