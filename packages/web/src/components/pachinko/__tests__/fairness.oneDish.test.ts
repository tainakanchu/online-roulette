import { describe, expect, it } from "vitest";
import { chiLimit, chiSquare, playMany } from "./fairnessHelpers";

// 1 段のクルーンを本番と同じ関数で通しで遊び、当たった選択肢が一様かを見る（考え方は fairness.test.ts の冒頭を参照）。
// 有意水準 0.1% のカイ二乗検定。乱数は固定なので、合否が実行のたびに変わることはない。
// 各 300 回で 90% の確率で見つけられるのは、1 つの選択肢だけが約 2 倍（4・5 択）〜 2.3 倍（8 択）当たりやすい偏り。
// もっと小さな偏りは、対称性の検証（fairness.test.ts）が受け持つ。

describe("statistics (one dish)", () => {
  it.each([
    { options: 5, power: 0, quick: true, seed: 51 },
    { options: 4, power: 1, quick: false, seed: 52 },
    { options: 8, power: "mixed" as const, quick: true, seed: 53 },
  ])(
    "is uniform for $options options, power $power, quick $quick",
    ({ options, power, quick, seed }) => {
      const { wins, discarded, balls } = playMany({ options, runs: 300, power, quick, seed });
      expect(chiSquare(wins)).toBeLessThan(chiLimit(options - 1));
      expect(discarded / (balls + discarded)).toBeLessThan(0.02);
    },
    60_000
  );
});
