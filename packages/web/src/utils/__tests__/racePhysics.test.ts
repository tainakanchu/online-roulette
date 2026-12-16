import { expect, it } from "vitest";
import { raceTarget, simulateHorseRace, type RunningStyle } from "@tainakanchu/roulette-core";
import { RaceField } from "../raceField";
import { resolveRaceLanes, type RunningLine } from "../racePhysics";
import { winningTimeSeconds } from "../raceResult";

const HALF_WIDTH = 13.5;

/** Order in which the noses reach the post, with each crossing time refined by bisection. */
function crossingOrder(line: RunningLine, count: number, meters: number, limit: number) {
  const times = Array.from({ length: count }, (_, i) => {
    let lo = 0,
      hi = 0;
    while (hi <= limit && line.distanceAt(i, hi) < meters) {
      lo = hi;
      hi += 0.1;
    }
    if (hi > limit) return Infinity;
    for (let k = 0; k < 60; k++) {
      const mid = (lo + hi) / 2;
      if (line.distanceAt(i, mid) >= meters) hi = mid;
      else lo = mid;
    }
    return hi;
  });
  return times.map((_, i) => i).sort((a, b) => times[a] - times[b] || a - b);
}

it("進路が塞がっても横へ避けるだけで、走った距離と着順は抽選のまま", () => {
  const gates = [0, 2, -6];
  const meters = 100;
  const plan: RunningLine = {
    distanceAt: (i, t) => (i === 1 ? Math.max(0, t - 1.1) * 8 : t * [5, 8, 6.9][i]),
    lateralAt: (i, t) => (i === 1 ? Math.max(0, 2 - 2 * t) : gates[i]),
    runningDistance: (_, x) => x,
  };
  const line = resolveRaceLanes(plan, meters, 14, gates, 10);
  for (let t = 0; t < 20; t += 0.25) {
    for (let i = 0; i < gates.length; i++) expect(line.distanceAt(i, t)).toBe(plan.distanceAt(i, t));
  }
  expect(crossingOrder(line, 3, meters, 30)).toEqual(crossingOrder(plan, 3, meters, 30));
  // The runner cutting across is moved aside instead of running through the other horse.
  for (let t = 1.5; t < 4; t += 0.1) {
    if (Math.abs(line.distanceAt(0, t) - line.distanceAt(1, t)) < 2.3) {
      expect(Math.abs(line.lateralAt(0, t) - line.lateralAt(1, t))).toBeGreaterThan(0.9);
    }
  }
});

it("前に馬がいない直線では、進路を内へ寄せ直さない", () => {
  const plan: RunningLine = {
    distanceAt: (_, t) => 16 * t,
    lateralAt: i => [-4, 7][i],
    runningDistance: (_, metres) => metres,
  };
  const line = resolveRaceLanes(plan, 1200, 75, [-4, 7], HALF_WIDTH);
  for (const t of [57, 63.02, 74.99, 76]) expect(line.lateralAt(0, t)).toBe(-4);
});

it.each([
  [8, 1200, 3],
  [12, 2500, 41],
  [16, 3200, 977],
])("%i頭 %im: ゴールの順番は抽選（core）の着順と一致する", (count, meters, seed) => {
  const options: RunningStyle[] = ["front", "stalker", "closer", "deep"];
  const styles = Array.from({ length: count }, (_, i) => options[i % options.length]);
  const gates = styles.map((_, i) => (count / 2 - 0.5 - i) * Math.min(1.7, 24 / count));
  const race = simulateHorseRace({
    strengths: styles.map((_, i) => 1 + (i % 3) * 0.05),
    styles,
    target: raceTarget(meters),
    random: () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    },
  });
  const seconds = winningTimeSeconds(meters, "turf", "firm");
  const plan = new RaceField(race, styles, meters, seconds, gates, HALF_WIDTH);
  const line = resolveRaceLanes(plan, meters, seconds, gates, HALF_WIDTH);
  expect(crossingOrder(line, count, meters, seconds * 2 + 30)).toEqual(race.order);
  for (let t = 0; t < seconds; t += 0.5) {
    for (let i = 0; i < count; i++) expect(Math.abs(line.lateralAt(i, t))).toBeLessThan(HALF_WIDTH);
  }
});
