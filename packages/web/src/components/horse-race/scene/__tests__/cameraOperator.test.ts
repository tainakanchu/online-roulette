import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { createCameraOperator } from "../cameraOperator";

it("plants both shoes on the deck and clears the tripod throughout a pan", () => {
  const { mesh, dispose } = createCameraOperator(0);
  const attr = mesh.geometry.getAttribute("position");
  const points = Array.from({ length: attr.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(attr, i));
  const sole = points.filter(v => Math.abs(v.y + 1.01) < 1e-5);
  expect(sole.some(v => v.x < -0.25)).toBe(true);
  expect(sole.some(v => v.x > 0.15)).toBe(true);
  expect(Math.min(...points.map(v => v.y))).toBeCloseTo(-1.01, 5);
  expect(Math.max(...points.map(v => v.y))).toBeLessThan(0.73);
  expect(Math.max(...points.filter(v => v.y < -0.85).map(v => Math.hypot(v.x, v.z)))).toBeLessThan(0.7);
  // The outer tripod struts taper from radius .48 on deck to the pan pivot.
  const legs = points.filter(v => v.y < -0.2);
  expect(Math.min(...legs.map(v => Math.hypot(v.x, v.z) - (0.48 * (-v.y - 0.03)) / 0.97))).toBeGreaterThan(0.04);
  dispose();
});

it("keeps the eyepiece and both controls in reach on a single draw", () => {
  const { mesh, tilt, dispose } = createCameraOperator(1);
  const { geometry, material } = mesh;
  expect(mesh.children).toHaveLength(0);
  expect(geometry.groups).toHaveLength(0);
  expect(geometry.index!.count / 3).toBeLessThan(3000);
  const attr = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const points = Array.from({ length: attr.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(attr, i));
  for (const pitch of [0, 0.041, 0.082]) {
    tilt(pitch);
    const posed = points.map((_, i) => mesh.getVertexPosition(i, new THREE.Vector3()));
    const nearest = (x: number, y: number, z: number) => {
      const target = new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(1, 0, 0), pitch);
      return Math.min(...posed.map(v => v.distanceTo(target)));
    };
    expect(nearest(-0.23, 0.45, -0.33)).toBeLessThan(0.015);
    expect(nearest(0.35, -0.08, -0.6)).toBeLessThan(0.05);
    expect(nearest(-0.2, 0.18, 0.04)).toBeLessThan(0.025);
    expect(points.every((p, i) => p.y > -0.85 || p.equals(posed[i]))).toBe(true);
  }
  expect(normal.array.every(Number.isFinite)).toBe(true);
  const releaseShape = vi.spyOn(geometry, "dispose"),
    releaseSurface = vi.spyOn(material, "dispose");
  dispose();
  expect(releaseShape).toHaveBeenCalledTimes(1);
  expect(releaseSurface).toHaveBeenCalledTimes(1);
});
