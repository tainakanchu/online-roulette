import { expect, it } from "vitest";
import {
  courseGraphic,
  distancePosts,
  fieldMarkers,
  fieldDirectionInView,
  FieldTurn,
  turnMarker,
} from "../broadcastLayout";

it.each([2, 3, 16, 18])("keeps all %i numbers in rank order, legible in a packed finish", count => {
  const runners = Array.from({ length: count }, (_, i) => ({
    meters: i === 0 ? 600 : 575 - 0.01 * i,
    laneFraction: (i % 3) * 0.02,
  }));
  const { radius, points } = fieldMarkers(runners, 340, 54, 11);
  points.forEach((point, i) => {
    expect(point.x).toBeGreaterThanOrEqual(radius);
    expect(point.x + radius * 1.38).toBeLessThanOrEqual(340);
    if (i > 0) expect(point.x).toBeLessThanOrEqual(points[i - 1].x);
    for (const other of points.slice(i + 1)) {
      expect(Math.hypot(point.x - other.x, point.y - other.y)).toBeGreaterThan(2 * radius);
    }
  });
});

it("tracks the starting chute and the finish uphill on the selected course", () => {
  const map = courseGraphic("dirt", 1200);
  for (let m = 0; m <= 1200; m++) {
    const p = map.at(m);
    expect(p.x).toBeGreaterThan(-0.001);
    expect(p.x).toBeLessThan(1.001);
    expect(p.y).toBeGreaterThan(-0.001);
    expect(p.y).toBeLessThan(1.001);
  }
  expect(map.gradeAt(1200 - 125)).toBe(2);
  expect(map.at(1210)).toEqual(map.finish);
});

it("follows the horse's projected travel and holds the last side in a head-on shot", () => {
  const centered = { x: 0, z: -30 };
  expect(fieldDirectionInView(centered, { x: 1, z: 0 }, -1)).toBe(1);
  expect(fieldDirectionInView(centered, { x: -1, z: 0 }, 1)).toBe(-1);
  expect(fieldDirectionInView(centered, { x: 0.04, z: 1 }, -1)).toBe(-1);
  expect(fieldDirectionInView({ x: -9, z: -30 }, { x: 0, z: 1 }, 1)).toBe(-1);
});

it("turns along an arc, preserves the current pose on a second cut and settles on the new side", () => {
  const turn = new FieldTurn(),
    p = { x: 180, y: 23 };
  turn.face(-1, 100);
  const mark = (t: number) => turnMarker(p, 200, 64, 10, turn.sample(t));
  expect(mark(100).x).toBe(20);
  turn.face(1, 200);
  expect(mark(200).x).toBe(20);
  const middle = mark(560);
  expect(middle.x).toBeGreaterThan(35);
  expect(middle.x).toBeLessThan(165);
  expect(middle.y).toBeGreaterThan(p.y);
  turn.face(-1, 560);
  expect(mark(560)).toEqual(middle);
  expect(mark(1280).x).toBe(20);
  expect(turn.active(1280)).toBe(false);
});

it("moves the 900 m post past each bib at its crossing, including between leaderboard updates", () => {
  const runners = [498, 488, 482].map(meters => ({ meters, laneFraction: 0.4 }));
  const points = [
    { x: 277, y: 20 },
    { x: 155, y: 34 },
    { x: 62, y: 40 },
  ];
  const marker = (lead: number) => distancePosts(runners, points, 320, 1400, lead).find(p => p.remaining === 900);
  expect(marker(500)?.x).toBe(277);
  expect(marker(505)?.x).toBeGreaterThan(155);
  expect(marker(505)?.x).toBeLessThan(277);
  expect(marker(510)?.x).toBe(155);
  expect(marker(516)?.x).toBe(62);
  expect(marker(540)).toBeUndefined();
  expect(distancePosts([], [], 320, 1400, 0)).toEqual([]);
});
