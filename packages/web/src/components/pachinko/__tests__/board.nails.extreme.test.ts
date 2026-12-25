import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails } from "../geometry";
import { difference, pocketsAt } from "./boardHelpers";
import { chiLimit } from "./fairnessHelpers";

// 釘の傾きが飾りではなく、どの口に入るかを本当に変えることの検証。いちばん弱い・いちばん強い打ち方

describe("meaning of the nails (minimum and maximum power)", () => {
  it("lets the nails matter even at both ends of the gauge", () => {
    for (const power of [0, 1]) {
      const favoured = pocketsAt(leanNails(createSeededRng(7), [-1, 1, -1]), power, 28);
      const shunned = pocketsAt(leanNails(createSeededRng(7), [1, -1, 1]), power, 29);
      expect(difference(favoured, shunned)).toBeGreaterThan(chiLimit(2));
      expect(favoured[1]).toBeGreaterThan(shunned[1] * 1.6);
    }
  }, 60_000);
});
