import { expect, it } from "vitest";
import * as THREE from "three";
import { canopyExposure, patrolTowerShade } from "../sceneryShade";

it("shades branches under the neighbouring crown but leaves the crest and isolated trees open", () => {
  const small = { x: 23, z: 10, height: 5 };
  const tall = { x: 18, z: 10, height: 10 };
  const land = (x: number) => (x < 22 ? 1 : 0);
  const sun = new THREE.Vector3(-1, 1, 0).normalize();
  const light = canopyExposure([small, tall], sun, land);
  expect(light(small, 23, 2.9, 10)).toBeLessThan(0.4);
  expect(light(small, 23, 8.3, 10)).toBe(1);
  expect(light(tall, 18, 7.9, 10)).toBe(1);
  const reverse = canopyExposure([tall, small], new THREE.Vector3(1, 1, 0), land);
  expect(reverse(small, 23, 2.9, 10)).toBe(1);
  expect(reverse(tall, 18, 7.9, 10)).toBe(1);
});

it.each([0, 0.7, Math.PI])("keeps contacts on the patrol tower feet as the tower turns by %f", yaw => {
  const tower = new THREE.Matrix4().makeRotationY(yaw).setPosition(39, 1, -26);
  const sun = new THREE.Vector3(-0.53, 0.704, -0.47).normalize();
  const centers: THREE.Vector3[] = [];
  patrolTowerShade(tower, sun, (matrix, center) => {
    centers.push(center.clone().applyMatrix4(matrix));
  });
  for (const x of [-0.8, 0.8])
    for (const z of [-0.8, 0.8]) {
      const foot = new THREE.Vector3(x, 0, z).applyMatrix4(tower);
      expect(centers.some(p => p.distanceTo(foot) < 1e-6)).toBe(true);
      const shade = foot.clone().addScaledVector(new THREE.Vector3(sun.x, 0, sun.z), -1.35 / sun.y);
      expect(centers.some(p => p.distanceTo(shade) < 1e-6)).toBe(true);
    }
});
