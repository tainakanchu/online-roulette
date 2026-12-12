import * as THREE from "three";
import { HorseRig, WALK_STRIDE } from "../horseRig";
import { HorseStirrups } from "../horseStirrups";

function fixture(mounted: boolean) {
  const rig = new HorseRig();
  const seat = new THREE.Group();
  seat.position.set(0.02, 1.86, 0);
  seat.visible = mounted;
  const boots = [-1, 1].map(side => {
    const boot = new THREE.Group();
    boot.pivot = new THREE.Vector3(0.306, -0.074, side * 0.393);
    boot.rotation.order = "ZXY";
    seat.add(boot);
    return boot;
  });
  const material = new THREE.MeshStandardMaterial();
  const pair = new HorseStirrups(seat, boots, material, material);
  const matrix = new THREE.Matrix4();
  const irons = pair.group.getObjectByName("Stirrup irons") as THREE.InstancedMesh;
  const straps = pair.group.getObjectByName("Stirrup leathers") as THREE.InstancedMesh;
  const tread = (index: number) => {
    irons.getMatrixAt(index, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  };
  const leatherLength = (index: number) => {
    let length = 0;
    for (const instance of [index * 2, index * 2 + 1]) {
      straps.getMatrixAt(instance, matrix);
      length += new THREE.Vector3().setFromMatrixColumn(matrix, 1).length();
    }
    return length;
  };
  const step = (dt: number, speed: number, heading = 0, cut = false) =>
    pair.update(dt, speed, heading, rig.body, rig.legs[2].upper.position.x, rig.legs[3].upper.position.x, cut);
  return { pair, seat, boots, rig, tread, leatherLength, step };
}

it("swings unloaded irons independently with the walk and settles when the horse stands", () => {
  for (const fps of [30, 60, 120]) {
    const { rig, tread, step } = fixture(false);
    const xs: number[] = [], sideDifferences: number[] = [];
    for (let frame = 0; frame < fps * 4; frame++) {
      rig.pose("walk", frame / fps * 1.5 / WALK_STRIDE);
      step(1 / fps, 1.5);
      xs.push(tread(0).x);
      sideDifferences.push(Math.abs(tread(0).x - tread(1).x));
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.018);
    expect(Math.max(...sideDifferences)).toBeGreaterThan(0.013);
    rig.pose("idle", 0);
    for (let i = 0; i < fps * 5; i++) step(1 / fps, 0);
    const rest = tread(0);
    step(1 / fps, 0);
    expect(rest.distanceTo(tread(0))).toBeLessThan(0.0001);
  }
});

it("preserves leather length and boot contact during gallop, mounting and the winner's forward reach", () => {
  const { seat, boots, rig, tread, leatherLength, step, pair } = fixture(false);
  const length = leatherLength(0);
  step(1 / 60, 0);
  for (let frame = 1; frame <= 180; frame++) {
    seat.visible = frame > 45;
    rig.pose("gallop", frame / 28);
    step(1 / 60, Math.min(16, frame / 3), frame / 160, frame === 90);
    const reach = Math.max(0, (frame - 120) / 60);
    seat.position.set(0.02 + reach * 0.28, 1.86 + reach * 0.105, 0);
    pair.poseTack();
    for (const [index, side] of [-1, 1].entries()) {
      expect(Math.abs(leatherLength(index) - length)).toBeLessThan(0.001);
      if (seat.visible) {
        const sole = new THREE.Vector3(0.198, -0.467, side * 0.417).applyMatrix4(boots[index].matrix).applyMatrix4(seat.matrix);
        expect(tread(index).distanceTo(sole)).toBeLessThan(0.00001);
      }
    }
  }
});

it("holds a paused pose and clears inertia on a replay seek", () => {
  const { step, tread } = fixture(false);
  step(1 / 60, 0);
  for (let frame = 1; frame <= 20; frame++) step(1 / 60, frame * 0.3);
  const moving = tread(1);
  step(0, 6);
  expect(tread(1)).toEqual(moving);
  step(1 / 60, 17, 2.8, true);
  expect(tread(1).distanceTo(new THREE.Vector3(0.218, 1.393, 0.417))).toBeLessThan(0.00001);
});
