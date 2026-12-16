import { expect, it } from "vitest";
import * as THREE from "three";
import { boundaryHouses } from "../courseBoundary";
import { racePlantings } from "../infieldLayout";
import { distantBlocks, residentialBlocks } from "../residentialBlocks";

it("stacks low residential streets beyond the third turn without covering trees, homes or the road", () => {
  const street = distantBlocks().filter(p => p.street);
  const houses = boundaryHouses(),
    trees = racePlantings();
  expect(street.filter(p => p.floors === 2).length).toBeGreaterThan(40);
  expect(street.filter(p => p.floors > 2).length).toBeGreaterThan(6);
  let streetGap = Infinity;
  for (const p of street) {
    expect(trees.some(t => Math.hypot(t.x - p.x, t.z - p.z) < p.radius + 0.8)).toBe(false);
    expect(houses.some(h => Math.hypot(h.x - p.x, h.z - p.z) < h.radius + p.radius)).toBe(false);
    // Include the rotated gable ends when measuring the road clearance.
    const angle = p.yaw + Math.atan2(0.6, 0.8);
    const reach = (Math.abs(Math.sin(angle)) * (p.width + 0.8)) / 2 + (Math.abs(Math.cos(angle)) * (p.depth + 1)) / 2;
    streetGap = Math.min(streetGap, Math.abs(0.8 * p.z - 0.6 * p.x - 389) - reach);
  }
  expect(streetGap).toBeGreaterThan(2.5);
});

it("leaves clearance between distant rooflines, including the corners of adjoining streets", () => {
  const plots = distantBlocks();
  expect(plots.length).toBeGreaterThan(200);
  let gap = Infinity;
  plots.forEach((p, i) => {
    for (let j = 0; j < i; j++) {
      const q = plots[j];
      gap = Math.min(gap, Math.hypot(p.x - q.x, p.z - q.z) - p.radius - q.radius);
    }
    // The block height should still correspond to residential floor heights.
    expect(Math.round(p.height / 3)).toBe(p.floors);
  });
  expect(gap).toBeGreaterThan(1);
});

it("keeps rooflines and details inside their plots in three instanced batches", () => {
  const facade = new THREE.MeshStandardMaterial();
  const district = residentialBlocks(facade);
  const plots = distantBlocks();
  const m = new THREE.Matrix4(),
    v = new THREE.Vector3();
  let margin = Infinity;
  for (const mesh of [district.walls, district.roofs, district.penthouses]) {
    expect(mesh.count).toBeGreaterThan(0);
    expect(mesh.count).toBeLessThanOrEqual(mesh.instanceMatrix.count);
    for (let i = 0; i < mesh.count; ++i) {
      mesh.getMatrixAt(i, m);
      v.setFromMatrixPosition(m);
      const plot = plots.find(p => Math.hypot(v.x - p.x, v.z - p.z) < p.radius)!;
      for (const x of [-0.5, 0.5])
        for (const z of [-0.5, 0.5]) {
          v.set(x, 0, z).applyMatrix4(m);
          margin = Math.min(margin, plot.radius - Math.hypot(v.x - plot.x, v.z - plot.z));
        }
    }
  }
  expect(margin).toBeGreaterThan(0);
  district.dispose();
  facade.dispose();
});

it("leaves clearance for the stairwell glazing and both short elevations", () => {
  const facade = new THREE.MeshStandardMaterial();
  const district = residentialBlocks(facade);
  const { walls, penthouses } = district;
  const frontage = walls.geometry.getAttribute("frontage");
  const solids = Array.from({ length: penthouses.count }, (_, i) => {
    const m = new THREE.Matrix4();
    penthouses.getMatrixAt(i, m);
    const size = new THREE.Vector3().setFromMatrixScale(m);
    return { inverse: m.invert(), size };
  });
  const matrix = new THREE.Matrix4(),
    sample = new THREE.Vector3(),
    local = new THREE.Vector3();
  let stairs = 0,
    clearance = Infinity;
  for (let i = 0; i < walls.count; ++i) {
    const row = frontage.getZ(i);
    if (row === 5) continue; // Detached house.
    walls.getMatrixAt(i, matrix);
    const landing = row === 7;
    if (landing) stairs++;
    const levels = frontage.getY(i);
    for (const sign of [-0.5, 0.5]) {
      // Probe the centre of the top-floor window in each direction.
      sample.set(landing ? 0 : sign, 0.5 - 0.5 / levels, landing ? sign : 0).applyMatrix4(matrix);
      for (const { inverse, size } of solids) {
        local.copy(sample).applyMatrix4(inverse);
        if (Math.abs(local.y) > 0.5 || Math.abs(landing ? local.x : local.z) > 0.5) continue;
        const gap = landing ? (Math.abs(local.z) - 0.5) * size.z : (Math.abs(local.x) - 0.5) * size.x;
        clearance = Math.min(clearance, gap);
      }
    }
  }
  expect(stairs).toBeGreaterThan(0);
  expect(clearance).toBeGreaterThan(0.18);
  district.dispose();
  facade.dispose();
});

it("varies the skyline above the results board without changing it between races", () => {
  const street = () => distantBlocks().filter(p => p.z >= 576 && p.x > 190 && p.x < 400 && p.floors > 2);
  const blocks = street();
  expect(street()).toEqual(blocks);
  expect(new Set(blocks.map(p => p.style)).size).toBeGreaterThanOrEqual(3);
  const heights = blocks.map(p => p.height);
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(6);
});
