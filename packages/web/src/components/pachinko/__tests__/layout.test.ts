import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import {
  createTable,
  drawAssignment,
  groupLeaves,
  MAX_PACHINKO_OPTIONS,
  type PocketTable,
  pocketLeaves,
  pocketSigns,
} from "../layout";

const sizes = Array.from({ length: MAX_PACHINKO_OPTIONS }, (_, i) => i + 1);
const holesOf = ({ leaves }: PocketTable, position: number) => leaves.filter(leaf => leaf === position).length;

describe("createTable", () => {
  it("always has three pockets whose leaves match their dishes", () => {
    for (const n of sizes) {
      const { pockets, optionCount } = createTable(n);
      expect(optionCount).toBe(n);
      expect(pockets).toHaveLength(3);
      for (const { stages, leaves, positions } of pockets) {
        expect(leaves).toHaveLength(stages.reduce((product, holes) => product * holes, 1));
        expect(new Set(leaves)).toEqual(new Set(positions));
        for (const holes of stages) {
          expect(holes).toBeGreaterThanOrEqual(stages.length === 1 ? 5 : 4);
          expect(holes).toBeLessThanOrEqual(8);
        }
        // 段の数が口によって違うと、入った口で台の形が変わってしまう
        expect(stages).toHaveLength(pockets[0].stages.length);
      }
    }
  });

  it("keeps everyone on the dish up to 5 options, with about twice the holes for the favoured", () => {
    for (const n of [2, 3, 4, 5]) {
      const { pockets } = createTable(n);
      for (const pocket of pockets) {
        expect(pocket.positions).toHaveLength(n);
        expect(pocket.stages).toEqual(pockets[0].stages);
        for (const position of pocket.positions) {
          const others = pocket.positions.filter(p => !pocket.favoured.includes(p));
          const base = holesOf(pocket, others[0]);
          expect(holesOf(pocket, position)).toBe(pocket.favoured.includes(position) ? base * 2 : base);
        }
      }
      // どの席も、どこかの口で優遇される
      expect(new Set(pockets.flatMap(pocket => pocket.favoured)).size).toBe(n);
    }
  });

  it("splits 6 or more options over the pockets as evenly as possible", () => {
    for (const n of sizes.slice(5)) {
      const { pockets } = createTable(n);
      expect(pockets.flatMap(pocket => pocket.positions)).toEqual(Array.from({ length: n }, (_, i) => i));
      const counts = pockets.map(pocket => pocket.positions.length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      for (const pocket of pockets) {
        const holes = pocket.positions.map(position => holesOf(pocket, position));
        const spread = Math.max(...holes) - Math.min(...holes);
        // 1 段なら組の中は同じ数、2 段でも差は 1 つまで
        expect(spread).toBeLessThanOrEqual(pocket.stages.length - 1);
        expect(pocket.stages).toHaveLength(Math.max(...counts) > 8 ? 2 : 1);
        expect(pocket.favoured).toEqual([]);
      }
    }
  });

  it("never repeats a name within the second dish", () => {
    for (const n of sizes.slice(24)) {
      for (const { stages, leaves } of createTable(n).pockets) {
        for (let group = 0; group < stages[0]; group++) {
          const members = groupLeaves(leaves, stages, group);
          expect(members).toHaveLength(stages[1]);
          expect(new Set(members).size).toBe(members.length);
        }
      }
    }
  });

  it("rejects unsupported counts", () => {
    for (const n of [0, 65, 2.5]) expect(() => createTable(n)).toThrow(RangeError);
  });
});

describe("signs", () => {
  it("names exactly the options that profit from the pocket", () => {
    for (const n of [1, 2, 3, 5, 6, 11, 64]) {
      const table = createTable(n);
      const assignment = drawAssignment(n, createSeededRng(n));
      pocketSigns(table, assignment).forEach(({ options, boosted }, pocket) => {
        const leaves = pocketLeaves(table, assignment, pocket);
        expect(boosted).toBe(n <= 5);
        if (!boosted) return expect(new Set(options)).toEqual(new Set(leaves));
        const holes = (option: number) => leaves.filter(leaf => leaf === option).length;
        const most = Math.max(...leaves.map(holes));
        if (options.length > 0) {
          expect(new Set(options)).toEqual(new Set(leaves.filter(leaf => holes(leaf) === most)));
        } else {
          expect(leaves.every(leaf => holes(leaf) === most)).toBe(true);
        }
      });
    }
  });
});
