import { describe, expect, it } from "vitest";
import { chiLimit, chiSquare, playMany } from "./fairnessHelpers";

// 2 段のクルーンの公平さ（考え方は fairness.test.ts の冒頭を参照）。
// どちらの段でも皿の向きを独立な一様乱数で引くので、葉（穴の組み合わせ）はどれも同じ確率になる。
// 有意水準 0.1%。12 択 × 300 回では、1 つの選択肢だけが約 2.6 倍当たりやすい偏りを 90% の確率で見つける。

describe("statistics (two dishes)", () => {
  it("is uniform for 12 options, mixed power", () => {
    const { wins, balls, discarded } = playMany({ options: 12, runs: 300, power: "mixed", seed: 81 });
    expect(chiSquare(wins)).toBeLessThan(chiLimit(11));
    // 4×6 = 24 葉で余りがないので、もう一球は起きない
    expect(balls).toBe(300);
    expect(discarded).toBeLessThanOrEqual(6);
  }, 60_000);
});
