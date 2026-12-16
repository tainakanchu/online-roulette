import { expect, it } from "vitest";
import * as THREE from "three";
import { horseBlink } from "../horseCoat";
import { racingGoggle } from "../jockeyHeadgear";

it("closes each eye quickly, opens it more slowly and reproduces it on a seek", () => {
  const seed = 3101127333;
  const read = (frame: number) => horseBlink(frame / 120, seed);
  const frames = Array.from({ length: 1200 }, (_, i) => read(i));
  const peak = frames.findIndex(value => value > 0.99);
  // Shallower blinks can precede the first full one.
  const start = frames.lastIndexOf(0, peak) + 1;
  const end = frames.findIndex((value, i) => i > peak && value === 0);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(peak).toBeGreaterThan(start);
  expect(end - peak).toBeGreaterThan(peak - start);
  expect((end - peak) / (peak - start)).toBeCloseTo(2, 0);
  expect(end - start).toBeGreaterThan(47);
  expect(end - start).toBeLessThan(66);
  expect(read(peak)).toBe(frames[peak]);
  expect(horseBlink(peak / 120, seed + 1)).toBe(0);
});

it("個体ごとに浅い瞬きと深い瞬きを混ぜ、全力疾走では全閉を減らす", () => {
  const atRest: number[] = [],
    running: number[] = [];
  for (const seed of [3101127333, 3741071818, 3303216448, 2475652791]) {
    for (const gallop of [0, 1]) {
      const frames = Array.from({ length: 7201 }, (_, i) => horseBlink(i / 120, seed, gallop));
      const peaks = frames.filter((v, i) => v > 0 && frames[i - 1] < v && v >= frames[i + 1]);
      expect(peaks.length).toBeGreaterThan(14);
      expect(peaks.length).toBeLessThan(24);
      expect(Math.min(...frames)).toBe(0);
      expect(Math.max(...frames)).toBeLessThanOrEqual(1);
      (gallop ? running : atRest).push(...peaks);
    }
  }
  const complete = (peaks: number[]) => peaks.filter(p => p > 0.99).length;
  expect(complete(atRest) / atRest.length).toBeGreaterThan(0.2);
  expect(complete(atRest) / atRest.length).toBeLessThan(0.5);
  expect(complete(running)).toBeGreaterThan(0);
  expect(complete(running) / running.length).toBeLessThan(0.12);
  expect(atRest.some(p => p < 0.3)).toBe(true);
  expect(atRest.some(p => p > 0.35 && p < 0.65)).toBe(true);
});

it("curves both goggle seals away from the bridge and keeps them symmetric", () => {
  const left = racingGoggle(-1),
    right = racingGoggle(1);
  for (const part of ["lens", "gasket", "vent"] as const) {
    const near = left[part],
      far = right[part];
    near.computeBoundingBox();
    far.computeBoundingBox();
    const a = near.boundingBox!,
      b = far.boundingBox!;
    expect(a.min.y).toBeCloseTo(b.min.y);
    expect(a.max.y).toBeCloseTo(b.max.y);
    expect(a.min.z).toBeCloseTo(-b.max.z);
    const p = near.getAttribute("position");
    let nose = 0,
      temple = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.getZ(i) > 0.035) nose = Math.min(nose, p.getY(i));
      if (p.getZ(i) < -0.035) temple = Math.min(temple, p.getY(i));
    }
    if (part === "vent") expect(a.max.z).toBeLessThan(-0.018);
    else expect(nose).toBeGreaterThan(temple);
    near.dispose();
    far.dispose();
  }
});

it.each([
  [-1, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [1, 1],
])("seats each temple vent flush against a single outward-facing lens (side %d, fit %i)", (side, fit) => {
  const { lens, vent, gasket } = racingGoggle(side, fit);
  const normal = lens.getAttribute("normal");
  let forward = 1;
  for (let i = 0; i < normal.count; i++) forward = Math.min(forward, normal.getX(i));
  expect(forward).toBeGreaterThan(0);

  const glass = new THREE.Mesh(lens, new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(-1, 0, 0);
  const p = vent.getAttribute("position");
  let min = Infinity,
    max = -Infinity;
  for (let i = 0; i < p.count; i++) {
    ray.ray.origin.set(0.04, p.getY(i), p.getZ(i));
    const [hit] = ray.intersectObject(glass);
    expect(hit).toBeDefined();
    const clearance = p.getX(i) - hit.point.x;
    min = Math.min(min, clearance);
    max = Math.max(max, clearance);
  }
  expect(min).toBeLessThan(0);
  expect(min).toBeGreaterThan(-0.001);
  expect(max).toBeLessThan(0.003);
  expect(max).toBeGreaterThan(0.002);
  glass.material.dispose();
  lens.dispose();
  vent.dispose();
  gasket.dispose();
});
