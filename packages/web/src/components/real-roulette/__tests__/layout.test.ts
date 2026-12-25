import { describe, expect, it } from "vitest";
import { createWheelLayout, MAX_REAL_OPTIONS, pocketColor, pocketCountFor } from "../layout";

const names = (count: number) => Array.from({ length: count }, (_, i) => `option ${i}`);

describe("createWheelLayout", () => {
  it("gives every option the same number of evenly spaced pockets, for every supported count", () => {
    for (let n = 1; n <= MAX_REAL_OPTIONS; n++) {
      const { pockets, copies, pocketOptions } = createWheelLayout(names(n));
      expect(pocketOptions).toHaveLength(pockets);
      expect(copies * n).toBe(pockets);
      for (let option = 0; option < n; option++) {
        const owned = pocketOptions.flatMap((o, pocket) => (o === option ? [pocket] : []));
        expect(owned).toHaveLength(copies);
        owned.forEach((pocket, i) => expect(pocket - owned[0]).toBe(i * n));
      }
    }
  });

  it("stays as close to 37 pockets as possible", () => {
    expect([1, 2, 3, 8, 9, 24, 25, 37, 60].map(pocketCountFor)).toEqual([37, 36, 36, 40, 36, 48, 25, 37, 60]);
    for (let n = 1; n <= MAX_REAL_OPTIONS; n++) {
      const pockets = pocketCountFor(n);
      expect(pockets).toBeGreaterThanOrEqual(25);
      expect(pockets).toBeLessThanOrEqual(60);
    }
  });

  it("leaves out options over the limit and reports how many", () => {
    const { options, excluded, pockets } = createWheelLayout(names(MAX_REAL_OPTIONS + 7));
    expect(options).toHaveLength(MAX_REAL_OPTIONS);
    expect(excluded).toBe(7);
    expect(pockets).toBe(MAX_REAL_OPTIONS);
  });

  it("treats duplicate names as separate options", () => {
    const { copies, pocketOptions } = createWheelLayout(["A", "A", "B"]);
    expect(copies).toBe(12);
    expect(new Set(pocketOptions).size).toBe(3);
  });

  it("never puts the same colour on neighbouring pockets", () => {
    for (let n = 1; n <= MAX_REAL_OPTIONS; n++) {
      const pockets = pocketCountFor(n);
      for (let i = 0; i < pockets; i++) {
        expect(pocketColor(i, pockets)).not.toBe(pocketColor((i + 1) % pockets, pockets));
      }
    }
  });
});
