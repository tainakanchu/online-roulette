import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails, MATERIALS } from "../geometry";
import { createTable, drawAssignment } from "../layout";
import { drawDishInput, simulateDish, simulatePachinko, simulatePhysics } from "../simulate";

// 球の種類を変えても、当たりやすさが選択肢によって変わらないことの検証（考え方は fairness.test.ts の冒頭を参照）。
// 通しで遊んだ結果の統計は fairness.super / fairness.heavy に分けている。

const TAU = Math.PI * 2;

describe("materials", () => {
  it("only change how the ball bounces, and never add energy", () => {
    for (const part of Object.keys(MATERIALS.steel) as (keyof typeof MATERIALS.steel)[]) {
      const { steel, super: lively, heavy } = MATERIALS;
      expect(heavy[part].restitution).toBeLessThan(steel[part].restitution);
      expect(lively[part].restitution).toBeGreaterThan(steel[part].restitution);
      expect(lively[part].restitution).toBeLessThanOrEqual(0.95);
      expect(lively[part].friction).toBe(steel[part].friction);
      expect(heavy[part].friction).toBe(steel[part].friction);
    }
  });
});

describe.each(["super", "heavy"] as const)("%s ball", ball => {
  it("moves identically whoever sits where", () => {
    const n = 12;
    const table = createTable(n);
    const nails = leanNails(createSeededRng(1));
    const input = { table, nails, power: 0.4, quick: true, ball };
    const reference = simulatePhysics({ ...input, rng: createSeededRng(92) });
    const winners = new Set<number>();
    for (let seed = 0; seed < 8; seed++) {
      const first = createSeededRng(seed);
      const rest = createSeededRng(92);
      let draws = 0;
      const rng = () => (draws++ < n - 1 ? first() : rest());
      const { table: _, ball: used, assignment, winner, ...physics } = simulatePachinko({ ...input, rng });
      expect(physics).toEqual(reference);
      expect(used).toBe(ball);
      expect(assignment).toEqual(drawAssignment(n, createSeededRng(seed)));
      expect(winner).toBe(assignment[reference.position]);
      winners.add(winner);
    }
    expect(winners.size).toBeGreaterThan(1);
  }, 60_000);

  it("falls one hole over when the dish starts one hole further round", () => {
    const rng = createSeededRng(44);
    for (const holes of [4, 5, 6, 7, 8]) {
      for (let i = 0; i < 6; i++) {
        const input = drawDishInput(holes, i % 2 ? 0.5 : 0.74, ball, rng);
        const slots = Array.from({ length: holes }, (_, shift) => {
          const segment = simulateDish({ ...input, phase: input.phase + (shift * TAU) / holes });
          expect(segment).not.toBeNull();
          return segment?.slot ?? NaN;
        });
        slots.forEach((slot, shift) => expect(slot).toBe((slots[0] - shift + holes) % holes));
      }
    }
  }, 60_000);
});
