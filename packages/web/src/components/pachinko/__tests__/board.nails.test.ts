import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails } from "../geometry";
import { difference, pocketsAt } from "./boardHelpers";
import { chiLimit } from "./fairnessHelpers";

// 釘の傾きが飾りではなく、どの口に入るかを本当に変えることの検証。

describe("meaning of the nails", () => {
  it("lets the nails decide which pocket is likely", () => {
    const left = pocketsAt(leanNails(createSeededRng(1), [1, -1, -1]), 0.4, 21, 120);
    const center = pocketsAt(leanNails(createSeededRng(1), [-1, 1, -1]), 0.4, 22, 120);
    const right = pocketsAt(leanNails(createSeededRng(1), [-1, -1, 1]), 0.4, 23, 120);
    for (const [a, b] of [
      [left, center],
      [center, right],
      [left, right],
    ]) {
      expect(difference(a, b)).toBeGreaterThan(chiLimit(2));
    }
    [left, center, right].forEach((counts, pocket) => expect(counts[pocket]).toBe(Math.max(...counts)));
  }, 60_000);
});
