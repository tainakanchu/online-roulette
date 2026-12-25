import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails } from "../geometry";
import { difference, pocketsAt } from "./boardHelpers";
import { chiLimit } from "./fairnessHelpers";

// 弾み方の違う球でも、釘の意味が残ること

describe("balls and nails", () => {
  it.each(["super", "heavy"] as const)(
    "lets the nails decide where the %s ball goes",
    ball => {
      const favoured = pocketsAt(leanNails(createSeededRng(7), [-1, 1, -1]), 0.4, 28, 60, ball);
      const shunned = pocketsAt(leanNails(createSeededRng(7), [1, -1, 1]), 0.4, 29, 60, ball);
      expect(difference(favoured, shunned)).toBeGreaterThan(chiLimit(2));
      expect(favoured[1]).toBeGreaterThan(shunned[1] * 1.6);
    },
    60_000
  );
});
