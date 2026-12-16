import { describe, expect, it } from "vitest";
import { applyShuffle, runPlain, spinRoulette } from "../lib/plain.js";
import { resolveConfig, type Settings } from "../lib/config.js";

const settingsFor = (flags: Parameters<typeof resolveConfig>[0]): Settings => {
  const result = resolveConfig(flags, { stdinIsTTY: false, stdoutIsTTY: false });
  if (!result.ok) throw new Error(result.error);
  return result.value.settings;
};

const ITEMS = ["Alice", "Bob", "Carol", "Dave", "Erin", "Frank", "Grace"];

describe("runPlain", () => {
  it("roulette prints just the selected item", () => {
    const { text, json } = runPlain("roulette", ITEMS, settingsFor({}));
    expect(ITEMS).toContain(text);
    expect(json).toMatchObject({ mode: "roulette", result: text });
  });

  it("group splits everyone into the requested groups", () => {
    const { json, text } = runPlain("group", ITEMS, settingsFor({ groups: 3 }));
    const groups = (json as { groups: { items: string[] }[] }).groups;
    expect(groups.map((g) => g.items.length)).toEqual([3, 2, 2]);
    expect(groups.flatMap((g) => g.items).sort()).toEqual([...ITEMS].sort());
    expect(text).toContain("Group 1 (3)");
  });

  it("group by size rounds the group count up", () => {
    const { json } = runPlain("group", ITEMS, settingsFor({ size: 3, theme: "color" }));
    const groups = (json as { groups: { label: string }[] }).groups;
    expect(groups).toHaveLength(3);
    groups.forEach((g) => expect(g.label).toMatch(/Team/));
  });

  it("battle reports counts per item and a winner", () => {
    const { json } = runPlain("battle", ["A", "B", "C"], settingsFor({ draws: 300 }));
    const result = json as { counts: Record<string, number>; winner: string; suddenDeath: number };
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(300 + result.suddenDeath);
    const max = Math.max(...Object.values(result.counts));
    expect(result.counts[result.winner]).toBe(max);
  });

  it("race reports the full finishing order", () => {
    const names = Array.from({ length: 20 }, (_, i) => `Horse ${i + 1}`);
    const { json } = runPlain("race", names, settingsFor({ distance: "1200" }));
    const result = json as {
      distance: number;
      excluded: string[];
      order: { position: number; name: string }[];
      winner: string;
    };
    expect(result.distance).toBe(1200);
    expect(result.excluded).toEqual(["Horse 19", "Horse 20"]);
    expect(result.order).toHaveLength(18);
    expect(result.order[0]).toMatchObject({ position: 1, name: result.winner });
  });
});

describe("helpers", () => {
  it("spinRoulette returns a valid index", () => {
    for (let i = 0; i < 50; i += 1) {
      const index = spinRoulette(["A", "B", "C"]);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(3);
    }
  });

  it("applyShuffle keeps the items and only shuffles with --shuffle", () => {
    expect(applyShuffle(ITEMS, settingsFor({}))).toBe(ITEMS);
    const shuffled = applyShuffle(ITEMS, settingsFor({ shuffle: true, shuffleCount: 3 }));
    expect([...shuffled].sort()).toEqual([...ITEMS].sort());
  });
});
