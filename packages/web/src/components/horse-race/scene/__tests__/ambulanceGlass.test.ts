import { expect, it } from "vitest";
import * as THREE from "three";
import { mapAmbulanceGlass } from "../extrasTextures";

it("registers the seals on both side windows and keeps the end panes inside the cabin artwork", () => {
  // Samples from the four glass faces of course-extras.glb. Unlike the
  // sign on the body, both side panes sample a single canvas.
  const glass = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(2.53, 2.97, 1.345),
    new THREE.Vector3(2.53, 2.97, -1.345),
    new THREE.Vector3(-2.7, 2.405, -1.2805),
    new THREE.Vector3(-0.27, 2.965, 1.3955),
    new THREE.Vector3(3.28, 1.91, -1.16),
    new THREE.Vector3(2.83, 2.92, 1.16),
    new THREE.Vector3(-3.36, 2.19, -1.03),
    new THREE.Vector3(-3.36, 2.95, 1.03),
  ]);
  mapAmbulanceGlass(glass);
  const { uv, position } = glass.attributes;
  // Convert the left-side artwork back to local dimensions.
  const x = (i: number) => 3.38 - 6.73 * uv.getX(i);
  const y = (i: number) => 0.77 + 2.47 * uv.getY(i);
  for (let i = 0; i < 4; i++) {
    expect(x(i)).toBeCloseTo(position.getX(i), 5);
    expect(y(i)).toBeCloseTo(position.getY(i), 5);
  }
  expect(x(4)).toBeGreaterThan(1.19);
  expect(x(5)).toBeLessThan(2.47);
  expect(y(4)).toBeGreaterThan(2.12);
  expect(y(5)).toBeLessThan(2.91);
  expect(x(6)).toBeGreaterThan(-2.64);
  expect(x(7)).toBeLessThan(-0.26);
  expect(y(6)).toBeGreaterThan(2.39);
  expect(y(7)).toBeLessThan(2.91);
  glass.dispose();
});
