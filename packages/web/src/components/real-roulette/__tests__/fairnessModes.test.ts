// 公平性の統計のうち、通常モードと最小のポケットの分。1 ファイルが長くなりすぎないように分けている。
// 棄却の基準と検出できる偏りの目安は fairness.test.ts を参照。
import { describe, expect, it } from "vitest";
import { createWheelLayout } from "../layout";
import { chiSquare, criticalValue, optionNames, runSlots } from "./fairnessTools";

describe("statistics", { timeout: 60_000 }, () => {
  it("wins are uniform in normal mode (n = 240)", () => {
    const { slots } = runSlots(36, 240, false, "mixed", 41);
    for (const n of [2, 3, 12]) {
      const { pocketOptions } = createWheelLayout(optionNames(n));
      expect(
        chiSquare(
          slots.map(slot => pocketOptions[slot]),
          n
        )
      ).toBeLessThan(criticalValue(n - 1));
    }
  });

  it("wins are uniform on the narrowest wheel (60 options, n = 420)", () => {
    const { slots } = runSlots(60, 420, true, "mixed", 51);
    const { pocketOptions } = createWheelLayout(optionNames(60));
    expect(
      chiSquare(
        slots.map(slot => pocketOptions[slot]),
        60
      )
    ).toBeLessThan(criticalValue(59));
  });
});
