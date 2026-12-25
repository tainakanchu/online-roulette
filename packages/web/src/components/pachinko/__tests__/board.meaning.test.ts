import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { simulateVolley } from "../board";
import { leanNails } from "../geometry";
import { difference, pocketsAt } from "./boardHelpers";
import { chiLimit } from "./fairnessHelpers";

// 釘と強さが飾りではなく、どの口に入るか・何個で入るかを本当に変えることの検証。

describe("meaning of nails and power", () => {
  it("lets the power decide which pocket is likely", () => {
    const nails = leanNails(createSeededRng(5));
    const weak = pocketsAt(nails, 0, 24);
    const strong = pocketsAt(nails, 1, 25);
    expect(difference(weak, strong)).toBeGreaterThan(chiLimit(2) * 2);
    expect(weak[0]).toBeGreaterThan(weak[2]);
    expect(strong[2]).toBeGreaterThan(strong[0]);
  }, 60_000);

  it("lets the nails and power decide how many balls it takes", () => {
    const needed = (power: number, seed: number) => {
      const nails = leanNails(createSeededRng(6), [1, -1, -1]);
      const rng = createSeededRng(seed);
      let balls = 0;
      for (let i = 0; i < 60; i++)
        balls += (simulateVolley({ nails, power, ball: "steel", rng })?.entry.ball ?? 40) + 1;
      return balls / 60;
    };
    const good = needed(0.1, 26);
    const bad = needed(1, 27);
    expect(good).toBeLessThan(4);
    expect(bad).toBeGreaterThan(good * 1.6);
    // 悪い強さでも、待ちくたびれるほどではない
    expect(bad).toBeLessThan(13);
  }, 60_000);
});
