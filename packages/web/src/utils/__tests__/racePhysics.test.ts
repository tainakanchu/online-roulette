/** @jest-environment node */
import type { RaceSimulation } from "@tainakanchu/roulette-core";
import { initRacePhysics, resolveRaceContacts, type RunningLine } from "../racePhysics";

beforeAll(initRacePhysics);

it("進路が塞がると別の馬が先着し、再生位置と確定時計が一致する", () => {
  const gates = [0, 2, -6];
  const meters = 100;
  const plan: RunningLine = {
    distanceAt: (i, t) => i === 1 ? Math.max(0, t - 1.1) * 8 : t * [5, 8, 6.9][i],
    lateralAt: (i, t) => i === 1 ? Math.max(0, 2 - 2 * t) : gates[i],
    runningDistance: (_, x) => x,
  };
  const draw: RaceSimulation = { target: 100, dt: 1, samples: [], finishTimes: [20, 13.6, meters / 6.9],
    order: [1, 2, 0], winner: 1 };
  const clear = resolveRaceContacts({ ...plan, lateralAt: i => gates[i] }, draw, meters, 1, gates, 10);
  const { race, field } = resolveRaceContacts(plan, draw, meters, 1, gates, 10);
  expect(clear.race.order).toEqual(draw.order);
  expect(race.order).toEqual([2, 1, 0]);
  expect(race.winner).toBe(2);
  expect(field.distanceAt(1, 10)).toBeLessThan(clear.field.distanceAt(1, 10));
  for (const i of race.order) {
    expect(field.distanceAt(i, race.finishTimes[i])).toBeCloseTo(meters, 5);
  }
});
