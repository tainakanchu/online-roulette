import { expect, it } from "vitest";
import * as THREE from "three";
import { CoatShade } from "../coatShade";
import { JockeyArticulation } from "../jockeyPose";
import { SOLE_CENTER, SOLE_DEPTH } from "../hoofSupport";

it("tracks the lower jaw and both upper forelegs before a camera cut updates the world matrices", () => {
  const shade = new CoatShade();
  const body = new THREE.Group(),
    neck = new THREE.Group(),
    head = new THREE.Group();
  body.add(neck);
  neck.add(head);
  body.position.set(32, 5, -47);
  body.rotation.set(0.17, 0.94, -0.12);
  neck.position.set(0.78, 1.58, 0);
  head.position.x = 0.98;
  const [cheek, chin, left, right] = shade.uForehand.value;
  const near = new THREE.Vector3(0.64, 1.28, -0.26),
    far = new THREE.Vector3(0.49, 1.18, 0.22);
  for (const t of [0, 1, 0.45, 0]) {
    neck.rotation.set(0.02, 0.1 * t, 0.92 - 0.53 * t);
    head.rotation.set(-0.04 * t, 0.06, -1.63 + 0.28 * t);
    near.x = 0.6 + t * 0.085;
    far.z = 0.24 - t * 0.044;
    shade.setForehand(neck, head, near, far);
    const local = (x: number, y: number) => body.worldToLocal(head.localToWorld(new THREE.Vector3(x, y, 0)));
    expect(cheek.distanceTo(local(0.19, -0.062))).toBeLessThan(1e-10);
    expect(chin.distanceTo(local(0.59, -0.039))).toBeLessThan(1e-10);
    expect(left).toEqual(near);
    expect(right).toEqual(far);
  }
});

it("keeps the shade volumes on the folded cannon and tilted shoe in body space", () => {
  const shade = new CoatShade();
  const frame = new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(0.32, 0.66, -0.23);
  const foot = new THREE.Matrix4().makeTranslation(0, -0.485, 0);
  shade.setCannon(2, frame, foot);
  frame.multiply(foot).multiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2));
  shade.setHoof(2, frame);
  frame.identity();
  const points = shade.uLegs.value;
  expect(points[6]).toEqual(new THREE.Vector3(0.32, 0.66, -0.23));
  expect(points[7].x).toBeCloseTo(0.805);
  expect(points[7].y).toBeCloseTo(0.66);
  expect(points[8].x).toBeCloseTo(0.805 + SOLE_CENTER);
  expect(points[8].y).toBeCloseTo(0.66 - SOLE_DEPTH + 0.048);
  expect(points.filter(p => p.lengthSq() > 0)).toHaveLength(3);
});

it("tracks the actual horse-local limbs after a cut and keeps each horse independent", () => {
  const rider = new JockeyArticulation(new THREE.Group(), 77);
  const other = new JockeyArticulation(new THREE.Group(), 82);
  const shade = new CoatShade(),
    second = new CoatShade();
  expect(shade.uMounted.value).toBe(false);
  shade.bind(rider.sides);
  second.bind(other.sides);
  expect(shade.uMounted.value).toBe(true);
  const fixed = second.uRider.value.map(v => v.clone());
  const sample = (phase: number) => {
    rider.pose({ phase, speed: 16, effort: 1, bodyLift: -0.03, bodyPitch: 0.015, neckPitch: 0.52 });
    const joints = shade.uRider.value;
    expect(joints).toHaveLength(12);
    for (const [i, { hip, knee, ankle, shoulder, elbow, grip }] of rider.sides.entries()) {
      expect(joints.slice(6 * i, 6 * (i + 1))).toEqual(
        [hip, knee, ankle, shoulder, elbow, grip].map(bone => bone.position)
      );
    }
    return joints.map(point => point.clone());
  };
  const reaching = sample(1.68);
  expect(sample(4.07)[5].distanceTo(reaching[5])).toBeGreaterThan(0.005);
  expect(sample(1.68)).toEqual(reaching);
  expect(second.uRider.value).toEqual(fixed);
});
