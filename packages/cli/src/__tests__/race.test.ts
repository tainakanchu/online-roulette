import { describe, expect, it } from "vitest";
import { MAX_HORSES, raceTarget, winnerTime } from "@tainakanchu/roulette-core";
import {
  MAX_TAIL_FACTOR,
  buildRaceField,
  formatRace,
  formatRaceCard,
  laneLayout,
  progressAt,
  raceAnimationDone,
  runRace,
  runningOrderAt,
} from "../lib/race.js";

const NAMES = ["Deep", "Gold", "Orfevre", "Kitasan", "Almond"];

describe("buildRaceField", () => {
  it("builds a race card with styles, odds and marks", () => {
    const field = buildRaceField(NAMES, 1600, 200);
    expect(field.map((e) => e.number)).toEqual([1, 2, 3, 4, 5]);
    field.forEach((e) => {
      expect(["front", "stalker", "closer", "deep"]).toContain(e.style);
      expect(e.odds).toBeGreaterThanOrEqual(1.1);
      expect(e.rating).toBe(70);
    });
    // 本命 ◎ はちょうど 1 頭、人気は 1..n
    expect(field.filter((e) => e.mark === "◎")).toHaveLength(1);
    expect(field.map((e) => e.popularity).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps the same style for the same name", () => {
    const a = buildRaceField(NAMES, 1600, 10);
    const b = buildRaceField([...NAMES].reverse(), 2400, 10);
    expect(b.find((e) => e.name === "Deep")?.style).toBe(a[0].style);
  });
});

describe("race playback", () => {
  const field = buildRaceField(NAMES, 2000, 50);
  const race = runRace(field, 2000);

  it("uses the core simulation (winner = first in order)", () => {
    expect(race.target).toBe(raceTarget(2000));
    expect(race.winner).toBe(race.order[0]);
    expect([...race.order].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it("starts everyone at the gate and brings the winner home at winnerTime", () => {
    expect(progressAt(race, 0).every((p) => p === 0)).toBe(true);
    const atFinish = progressAt(race, winnerTime(race));
    expect(atFinish[race.winner]).toBeCloseTo(1, 5);
    expect(raceAnimationDone(race, 0)).toBe(false);
    expect(raceAnimationDone(race, winnerTime(race) * MAX_TAIL_FACTOR)).toBe(true);
  });

  it("orders finished horses by the official result", () => {
    const end = winnerTime(race) * MAX_TAIL_FACTOR;
    const order = runningOrderAt(race, end);
    const finished = order.filter((h) => progressAt(race, end)[h] >= 1);
    expect(finished).toEqual(race.order.slice(0, finished.length));
    expect(order[0]).toBe(race.winner);
  });

  it("formats the card and the result", () => {
    const card = formatRaceCard(field);
    expect(card[0]).toMatch(/^No\s+Mk\s+Name\s+Style\s+Odds\s+Pop$/);
    expect(card).toHaveLength(NAMES.length + 1);
    const text = formatRace(field, race, 2000, 2);
    expect(text).toContain("Horse race: 2000m, 5 runners");
    expect(text).toContain("(2 entries over the limit did not run)");
    expect(text).toContain(`Winner: ${field[race.winner].name}`);
    expect(text).toMatch(new RegExp(` 1st\\s+${field[race.winner].number}\\s+${field[race.winner].name}`));
  });
});

describe("laneLayout", () => {
  it("places the horse along the lane", () => {
    expect(laneLayout(0, 12)).toEqual({ before: 0, after: 10 });
    expect(laneLayout(0.5, 12)).toEqual({ before: 5, after: 5 });
    expect(laneLayout(1, 12)).toEqual({ before: 10, after: 0 });
    expect(laneLayout(1.5, 12)).toEqual({ before: 10, after: 0 });
    expect(laneLayout(0.5, 1)).toEqual({ before: 0, after: 0 });
  });
});

it("MAX_HORSES matches the web app", () => {
  expect(MAX_HORSES).toBe(18);
});
