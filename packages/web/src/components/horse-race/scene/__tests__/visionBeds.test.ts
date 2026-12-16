import { expect, it } from "vitest";
import * as THREE from "three";
import { planterFringe, planterShade, trimVisionHedge, visionPlanting } from "../visionBeds";

it("画面前だけを刈り込み、点検通路の真下の柱と植え込みの継ぎ目を保つ", () => {
  const board = { x: 260, z: 81 };
  const sample = (x: number, z: number, yaw: number) => {
    const matrix = new THREE.Matrix4().makeRotationY(yaw).setPosition(board.x + x, 0, board.z + z);
    trimVisionHedge(matrix, board);
    return (end: number, y: number) => new THREE.Vector3(end, y, 0).applyMatrix4(matrix).y;
  };
  expect(sample(0, -16, 0)(0, 1.6)).toBeCloseTo(1.6);
  expect(sample(34, -2, 0)(0, 1.6)).toBeCloseTo(1.6);
  for (let x = -30; x <= 30; x += 6) {
    const a = sample(x - 3, -2, 0),
      b = sample(x + 3, -2, Math.PI);
    for (const end of [-3, 3]) {
      expect(a(end, 0)).toBeLessThanOrEqual(0);
      expect(b(end, 0)).toBeLessThanOrEqual(0);
    }
    const crown = a(3, 1.6);
    expect(crown).toBeCloseTo(b(3, 1.6));
    expect(crown).toBeGreaterThan(0.48);
    if (Math.abs(x) <= 18) expect(crown).toBeLessThan(0.8);
  }
});

it("左右の花壇は同じ描画量で異なる株を植え、土に根元を埋め、奥に高い花を配置する", () => {
  const left = [4, 1, 4, 0, 1, 6, 4],
    right = [2, 0, 6, 3, 0, 2, 3];
  const a = visionPlanting(left),
    b = visionPlanting(right);
  expect(visionPlanting(left)).toEqual(a);
  expect(a.map(p => p.x)).not.toEqual(b.map(p => p.x));
  for (const bed of [a, b]) {
    expect(bed).toHaveLength(9 * 26);
    expect(bed.every(p => Math.abs(p.x) < 3.84 && Math.abs(p.z) < 1.34)).toBe(true);
    expect(bed.every(p => p.y < 0.33 && p.y + p.height > 0.39 && p.y + p.height < 1.06)).toBe(true);
    const mean = (z: number) =>
      bed.filter(p => Math.abs(p.z - z) < 0.1).reduce((sum, p) => sum + p.y + p.height, 0) / 26;
    expect(mean(0)).toBeGreaterThan(mean(-1.2) + 0.2);
    expect(bed.filter(p => p.slot === 7).every(p => p.z > 1)).toBe(true);
  }
});

it("刈り残した草は縁石の外側に根付き、花壇の下段に収まる", () => {
  for (const side of [0, 1]) {
    const fringe = planterFringe(side);
    expect(fringe.length).toBeLessThan(70);
    expect(fringe.every(p => p.y < 0.075 && p.y + p.height > 0.075 && p.y + p.height < 0.18)).toBe(true);
    expect(fringe.every(p => Math.abs(p.x) > 4 || Math.abs(p.z) > 1.5)).toBe(true);
    // Keep breaks and clusters within the unmown strip, rather than a
    // continuous second kerb or a detached row in the mower track.
    const setback = fringe.map(p => Math.hypot(Math.max(0, Math.abs(p.x) - 4), Math.max(0, Math.abs(p.z) - 1.5)));
    expect(Math.max(...setback)).toBeLessThan(0.2);
    expect(Math.max(...setback) - Math.min(...setback)).toBeGreaterThan(0.12);
    const front = fringe.filter(p => p.z < -1.5).sort((a, b) => a.x - b.x);
    const gaps = front.slice(1).map((p, i) => p.x - front[i].x - (p.width + front[i].width) / 2);
    expect(Math.max(...gaps)).toBeGreaterThan(0.05);
    expect(Math.min(...gaps)).toBeLessThan(-0.05);
  }
});

it.each([0, Math.PI / 2, Math.PI])("花壇の接地影は斜面でも四隅を囲み、日陰側へ伸びる（回転 %f）", yaw => {
  const matrix = new THREE.Matrix4().makeRotationY(yaw).setPosition(24, 1.1, 8);
  const sun = new THREE.Vector3(1, 1, 0).normalize();
  const ground = (x: number, z: number) => 1.1 + x * 0.018 - z * 0.024;
  const positions: number[] = [],
    patches: number[] = [],
    indices: number[] = [];
  planterShade(matrix, sun, ground, positions, patches, indices);
  const points = Array.from({ length: positions.length / 3 }, (_, i) =>
    new THREE.Vector3().fromArray(positions, i * 3)
  );
  expect(points.every(p => Math.abs(p.y - ground(p.x, p.z) - 0.012) < 1e-6)).toBe(true);
  expect(points.length).toBeLessThan(250);
  const normal = new THREE.Vector3();
  const triangle = new THREE.Triangle();
  for (let i = 0; i < indices.length; i += 3) {
    triangle.set(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]);
    expect(triangle.getNormal(normal).y).toBeGreaterThan(0.99);
  }
  for (const x of [-4, 4])
    for (const z of [-1.5, 1.5]) {
      const corner = new THREE.Vector3(x, 0, z).applyMatrix4(matrix);
      expect(
        points.some((p, i) => patches[3 * i + 2] > 0.55 && Math.hypot(p.x - corner.x, p.z - corner.z) < 0.06)
      ).toBe(true);
    }
  const xs = points.map(p => p.x - 24);
  expect(-Math.min(...xs)).toBeGreaterThan(Math.max(...xs) + 0.39);
});
