import type { RaceSimulation } from "@tainakanchu/roulette-core";
import { planCelebration, rideTogether } from "../raceCelebration";
import type { RunningLine } from "../racePhysics";

const race: RaceSimulation = {
  target: 100, dt: 1, samples: [], finishTimes: [10, 10.1, 10.4, 14], order: [0, 1, 2, 3], winner: 0,
};
const line: RunningLine = {
  runningDistance: (_, x) => x,
  distanceAt: (i, t) => 100 + (t - race.finishTimes[i]) * 5,
  lateralAt: i => [0, 7, -1.5, 0][i],
};

it("選ぶ相手は入線済みで一番近い騎手で、着順と走行中の馬の位置を保つ", () => {
  const plan = planCelebration(race, line, 1, 10)!;
  expect(plan.partner).toBe(2);
  expect(plan.side).toBe(-1);
  const x = [151, 149, 147, 140], z = [0, 7, -1.5, 0];
  rideTogether(plan, plan.start, x, z);
  expect(x).toEqual([151, 149, 147, 140]);
  expect(z).toEqual([0, 7, -1.5, 0]);
  rideTogether(plan, plan.meet, x, z);
  expect(x[0] - x[2]).toBeCloseTo(0.18);
  expect(z[0] - z[2]).toBeCloseTo(1.26);
  expect([x[1], z[1], x[3], z[3]]).toEqual([149, 7, 140, 0]);
  expect(race.order).toEqual([0, 1, 2, 3]);
});

it("大差のレースでは相手の入線を待ってから寄せる", () => {
  const plan = planCelebration({ ...race, order: [0, 3] }, line, 2, 10)!;
  expect(plan.partner).toBe(3);
  expect(plan.start).toBeGreaterThan((race.finishTimes[3] - race.finishTimes[0]) * 2);
  expect(plan.meet).toBeGreaterThan(plan.start);
});
