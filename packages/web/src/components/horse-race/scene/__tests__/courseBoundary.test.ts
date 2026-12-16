import { expect, it } from "vitest";
import { nearestCoursePoint } from "../../../../utils/trackPath";
import { boundaryHouses, boundaryPoles, gardenLanes, parkingBays, streetPoles, vergeGardens } from "../courseBoundary";
import { racePlantings } from "../infieldLayout";

it.each([0, 3])("外周の路地はつながり、生垣と出入口が走路や引込線に近づかない（%i）", side => {
  const plots = vergeGardens(side);
  expect(plots.length).toBeGreaterThan(8);
  for (const [index, { x, z, dx, dz, width, entrance, road }] of plots.entries()) {
    expect(entrance).toBeGreaterThan(3);
    for (const u of [0, width, width + entrance]) {
      expect(nearestCoursePoint(x + dx * u + dz * 7, z + dz * u - dx * 7).clearance).toBeGreaterThan(30);
    }
    const next = plots[index + 1];
    if (next) {
      expect(x + dx * (width + entrance) - dz * road).toBeCloseTo(next.x - dz * next.road);
      expect(z + dz * (width + entrance) + dx * road).toBeCloseTo(next.z + dx * next.road);
    }
  }
});

it("keeps the buildings and power line behind the course and its start chutes", () => {
  const plots = boundaryHouses(),
    poles = boundaryPoles();
  expect(plots.length).toBeGreaterThan(0);
  expect(poles.length).toBeGreaterThan(0);
  for (const p of plots) {
    expect(nearestCoursePoint(p.x, p.z).clearance - p.radius).toBeGreaterThanOrEqual(30);
  }
  for (const p of poles) expect(nearestCoursePoint(p.x, p.z).clearance).toBeGreaterThanOrEqual(30);
});

it("keeps roof edges apart and trunks outside the residential plots", () => {
  const plots = boundaryHouses(),
    trees = racePlantings();
  plots.forEach((p, index) => {
    for (const other of plots.slice(index + 1)) {
      expect(Math.hypot(p.x - other.x, p.z - other.z)).toBeGreaterThanOrEqual(p.radius + other.radius);
    }
    expect(trees.some(t => Math.hypot(t.x - p.x, t.z - p.z) <= p.radius)).toBe(false);
  });
});

it("routes the residential lane and covered bays between the existing poles, trees and houses", () => {
  const obstacles = [...streetPoles(), ...racePlantings(), ...boundaryHouses()];
  let laneGap = Infinity,
    bayGap = Infinity;
  for (const obstacle of obstacles) {
    const { x, z } = obstacle;
    const u = 0.8 * x + 0.6 * z,
      v = 0.8 * z - 0.6 * x;
    const angle = "angle" in obstacle ? obstacle.angle + Math.atan2(0.6, 0.8) : 0;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const w = "width" in obstacle ? obstacle.width / 2 + 0.5 : 0.21;
    const d = "depth" in obstacle ? obstacle.depth / 2 + 0.55 : 0.21;
    const du = w * Math.abs(c) + d * Math.abs(s),
      dv = w * Math.abs(s) + d * Math.abs(c);
    for (const [a, b, width] of parkingBays)
      bayGap = Math.min(bayGap, Math.max(Math.abs(a - u) - width / 2 - du, Math.abs(b - v) - 2.6 - dv));
    for (const lane of gardenLanes) {
      for (let i = 1; i < lane.length; i++) {
        const [a, b] = lane[i - 1],
          [end, far] = lane[i];
        if (end < u - du || a > u + du) continue;
        // Project the roof onto the perpendicular of the sloping verge.
        const slope = (far - b) / (end - a);
        const reach = w * Math.abs(s + slope * c) + d * Math.abs(c - slope * s);
        laneGap = Math.min(laneGap, Math.abs(v - b - slope * (u - a)) - reach);
      }
    }
  }
  expect(laneGap).toBeGreaterThan(1.75);
  expect(bayGap).toBeGreaterThan(0);
});

it("routes the lane cable between roofs and keeps the perimeter circuit continuous", () => {
  const houses = boundaryHouses(),
    poles = streetPoles(),
    front = boundaryPoles();
  for (let i = 1; i < front.length; i++) expect(front[i].s - front[i - 1].s).toBeLessThanOrEqual(32);
  expect(poles.filter(p => p.drop).length).toBeGreaterThan(5);
  let gap = Infinity;
  for (const [index, p] of poles.entries()) {
    expect(nearestCoursePoint(p.x, p.z).clearance).toBeGreaterThan(50);
    const drop = p.drop;
    if (drop) {
      expect(drop.y).toBeGreaterThan(4.3);
      expect(houses.some(h => Math.hypot(drop.x - h.x, drop.z - h.z) < h.radius)).toBe(true);
    }
    const q = poles[index + 1];
    if (!q) continue;
    const dx = q.x - p.x,
      dz = q.z - p.z;
    for (const h of houses) {
      const t = Math.max(0, Math.min(1, ((h.x - p.x) * dx + (h.z - p.z) * dz) / (dx * dx + dz * dz)));
      gap = Math.min(gap, Math.hypot(p.x + t * dx - h.x, p.z + t * dz - h.z) - h.radius);
    }
  }
  expect(gap).toBeGreaterThan(0.4);
});
