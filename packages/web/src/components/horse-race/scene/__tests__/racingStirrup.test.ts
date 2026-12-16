import { expect, it } from "vitest";
import * as THREE from "three";
import { gallopElevation, gallopPitch } from "../horseGait";
import { racingStirrup } from "../racingStirrup";
import { JockeyArticulation, STIRRUP_TREAD } from "../jockeyPose";

it("靴底と踏み面を同じ位置に置き、左右の枝と革を通す輪に隙間を残さない", () => {
  const { x, y, z } = STIRRUP_TREAD;
  const undo = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.035, 0.28, "YXZ")).invert();
  const parts = racingStirrup();
  for (const g of Object.values(parts)) {
    g.translate(-x, -y, -z).applyQuaternion(undo);
    g.computeBoundingBox();
    expect(g.getIndex()).not.toBeNull();
    expect(Object.keys(g.attributes).sort()).toEqual(["normal", "position", "uv"]);
  }
  const tread = parts.tread.boundingBox!;
  expect(tread.max.y).toBeCloseTo(0, 5);
  expect(tread.min.z).toBeLessThan(-0.05);
  expect(tread.max.z).toBeGreaterThan(0.05);
  const arch = parts.branches.boundingBox!;
  expect(arch.min.y).toBeLessThan(tread.max.y);
  expect(arch.max.y).toBeGreaterThan(parts.eye.boundingBox!.min.y);
  // Both sides of the iron should clear the 100mm wide boot sole.
  const p = parts.branches.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) < 0.024) expect(Math.abs(p.getZ(i))).toBeGreaterThan(0.05);
  }
  const strap = parts.strap.boundingBox!;
  expect(strap.min.y).toBeGreaterThan(arch.max.y);
  expect(strap.min.y).toBeLessThan(parts.eye.boundingBox!.max.y);
  expect(strap.min.z).toBeLessThan(-0.18);
  expect(strap.max.z).toBeGreaterThan(0);
  // A vertical cut through the slot must meet the leather, the crossbar
  // and then the return leaf, with both leaves touching the iron.
  const center = parts.eye.boundingBox!.getCenter(new THREE.Vector3());
  const ray = new THREE.Raycaster(center.setY(0), new THREE.Vector3(0, 1, 0));
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const cut = (g: THREE.BufferGeometry) => ray.intersectObject(new THREE.Mesh(g, material)).map(hit => hit.distance);
  const bar = cut(parts.eye),
    leather = cut(parts.strap);
  expect(bar).toHaveLength(2);
  expect(leather).toHaveLength(4);
  expect(Math.abs(leather[1] - bar[0])).toBeLessThan(0.001);
  expect(Math.abs(leather[2] - bar[1])).toBeLessThan(0.001);
  material.dispose();
  Object.values(parts).forEach(g => g.dispose());
});

it("追い出しから入線後まで、左右の鐙革がブーツの脛を突き抜けない", () => {
  const parts = racingStirrup();
  const leather = parts.strap.getAttribute("position");
  const p = new THREE.Vector3(),
    nearest = new THREE.Vector3(),
    shin = new THREE.Line3();
  let closest = Infinity;
  for (const seed of [47, 1442007589, 3303216448]) {
    const rider = new JockeyArticulation(new THREE.Group(), seed);
    for (const [speed, runOut] of [
      [17, 0],
      [16, 0.75],
      [11, 1],
    ]) {
      for (let frame = 0; frame < 24; frame++) {
        const phase = (frame * Math.PI) / 12;
        rider.pose({
          phase,
          speed,
          runOut,
          effort: 1 - runOut,
          neckPitch: 0.6,
          bodyLift: gallopElevation(phase, speed / 16),
          bodyPitch: gallopPitch(phase, speed / 16),
        });
        for (const leg of rider.sides) {
          shin.set(leg.ankle.position, leg.knee.position);
          for (let i = 0; i < leather.count; i++) {
            p.fromBufferAttribute(leather, i).z *= leg.side;
            shin.closestPointToPoint(p, true, nearest);
            closest = Math.min(closest, p.distanceTo(nearest));
          }
        }
      }
    }
  }
  // The front of the boot is about 59 mm from the axis at mid-shin.
  expect(closest).toBeGreaterThan(0.059);
  Object.values(parts).forEach(g => g.dispose());
});
