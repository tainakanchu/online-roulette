import { expect, it } from "vitest";
import { pavilionSpectators } from "../pavilionSpectators";
import { pavilion, pavilionEntrances } from "../infieldLayout";
import { gestures } from "../spectatorMotion";

const ground = (x: number, z: number) => (x - z) * 0.001;
const { models, portraits } = pavilionSpectators(ground);
const crowd = [...portraits, ...models.map(v => ({ ...v, y: v.terraceY! }))];
const edge = pavilion.z - pavilion.depth / 2;

it("keeps the footing, shoulder clearance, roof exits and stair approaches clear", () => {
  let clearance = Infinity;
  for (const [i, { x, y, z }] of crowd.entries()) {
    const dx = Math.abs(x - pavilion.x);
    expect(dx).toBeLessThan(pavilion.width / 2);
    expect(z).toBeGreaterThan(119.5);
    if (z < edge - 2.33) {
      expect(y).toBe(ground(x, z));
      if (dx >= 35.2 && dx <= 47.2) expect(z).toBeLessThan(edge - 5.46);
    } else {
      expect(y).toBe(4.23);
      expect(z).toBeGreaterThan(edge - 1.87);
      expect(dx < 42.8 || dx > 47.2).toBe(true);
      for (const column of [14, 22, 30, 38, 46]) {
        expect(Math.hypot(dx - column, z - edge + 1.42)).toBeGreaterThan(0.46);
      }
    }
    for (let j = 0; j < i; j++) {
      clearance = Math.min(clearance, Math.hypot(x - crowd[j].x, z - crowd[j].z));
    }
  }
  expect(clearance).toBeGreaterThan(0.61);
});

it("mixes spectators who can follow the horses into both front rows, repeatably", () => {
  expect(pavilionSpectators(ground)).toEqual({ models, portraits });
  expect(models.length).toBeLessThan(90);
  for (const deck of [false, true]) {
    const front = models.filter(v => (v.terraceY === 4.23) === deck);
    expect(new Set(front.map(v => v.gesture))).toEqual(new Set(gestures));
    expect(front.every(v => v.infield && Math.cos(v.yaw) < -0.8 && v.throwAt > 100)).toBe(true);
  }
});

it("leaves gaps between parties and lets people watch the race from different depths", () => {
  const lawn = crowd.filter(v => v.z < edge - 2.33).sort((a, b) => a.x - b.x);
  const gaps = lawn.slice(1).filter((v, i) => v.x - lawn[i].x > 2);
  expect(gaps.length).toBeGreaterThan(3);
  const active = models.filter(v => v.z < edge - 2.33);
  expect(active.filter(v => v.z < edge - 6.5).length).toBeGreaterThan(8);
  expect(active.filter(v => v.z > edge - 5.5).length).toBeGreaterThan(8);
  expect(lawn.some(a => lawn.some(b => Math.abs(b.x - a.x) < 0.5 && b.z - a.z > 1.4))).toBe(true);
});

it.each([0, 9, 112, 411, 2048, 4067])("respects lawn capacity and stair clearance with seed %i", seed => {
  const { models, portraits } = pavilionSpectators(ground, seed);
  const lawn = [...models, ...portraits].filter(v => v.z < edge - 2.33);
  expect(lawn).toHaveLength(198);
  expect(models.filter(v => v.z < edge - 2.33)).toHaveLength(42);
  let closest = Infinity;
  for (const [i, { x, z }] of lawn.entries()) {
    expect(pavilionEntrances.every(door => Math.abs(door - x) >= 1.49)).toBe(true);
    const dx = Math.abs(x - pavilion.x);
    expect(dx).toBeLessThan(pavilion.width / 2);
    expect(z).toBeGreaterThan(119.5);
    if (dx >= 35.2 && dx <= 47.2) expect(z).toBeLessThan(edge - 5.46);
    for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(x - lawn[j].x, z - lawn[j].z));
  }
  expect(closest).toBeGreaterThan(0.61);
});
