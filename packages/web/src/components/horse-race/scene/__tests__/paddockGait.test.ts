import { expect, it } from "vitest";
import * as THREE from "three";
import { GroomGait } from "../paddockGait";

it("keeps the heel or toe grounded and the stance foot stationary through a full walk", () => {
  const gait = new GroomGait();
  const heel = new THREE.Vector3(),
    toe = new THREE.Vector3();
  let flat = 0,
    maxLift = 0,
    maxError = 0,
    maxSlide = 0;
  for (let i = 0; i < 200; i++) {
    const phase = i / 200;
    gait.pose(phase, 1, phase);
    for (const limb of [gait.left, gait.right]) {
      const foot = limb.shoe;
      heel.set(-0.064, -0.078, 0).applyQuaternion(foot.quaternion).add(foot.position);
      toe.set(0.187, -0.078, 0).applyQuaternion(foot.quaternion).add(foot.position);
      const contact = Math.min(heel.y, toe.y);
      maxError = Math.max(maxError, -contact, Math.abs(limb.shin.position.distanceTo(foot.position) - 0.426));
      maxLift = Math.max(maxLift, contact);
      if (limb === gait.left && phase > 0.15 && phase < 0.4) {
        const x = heel.x + 1.28 * phase;
        if (flat) maxSlide = Math.max(maxSlide, Math.abs(flat - x));
        flat = x;
      }
    }
  }
  expect(maxError).toBeLessThan(0.003);
  expect(maxLift).toBeGreaterThan(0.065);
  expect(maxSlide).toBeLessThan(0.001);
});

it("keeps both grips fixed to their gloves as the bit rises and the procession stops", () => {
  const gait = new GroomGait();
  const target = new THREE.Vector3();
  let stretch = 0,
    slip = 0;
  for (let i = 0; i < 200; i++) {
    const speed = i < 100 ? 1.52 : 0;
    gait.walk(speed / 60, speed, 1 / 60, 1.04, 3, 1.25 + 0.35 * Math.sin(i / 12));
    for (const arm of [gait.left, gait.right]) {
      target.set(0.071, 0, 0).applyQuaternion(arm.glove.quaternion).add(arm.glove.position);
      slip = Math.max(slip, target.distanceTo(arm === gait.left ? gait.slack : gait.grip));
      stretch = Math.max(stretch, Math.abs(arm.forearm.position.distanceTo(arm.glove.position) - 0.258));
    }
  }
  expect(slip).toBeLessThan(1e-6);
  expect(stretch).toBeLessThan(0.002);
  expect(gait.left.shoe.position.x).toBeCloseTo(0, 4);
  expect(gait.right.shoe.position.x).toBeCloseTo(0, 4);
});

function sole(shoe: THREE.Bone, x: number) {
  return new THREE.Vector3(x, -0.078, 0).applyQuaternion(shoe.quaternion).add(shoe.position);
}

it.each([0, 1 / 17, -1 / 5])("keeps the sole planted as the path bends to curvature %s", curvature => {
  const gait = new GroomGait();
  let x = 0,
    z = 0,
    heading = 0,
    slip = 0,
    pushes = 0;
  const anchors = [-0.064, 0.187].map(x => ({ x, last: new THREE.Vector3(), planted: false }));
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 360; i++) {
    const distance = (i < 180 ? 1.42 : 1.57) / 60;
    const k = i < 160 || i >= 280 ? 0 : curvature;
    const turn = distance * k;
    const forward = k ? Math.sin(turn) / k : distance;
    const sideways = k ? (1 - Math.cos(turn)) / k : 0;
    gait.walk(distance, 1.52, 1 / 60, 1, 4, 1.85, 1, 0.72, { forward, sideways, turn });
    heading += turn;
    x += forward * Math.cos(heading) + sideways * Math.sin(heading);
    z += sideways * Math.cos(heading) - forward * Math.sin(heading);
    for (const anchor of anchors) {
      const p = sole(gait.left.shoe, anchor.x);
      p.applyAxisAngle(up, heading).add(new THREE.Vector3(x, 0, z));
      const down = p.y < 1e-7;
      if (i > 90 && down && anchor.planted) {
        slip = Math.max(slip, anchor.last.distanceTo(p));
        if (gait.left.shoe.rotation.z < -0.3) pushes++;
      }
      anchor.last.copy(p);
      anchor.planted = down;
    }
  }
  expect(pushes).toBeGreaterThan(10);
  expect(slip).toBeLessThan(1e-5);
});

it("extends the supporting leg and carries velocity across release and heel strike", () => {
  const gait = new GroomGait();
  const { thigh, shin, shoe } = gait.left;
  const bend = (phase: number) => {
    gait.pose(phase, 1, 0);
    return THREE.MathUtils.radToDeg(
      shin.position.clone().sub(thigh.position).angleTo(shoe.position.clone().sub(shin.position))
    );
  };
  expect(bend(0.26)).toBeLessThan(16);
  expect(bend(0.26)).toBeGreaterThan(5);
  expect(bend(0.69)).toBeGreaterThan(55);
  const dt = 1 / 2000;
  let maxDelta = 0;
  for (const joint of [shin, shoe]) {
    const before = new THREE.Vector3(),
      current = new THREE.Vector3(),
      velocity = new THREE.Vector3();
    for (let i = -2; i < 2000; i++) {
      const t = (1 + i * dt) % 1;
      gait.pose(t, 1, t);
      current.subVectors(joint.position, before).divideScalar(dt);
      if (i >= 0) maxDelta = Math.max(maxDelta, current.distanceTo(velocity));
      before.copy(joint.position);
      velocity.copy(current);
    }
  }
  expect(maxDelta).toBeLessThan(0.08);
});

it("sets the free foot down before collecting the supporting foot at a halt", () => {
  let air = 0,
    penetration = 0,
    stretch = 0;
  for (let seed = 1; seed <= 18; seed++) {
    const gait = new GroomGait();
    for (let frame = 0; frame < 120; frame++) {
      const speed = frame < 71 ? 1.52 : 0;
      gait.walk(speed / 60, speed, 1 / 60, 1.05, seed, 1.87, 1.18, 0.77);
      let contact = Infinity;
      for (const { shin, shoe } of [gait.left, gait.right]) {
        contact = Math.min(contact, sole(shoe, -0.064).y, sole(shoe, 0.187).y);
        stretch = Math.max(stretch, Math.abs(shin.position.distanceTo(shoe.position) - 0.426));
      }
      air = Math.max(air, contact);
      penetration = Math.max(penetration, -contact);
    }
    expect(gait.left.shoe.position.x).toBeCloseTo(0);
    expect(gait.right.shoe.position.x).toBeCloseTo(0);
  }
  expect(air).toBeLessThan(1e-5);
  expect(penetration).toBeLessThan(1e-5);
  expect(stretch).toBeLessThan(1e-5);
});

it("guides the bit separately from the swing of the hand carrying the spare lead", () => {
  const gait = new GroomGait();
  gait.pose(0.17, 1, 0, 1.7);
  const first = gait.grip.clone(),
    other = gait.slack.clone();
  gait.pose(0.17, 1, 0, 1.92, 1.28, 1.17, 0.8);
  expect(gait.grip.y - first.y).toBeGreaterThan(0.04);
  expect(gait.grip.x - first.x).toBeGreaterThan(0.02);
  expect(gait.slack.distanceTo(other)).toBeLessThan(1e-6);
  gait.pose(0.67, 1, 0, 1.7);
  expect(gait.slack.x - other.x).toBeGreaterThan(0.2);
  expect(Math.abs(gait.grip.x - first.x)).toBeLessThan(0.07);
});
