import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { chooseStages, createLayout, groupLeaves, MAX_PACHINKO_OPTIONS, REPLAY } from "../layout";

const sizes = Array.from({ length: MAX_PACHINKO_OPTIONS }, (_, i) => i + 1);

describe("chooseStages", () => {
  it("uses one dish with an exact multiple of the options up to 8", () => {
    expect(sizes.slice(0, 8).map(n => chooseStages(n))).toEqual([[6], [8], [6], [8], [5], [6], [7], [8]]);
  });

  it("uses two dishes of 4 to 8 holes from 9 options", () => {
    for (const n of sizes.slice(8)) {
      const stages = chooseStages(n);
      expect(stages).toHaveLength(2);
      for (const holes of stages) {
        expect(holes).toBeGreaterThanOrEqual(4);
        expect(holes).toBeLessThanOrEqual(8);
      }
    }
  });

  it("picks the pair with the smallest replay share, then the fewest leaves", () => {
    for (const n of sizes.slice(8)) {
      let best = [Infinity, Infinity];
      for (let a = 4; a <= 8; a++) {
        for (let b = 4; b <= 8; b++) {
          const total = a * b;
          if (total < n) continue;
          const share = (total % n) / total;
          if (share < best[0] - 1e-12 || (Math.abs(share - best[0]) < 1e-12 && total < best[1])) best = [share, total];
        }
      }
      const [a, b] = chooseStages(n);
      expect([((a * b) % n) / (a * b), a * b]).toEqual(best);
    }
  });
});

describe("createLayout", () => {
  it("spreads the same option evenly around a single dish", () => {
    const { leaves } = createLayout(4, createSeededRng(1));
    expect(leaves).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
  });

  it("splits the leaves into groups that cover them all once", () => {
    const layout = createLayout(37, createSeededRng(2));
    const groups = Array.from({ length: layout.stages[0] }, (_, group) => groupLeaves(layout, group));
    expect(groups.flat()).toEqual(layout.leaves);
    expect(groups.every(group => group.length === layout.stages[1])).toBe(true);
  });

  it("puts every leaf of a two-dish layout at any position with equal chance", () => {
    // 混ぜ方が偏ると、組の顔ぶれに癖が出る。12 択 = 4×6 の 24 葉で、0 番の選択肢が各葉に来た回数を見る
    const rng = createSeededRng(3);
    const counts = Array.from({ length: 24 }, () => 0);
    const runs = 6000;
    for (let i = 0; i < runs; i++) {
      createLayout(12, rng).leaves.forEach((option, leaf) => {
        if (option === 0) counts[leaf]++;
      });
    }
    const expected = (runs * 2) / 24;
    const chi = counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
    // 自由度 23 の上側 0.1% 点
    expect(chi).toBeLessThan(49.7);
  });

  it("keeps the replay share small", () => {
    const share = sizes.map(n => {
      const { leaves } = createLayout(n, createSeededRng(n));
      return leaves.filter(option => option === REPLAY).length / leaves.length;
    });
    // 最悪は 57 択（8×8 で 7 葉が余る）の 11%
    expect(Math.max(...share)).toBeLessThan(0.12);
  });

  it("rejects unsupported counts", () => {
    for (const n of [0, 65, 2.5]) expect(() => createLayout(n, Math.random)).toThrow(RangeError);
  });
});
