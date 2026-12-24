import { expect, it } from "vitest";
import * as THREE from "three";
import { MAX_HORSES } from "@tainakanchu/roulette-core";
import { type CoursePath, FINISH_S } from "../../../../utils/trackPath";
import { GroundContact } from "../groundContact";
import { SOLE_CENTER, SOLE_DEPTH, supportHoof } from "../hoofSupport";
import type { UpperBodyPose } from "../limbMotion";

const slope: CoursePath = {
  circumference: 1600,
  pointAt: (x, z = 0) => ({ x, y: x * 0.02, z, dirX: 1, dirZ: 0 }),
};

function runner(lift: number, pitch = 0, turn = 0) {
  const root = new THREE.Group();
  root.position.set(100, 2, 8);
  root.rotation.y = Math.PI / 2;
  return {
    root,
    getUpperBodyPose(pose: UpperBodyPose) {
      pose.chest.set(0.78, 1.58 + pitch, 0);
      pose.croup.set(-0.925, 1.635 - pitch, 0);
      pose.poll.set(1.34, 1.91 + pitch, turn);
      pose.muzzle.set(1.77, 1.44 + pitch, turn);
    },
    getHoofPosition(index: number, target: THREE.Vector3, joint?: THREE.Vector3) {
      const side = index % 2 === 0 ? 0.17 : -0.17;
      joint?.set(index < 2 ? 0.69 : -0.69, 0.6, side);
      return target.set(index < 2 ? 0.8 : -0.8, index === 0 ? 0 : lift, side);
    },
  };
}

it("places shadows under the planted hoof on a slope, fading as the other feet lift", () => {
  const contact = new GroundContact();
  contact.update([runner(0.12)], slope, [100], [8], false);
  const m = new THREE.Matrix4();
  contact.mesh.getMatrixAt(4, m);
  const sole = new THREE.Vector3().setFromMatrixPosition(m);
  expect(sole.x).toBeCloseTo(100.17);
  expect(sole.y).toBeCloseTo(2 + 0.02 * 0.8 + 0.008, 4);
  expect(sole.z).toBeCloseTo(7.2);
  const strength = contact.mesh.geometry.getAttribute("strength");
  expect(strength.getX(4)).toBeGreaterThan(strength.getX(6));
  const low = strength.getX(5);
  contact.update([runner(0.65)], slope, [100], [8], false);
  expect(strength.getX(5)).toBeLessThan(low);
  // Body, four cannons and the one remaining planted shoe.
  expect(contact.mesh.count).toBe(8);
  contact.dispose();
});

it("spreads an airborne shoe's shade without leaving a dark spot at swing height", () => {
  const contact = new GroundContact();
  const capture = (lift: number) => {
    contact.update([runner(lift)], slope, [100], [8], false);
    const m = new THREE.Matrix4();
    contact.mesh.getMatrixAt(6, m);
    return {
      length: Math.hypot(m.elements[0], m.elements[2]),
      shade: contact.mesh.geometry.getAttribute("strength").getX(6),
    };
  };
  const toe = capture(0.02),
    clear = capture(0.12),
    raised = capture(0.21);
  expect(toe.shade).toBeGreaterThan(0.76);
  expect(clear.length).toBeGreaterThan(toe.length);
  expect(raised.length).toBeGreaterThan(clear.length);
  expect(clear.shade).toBeLessThan(toe.shade / 6);
  expect(raised.shade).toBeLessThan(clear.shade / 3);
  contact.dispose();
});

it("shades more of the diffuse sky under a loaded leg without changing the turf pressure", () => {
  const contact = new GroundContact();
  const capture = (overcast: number, paddock: boolean) => {
    contact.setOvercast(overcast);
    contact.update([runner(0.17)], slope, [100], [8], paddock);
    const { strength, shade } = contact.mesh.geometry.attributes;
    const at = (i: number) => strength.getX(i) * shade.getX(i);
    return {
      chest: at(1),
      cannon: at(3),
      sole: at(4),
      pressure: strength.array.slice(),
      profiles: shade.array.slice(),
    };
  };
  const clear = capture(0, false),
    cloudy = capture(1, false);
  expect(cloudy.chest).toBeGreaterThan(clear.chest);
  expect(cloudy.cannon).toBeGreaterThan(clear.cannon);
  expect(cloudy.cannon).toBeLessThan(cloudy.sole);
  expect(cloudy.sole).toBe(clear.sole);
  expect(cloudy.pressure).toEqual(clear.pressure);
  expect(capture(1, true)).toEqual(capture(0, true));
  contact.dispose();
});

it("blocks skylight toward the stand, independently of travel direction and hoof pressure", () => {
  const contact = new GroundContact();
  const horse = runner(0);
  const { shade, strength } = contact.mesh.geometry.attributes;
  function sample(x: number, yaw: number, paddock = false) {
    horse.root.position.set(x, 0, 6);
    horse.root.rotation.y = yaw;
    contact.update([horse], slope, [x], [6], paddock);
    return {
      body: shade.getX(0),
      leg: shade.getX(3),
      sole: shade.getX(4),
      across: shade.getW(0),
      along: shade.getZ(0),
      pressure: strength.array.slice(),
    };
  }
  const sun = sample(45, 0),
    roof = sample(FINISH_S, 0);
  expect(sun.across).toBe(0);
  expect(roof.across).toBeGreaterThan(0);
  expect(roof.body).toBeGreaterThan(sun.body);
  expect(roof.leg).toBeGreaterThan(sun.leg);
  expect(roof.sole).toBe(sun.sole);
  expect(roof.pressure).toEqual(sun.pressure);
  expect(sample(FINISH_S, Math.PI).across).toBeCloseTo(-roof.across);
  expect(sample(FINISH_S, Math.PI / 2).along).toBeCloseTo(-roof.across);
  expect(sample(FINISH_S, 0, true)).toEqual(sample(45, 0, true));
  contact.dispose();
});

it("fades the lower leg continuously past the hoof shadow cutoff even under cloud", () => {
  const contact = new GroundContact();
  contact.setOvercast(1);
  const { strength, shade } = contact.mesh.geometry.attributes;
  let previous = Infinity;
  for (let mm = 0; mm <= 700; mm += 5) {
    // The second forehoof is 0.8 m up the 2% incline.
    contact.update([runner(0.016 + mm / 1000)], slope, [100], [8], false);
    const leg = strength.getX(5) * shade.getX(5);
    expect(leg).toBeLessThanOrEqual(previous);
    if (mm >= 400) expect(leg).toBeLessThan(0.04);
    if (mm >= 550 && mm < 580) expect(strength.getX(6) * shade.getX(6)).toBeLessThan(0.001);
    if (mm > 0) expect(previous - leg).toBeLessThan(0.015);
    previous = leg;
  }
  contact.dispose();
});

it("keeps the dense end of a slanted limb's shade downhill and loses that bias at vertical", () => {
  const contact = new GroundContact();
  const horse = {
    root: new THREE.Group(),
    getUpperBodyPose: runner(0).getUpperBodyPose,
    getHoofPosition(index: number, target: THREE.Vector3, joint?: THREE.Vector3) {
      joint?.set([0.43, -0.43, 0, 0.43][index], 0.43, 0);
      return target.set(0, index === 3 ? 0.5 : 0, 0);
    },
  };
  contact.update([horse], slope, [0], [0], false);
  const { shade } = contact.mesh.geometry.attributes;
  // The local +X direction always points from the shoe towards the joint.
  expect(shade.getZ(3)).toBeGreaterThan(0.5);
  expect(shade.getZ(5)).toBeGreaterThan(0.5);
  expect(shade.getZ(7)).toBe(0);
  expect(shade.getZ(9)).toBeLessThan(0);
  expect(shade.getZ(4)).toBe(0);
  contact.dispose();
});

it("rolls a planted shadow onto the toe and loses the sharp core after takeoff", () => {
  const contact = new GroundContact();
  const root = new THREE.Group();
  const horse = {
    root,
    getUpperBodyPose: runner(0).getUpperBodyPose,
    getHoofPosition(index: number, target: THREE.Vector3, joint?: THREE.Vector3, axis?: THREE.Vector3) {
      joint?.set(0, 0.62, 0);
      const angle = index === 0 ? Math.atan(0.02) : -0.17;
      axis?.set(Math.cos(angle), Math.sin(angle), 0);
      return target.set(0, [0, 0.013, 0.12, 0.6][index], 0);
    },
  };
  contact.update([horse], slope, [0], [0], false);
  const flat = new THREE.Matrix4(),
    toe = new THREE.Matrix4(),
    lifted = new THREE.Matrix4();
  contact.mesh.getMatrixAt(4, flat);
  contact.mesh.getMatrixAt(6, toe);
  contact.mesh.getMatrixAt(8, lifted);
  expect(flat.elements[12]).toBe(0);
  expect(toe.elements[12]).toBeGreaterThan(0.02);
  expect(toe.elements[13]).toBeCloseTo(0.008 + toe.elements[12] * 0.02, 6);
  expect(toe.elements[0]).toBeLessThan(flat.elements[0]);
  expect(lifted.elements[12]).toBe(0);
  const strength = contact.mesh.geometry.getAttribute("strength");
  expect(strength.getX(6)).toBeGreaterThan(0.76);
  expect(strength.getX(8)).toBeLessThan(0.3);
  contact.dispose();
});

it("keeps full pressure at either end of a planted shoe until the last bearing clears the ground", () => {
  const contact = new GroundContact();
  const horse = {
    root: new THREE.Group(),
    getUpperBodyPose: runner(0).getUpperBodyPose,
    getHoofPosition(index: number, target: THREE.Vector3, joint?: THREE.Vector3, axis?: THREE.Vector3) {
      const x = -1.45;
      const { ankleY, pitch } = supportHoof(x, index === 3 ? 0.03 : 0, [0, -0.6, 0.28, -0.6][index], 0.02, {
        ankleY: 0,
        pitch: 0,
      });
      const c = Math.cos(pitch),
        s = Math.sin(pitch);
      joint?.set(-0.9, 0.5, 0.14);
      axis?.set(c, s, 0);
      return target.set(x + c * SOLE_CENTER + s * SOLE_DEPTH, ankleY + s * SOLE_CENTER - c * SOLE_DEPTH, 0);
    },
  };
  contact.update([horse], slope, [0], [0], false);
  const pressure = contact.mesh.geometry.getAttribute("strength");
  expect(pressure.getX(6)).toBeCloseTo(pressure.getX(4), 5);
  expect(pressure.getX(8)).toBeCloseTo(pressure.getX(4), 5);
  expect(pressure.getX(10)).toBeLessThan(0.76);
  // Both axes of the diagonal cannon shadow follow the uphill tangent.
  const m = new THREE.Matrix4();
  contact.mesh.getMatrixAt(3, m);
  expect(m.elements[12]).toBeLessThan((-0.9 - 1.45 + SOLE_CENTER) * 0.5);
  expect(m.elements[2]).toBeGreaterThan(0);
  expect(m.elements[1]).toBeCloseTo(0.02 * m.elements[0], 6);
  expect(m.elements[9]).toBeCloseTo(0.02 * m.elements[8], 6);
  contact.dispose();
});

it("keeps the concentrated shadow on the bearing point during a banked heel-to-toe roll", () => {
  const contact = new GroundContact();
  const horse = {
    root: new THREE.Group(),
    getUpperBodyPose: runner(0).getUpperBodyPose,
    getHoofPosition(index: number, target: THREE.Vector3, joint?: THREE.Vector3, axis?: THREE.Vector3) {
      const rising = index % 2 ? 1 : -1;
      axis?.set(0.8, 0.48 * rising, 0.36);
      joint?.set(0.53, 0.39, 0.14);
      const lift = [0, 0, 0.03, 0.08][index];
      return target.set(0.41, 0.02 * 0.41 + Math.abs(0.48 * rising - 0.02 * 0.8) * 0.069 + lift, 0.1);
    },
  };
  contact.update([horse], slope, [0], [0], false);
  const { bearing } = contact.mesh.geometry.attributes;
  for (const i of [4, 6]) {
    const matrix = new THREE.Matrix4();
    contact.mesh.getMatrixAt(i, matrix);
    const point = new THREE.Vector3(0.5 * bearing.getY(i), 0, 0.5 * bearing.getZ(i)).applyMatrix4(matrix);
    const reach = i === 4 ? 0.069 : -0.069;
    expect(point.x).toBeCloseTo(0.41 + reach * 0.8, 5);
    expect(point.z).toBeCloseTo(0.1 + reach * 0.36, 5);
    expect(point.y).toBeCloseTo(0.008 + 0.02 * point.x, 5);
    expect(bearing.getX(i)).toBe(1);
  }
  expect(bearing.getX(8)).toBeGreaterThan(0);
  expect(bearing.getX(8)).toBeLessThan(1);
  expect(bearing.getX(10)).toBe(0);
  contact.update([horse], slope, [], [], true);
  expect(bearing.array.every(value => value === 0)).toBe(true);
  contact.dispose();
});

it("handles a full paddock without course coordinates and clears hidden runners", () => {
  const contact = new GroundContact();
  const horses = Array.from({ length: MAX_HORSES }, () => runner(0));
  contact.update(horses, slope, [], [], true);
  expect(contact.mesh.count).toBe(MAX_HORSES * 11);
  const foot = new THREE.Matrix4();
  contact.mesh.getMatrixAt(4, foot);
  expect(foot.elements[13]).toBeCloseTo(horses[0].root.position.y + 0.003, 4);
  expect(contact.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true);
  horses.forEach(horse => {
    horse.root.visible = false;
  });
  contact.update(horses, slope, [], [], true);
  expect(contact.mesh.count).toBe(0);
  contact.dispose();
});

it("moves shade with a turning head and a rising shoulder without disturbing hoof pressure", () => {
  const contact = new GroundContact();
  const capture = (pitch: number, turn: number) => {
    contact.update([runner(0, pitch, turn)], slope, [100], [8], false);
    const strength = contact.mesh.geometry.getAttribute("strength");
    return Array.from({ length: contact.mesh.count }, (_, i) => {
      const matrix = new THREE.Matrix4();
      contact.mesh.getMatrixAt(i, matrix);
      return { strength: strength.getX(i), pose: matrix.elements };
    });
  };
  const level = capture(0, 0);
  const raised = capture(0.14, 0.16);
  expect(raised[0].strength).toBeGreaterThan(level[0].strength);
  expect(raised[1].strength).toBeLessThan(level[1].strength);
  expect(raised[2].pose[12] - level[2].pose[12]).toBeCloseTo(0.08, 4);
  expect(raised.slice(3)).toEqual(level.slice(3));
  for (const { pose, strength } of raised.slice(0, 3)) {
    expect(pose[13]).toBeCloseTo(2.008 + 0.02 * (8 - pose[14]), 5);
    expect(strength).toBeLessThan(0.49);
  }
  contact.dispose();
});

it("uploads the patches in use and none of the spare capacity", () => {
  const contacts = new GroundContact();
  const { mesh } = contacts;
  const lanes = [
    mesh.instanceMatrix,
    ...["strength", "shade", "bearing"].map(name => mesh.geometry.getAttribute(name) as THREE.InstancedBufferAttribute),
  ];
  for (const count of [7, 3, 12]) {
    contacts.begin();
    for (let i = 0; i < count; i++) contacts.ellipse(i, 0, 0, 1, 0, 1, 1, 0.5);
    contacts.end();
    for (const { updateRanges, itemSize } of lanes) {
      expect(updateRanges).toEqual([{ start: 0, count: count * itemSize }]);
    }
  }
  // WebGL reads a range of no elements as the entire array.
  const versions = lanes.map(({ version }) => version);
  contacts.begin();
  contacts.end();
  expect(lanes.map(({ version }) => version)).toEqual(versions);
  contacts.dispose();
});
