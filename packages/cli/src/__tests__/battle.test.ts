import { describe, expect, it } from "vitest";
import {
  BATTLE_CHUNK_SIZE,
  battleRows,
  createBattleCounter,
  formatBattle,
  runBattle,
} from "../lib/battle.js";

/** 決まった値を順に返す乱数 */
const sequence = (values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe("createBattleCounter", () => {
  it("advances in steps and counts every draw", () => {
    const counter = createBattleCounter(3, 10, sequence([0, 0.4, 0.9]));
    expect(counter.advance(4)).toBe(4);
    expect(counter.processed).toBe(4);
    expect(counter.counts).toEqual([2, 1, 1]);
    expect(counter.done).toBe(false);
    // 残りより多く頼んでも total で止まる
    expect(counter.advance(100)).toBe(6);
    expect(counter.done).toBe(true);
    expect(counter.counts.reduce((a, b) => a + b, 0)).toBe(10);
    expect(counter.advance(5)).toBe(0);
  });

  it("handles more draws than one chunk without keeping them all", () => {
    const total = BATTLE_CHUNK_SIZE * 2 + 123;
    const counter = createBattleCounter(4, total);
    counter.advance(total);
    expect(counter.counts.reduce((a, b) => a + b, 0)).toBe(total);
    counter.counts.forEach((c) => {
      expect(c / total).toBeGreaterThan(0.24);
      expect(c / total).toBeLessThan(0.26);
    });
  });

  it("ignores negative or fractional requests", () => {
    const counter = createBattleCounter(2, 5);
    expect(counter.advance(-3)).toBe(0);
    expect(counter.advance(2.9)).toBe(2);
  });
});

describe("runBattle", () => {
  it("returns the unique top as the winner", () => {
    const outcome = runBattle(3, 4, sequence([0.9, 0.9, 0.1, 0.5]));
    expect(outcome).toEqual({ counts: [1, 1, 2], winner: 2, suddenDeath: 0 });
  });

  it("breaks a tie with sudden death draws", () => {
    // 2 回の抽選で 1-1 の同数 → サドンデス 1 回で B
    const outcome = runBattle(2, 2, sequence([0.1, 0.9, 0.9]));
    expect(outcome).toEqual({ counts: [1, 2], winner: 1, suddenDeath: 1 });
  });

  it("finishes a million draws quickly", () => {
    const start = Date.now();
    const outcome = runBattle(5, 1_000_000);
    expect(outcome.counts.reduce((a, b) => a + b, 0)).toBe(1_000_000 + outcome.suddenDeath);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe("battle formatting", () => {
  it("aligns names, bars and stats", () => {
    const rows = battleRows(["Red", "ブルー"], [3, 1], 8);
    expect(rows[0].label).toBe("Red   ");
    expect(rows[1].label).toBe("ブルー");
    expect(rows[0].bar).toBe("████████");
    expect(rows[1].bar).toBe("██▋     ");
    expect(rows[0].stats).toBe("3  75.0%");
    expect(rows[1].stats).toBe("1  25.0%");
  });

  it("formats the plain result with the winner", () => {
    const text = formatBattle(["A", "B"], { counts: [2, 3], winner: 1, suddenDeath: 1 }, 4, 10);
    expect(text.split("\n")).toEqual([
      "Battle: 4 draws",
      "",
      "  A  ██████▋     2  40.0%",
      "▶ B  ██████████  3  60.0%",
      "",
      "Tie at the top! Decided by sudden death (1 extra draw).",
      "Winner: B",
    ]);
  });
});
