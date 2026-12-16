import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { gateStaffLayout } from "../gateStaffLayout";
import { axleHeight, axleOffset, gateWheel } from "../gateWheel";
import { gateLeaf, GATE_PIN } from "../startingGateDoor";

// The Three addons are ESM-only. Square corners conservatively enclose the
// fillets, and only the merged positions matter for clearance.
vi.mock("three/examples/jsm/geometries/RoundedBoxGeometry.js", () => ({
  RoundedBoxGeometry: class extends THREE.BoxGeometry {
    constructor(d: number, h: number, w: number) {
      super(d, h, w);
    }
  },
}));
vi.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => ({
  mergeGeometries(parts: THREE.BufferGeometry[]) {
    const positions = parts.flatMap(g => Array.from(g.getAttribute("position").array));
    return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  },
}));

it.each([1.7, 0.9])("keeps each swinging leaf clear of adjacent and opposing doors at %f m pitch", pitch => {
  const scale = pitch / 1.7;
  const pin = GATE_PIN.lateral * scale;
  for (const side of [-1, 1]) {
    const leaf = gateLeaf(side);
    const p = leaf.getAttribute("position");
    let nearest = Infinity,
      farthest = -Infinity;
    for (let i = 0; i < p.count; i++) {
      // From the shared post towards the stall centre, distance during the
      // quarter turn is pin + z cos(a) - x sin(a). Bound both arcs at once.
      const x = p.getX(i),
        z = side * scale * p.getZ(i);
      nearest = Math.min(nearest, pin - Math.hypot(Math.min(0, z), Math.max(0, x)));
      farthest = Math.max(farthest, pin + Math.hypot(Math.max(0, z), Math.min(0, x)));
    }
    leaf.dispose();
    expect(nearest).toBeGreaterThan(0);
    expect(farthest).toBeGreaterThan(nearest);
    expect(farthest).toBeLessThan(pitch / 2);
  }
});

it("seats the tyre on the ground around the existing end-frame hub", () => {
  const tyre = gateWheel();
  const positions = tyre.getAttribute("position");
  let lowest = Infinity,
    bore = Infinity,
    shoulder = 0;
  let grooves = 0;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      y = positions.getY(i),
      z = positions.getZ(i);
    const radius = Math.hypot(x, y);
    bore = Math.min(bore, radius);
    lowest = Math.min(lowest, axleHeight + y);
    shoulder = Math.max(shoulder, Math.abs(z));
    if (Math.abs(z) < 0.1 && radius < axleHeight - 0.01) grooves++;
  }
  // Hub radius 0.275, axle ends 0.98 m outboard in starting-gate.glb.
  expect(bore).toBeLessThan(0.275);
  expect(bore).toBeGreaterThan(0.23);
  expect(shoulder + axleOffset).toBeCloseTo(0.99, 2);
  expect(lowest).toBeCloseTo(0, 5);
  expect(grooves).toBeGreaterThan(0);
  tyre.dispose();
});

it("keeps gate attendants outside the exit, the wheels and the course rails", () => {
  for (const [count, pitch, half] of [
    [2, 1.7, 13.5],
    [8, 1.7, 11.5],
    [12, 1.66, 11.5],
    [16, 1.48, 13.5],
  ]) {
    const lanes = Array.from({ length: count }, (_, i) => ((count - 1) / 2 - i) * pitch);
    const staff = gateStaffLayout(lanes, pitch, half);
    expect(staff.length).toBeGreaterThanOrEqual(count / 2);
    for (const matrix of staff) {
      const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(matrix);
      const setback = Math.abs(z) - (count * pitch) / 2;
      expect(Math.abs(z) + 0.42).toBeLessThan(half);
      expect(x < -2.7 || setback > 1.2).toBe(true);
      if (Math.abs(setback - axleOffset) < 0.6) {
        expect(Math.abs(Math.abs(x) - 2.3)).toBeGreaterThan(0.9);
      }
      if (y > 0.1) {
        expect(setback).toBeCloseTo(0.74, 3);
        expect(x).toBeCloseTo(-3.42, 3);
      }
    }
  }
});
