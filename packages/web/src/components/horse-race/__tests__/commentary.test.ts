import { expect, it } from "vitest";
import { Commentator } from "../commentary";

it("waits until the leaders are actually alongside before calling a duel", () => {
  let now = 0;
  const calls = new Commentator(["アオバ", "コガネ"], () => now);
  calls.start();
  const straight = {
    order: [0, 1],
    leaderFraction: 0.85,
    remainingMeters: 180,
    elapsedSeconds: 60,
    speedKph: 63,
    runnerMeters: [1020, 1017.6],
    runnerLanes: [2, 4],
    fullLapsRemaining: 0,
  };
  now = 2000;
  expect(calls.current({ ...straight, gapTop2: 2.4 })?.key).toBe("race.commentary.stretch");
  now += 1700;
  expect(calls.current({ ...straight, gapTop2: 0.38, runnerMeters: [1050, 1049.62] })).toEqual({
    key: "race.commentary.close",
    params: { first: "アオバ", second: "コガネ" },
  });
  // Passing within the same duel keeps the caption. Pulling clear ends it.
  expect(calls.current({ ...straight, order: [1, 0], gapTop2: 0.13 })?.key).toBe("race.commentary.close");
  expect(calls.current({ ...straight, gapTop2: 1.5 })).toBeNull();
});

it("drops an outdated lead before the next call and expires a quiet stretch", () => {
  let now = 0;
  const calls = new Commentator(["アオバ", "コガネ"], () => now);
  calls.start();
  const tick = {
    order: [0, 1],
    leaderFraction: 0.1,
    remainingMeters: 1080,
    elapsedSeconds: 8,
    speedKph: 64,
    runnerMeters: [120, 118],
    runnerLanes: [2, 4],
    gapTop2: 2,
    fullLapsRemaining: 0,
  };
  now = 8000;
  expect(calls.current(tick)?.params?.name).toBe("アオバ");
  now += 200;
  const pass = {
    ...tick,
    leaderFraction: 0.2,
    order: [1, 0],
    elapsedSeconds: 8.2,
    remainingMeters: 960,
    runnerMeters: [238, 240],
  };
  expect(calls.current(pass)).toBeNull();
  now += 1200;
  expect(calls.current({ ...pass, elapsedSeconds: 9.4 })?.params?.name).toBe("コガネ");
  now += 3700;
  expect(calls.current({ ...pass, elapsedSeconds: 13.1 })).toBeNull();
});
