import { describe, expect, it } from "vitest";
import { parseCli } from "../lib/cli.js";
import {
  DEFAULT_DRAWS,
  MAX_DRAWS,
  groupCountFor,
  limitHorses,
  minItemsFor,
  parseMode,
  resolveConfig,
  validateItems,
  type RawFlags,
  type Settings,
} from "../lib/config.js";

const TTY = { stdinIsTTY: true, stdoutIsTTY: true };

const resolve = (flags: RawFlags, terminal = TTY) => {
  const result = resolveConfig(flags, terminal);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const errorOf = (flags: RawFlags) => {
  const result = resolveConfig(flags, TTY);
  if (result.ok) throw new Error("expected an error");
  return result.error;
};

describe("parseCli", () => {
  it("parses items and the legacy roulette flags", () => {
    const cli = parseCli(import.meta, ["-q", "-s", "--shuffle-count", "3", "A", "B"]);
    expect(cli.input).toEqual(["A", "B"]);
    expect(cli.flags.quick).toBe(true);
    expect(cli.flags.shuffle).toBe(true);
    expect(cli.flags.shuffleCount).toBe(3);
    expect(cli.flags.mode).toBeUndefined();
  });

  it("parses the mode flags with short aliases", () => {
    const cli = parseCli(import.meta, ["-m", "group", "-g", "3", "-t", "zodiac", "A", "B", "C"]);
    expect(cli.flags).toMatchObject({ mode: "group", groups: 3, theme: "zodiac" });
    expect(cli.input).toEqual(["A", "B", "C"]);

    const battle = parseCli(import.meta, ["-m", "battle", "-n", "5000", "X", "Y"]);
    expect(battle.flags).toMatchObject({ mode: "battle", draws: 5000 });

    const race = parseCli(import.meta, ["-m", "race", "-d", "2400", "--json", "X", "Y"]);
    expect(race.flags).toMatchObject({ mode: "race", distance: "2400", json: true });
  });
});

describe("parseMode", () => {
  it.each([
    ["roulette", "roulette"],
    ["spin", "roulette"],
    ["group", "group"],
    ["Grouping", "group"],
    ["battle", "battle"],
    ["race", "race"],
    ["horse", "race"],
    ["keiba", "race"],
  ])("%s -> %s", (input, mode) => {
    expect(parseMode(input)).toBe(mode);
  });

  it("returns null for unknown modes", () => {
    expect(parseMode("lottery")).toBeNull();
    expect(parseMode("toString")).toBeNull();
  });
});

describe("resolveConfig", () => {
  it("defaults to the interactive roulette", () => {
    const config = resolve({});
    expect(config.mode).toBe("roulette");
    expect(config.output).toBe("interactive");
    expect(config.settings).toMatchObject({
      quick: false,
      shuffle: false,
      shuffleCount: 1,
      theme: "random",
      draws: DEFAULT_DRAWS,
      distance: 1600,
    });
  });

  it("prints plain output without a TTY or with --plain / --json", () => {
    expect(resolve({}, { stdinIsTTY: false, stdoutIsTTY: true }).output).toBe("plain");
    expect(resolve({}, { stdinIsTTY: true, stdoutIsTTY: false }).output).toBe("plain");
    expect(resolve({ plain: true }).output).toBe("plain");
    expect(resolve({ json: true }).output).toBe("json");
  });

  it("keeps shuffle-count at least 1", () => {
    expect(resolve({ shuffleCount: 0 }).settings.shuffleCount).toBe(1);
    expect(resolve({ shuffleCount: 4 }).settings.shuffleCount).toBe(4);
  });

  it("validates group options", () => {
    expect(errorOf({ mode: "group", groups: 1 })).toMatch(/--groups/);
    expect(errorOf({ mode: "group", groups: 2.5 })).toMatch(/--groups/);
    expect(errorOf({ mode: "group", size: 0 })).toMatch(/--size/);
    expect(errorOf({ mode: "group", groups: 2, size: 2 })).toMatch(/together/);
    expect(errorOf({ mode: "group", theme: "planets" })).toMatch(/zodiac/);
    expect(resolve({ mode: "group", groups: 3, theme: "element" }).settings).toMatchObject({
      groupCount: 3,
      theme: "element",
    });
  });

  it("validates the number of draws", () => {
    expect(errorOf({ draws: 0 })).toMatch(/--draws/);
    expect(errorOf({ draws: Number.NaN })).toMatch(/--draws/);
    expect(errorOf({ draws: MAX_DRAWS + 1 })).toMatch(/--draws/);
    expect(resolve({ draws: 1_000_000 }).settings.draws).toBe(1_000_000);
  });

  it("parses distances like the web app", () => {
    expect(resolve({ distance: "2400" }).settings.distance).toBe(2400);
    expect(resolve({ distance: "2000m" }).settings.distance).toBe(2000);
    expect(resolve({ distance: "mile" }).settings.distance).toBe(1600);
    // 範囲外は丸める
    expect(resolve({ distance: "99999" }).settings.distance).toBe(3600);
    expect(errorOf({ distance: "far" })).toMatch(/--distance/);
  });

  it("rejects unknown modes", () => {
    expect(errorOf({ mode: "lottery" })).toMatch(/Unknown mode/);
  });
});

describe("item checks", () => {
  const settings = (overrides: Partial<Settings> = {}): Settings => ({
    ...resolve({}).settings,
    ...overrides,
  });

  it("computes the group count from --groups or --size", () => {
    expect(groupCountFor(7, settings())).toBe(2);
    expect(groupCountFor(7, settings({ groupCount: 3 }))).toBe(3);
    expect(groupCountFor(7, settings({ groupSize: 3 }))).toBe(3);
    expect(groupCountFor(6, settings({ groupSize: 3 }))).toBe(2);
  });

  it("knows how many items each mode needs", () => {
    expect(minItemsFor("roulette", settings())).toBe(2);
    expect(minItemsFor("group", settings({ groupCount: 4 }))).toBe(4);
    expect(minItemsFor("group", settings({ groupSize: 3 }))).toBe(4);
  });

  it("reports too few items", () => {
    expect(validateItems("roulette", ["A"], settings())).toMatch(/At least 2/);
    expect(validateItems("roulette", ["A", "B"], settings())).toBeNull();
    expect(validateItems("group", ["A", "B", "C"], settings({ groupCount: 4 }))).toMatch(/4 groups/);
    expect(validateItems("group", ["A", "B", "C"], settings({ groupSize: 3 }))).toMatch(/size 3/);
  });

  it("limits the field to 18 horses", () => {
    const names = Array.from({ length: 20 }, (_, i) => `H${i + 1}`);
    const { names: runners, overflow } = limitHorses(names);
    expect(runners).toHaveLength(18);
    expect(overflow).toBe(2);
  });
});
