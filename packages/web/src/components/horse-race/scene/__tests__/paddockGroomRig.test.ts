import * as THREE from "three";
import { groomRig } from "../../../../../tools/paddockGroomRig";

it.each([false, true])("keeps a handler's planted foot on the track as the body advances (female=%s)", female => {
  const rig = groomRig(female);
  const walk = rig.clip("Walk");
  const mixer = new THREE.AnimationMixer(rig.root);
  mixer.clipAction(walk).play();
  const heel = new THREE.Vector3(), toe = new THREE.Vector3();
  const planted = new Map<number, number>();
  let greatestSlip = 0, greatestHeightError = 0;
  for (let i = 1; i < 240; i++) {
    const cycle = i / 240;
    mixer.setTime(cycle * walk.duration);
    for (const { side, foot } of rig.limbs) {
      const phase = cycle + (side > 0 ? 0.5 : 0);
      const stance = phase % 1 > 0.02 && phase % 1 < 0.56;
      if (!stance) continue;
      foot.localToWorld(heel.set(-0.065 * rig.scale.x, -0.09 * rig.scale.y, 0));
      foot.localToWorld(toe.set(0.159 * rig.scale.x, -0.09 * rig.scale.y, 0));
      const contact = heel.y <= toe.y ? heel : toe;
      // Compare either contact against the same fixed heel position on the track.
      const soleOffset = contact === heel ? 0 : 0.224 * rig.scale.x;
      const key = side + 4 * Math.floor(phase);
      const trackX = cycle * rig.root.userData.strideMeters + contact.x - soleOffset;
      planted.set(key, planted.get(key) ?? trackX);
      greatestSlip = Math.max(greatestSlip, Math.abs(trackX - planted.get(key)!));
      greatestHeightError = Math.max(greatestHeightError, Math.abs(contact.y));
    }
  }
  expect(planted.size).toBe(3);
  expect(greatestSlip).toBeLessThan(0.001);
  expect(greatestHeightError).toBeLessThan(0.001);
});

it.each([false, true])("keeps a small head rise through both steps of the walk (female=%s)", female => {
  const rig = groomRig(female);
  const walk = rig.clip("Walk"), mixer = new THREE.AnimationMixer(rig.root);
  mixer.clipAction(walk).play();
  const crown = new THREE.Vector3(), heights = [];
  for (let i = 0; i < 240; i++) {
    mixer.setTime(i / 240 * walk.duration);
    rig.head.localToWorld(crown.set(0, (1.72 - 1.437) * rig.scale.y, 0));
    heights.push(crown.y * rig.root.userData.displayScale);
  }
  for (const step of [heights.slice(0, 120), heights.slice(120)]) {
    const rise = Math.max(...step) - Math.min(...step);
    expect(rise).toBeGreaterThan(0.012);
    expect(rise).toBeLessThan(0.028);
  }
});
