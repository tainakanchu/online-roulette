import { describe, expect, it } from "vitest";
import { chiLimit, chiSquare, playMany } from "./fairnessHelpers";

// 毎回釘を傾け直して通しで遊んだときの公平さ（考え方は fairness.test.ts の冒頭を参照）。強さも毎回変える

describe("statistics (shuffled nails, mixed power)", () => {
  it.each([
    { options: 6, power: "mixed" as const, quick: true, seed: 53 },
    { options: 12, power: "mixed" as const, quick: false, seed: 54 },
  ])(
    "is uniform for $options options, power $power, quick $quick",
    ({ options, power, quick, seed }) => {
      const runs = 130;
      const { wins, discarded } = playMany({ options, runs, nails: "shuffled", power, quick, seed });
      expect(chiSquare(wins)).toBeLessThan(chiLimit(options - 1));
      expect(discarded / runs).toBeLessThan(0.05);
    },
    60_000
  );
});
