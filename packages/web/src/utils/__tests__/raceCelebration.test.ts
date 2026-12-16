import { expect, it } from "vitest";
import { raceTarget, simulateHorseRace, type RaceSimulation, type RunningStyle } from "@tainakanchu/roulette-core";
import { RaceField } from "../raceField";
import { winningTimeSeconds } from "../raceResult";
import { planCelebration, rideTogether } from "../raceCelebration";
import type { RunningLine } from "../racePhysics";

const race: RaceSimulation = {
  target: 100,
  dt: 1,
  samples: [],
  finishTimes: [10, 10.1, 10.4, 14],
  order: [0, 1, 2, 3],
  winner: 0,
};
const line: RunningLine = {
  runningDistance: (_, x) => x,
  distanceAt: (i, t) => 100 + (t - race.finishTimes[i]) * 5,
  lateralAt: i => [0, 7, -1.5, 0][i],
};

it("選ぶ相手は入線済みで一番近い騎手で、着順と走行中の馬の位置を保つ", () => {
  const plan = planCelebration(race, line, race.finishTimes, 10)!;
  expect(plan.partner).toBe(2);
  expect(plan.side).toBe(-1);
  const x = [151, 149, 147, 140],
    z = [0, 7, -1.5, 0];
  rideTogether(plan, plan.start, x, z);
  expect(x).toEqual([151, 149, 147, 140]);
  expect(z).toEqual([0, 7, -1.5, 0]);
  rideTogether(plan, plan.meet, x, z);
  expect(x[0] - x[2]).toBeCloseTo(0.18);
  expect(z[0] - z[2]).toBeCloseTo(1.26);
  expect([x[1], z[1], x[3], z[3]]).toEqual([149, 7, 140, 0]);
  expect(race.order).toEqual([0, 1, 2, 3]);
  const stops = [160, 156, 152, 148];
  rideTogether(plan, plan.end + 6, stops, z);
  expect(stops).toEqual([160, 156, 152, 148]);
});

it("大差のレースでは相手の入線を待ってから寄せる", () => {
  const plan = planCelebration(
    { ...race, order: [0, 3] },
    line,
    race.finishTimes.map(t => t * 2),
    10
  )!;
  expect(plan.partner).toBe(3);
  expect(plan.start).toBeGreaterThan((race.finishTimes[3] - race.finishTimes[0]) * 2);
  expect(plan.meet).toBeGreaterThan(plan.start);
});

it("後続馬が間に入るときは、進路を横切って握手しない", () => {
  const packed = {
    ...line,
    distanceAt: (i: number, t: number) => 100 + (t - 10) * 5 - [0, 0.5, Math.max(0, 12 - (t - 10) * 2)][i],
    lateralAt: (i: number) => [0, 3, 1.5][i],
  };
  // At the start of the approach runner 2 is still racing. During the
  // handshake it reaches the gap between the two finishers.
  expect(planCelebration({ winner: 0, order: [0, 1, 2] }, packed, [10, 10.1, 12], 10)).toBeNull();
});

it.each([
  [8, 1600, 5],
  [12, 1200, 0],
  [12, 3200, 2],
])("%i頭・%imで入線後に並び直しても、馬体の間隔と横移動の上限を守る", (count, meters, draw) => {
  const surface = meters === 1200 ? "dirt" : "turf";
  const halfWidth = surface === "dirt" ? 11.5 : 13.5;
  const seconds = winningTimeSeconds(meters, surface, "firm");
  let seed = 441 + draw * 17 + meters * count;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const options: RunningStyle[] = ["front", "stalker", "closer", "deep"];
  const styles = Array.from({ length: count }, () => options[Math.floor(random() * options.length)]);
  const result = simulateHorseRace({
    styles,
    random,
    target: raceTarget(meters),
    strengths: styles.map(() => 0.82 + random() * 0.33),
  });
  const spacing = Math.min(1.7, (2 * halfWidth - 3) / count);
  const gates = styles.map((_, i) => (count / 2 - 0.5 - i) * spacing + 0.5);
  const field = new RaceField(result, styles, meters, seconds, gates, halfWidth);
  const plan = planCelebration(result, field, field.finishSeconds, halfWidth);
  let clearance = Infinity,
    speed = 0;
  let previous = gates.map((_, i) => field.lateralAt(i, seconds));
  for (let frame = 1; frame <= 20 * 60; frame++) {
    const at = seconds + frame / 60;
    const x = gates.map((_, i) => field.runningDistance(i, field.distanceAt(i, at)));
    const z = gates.map((_, i) => field.lateralAt(i, at));
    if (plan) rideTogether(plan, frame / 60, x, z);
    for (let i = 0; i < count; i++) {
      speed = Math.max(speed, 60 * Math.abs(z[i] - previous[i]));
      for (let j = 0; j < i; j++) {
        if (Math.abs(x[i] - x[j]) < 2.4) clearance = Math.min(clearance, Math.abs(z[i] - z[j]));
      }
    }
    previous = z;
  }
  expect(clearance).toBeGreaterThan(1.04);
  expect(speed).toBeLessThanOrEqual(2.01);
});
