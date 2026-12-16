import { expect, it } from "vitest";
import * as THREE from "three";
import { createTrackCamera } from "../trackCamera";

it("turns with the field in platform space, keeping the tripod fixed and the operator at the finder", () => {
  const rig = createTrackCamera(0);
  const platform = new THREE.Group();
  platform.position.set(190, 0, 54);
  platform.rotation.y = Math.PI;
  platform.add(rig.group);
  const [base, pan] = rig.group.children;
  const [camera, operator] = pan.children as THREE.Mesh[];
  const fixed = base.getWorldPosition(new THREE.Vector3());
  const target = fixed.clone().add(new THREE.Vector3(-3, -1.5, -10));
  rig.aim(target, 0);
  expect(pan.rotation.y).toBeCloseTo(Math.atan2(3, 10));
  expect(camera.rotation.x).toBeCloseTo(0.082);
  expect(operator.morphTargetInfluences![0]).toBeCloseTo(1);
  expect(target.x).toBeCloseTo(fixed.x - 3);
  rig.aim(fixed.clone().add(new THREE.Vector3(45, 0.24, -2)), 0);
  expect(pan.rotation.y).toBeCloseTo(-0.75);
  expect(operator.morphTargetInfluences![0]).toBeCloseTo(0);
  expect(base.getWorldPosition(new THREE.Vector3())).toEqual(fixed);
  expect(base.rotation.y).toBe(0);
  rig.dispose();
});

it("converges at the same rate across frame rates and snaps to a replay cut", () => {
  function sample(fps: number) {
    const rig = createTrackCamera(1);
    const point = new THREE.Vector3(20, 1.4, 10);
    rig.aim(point, 0);
    point.x = -20;
    const pan = rig.group.children[1];
    for (let i = 0; i < fps / 10; i++) rig.aim(point, 1 / fps);
    const yaw = pan.rotation.y;
    expect(yaw).toBeGreaterThan(-0.75);
    expect(yaw).toBeLessThan(0);
    rig.aim(point, 0);
    expect(pan.rotation.y).toBeCloseTo(-0.75);
    rig.dispose();
    return yaw;
  }
  expect(sample(30)).toBeCloseTo(sample(120), 6);
});
