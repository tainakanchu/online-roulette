import { expect, it } from "vitest";
import { DirtSpray } from "../dirtSpray";

it("leaves the turf chute, the leader and horses outside the spray clean", () => {
  const offsets = [0, 4, 4, 18, 1];
  const spray = new DirtSpray(
    5,
    20,
    (i, t) => Math.max(0, (t - 6) * 16 - offsets[i]),
    i => (i === 2 ? 3 : 0)
  );
  expect(spray.at(1, 6)).toBe(0);
  expect(spray.at(1, 20)).toBeGreaterThan(0.4);
  for (const i of [0, 2, 3, 4]) expect(spray.at(i, 20)).toBe(0);
});

it("holds deposits after changing lane and can seek backward without accumulating a second time", () => {
  const spray = new DirtSpray(
    2,
    30,
    (i, t) => 30 + t * 16 - i * 4,
    (i, t) => (t < 15 ? 0 : 4 * i)
  );
  const mid = spray.at(1, 7.25);
  expect(mid).toBeGreaterThan(0);
  expect(mid).toBeCloseTo((spray.at(1, 7) + spray.at(1, 7.5)) / 2, 7);
  expect(spray.at(1, 35)).toBe(spray.at(1, 15));
  expect(spray.at(1, -1)).toBe(0);
  expect(spray.at(1, 7.25)).toBe(mid);
});
