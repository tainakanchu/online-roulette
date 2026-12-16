import { expect, it } from "vitest";
import * as THREE from "three";
import { articulateHoof } from "../horseGallop";
import {
  gatherHamstring,
  glideShoulder,
  glideThigh,
  muscleTension,
  poseScapula,
  refineLimbJoints,
  rollLimbJoint,
  rollUpperLeg,
  shapeRacehorse,
} from "../horseMuscles";

it("keeps a single curved surface across neighbouring triangles when a fetlock turns", () => {
  const skin = new THREE.BufferGeometry()
    .setIndex([0, 1, 2, 2, 1, 3])
    .setAttribute(
      "position",
      new THREE.Float32BufferAttribute([0.6, 0.12, 0.27, 0.64, 0.12, 0.27, 0.6, 0.17, 0.27, 0.64, 0.17, 0.27], 3)
    )
    .setAttribute("normal", new THREE.Float32BufferAttribute([0, -0.6, 0.8, 0, -0.6, 0.8, 0, 0.6, 0.8, 0, 0.6, 0.8], 3))
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(16, 4))
    .setAttribute("skinWeight", new THREE.Uint8BufferAttribute(16, 4, true));
  refineLimbJoints(skin);
  const p = skin.getAttribute("position"),
    index = skin.index!;
  // Three edges cross the turning axis. The diagonal is shared.
  expect(p.count).toBe(7);
  expect(index.count).toBe(18);
  const sample = (i: number) => new THREE.Vector3().fromBufferAttribute(p, index.getX(i));
  for (let i = 0; i < index.count; i += 3) {
    const a = sample(i);
    expect(
      sample(i + 1)
        .sub(a)
        .cross(sample(i + 2).sub(a)).z
    ).toBeGreaterThan(0);
  }
  shapeRacehorse(skin);
  for (let i = 4; i < p.count; i++) {
    expect(p.getZ(i)).toBeGreaterThan(0.27);
    expect(skin.getAttribute("skinIndex").getX(i)).toBe(25);
    expect(skin.getAttribute("skinWeight").getX(i)).toBeGreaterThan(0.6);
  }
  skin.dispose();
});

it("同じ前腕角でも、引き上げた肩は伸ばした肩より後ろに残り、着地すると胸が肩の間に沈む", () => {
  const pose = (sweep: number, bend: number, load: number, gallop = 1) => {
    const blade = new THREE.Group();
    blade.position.set(0.71, 1.24, 0.225);
    blade.rotation.z = sweep;
    poseScapula(blade, 0.62, 1.265, bend, load, gallop);
    return blade;
  };
  const folded = pose(0.72, -1.86, 0),
    open = pose(0.72, -0.21, 0);
  expect(folded.position.y - open.position.y).toBeGreaterThan(0.02);
  expect(folded.position.x).toBeLessThan(open.position.x);
  const support = pose(0.11, -0.06, 1),
    airborne = pose(0.11, -0.06, 0);
  expect(support.position.y - airborne.position.y).toBeGreaterThan(0.015);
  expect(support.rotation.z).toBeLessThan(airborne.rotation.z);
  expect(support.position.z).toBe(0.225);
  const walk = pose(0.44, -0.74, 0.28, 0);
  expect(walk.position.toArray()).toEqual([0.71, 1.24, 0.225]);
  expect(walk.rotation.z).toBe(0.44);
});

it("slides the shoulder skin on protraction and resets it on the very next walking frame", () => {
  const skin = new THREE.Bone();
  expect(glideShoulder(skin, 1.2, 1)).toBeGreaterThan(0.99);
  const upper = skin.localToWorld(new THREE.Vector3());
  const elbow = skin.localToWorld(new THREE.Vector3(0, -0.36, 0));
  expect(upper.x).toBeLessThan(elbow.x);
  expect(elbow.x).toBeLessThan(0);
  expect(glideShoulder(skin, 1.2, 0)).toBe(0);
  skin.updateMatrix();
  expect(skin.matrix.equals(new THREE.Matrix4())).toBe(true);
});

it.each([true, false])(
  "carries the blade across the baked arm boundary without dragging the crest (packed = %s)",
  packed => {
    const skin = new THREE.BufferGeometry();
    const points: number[] = [],
      ids: number[] = [];
    for (const side of [-1, 1]) {
      for (const [x, y, z] of [
        [0.59, 1.519, 0.37],
        [0.59, 1.521, 0.37],
        [0.54, 1.64, 0.34],
        [0.74, 1.42, 0.38],
        [0.55, 1.76, 0.065],
        [0.92, 1.71, 0.2],
      ]) {
        points.push(x, y, side * z);
        ids.push(0, y >= 1.52 ? 1 : side < 0 ? 8 : 11, 0, 0);
      }
    }
    const p = new THREE.Float32BufferAttribute(points, 3);
    const n = new THREE.Float32BufferAttribute(points.length, 3);
    const joints = new THREE.Uint8BufferAttribute(ids, 4);
    const w = packed
      ? new THREE.Uint8BufferAttribute(ids.length, 4, true)
      : new THREE.Float32BufferAttribute(ids.length, 4);
    for (let i = 0; i < p.count; i++) {
      n.setZ(i, Math.sign(p.getZ(i)));
      const neck = i % 6 === 5 ? 0.25 : 0;
      w.setXYZW(i, 1 - neck, neck, 0, 0);
    }
    skin
      .setAttribute("position", p)
      .setAttribute("normal", n)
      .setAttribute("skinIndex", joints)
      .setAttribute("skinWeight", w);
    shapeRacehorse(skin);
    for (const start of [0, 6]) {
      const side = start === 0 ? 0 : 1;
      expect(w.getW(start + 1)).toBeGreaterThan(0.14);
      expect(Math.abs(w.getW(start) - w.getW(start + 1))).toBeLessThan(0.005);
      for (let i = start; i < start + 4; i++) {
        expect(joints.getW(i)).toBe(16 + side);
        expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 6);
      }
      for (const i of [start + 4, start + 5]) expect(w.getW(i)).toBe(0);
      expect(w.getY(start + 5)).toBeCloseTo(0.25, 2);
      const shift = skin.morphAttributes.position!,
        turn = skin.morphAttributes.normal!;
      // As the arm reaches, the upper end travels back. Reverse on recovery.
      expect(shift[4 + side].getX(start + 2)).toBeLessThan(-0.018);
      expect(shift[6 + side].getX(start + 2)).toBeGreaterThan(0.014);
      expect(shift[6 + side].getX(start + 3)).toBeLessThan(-0.008);
      for (const target of [2, 4, 6]) {
        const i = start + 2;
        expect(shift[target + 1 - side].getX(i)).toBe(0);
        const tilt = new THREE.Vector3().fromBufferAttribute(turn[target + side], i);
        expect(tilt.length()).toBeGreaterThan(0.02);
        expect(tilt.add(new THREE.Vector3().fromBufferAttribute(n, i)).length()).toBeCloseTo(1, 6);
      }
    }
    skin.dispose();
  }
);

it("samples both the crest and sides of the hock on the close mesh", () => {
  const skin = new THREE.BufferGeometry()
    .setIndex([0, 1, 2])
    .setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-0.73, 0.665, 0.255, -0.69, 0.665, 0.28, -0.69, 0.7, 0.28], 3)
    )
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(12, 4))
    .setAttribute("skinWeight", new THREE.Uint8BufferAttribute(12, 4, true));
  skin.computeVertexNormals();
  refineLimbJoints(skin);
  expect(skin.index!.count).toBe(12);
  shapeRacehorse(skin);
  const { position, skinIndex, skinWeight } = skin.attributes;
  expect(position.count).toBe(6);
  for (let i = 3; i < position.count; i++) {
    expect(skinIndex.getX(i)).toBe(19);
    expect(skinWeight.getX(i)).toBeGreaterThan(0);
    expect(skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i)).toBeCloseTo(1, 6);
  }
  skin.dispose();
});

it("subdivides across the flexor channel while keeping each new vertex on the same cannon", () => {
  const skin = new THREE.BufferGeometry()
    .setIndex([0, 1, 2, 2, 1, 3])
    .setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [0.581, 0.35, 0.258, 0.625, 0.35, 0.258, 0.581, 0.41, 0.258, 0.625, 0.41, 0.258],
        3
      )
    )
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(16, 4))
    .setAttribute("skinWeight", new THREE.Uint8BufferAttribute(16, 4, true));
  skin.computeVertexNormals();
  refineLimbJoints(skin);
  shapeRacehorse(skin);
  const { position, skinIndex, skinWeight } = skin.attributes;
  // Two crosswise edges, one shared diagonal and no lengthwise splits.
  expect(position.count).toBe(7);
  expect(skin.index!.count).toBe(18);
  for (let i = 4; i < position.count; i++) {
    expect(position.getZ(i)).toBeLessThan(Math.min(position.getZ(0), position.getZ(1)) - 0.002);
    expect(skinIndex.getZ(i)).toBe(12);
    expect(skinWeight.getZ(i)).toBe(1);
  }
  skin.dispose();
});

it("relaxes each folded elbow independently without moving the breast collar or carpus", () => {
  const points: number[] = [],
    triangles: number[] = [],
    joints: number[] = [],
    weights: number[] = [];
  for (const side of [-1, 1]) {
    const base = points.length / 3;
    for (const [x, y, z] of [
      [0.62, 1, 0.32],
      [0.55, 0.95, 0.29],
      [0.69, 0.95, 0.29],
      [0.62, 1.08, 0.3],
      [0.62, 1.45, 0.37],
      [0.62, 0.625, 0.28],
    ]) {
      points.push(x, y, z * side);
      joints.push(0, side < 0 ? 8 : 11, 0, 0);
      weights.push(0, 1, 0, 0);
    }
    for (const [a, b] of [
      [1, 2],
      [2, 3],
      [3, 1],
    ]) {
      triangles.push(base, base + (side > 0 ? a : b), base + (side > 0 ? b : a));
    }
  }
  const skin = new THREE.BufferGeometry()
    .setIndex(triangles)
    .setAttribute("position", new THREE.Float32BufferAttribute(points, 3))
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(joints, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  skin.computeVertexNormals();
  shapeRacehorse(skin);
  const [, , , , left, right] = skin.morphAttributes.position!;
  expect(Math.abs(left.getZ(0))).toBeGreaterThan(0.001);
  expect(left.getZ(0)).toBeCloseTo(-right.getZ(6), 6);
  expect(left.getX(0)).toBeCloseTo(right.getX(6), 6);
  expect(left.getY(0)).toBeCloseTo(right.getY(6), 6);
  for (const index of [4, 5, 10, 11]) {
    expect(new THREE.Vector3().fromBufferAttribute(left, index).length()).toBe(0);
    expect(new THREE.Vector3().fromBufferAttribute(right, index).length()).toBe(0);
  }
  expect(left.getZ(6)).toBe(0);
  expect(right.getZ(0)).toBe(0);
  skin.dispose();
});

it("前肢を伸ばしても脇の狭い三角形だけが引き伸ばされない", () => {
  // Approximate a row of short marching-cubes edges between two
  // regular rows. Both sides of the thin strip should slide together.
  const skin = new THREE.PlaneGeometry(0.06, 0.07, 2, 5).rotateY(-Math.PI / 2).translate(0.51, 0.944, 0.227);
  const p = skin.getAttribute("position");
  const w = new THREE.Float32BufferAttribute(p.count * 4, 4),
    joints = new THREE.Uint8BufferAttribute(p.count * 4, 4);
  for (let i = 0; i < p.count; i++) {
    w.setY(i, 1);
    joints.setY(i, 11);
    if (i >= 6 && i < 12) p.setY(i, i < 9 ? 0.94425 : 0.944);
  }
  shapeRacehorse(skin.setAttribute("skinWeight", w).setAttribute("skinIndex", joints));
  const reach = skin.morphAttributes.position![5];
  const point = (i: number) =>
    new THREE.Vector3().fromBufferAttribute(p, i).add(new THREE.Vector3().fromBufferAttribute(reach, i));
  expect(point(7).y).toBeGreaterThan(point(10).y);
  expect(point(7).distanceTo(point(10))).toBeLessThan(0.008);
  skin.dispose();
});

it("keeps the hamstring under the pelvis as the hind limb trails and releases it on recovery", () => {
  const femur = new THREE.Group(),
    skin = new THREE.Bone();
  femur.add(skin);
  femur.rotation.z = -0.75;
  const rear = new THREE.Vector3(-0.2, -0.16, 0);
  const rigid = femur.localToWorld(rear.clone());
  glideThigh(skin, femur.rotation.z, 1);
  const trailing = skin.localToWorld(rear.clone());
  expect(trailing.x - rigid.x).toBeGreaterThan(0.032);
  expect(trailing.y).toBeLessThan(rigid.y);
  expect(trailing.distanceTo(rigid)).toBeLessThan(0.1);
  expect(femur.rotation.z).toBe(-0.75);
  glideThigh(skin, femur.rotation.z, 0);
  expect(skin.localToWorld(rear.clone()).distanceTo(rigid)).toBeLessThan(1e-8);
  glideThigh(skin, 0.56, 1);
  expect(skin.rotation.z).toBe(0);
});

it("lifts the back of the thigh towards a folded hock, releasing it on reach or walk", () => {
  const femur = new THREE.Group(),
    thigh = new THREE.Bone(),
    tendon = new THREE.Bone();
  femur.add(thigh);
  thigh.add(tendon);
  femur.rotation.z = -0.454;
  glideThigh(thigh, femur.rotation.z, 1);
  const rear = new THREE.Vector3(-0.14, -0.256, 0);
  const relaxed = thigh.localToWorld(rear.clone());
  gatherHamstring(tendon, -1.108, 1.245, 1);
  const gathered = tendon.localToWorld(rear.clone());
  expect(gathered.y - relaxed.y).toBeGreaterThan(0.06);
  expect(gathered.x - relaxed.x).toBeLessThan(-0.045);
  expect(thigh.localToWorld(rear.clone()).distanceTo(relaxed)).toBeLessThan(1e-8);
  for (const [sweep, bend, gallop] of [
    [0.23, 1.245, 1],
    [-1.108, 0.14, 1],
    [-1.108, 1.245, 0],
  ]) {
    gatherHamstring(tendon, sweep, bend, gallop);
    expect(tendon.localToWorld(rear.clone()).distanceTo(relaxed)).toBeLessThan(1e-8);
  }
});

it("lifts the rear fold on forward reach without moving the femur or changing a walk", () => {
  const thigh = new THREE.Bone(),
    tendon = new THREE.Bone();
  thigh.rotation.z = 0.38;
  thigh.add(tendon);
  const fold = new THREE.Vector3(-0.13, -0.24, 0);
  const relaxed = tendon.localToWorld(fold.clone());
  gatherHamstring(tendon, 0.48, 0.38, 1);
  const shift = tendon.localToWorld(fold.clone()).sub(relaxed);
  expect(shift.x).toBeGreaterThan(0.019);
  expect(shift.y).toBeGreaterThan(0.047);
  expect(shift.length()).toBeLessThan(0.09);
  expect(thigh.rotation.z).toBe(0.38);
  gatherHamstring(tendon, 0.48, 0.38, 0);
  expect(tendon.localToWorld(fold.clone()).distanceTo(relaxed)).toBeLessThan(1e-8);
});

it("後肢を畳むと膝が前へ出て、腿の裏が飛節の上に残る", () => {
  const tibia = new THREE.Bone(),
    hamstring = new THREE.Bone();
  const hinge = new THREE.Vector3(0, -0.64, 0);
  const pose = (bend: number) => {
    rollUpperLeg(tibia, 0.64, false, -0.2, 1, bend);
    gatherHamstring(hamstring, -0.2, bend, 1);
    expect(tibia.localToWorld(hinge.clone()).distanceTo(hinge)).toBeLessThan(1e-8);
    return {
      stifle: tibia.localToWorld(new THREE.Vector3(0.062, -0.24, 0)),
      rear: hamstring.localToWorld(new THREE.Vector3(-0.13, -0.24, 0)),
    };
  };
  const open = pose(0.52),
    folded = pose(1.61);
  expect(folded.stifle.x - open.stifle.x).toBeGreaterThan(0.02);
  expect(open.rear.x - folded.rear.x).toBeGreaterThan(0.04);
  expect(folded.rear.distanceTo(open.rear)).toBeLessThan(0.1);
});

it("separates the hamstrings below the dock and follows the new contour with the surface normal", () => {
  const p = new THREE.Float32BufferAttribute(
    [
      -1.05, 1.53, 0, -0.81, 1.018, 0, -0.965, 1.245, 0, -0.965, 1.245, -0.193, -0.965, 1.245, 0.193, -0.965, 1.2445,
      0.084, -0.965, 1.245, 0.084, -0.965, 1.2455, 0.084, -0.965, 1.245, 0.0835, -0.965, 1.245, 0.0845,
    ],
    3
  );
  const n = new THREE.Float32BufferAttribute(p.count * 3, 3);
  for (let i = 0; i < p.count; i++) n.setX(i, -1);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const point = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
  expect(point(0).distanceTo(new THREE.Vector3(-1.05, 1.53, 0))).toBeLessThan(1e-6);
  expect(p.getY(1)).toBeGreaterThan(1.07);
  expect(p.getX(2) - p.getX(3)).toBeGreaterThan(0.045);
  expect(
    point(3)
      .multiply(new THREE.Vector3(1, 1, -1))
      .distanceTo(point(4))
  ).toBeLessThan(1e-6);
  const geometric = point(9)
    .sub(point(8))
    .cross(point(7).sub(point(5)))
    .normalize();
  expect(geometric.distanceTo(new THREE.Vector3().fromBufferAttribute(n, 6))).toBeLessThan(0.002);
  skin.dispose();
});

it.each([true, false])("isolates the hamstring weights from stifle, croup and lower leg (packed = %s)", packed => {
  const points: number[] = [],
    joints: number[] = [];
  for (const side of [-1, 1]) {
    const joint = side < 0 ? 2 : 5;
    for (const [x, y] of [
      [-0.78, 1.01],
      [-0.52, 1.01],
      [-0.92, 1.27],
      [-0.78, 0.811],
    ]) {
      points.push(x, y, side * 0.23);
      joints.push(0, joint, joint + 1, joint + 2);
    }
  }
  const weights = packed
    ? new THREE.Uint8BufferAttribute(joints.length, 4, true)
    : new THREE.Float32BufferAttribute(joints.length, 4);
  const indices = new THREE.Uint8BufferAttribute(joints, 4);
  const normals = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < weights.count; i++) {
    normals.setX(i, -1);
    weights.setY(i, 1);
  }
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", new THREE.Float32BufferAttribute(points, 3))
    .setAttribute("normal", normals)
    .setAttribute("skinIndex", indices)
    .setAttribute("skinWeight", weights);
  shapeRacehorse(skin);
  for (let i = 0; i < weights.count; i++) {
    expect(weights.getX(i) + weights.getY(i) + weights.getZ(i) + weights.getW(i)).toBeCloseTo(1, 6);
    if (i % 4 === 0) {
      expect(indices.getZ(i)).toBe(i === 0 ? 30 : 31);
      expect(weights.getZ(i)).toBeGreaterThan(0.4);
    } else {
      expect(weights.getZ(i)).toBeLessThan(0.001);
    }
  }
  skin.dispose();
});

it("couples stifle recovery to hock flexion only while the tibia trails the horse", () => {
  const bone = new THREE.Bone();
  const hinge = new THREE.Vector3(0, -0.64, 0);
  const extended = rollUpperLeg(bone, 0.64, false, -0.96, 1, 0.18);
  const folded = rollUpperLeg(bone, 0.64, false, -0.96, 1, 1.42);
  expect(folded - extended).toBeGreaterThan(0.06);
  expect(bone.localToWorld(hinge.clone()).distanceTo(hinge)).toBeLessThan(1e-8);
  expect(rollUpperLeg(bone, 0.64, false, 0.23, 1, 1.42)).toBeCloseTo(rollUpperLeg(bone, 0.64, false, 0.23, 1, 0.18));
});

it("hands the rear tendon to the thigh without jumping across a vertex row", () => {
  const p = new THREE.Float32BufferAttribute([-0.76, 0.809, 0.23, -0.76, 0.811, 0.23], 3);
  const w = new THREE.Float32BufferAttribute([0, 1, 0, 0, 0, 1, 0, 0], 4);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", new THREE.Float32BufferAttribute([-1, 0, 0, -1, 0, 0], 3))
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute([0, 5, 6, 7, 0, 5, 6, 7], 4))
    .setAttribute("skinWeight", w);
  shapeRacehorse(skin);
  expect(Math.abs(w.getY(0) - w.getY(1))).toBeLessThan(0.001);
  expect(Math.abs(p.getX(0) - p.getX(1))).toBeLessThan(0.001);
  skin.dispose();
});

it.each([-1, 1])("tapers the gaskin above the hock and preserves tendon surface normals on side %i", side => {
  const points = [-0.78, 0.94, side * 0.23, -0.5, 0.94, side * 0.23, -0.64, 0.96, 0];
  const step = 0.0002;
  for (const [dx, dy] of [
    [0, 0],
    [-step, 0],
    [step, 0],
    [0, -step],
    [0, step],
  ]) {
    points.push(-0.731 + dx, 0.778 + dy, side * 0.274);
  }
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, side);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const width = p.getX(1) - p.getX(0);
  expect(width).toBeGreaterThan(0.21);
  expect(width).toBeLessThan(0.26);
  expect(p.getZ(2)).toBe(0);
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
  const geometric = at(5)
    .sub(at(4))
    .cross(at(7).sub(at(6)))
    .normalize()
    .multiplyScalar(side);
  expect(geometric.distanceTo(new THREE.Vector3().fromBufferAttribute(n, 3))).toBeLessThan(0.001);
  skin.dispose();
});

it.each([true, false])(
  "slides the elbow or stifle around a fixed hinge and releases it at a walk (front = %s)",
  front => {
    const bone = new THREE.Bone();
    const hinge = new THREE.Vector3(0, -0.64, 0);
    const elbow = new THREE.Vector3(0, -0.3, 0);
    for (const angle of [-1, -0.34, 0, 0.54, 1.24]) {
      const roll = rollUpperLeg(bone, 0.64, front, angle, 1);
      bone.updateMatrix();
      expect(hinge.clone().applyMatrix4(bone.matrix).distanceTo(hinge)).toBeLessThan(1e-8);
      expect(elbow.clone().applyMatrix4(bone.matrix).distanceTo(hinge)).toBeCloseTo(0.34, 7);
      if (Math.abs(angle) >= 1) expect(roll * angle).toBeGreaterThan(0.08);
    }
    rollUpperLeg(bone, 0.64, front, 1.24, 0);
    bone.updateMatrix();
    expect(bone.matrix.equals(new THREE.Matrix4())).toBe(true);
  }
);

it("lets the elbow trail a recovering knee without shifting the wrist or the planted leg", () => {
  const forearm = new THREE.Bone();
  const elbow = new THREE.Vector3(0, -0.3, 0),
    wrist = new THREE.Vector3(0, -0.64, 0);
  const sample = (sweep: number, bend: number, gallop = 1) => {
    rollUpperLeg(forearm, 0.64, true, sweep, gallop, bend);
    expect(forearm.localToWorld(wrist.clone()).distanceTo(wrist)).toBeLessThan(1e-8);
    return forearm.localToWorld(elbow.clone());
  };
  const stance = sample(-0.16, -0.14);
  expect(sample(-0.16, -0.46).distanceTo(stance)).toBeLessThan(1e-8);
  expect(sample(-0.16, -1.57).x).toBeLessThan(stance.x - 0.05);
  expect(sample(-0.16, -1.57, 0).distanceTo(elbow)).toBeLessThan(1e-8);
  expect(sample(1.14, -1.57).distanceTo(sample(1.14, -0.14))).toBeLessThan(1e-8);
});

it.each([-1, 1])("retains the flexor and extensor bellies from elbow to wrist on side %i", side => {
  const points: number[] = [],
    normals: number[] = [];
  for (const [x, y] of [
    [0.554, 0.865],
    [0.684, 0.865],
    [0.561, 0.625],
    [0.62, 1.31],
    [0.62, 0.055],
  ]) {
    points.push(x, y, side * 0.225);
    normals.push(x < 0.62 ? -1 : 1, 0, 0);
  }
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(normals, 3);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const reach = side < 0 ? 4 : 5,
    fold = reach + 2;
  for (const target of [reach, fold]) {
    const move = skin.morphAttributes.position![target],
      turn = skin.morphAttributes.normal![target];
    expect(move.getX(0)).toBeLessThan(-0.008);
    expect(move.getX(1)).toBeGreaterThan(0.007);
    for (const i of [0, 1]) {
      expect(skin.morphAttributes.position![target - side].getX(i)).toBe(0);
      const normal = new THREE.Vector3()
        .fromBufferAttribute(n, i)
        .add(new THREE.Vector3().fromBufferAttribute(turn, i));
      expect(normal.length()).toBeCloseTo(1, 6);
    }
    expect(move.getX(4)).toBe(0);
  }
  expect(skin.morphAttributes.position![fold].getX(3)).toBe(0);
  expect(skin.morphAttributes.position![reach].getX(2)).toBe(0);
  skin.dispose();
});

it.each([-1, 1])("rounds the folded carpus without moving the shoe or opposite leg on side %i", side => {
  const points: number[] = [];
  const sample = (x: number, y: number, z = 0.225) => points.push(x, y, side * z);
  sample(0.677, 0.625);
  sample(0.67, 0.759);
  sample(0.57, 0.798);
  sample(0.62, 0.068);
  sample(-0.64, 0.625);
  sample(0.677, 0.625, -0.225);
  const d = 0.0002;
  for (const dx of [0, -d, d]) sample(0.646 + dx, 0.668, 0.27);
  for (const dy of [-d, d]) sample(0.646, 0.668 + dy, 0.27);
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, side);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const index = side < 0 ? 6 : 7;
  const delta = skin.morphAttributes.position![index],
    tilt = skin.morphAttributes.normal![index];
  const point = (i: number) =>
    new THREE.Vector3().fromBufferAttribute(p, i).add(new THREE.Vector3().fromBufferAttribute(delta, i));
  expect(delta.getX(0)).toBeGreaterThan(0.004);
  expect(delta.getX(1) - delta.getX(2)).toBeGreaterThan(0.018);
  for (const i of [3, 4, 5]) {
    expect(new THREE.Vector3().fromBufferAttribute(delta, i).length()).toBe(0);
    expect(new THREE.Vector3().fromBufferAttribute(tilt, i).length()).toBe(0);
  }
  const facing = new THREE.Vector3().fromBufferAttribute(n, 6).add(new THREE.Vector3().fromBufferAttribute(tilt, 6));
  const expected = point(8)
    .sub(point(7))
    .cross(point(10).sub(point(9)))
    .normalize()
    .multiplyScalar(side);
  expect(facing.distanceTo(expected)).toBeLessThan(0.002);
  skin.dispose();
});

it.each([-1, 1])("前膝の曲げ伸ばしで屈腱の溝を残し、関節全体の横膨れを防ぐ（左右 %i）", side => {
  const points: number[] = [];
  for (const [y, channel] of [
    [0.585, 0.6],
    [0.625, 0.605],
    [0.685, 0.61],
  ]) {
    for (const dx of [-0.02, 0, 0.02]) points.push(channel + dx, y, side * 0.284);
  }
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, side);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const delta = skin.morphAttributes.position![side < 0 ? 6 : 7];
  for (const bend of [0, 0.5, 1]) {
    const width = (i: number) => side * (p.getZ(i) + bend * delta.getZ(i)) - 0.225;
    for (let i = 1; i < p.count; i += 3) {
      expect(Math.min(width(i - 1), width(i + 1)) - width(i)).toBeGreaterThan(0.003);
      expect(width(i)).toBeGreaterThan(0.042);
      expect(Math.abs(delta.getZ(i))).toBeLessThan(0.0025);
    }
  }
  skin.dispose();
});

it.each([true, false])("keeps the inner skin in order through flexion and release (front = %s)", front => {
  const heights = [0.595, 0.61, 0.625, 0.64, 0.655];
  const sign = front ? 1 : -1,
    x = front ? 0.62 : -0.64;
  const p = new THREE.Float32BufferAttribute(
    heights.flatMap(y => [x - sign * 0.063, y, front ? 0.225 : 0.23]),
    3
  );
  const n = new THREE.Float32BufferAttribute(
    heights.flatMap(() => [-sign, 0, 0]),
    3
  );
  const w = new THREE.Uint8BufferAttribute(p.count * 4, 4, true);
  heights.forEach((y, i) => {
    const upper = THREE.MathUtils.smoothstep(y, 0.54, 0.73);
    w.setXYZW(i, 0, upper, 1 - upper, 0);
  });
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", w);
  shapeRacehorse(skin);
  // Project each skinned point onto the tangent in the bisector frame.
  // The two shafts turn in opposite directions in this frame.
  const cap = new THREE.Bone(),
    crease = new THREE.Bone();
  expect(skin.getAttribute("skinIndex").getX(2)).toBe(front ? 29 : 27);
  for (let step = 20; step >= 0; step--) {
    const bend = ((front ? -2.28 : 1.83) * step) / 20;
    const roll = rollUpperLeg(new THREE.Bone(), 0.64, front, sign, step / 20, bend);
    rollLimbJoint(cap, crease, 0.64, front, roll, bend);
    const half = (roll - bend) / 2;
    const slide =
      (crease.position.y + 0.64) * Math.cos(crease.rotation.z) - crease.position.x * Math.sin(crease.rotation.z);
    const along = heights.map(
      (_, i) =>
        (p.getY(i) - 0.625) * (w.getX(i) + (1 - w.getX(i)) * Math.cos(half)) +
        (p.getX(i) - x) * (w.getY(i) - w.getZ(i)) * Math.sin(half) +
        slide * w.getX(i)
    );
    for (let i = 1; i < along.length; i++) expect(along[i]).toBeGreaterThan(along[i - 1]);
  }
  for (const bone of [cap, crease]) {
    expect(bone.position.distanceTo(new THREE.Vector3(0, -0.64, 0))).toBe(0);
    expect(bone.rotation.z).toBe(0);
  }
  skin.dispose();
});

it.each([-1, 1])("tensions the calcaneal tendon above the hock and keeps the bony tip in place (side %i)", side => {
  const p = new THREE.Float32BufferAttribute(
    [-0.74, 0.667, side * 0.23, -0.754, 0.801, side * 0.23, -0.615, 0.801, side * 0.23, -0.754, 0.801, -side * 0.23],
    3
  );
  const n = new THREE.Float32BufferAttribute([-1, 0, 0, -1, 0, 0, 1, 0, 0, -1, 0, 0], 3);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const target = side < 0 ? 0 : 1;
  const move = skin.morphAttributes.position![target],
    tilt = skin.morphAttributes.normal![target];
  expect(p.getX(0)).toBeLessThan(-0.765);
  expect(p.getY(0)).toBeGreaterThan(0.672);
  expect(move.getX(1)).toBeLessThan(-0.008);
  for (const i of [0, 2, 3]) expect(Math.abs(move.getX(i))).toBeLessThan(0.002);
  const loaded = new THREE.Vector3().fromBufferAttribute(n, 1).add(new THREE.Vector3().fromBufferAttribute(tilt, 1));
  expect(loaded.length()).toBeCloseTo(1, 6);
  skin.dispose();
});

it.each([0, 1, 2, 3])("narrows the pastern below the sesamoids and braces both sides of leg %i", leg => {
  const x = leg < 2 ? -0.64 : 0.62,
    z = (leg < 2 ? 0.23 : 0.225) * (leg % 2 ? 1 : -1);
  const points = [
    x,
    0.14,
    z,
    x + 0.041,
    0.053,
    z, // ankle and coronet pivots
    x - 0.065,
    0.134,
    z,
    x + 0.056,
    0.136,
    z,
    x - 0.041,
    0.087,
    z,
    x - 0.042,
    0.209,
    z,
  ];
  const delta = 0.0002;
  for (const side of [-1, 1]) {
    points.push(x - 0.043, 0.142, z + side * 0.041, x + 0.013, 0.088, z + side * 0.045);
    for (const [u, v] of [
      [0, 0],
      [-delta, 0],
      [delta, 0],
      [0, -delta],
      [0, delta],
    ]) {
      points.push(x - 0.031 + u, 0.191 + v, z + side * 0.034);
    }
  }
  const p = new THREE.Float32BufferAttribute(points, 3),
    n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; ++i) n.setZ(i, p.getZ(i) < z ? -1 : 1);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const load = skin.morphAttributes.position![leg],
    turn = skin.morphAttributes.normal![leg];
  const loaded = (i: number) =>
    new THREE.Vector3().fromBufferAttribute(p, i).add(new THREE.Vector3().fromBufferAttribute(load, i));
  // A low pad behind the joint, continuous with the flexor above it.
  expect(p.getX(2)).toBeLessThan(x - 0.06);
  expect(p.getX(2)).toBeGreaterThan(x - 0.069);
  expect(p.getX(5) - p.getX(2)).toBeLessThan(0.025);
  expect(p.getX(3)).toBeLessThan(x + 0.05);
  expect(p.getX(4)).toBeGreaterThan(x - 0.034);
  expect(load.getX(5)).toBeLessThan(-0.004);
  for (const i of [0, 1, 3]) expect(new THREE.Vector3().fromBufferAttribute(load, i).length()).toBe(0);
  for (const i of [8, 15]) {
    const side = i === 8 ? -1 : 1;
    expect(side * (p.getZ(i - 2) - p.getZ(i - 1))).toBeGreaterThan(0.004);
    expect(side * load.getZ(i)).toBeGreaterThan(0.003);
    // Check the moving highlight against the actual loaded surface.
    const expected = loaded(i + 2)
      .sub(loaded(i + 1))
      .cross(loaded(i + 4).sub(loaded(i + 3)))
      .normalize()
      .multiplyScalar(side);
    const actual = new THREE.Vector3().fromBufferAttribute(n, i).add(new THREE.Vector3().fromBufferAttribute(turn, i));
    expect(actual.distanceTo(expected)).toBeLessThan(0.001);
  }
  skin.dispose();
});

it.each([true, false])("seats the coronet on the horn through maximum fetlock extension (packed = %s)", packed => {
  // Dorsal and side samples from the two bind meshes, in metres.
  const section = [
    [0.088, 0.048, 0.008],
    [0.056, 0.048, 0.041],
    [0.087, 0.053, 0.003],
    [0.045, 0.053, 0.041],
    [0.071, 0.075, 0.018],
    [0.056, 0.088, 0.029],
    [0.052, 0.102, 0.029],
    [-0.005, 0.07, 0.039],
    [0.034, 0.053, 0.04],
  ];
  for (let leg = 0; leg < 4; ++leg) {
    const x = leg < 2 ? -0.64 : 0.62,
      side = leg % 2 ? 1 : -1;
    const z = side * (leg < 2 ? 0.23 : 0.225);
    const p = new THREE.Float32BufferAttribute(
      section.flatMap(([u, y, v]) => [x + u, y, z + side * v]),
      3
    );
    const ids = new THREE.Uint8BufferAttribute(p.count * 4, 4);
    const w = packed
      ? new THREE.Uint8BufferAttribute(p.count * 4, 4, true)
      : new THREE.Float32BufferAttribute(p.count * 4, 4);
    const n = new THREE.Float32BufferAttribute(p.count * 3, 3);
    for (let i = 0; i < p.count; ++i) {
      ids.setW(i, 4 + 3 * leg);
      w.setW(i, 1);
      n.setZ(i, side);
    }
    const skin = new THREE.BufferGeometry()
      .setAttribute("position", p)
      .setAttribute("normal", n)
      .setAttribute("skinIndex", ids)
      .setAttribute("skinWeight", w);
    shapeRacehorse(skin);
    for (let i = 0; i < p.count; ++i) {
      expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 6);
      if (i < 4) expect(ids.getW(i)).toBe(32 + leg);
    }
    // The pastern rotates forward while the standing shoe stays level.
    // Even at full load the coronary edge must not slide up the toe.
    for (const flexion of [0.42, 0.85]) {
      const offset = articulateHoof(flexion, new THREE.Vector3());
      const points = [0, 1, 2, 3, 7, 8].map(i => {
        const rest = new THREE.Vector3(p.getX(i) - x, p.getY(i) - 0.14, p.getZ(i) - z);
        const posed = rest
          .clone()
          .sub(offset)
          .applyAxisAngle(new THREE.Vector3(0, 0, 1), flexion);
        if (ids.getW(i) === 32 + leg) posed.lerp(rest, w.getW(i));
        if (i < 4) expect(posed.distanceTo(rest)).toBeLessThan(i % 2 === 0 ? 0.001 : 0.002);
        return posed;
      });
      // The low LOD spans the entire quarter with one long triangle.
      // Locking the side as tightly as the toe turns that face inside out.
      const [, , , rim, heel, quarter] = points;
      expect(quarter.sub(heel).cross(rim.sub(heel)).z).toBeGreaterThan(0);
    }
    // Release above the rim so the rest of the pastern can still turn.
    expect(w.getW(4)).toBeGreaterThan(w.getW(5));
    expect(w.getW(5)).toBeGreaterThan(w.getW(6));
    expect(w.getW(6)).toBe(0);
    skin.dispose();
  }
});

it.each([0, 3])("keeps a continuous tendon over the back of the folded fetlock on leg %i", leg => {
  const x = leg === 0 ? -0.64 : 0.62,
    z = leg === 0 ? -0.23 : 0.225;
  const profile = [
    [0.07, -0.03],
    [0.13, -0.067],
    [0.145, -0.067],
    [0.157, -0.066],
    [0.174, -0.057],
    [0.183, -0.052],
    [0.196, -0.049],
    [0.21, -0.047],
  ];
  const p = new THREE.Float32BufferAttribute(
    profile.flatMap(([y, dx]) => [x + dx, y, z]),
    3
  );
  const n = new THREE.Float32BufferAttribute(p.count * 3, 3);
  const ids = new THREE.Uint8BufferAttribute(p.count * 4, 4);
  const w = new THREE.Uint8BufferAttribute(p.count * 4, 4, true);
  const cannon = 3 + 3 * leg;
  for (let i = 0; i < p.count; i++) {
    n.setX(i, -1);
    ids.setXYZW(i, 0, cannon - 1, cannon, cannon + 1);
    const foot = Number(p.getY(i) < 0.14);
    w.setXYZW(i, 0, 0, 1 - foot, foot);
  }
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", ids)
    .setAttribute("skinWeight", w);
  shapeRacehorse(skin);
  expect(w.getW(0)).toBe(1);
  expect(w.getY(p.count - 1)).toBeGreaterThan(0.99);
  // Project the packed skin onto the bisector of the cannon and pastern.
  // A dip in the profile here cuts a V into the silhouette during swing.
  for (const bend of [-1, -1.3]) {
    const back = profile.map((_, i) => {
      let u = 0;
      for (let j = 0; j < 4; j++) {
        const bone = ids.getComponent(i, j);
        const t = bone === 22 + leg ? 0 : bone === cannon ? -bend / 2 : bend / 2;
        u += w.getComponent(i, j) * ((p.getX(i) - x) * Math.cos(t) - (p.getY(i) - 0.14) * Math.sin(t));
      }
      return u;
    });
    expect(Math.max(...back.slice(2, 7)) - back[1]).toBeLessThan(0.0065);
  }
  skin.dispose();
});

it.each([true, false])("rolls each fetlock above the fixed shoe and tensions only the flexor (packed = %s)", packed => {
  const points: number[] = [];
  for (const x of [-0.64, 0.62]) {
    for (const z of [-0.23, 0.23]) {
      points.push(x, 0.07, z, x, 0.145, z, x - 0.044, 0.378, z, x + 0.03, 0.378, z);
    }
  }
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  const ids = new THREE.Uint8BufferAttribute(p.count * 4, 4);
  const w = packed
    ? new THREE.Uint8BufferAttribute(p.count * 4, 4, true)
    : new THREE.Float32BufferAttribute(p.count * 4, 4);
  for (let i = 0; i < p.count; i++) {
    n.setXYZ(i, -0.8, 0.6, 0);
    const hip = 2 + 3 * Math.floor(i / 4);
    ids.setXYZW(i, 0, hip, hip + 1, hip + 2);
    w.setXYZW(i, 0, 0, i % 4 ? 1 : 0, i % 4 ? 0 : 1);
  }
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", ids)
    .setAttribute("skinWeight", w);
  shapeRacehorse(skin);
  for (let leg = 0; leg < 4; leg++) {
    const shoe = 4 * leg,
      joint = shoe + 1,
      tendon = shoe + 2;
    expect(ids.getW(shoe)).toBe(4 + 3 * leg);
    expect(w.getW(shoe)).toBe(1);
    expect(ids.getX(joint)).toBe(22 + leg);
    expect(w.getX(joint)).toBeGreaterThan(0.6);
    expect(w.getX(joint) + w.getY(joint) + w.getZ(joint)).toBeCloseTo(1, 6);
    const lift = skin.morphAttributes.position![leg];
    expect(lift.getX(tendon)).toBeLessThan(-0.002);
    expect(lift.getX(tendon + 1)).toBe(0);
    expect(lift.getX(shoe)).toBe(0);
    const delta = new THREE.Vector3().fromBufferAttribute(skin.morphAttributes.normal![leg], tendon);
    expect(delta.length()).toBeGreaterThan(0.001);
    expect(delta.add(new THREE.Vector3().fromBufferAttribute(n, tendon)).length()).toBeCloseTo(1, 6);
  }
  skin.dispose();
});

it("loads the triceps and hindquarter separately, keeping the girth and hooves fixed", () => {
  const p = new THREE.Float32BufferAttribute(
    [-0.565, 1.28, -0.32, -0.565, 1.28, 0.32, 0.501, 1.3, -0.32, 0.501, 1.3, 0.32, 0.2, 1.26, 0.31, 0.61, 0.2, 0.24],
    3
  );
  const n = new THREE.Float32BufferAttribute(p.count * 3, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, Math.sign(p.getZ(i)));
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  expect(skin.morphTargetsRelative).toBe(true);
  for (let i = 0; i < 4; i++) {
    const offset = skin.morphAttributes.position![i],
      tilt = skin.morphAttributes.normal![i];
    for (let j = 0; j < p.count; j++) {
      if (i === j) {
        expect(Math.sign(p.getZ(j)) * offset.getZ(j)).toBeGreaterThan(0.01);
        const delta = new THREE.Vector3().fromBufferAttribute(tilt, j);
        expect(delta.length()).toBeGreaterThan(0.01);
        expect(delta.add(new THREE.Vector3().fromBufferAttribute(n, j)).length()).toBeCloseTo(1, 6);
      } else {
        expect(offset.getZ(j)).toBe(0);
        expect(new THREE.Vector3().fromBufferAttribute(tilt, j).length()).toBe(0);
      }
    }
  }
  skin.dispose();
});

it("moves the near side of the neck under foreleg load without pulling the mane or opposite side", () => {
  const p = new THREE.Float32BufferAttribute(
    [1.067, 1.9, -0.18, 1.067, 1.9, 0.18, 1.067, 1.9, 0, 1.37, 2.25, 0.094],
    3
  );
  const n = new THREE.Float32BufferAttribute([0, 0, -1, 0, 0, 1, 0, 1, 0, 0, 0, 1], 3);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  for (const side of [0, 1]) {
    const delta = skin.morphAttributes.position![side + 2],
      tilt = skin.morphAttributes.normal![side + 2];
    const push = delta.getZ(side) * (2 * side - 1);
    expect(push).toBeGreaterThan(0.007);
    expect(push).toBeLessThan(0.019);
    expect(new THREE.Vector3().fromBufferAttribute(tilt, side).length()).toBeGreaterThan(0.01);
    for (const anchored of [1 - side, 2, 3]) expect(delta.getZ(anchored)).toBeCloseTo(0, 8);
  }
  skin.dispose();
});

it("胸骨に沿って首の下端の張り出しが収まり、陰影にも段差が残らない", () => {
  const points = [1, 1.206, 0, 1.019, 1.236, 0, 1.034, 1.28, 0];
  const step = 0.0002;
  for (const [x, y, z] of [
    [0.995, 1.202, 0.012],
    [1.015, 1.247, -0.02],
    [1.088, 1.402, 0.012],
  ]) {
    points.push(x, y, z, x, y - step, z, x, y + step, z, x, y, z - step, x, y, z + step);
  }
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setX(i, 1);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const slope = (i: number) => (p.getX(i + 1) - p.getX(i)) / (p.getY(i + 1) - p.getY(i));
  expect(p.getX(1)).toBeLessThan(0.99);
  expect(slope(0)).toBeGreaterThan(0.5);
  expect(Math.abs(slope(0) - slope(1))).toBeLessThan(0.08);
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
  for (let i = 3; i < p.count; i += 5) {
    const dy = at(i + 2).sub(at(i + 1));
    const dz = at(i + 4).sub(at(i + 3));
    expect(dy.cross(dz).normalize().distanceTo(new THREE.Vector3().fromBufferAttribute(n, i))).toBeLessThan(0.002);
  }
  skin.dispose();
});

it("胸前のくぼみから首の付け根まで皮膚が滑らかにつながり、陰影が輪郭に沿う", () => {
  const p = new THREE.Float32BufferAttribute([0.98, 1.412, 0, 0.98, 1.415, 0, 0.98, 1.418, 0], 3);
  const n = new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  // Check the transformed normal against a secant across the crest.
  const tangent = new THREE.Vector3()
    .fromBufferAttribute(p, 2)
    .sub(new THREE.Vector3().fromBufferAttribute(p, 0))
    .normalize();
  expect(p.getX(1)).toBeGreaterThan(0.98);
  expect(p.getX(1)).toBeLessThan(1.0);
  expect(new THREE.Vector3().fromBufferAttribute(n, 1).dot(tangent)).toBeCloseTo(0, 3);
  skin.dispose();
});

it.each([-1, 1])("踏み込みで首と肩が一緒に張り、前に伸ばすと同じ側の上腕が前へ動く（%i）", side => {
  const points = [
    [0.618, 1.526, 0.356],
    [0.806, 1.506, 0.304],
    [0.91, 1.764, 0.237],
    [0.737, 1.338, 0.345],
    [0.855, 1.52, 0.284],
  ];
  const p = new THREE.Float32BufferAttribute(
    points.flatMap(([x, y, z]) => [x, y, side * z]),
    3
  );
  const n = new THREE.Float32BufferAttribute(
    points.flatMap(() => [0.6, 0, side * 0.8]),
    3
  );
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const { position, normal } = skin.morphAttributes;
  const load = side < 0 ? 2 : 3,
    reach = load + 2;
  for (let i = 0; i < p.count; i++) {
    const target = i < 3 ? load : reach;
    const delta = new THREE.Vector3().fromBufferAttribute(position![target], i);
    if (i < 3) expect(delta.z * side).toBeGreaterThan(0.007);
    else expect(delta.x).toBeGreaterThan(0.009);
    expect(delta.length()).toBeLessThan(0.03);
    expect(new THREE.Vector3().fromBufferAttribute(position![target - side], i).length()).toBe(0);
    const tilt = new THREE.Vector3().fromBufferAttribute(normal![target], i);
    expect(tilt.add(new THREE.Vector3().fromBufferAttribute(n, i)).length()).toBeCloseTo(1, 6);
  }
  skin.dispose();
});

function sampleMuscles(points: number[], direction: [number, number, number]) {
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(p.count * 3, 3);
  for (let i = 0; i < p.count; ++i) n.setXYZ(i, ...direction);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  return { p, n, skin };
}

it.each([-1, 1])("前肢を伸ばすと胸筋が前上方に引かれ、畳むと同じ側だけが広がる（%i）", side => {
  // Descending pectoral, its upper attachment, sternum and breast collar.
  const { p, n, skin } = sampleMuscles(
    [0.86, 1.144, side * 0.212, 0.986, 1.24, side * 0.127, 0.882, 1.17, 0, 0.98, 1.41, side * 0.17],
    [0.8, 0, side * 0.6]
  );
  const reach = side < 0 ? 4 : 5,
    fold = reach + 2;
  const motion = skin.morphAttributes.position!;
  expect(motion[reach].getX(0)).toBeGreaterThan(0.01);
  expect(motion[reach].getY(0)).toBeGreaterThan(0.01);
  expect(motion[reach].getZ(0) * side).toBeLessThan(0);
  expect(motion[reach].getX(1)).toBeLessThan(0);
  expect(motion[fold].getX(0)).toBeLessThan(0);
  expect(motion[fold].getZ(0) * side).toBeGreaterThan(0.01);
  for (const target of [reach, fold]) {
    for (let i = 0; i < p.count; i++) {
      const displacement = new THREE.Vector3().fromBufferAttribute(motion[target], i);
      const normal = new THREE.Vector3().fromBufferAttribute(n, i);
      normal.add(new THREE.Vector3().fromBufferAttribute(skin.morphAttributes.normal![target], i));
      expect(displacement.length()).toBeLessThan(0.035);
      expect(normal.length()).toBeCloseTo(1, 6);
      if (i >= 2) expect(displacement.length()).toBe(0);
      expect(new THREE.Vector3().fromBufferAttribute(motion[target - side], i).length()).toBe(0);
    }
  }
  skin.dispose();
});

it.each([-1, 1])("後肢に体重が乗ると脇腹から肋骨の後端までが引き上がり、腹帯と鞍下は動かない（%i）", side => {
  const { p, n, skin } = sampleMuscles(
    [
      -0.142,
      1.15,
      side * 0.23,
      -0.14,
      1.15,
      side * 0.23,
      -0.138,
      1.15,
      side * 0.23,
      0.03,
      1.2,
      side * 0.29,
      0.253,
      1.175,
      side * 0.32,
      -0.2,
      1.36,
      side * 0.29,
    ],
    [0, -0.6, side * 0.8]
  );
  const target = side < 0 ? 0 : 1;
  const lift = skin.morphAttributes.position![target];
  expect(lift.getY(1)).toBeGreaterThan(0.01);
  expect(lift.getY(3)).toBeGreaterThan(0);
  expect(lift.getY(3)).toBeLessThan(lift.getY(1));
  for (const [index, delta] of skin.morphAttributes.position!.entries()) {
    for (let i = 0; i < p.count; ++i) {
      const amount = new THREE.Vector3().fromBufferAttribute(delta, i).length();
      if (index !== target || i >= 4) expect(amount).toBe(0);
      else expect(amount).toBeLessThan(0.02);
    }
  }
  const loaded = (i: number) =>
    new THREE.Vector3().fromBufferAttribute(p, i).add(new THREE.Vector3().fromBufferAttribute(lift, i));
  const normal = new THREE.Vector3()
    .fromBufferAttribute(n, 1)
    .add(new THREE.Vector3().fromBufferAttribute(skin.morphAttributes.normal![target], 1));
  expect(normal.dot(loaded(2).sub(loaded(0)).normalize())).toBeCloseTo(0, 3);
  skin.dispose();
});

it("踏み込んだ後肢のももは筋肉の境目が浅くくぼみ、両側に丸みが残る", () => {
  // Sample across the semitendinosus and biceps in 22 mm steps.
  const points = Array.from({ length: 11 }, (_, i) => [-0.81 + 0.022 * i, 1.294, 0.39]);
  const { skin } = sampleMuscles(points.flat(), [0, 0, 1]);
  const load = skin.morphAttributes.position![1];
  expect(load.getZ(0)).toBeGreaterThan(0.01);
  expect(load.getZ(10)).toBeGreaterThan(0.01);
  expect(load.getZ(5)).toBeLessThan(0);
  expect(load.getY(5)).toBeGreaterThan(0.01);
  for (let i = 1; i < points.length; ++i) {
    expect(Math.abs(load.getZ(i) - load.getZ(i - 1))).toBeLessThan(0.01);
  }
  skin.dispose();
});

it.each([true, false])("releases the muscle as the limb folds (front = %s)", front => {
  const bend = front ? -0.094 : 0.4;
  const loaded = muscleTension(front, -0.1, bend, 1);
  expect(loaded).toBeCloseTo(1);
  expect(muscleTension(front, -0.1, bend, 0)).toBeLessThan(loaded);
  expect(muscleTension(front, -0.1, front ? -1.7 : 1.7, 0)).toBe(0);
});

it("prepares the advancing hindquarter for contact and releases it once the hoof trails", () => {
  const approach = muscleTension(false, 0.36, 0.36, 0);
  const support = muscleTension(false, -0.6, 0.53, 0.75);
  const trailing = muscleTension(false, -1.15, 0.16, 0);
  const recovery = muscleTension(false, -1.16, 1.09, 0);
  expect(approach).toBeGreaterThan(0.4);
  expect(support).toBeGreaterThan(0.75);
  expect(support).toBeGreaterThan(approach);
  expect(trailing).toBeLessThan(0.15);
  expect(recovery).toBeLessThan(trailing);
});

it.each([-1, 1])("shifts the working muscle along the limb and keeps the opposing side still (%i)", side => {
  const p = new THREE.Float32BufferAttribute(
    [
      0.91, 1.17, 0.139, 0.51, 1.29, 0.31, -0.87, 1.28, 0.23, -0.535, 1.18, 0.266, 0.62, 1.14, 0.307, 0.92, 1.195, 0,
      0.17, 1.24, 0.3,
    ],
    3
  );
  const n = new THREE.Float32BufferAttribute(p.count * 3, 3);
  for (let i = 0; i < p.count; i++) {
    p.setZ(i, side * p.getZ(i));
    n.setXYZ(i, 0.6, 0, side * 0.8);
  }
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const moves = skin.morphAttributes.position!,
    turns = skin.morphAttributes.normal!;
  expect(moves).toHaveLength(8);
  const hip = side < 0 ? 0 : 1,
    chest = hip + 2,
    reach = hip + 4;
  expect(moves[chest].getX(0)).toBeGreaterThan(0.01);
  expect(moves[chest].getY(1)).toBeGreaterThan(0.012);
  expect(moves[hip].getX(2)).toBeLessThan(-0.01);
  expect(moves[hip].getX(3)).toBeGreaterThan(0.01);
  expect(moves[reach].getX(4)).toBeGreaterThan(0.003);
  for (const target of [hip, chest, reach]) {
    const opposite = target - side;
    for (let i = 0; i < p.count; i++) {
      const normal = new THREE.Vector3()
        .fromBufferAttribute(n, i)
        .add(new THREE.Vector3().fromBufferAttribute(turns[target], i));
      expect(normal.length()).toBeCloseTo(1, 6);
      expect(new THREE.Vector3().fromBufferAttribute(moves[opposite], i).length()).toBe(0);
      if (i >= 5) expect(new THREE.Vector3().fromBufferAttribute(moves[target], i).length()).toBe(0);
    }
  }
  skin.dispose();
});

it("tapers the forearm and preserves the tip of the hock on both sides", () => {
  const skin = new THREE.BufferGeometry();
  const points: number[] = [],
    directions: number[] = [];
  for (const side of [-1, 1]) {
    points.push(0.7, 0.94, side * 0.225, 0.68, 0.78, side * 0.225, -0.71, 0.675, side * 0.23);
    directions.push(1, 0, 0, 1, 0, 0, -1, 0, 0);
  }
  const positions = new THREE.Float32BufferAttribute(points, 3);
  const normals = new THREE.Float32BufferAttribute(directions, 3);
  skin
    .setAttribute("position", positions)
    .setAttribute("normal", normals)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(24, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(24, 4));
  shapeRacehorse(skin);
  for (const i of [0, 3]) {
    expect(positions.getX(i)).toBeGreaterThan(0.72);
    expect(positions.getX(i + 1)).toBeCloseTo(0.68, 2);
    expect(positions.getX(i + 2)).toBeLessThan(-0.73);
    expect(new THREE.Vector3().fromBufferAttribute(normals, i + 2).length()).toBeCloseTo(1, 6);
  }
  skin.dispose();
});

it.each([-1, 1])("flattens the foreleg joints and follows the channel between tendon and cannon on side %i", side => {
  const points: number[] = [];
  const sample = (x: number, y: number, depth: number) => points.push(x, y, side * (0.225 + depth));
  sample(0.62, 0.616, 0.063);
  sample(0.62, 0.151, 0.055);
  // Sample the same features along the sloping shaft in the bind pose.
  for (const [y, channel] of [
    [0.24, 0.61],
    [0.37, 0.604],
    [0.49, 0.599],
  ]) {
    for (const offset of [-0.021, 0, 0.026]) sample(channel + offset, y, 0.033);
  }
  // A small patch on the sloping side of the tendon. Check the normal
  // against the actual deformed tangents, including the taper at the ends.
  const delta = 0.0002;
  for (const dx of [0, -delta, delta]) sample(0.595 + dx, 0.254, 0.033);
  for (const dy of [-delta, delta]) sample(0.595, 0.254 + dy, 0.033);
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, side);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  expect(side * p.getZ(0)).toBeLessThan(0.285);
  expect(side * p.getZ(1)).toBeLessThan(0.28);
  for (const i of [2, 5, 8]) {
    expect(side * (p.getZ(i) - p.getZ(i + 1))).toBeGreaterThan(0.002);
    expect(side * (p.getZ(i + 2) - p.getZ(i + 1))).toBeGreaterThan(0.002);
  }
  const point = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
  const tangentX = point(13).sub(point(12)),
    tangentY = point(15).sub(point(14));
  const expected = tangentX.cross(tangentY).normalize().multiplyScalar(side);
  expect(new THREE.Vector3().fromBufferAttribute(n, 11).distanceTo(expected)).toBeLessThan(0.001);
  skin.dispose();
});

it.each([0, 1, 2, 3])("tightens only the loaded flexor and keeps the dorsal shaft and coronet fixed on leg %i", leg => {
  const side = leg % 2 ? 1 : -1;
  const x = leg < 2 ? -0.64 : 0.62,
    z = leg < 2 ? 0.23 : 0.225;
  const points = [
    x - 0.038,
    0.382,
    side * (z + 0.029),
    x - 0.017,
    0.382,
    side * (z + 0.035),
    x - 0.054,
    0.548,
    side * (z + 0.012),
    x + 0.03,
    0.382,
    side * (z + 0.029),
    x + 0.041,
    0.053,
    side * (z + 0.025),
  ];
  const delta = 0.0002;
  for (const [u, v] of [
    [0, 0],
    [-delta, 0],
    [delta, 0],
    [0, -delta],
    [0, delta],
  ]) {
    points.push(x - 0.029 + u, 0.38 + v, side * (z + 0.033));
  }
  const p = new THREE.Float32BufferAttribute(points, 3),
    n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, side);
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const load = skin.morphAttributes.position![leg],
    turn = skin.morphAttributes.normal![leg];
  expect(side * load.getZ(0)).toBeGreaterThan(0.002);
  expect(side * load.getZ(1)).toBeLessThan(-0.001);
  if (leg < 2) expect(load.getX(2)).toBeLessThan(-0.004);
  else expect(Math.abs(load.getX(2))).toBeLessThan(0.0001);
  for (const i of [3, 4]) expect(new THREE.Vector3().fromBufferAttribute(load, i).length()).toBe(0);
  // The remaining targets after the four loads describe elbow and wrist flexion.
  for (const other of skin.morphAttributes.position!.slice(0, 4)) {
    if (other !== load) expect(new THREE.Vector3().fromBufferAttribute(other, 0).length()).toBe(0);
  }
  const point = (i: number) =>
    new THREE.Vector3().fromBufferAttribute(p, i).add(new THREE.Vector3().fromBufferAttribute(load, i));
  const expected = point(7)
    .sub(point(6))
    .cross(point(9).sub(point(8)))
    .normalize()
    .multiplyScalar(side);
  const normal = new THREE.Vector3().fromBufferAttribute(n, 5).add(new THREE.Vector3().fromBufferAttribute(turn, 5));
  expect(normal.distanceTo(expected)).toBeLessThan(0.001);
  skin.dispose();
});

it("blends the loaded hock into the tendon on the lower shaft", () => {
  const skin = new THREE.BufferGeometry();
  const p = new THREE.Float32BufferAttribute([-0.695, 0.537, 0.23, -0.585, 0.537, 0.23], 3);
  const weights = new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 0, 1, 0], 4);
  skin
    .setAttribute("position", p)
    .setAttribute("normal", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0], 3))
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute([0, 5, 6, 7, 0, 5, 6, 7], 4))
    .setAttribute("skinWeight", weights);
  shapeRacehorse(skin);
  expect(p.getX(0)).toBeLessThan(-0.705);
  expect(weights.getX(0)).toBeGreaterThan(0.3);
  expect(weights.getY(1)).toBeGreaterThan(0.06);
  expect(weights.getZ(1)).toBeGreaterThan(0.8);
  skin.dispose();
});

it.each([-1, 1])("separates the working triceps from the deltoid and rounds the breast on side %i", side => {
  const points = [0.5, 1.3, 0.39, 0.6, 1.3, 0.39, 0.7, 1.3, 0.39, 0.98, 1.24, 0, 0.98, 1.24, 0.135, 0.98, 1.24, 0.24];
  const p = new THREE.Float32BufferAttribute(points, 3);
  const n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) {
    p.setZ(i, side * p.getZ(i));
    if (i < 3) n.setZ(i, side);
    else n.setX(i, 1);
  }
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(skin);
  const load = skin.morphAttributes.position![side < 0 ? 2 : 3];
  for (const i of [0, 2]) expect(side * (p.getZ(i) - p.getZ(1))).toBeGreaterThan(0.02);
  // Under load the triceps broadens more than the front of the arm.
  expect(side * (load.getZ(0) - load.getZ(2))).toBeGreaterThan(0.01);
  expect(side * (load.getZ(2) - load.getZ(1))).toBeGreaterThan(0);
  expect(p.getX(4) - p.getX(3)).toBeGreaterThan(0.04);
  expect(p.getX(4) - p.getX(5)).toBeGreaterThan(0.036);
  expect(n.getZ(3)).toBeCloseTo(0, 6);
  skin.dispose();
});

it.each([
  // Bind-vertex samples from each LOD: midline, lower breast, its
  // lateral boundary and the hollow behind it at the medial forearm.
  { lod: "near", points: [0.792, 1.01, 0, 0.792, 1.033, 0.106, 0.792, 1.086, 0.212, 0.618, 0.948, 0.095] },
  { lod: "far", points: [0.807, 1.019, 0, 0.813, 1.04, 0.095, 0.813, 1.09, 0.19, 0.604, 0.946, 0.095] },
])("左右の胸筋が胸骨の両側を包み、前肢を伸ばした側の脇だけが持ち上がる（$lod）", ({ points }) => {
  for (const side of [-1, 1]) {
    const { p, n, skin } = sampleMuscles(
      points.map((v, i) => (i % 3 === 2 ? side * v : v)),
      [0, -1, 0]
    );
    const depth = Math.min(p.getY(0), p.getY(2)) - p.getY(1);
    expect(depth).toBeGreaterThan(0.024);
    expect(depth).toBeLessThan(0.052);
    const move = skin.morphAttributes.position!,
      reach = side < 0 ? 4 : 5;
    expect(move[reach].getY(3)).toBeGreaterThan(0.009);
    expect(move[reach - 2].getX(1)).toBeGreaterThan(0.006);
    expect(move[reach + 2].getX(1)).toBeLessThan(-0.004);
    for (const target of [reach - 2, reach, reach + 2]) {
      expect(new THREE.Vector3().fromBufferAttribute(move[target], 0).length()).toBe(0);
      for (let i = 1; i < p.count; i++) {
        expect(new THREE.Vector3().fromBufferAttribute(move[target - side], i).length()).toBe(0);
        const normal = new THREE.Vector3().fromBufferAttribute(n, i);
        normal.add(new THREE.Vector3().fromBufferAttribute(skin.morphAttributes.normal![target], i));
        expect(normal.length()).toBeCloseTo(1, 6);
      }
    }
    skin.dispose();
  }
});

it("胸骨の下端が両脇よりも奥に収まり、左右の胸筋が前肢の内側に向かって下がる", () => {
  const { p, n, skin } = sampleMuscles(
    [0.95, 1.17, 0, 0.95, 1.17, 0.12, 0.95, 1.17, -0.12, 0.95, 1.17, 0.22, 0.95, 1.17, -0.22],
    [1, 0, 0]
  );
  expect(p.getX(1) - p.getX(0)).toBeGreaterThan(0.05);
  expect(p.getX(1) - p.getX(0)).toBeLessThan(0.08);
  expect(p.getY(0) - p.getY(1)).toBeGreaterThan(0.015);
  expect(n.getZ(0)).toBeCloseTo(0);
  expect(n.getZ(1)).toBeLessThan(0);
  expect(n.getZ(3)).toBeGreaterThan(0);
  for (const i of [1, 3]) {
    expect(p.getX(i)).toBeCloseTo(p.getX(i + 1), 6);
    expect(p.getY(i)).toBeCloseTo(p.getY(i + 1), 6);
    expect(n.getZ(i)).toBeCloseTo(-n.getZ(i + 1), 6);
  }
  skin.dispose();
});

it("joins the forearm to the paired pectorals and hands off the elbow to the shoulder", () => {
  const skin = new THREE.BufferGeometry();
  const positions = new THREE.Float32BufferAttribute(
    [
      0.62, 0.866, 0.164, 0.62, 0.866, 0.286, 0.62, 0.866, -0.286, 0.64, 0.959, 0, 0.72, 0.96, 0.225, 0.75, 1.045,
      0.225,
    ],
    3
  );
  const normals = new THREE.Float32BufferAttribute([0, 0, -1, 0, 0, 1, 0, 0, -1, 0, -1, 0, 1, 0, 0, 1, 0, 0], 3);
  const joints = new THREE.Uint8BufferAttribute(24, 4);
  const weights = new THREE.Float32BufferAttribute(24, 4);
  for (let i = 0; i < positions.count; i++) {
    joints.setXYZW(i, 0, i === 2 ? 8 : 11, 0, 0);
    weights.setXYZW(i, 0, 1, 0, 0);
  }
  skin
    .setAttribute("position", positions)
    .setAttribute("normal", normals)
    .setAttribute("skinIndex", joints)
    .setAttribute("skinWeight", weights);
  shapeRacehorse(skin);
  expect(positions.getZ(1) - positions.getZ(0)).toBeGreaterThan(0.16);
  expect(positions.getZ(1)).toBeCloseTo(-positions.getZ(2), 6);
  expect(positions.getY(3)).toBeGreaterThan(1.01);
  expect(weights.getX(3)).toBe(1);
  expect(joints.getW(4)).toBe(17);
  expect(weights.getW(4)).toBeGreaterThan(0.15);
  expect(weights.getW(5)).toBeGreaterThan(weights.getW(4));
  for (let i = 0; i < positions.count; i++) {
    expect(new THREE.Vector3().fromBufferAttribute(normals, i).length()).toBeCloseTo(1, 6);
  }
  skin.dispose();
});

it.each([true, false])("肘の前後で胸と肩を動かす重みが段差なく変わる（量子化 %s）", packed => {
  const samples = [0.54, 0.618, 0.622, 0.67];
  const position = new THREE.Float32BufferAttribute(
    samples.flatMap(x => [x, 1.11, 0.258]),
    3
  );
  const bones = new THREE.Uint8BufferAttribute(samples.length * 4, 4);
  const weights = packed
    ? new THREE.Uint8BufferAttribute(samples.length * 4, 4, true)
    : new THREE.Float32BufferAttribute(samples.length * 4, 4);
  for (let i = 0; i < samples.length; ++i) {
    bones.setXYZW(i, 0, 11, 0, 0);
    weights.setXYZW(i, 0.48, 0.52, 0, 0);
  }
  const skin = new THREE.BufferGeometry()
    .setAttribute("position", position)
    .setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(
        samples.flatMap(() => [0, 0, 1]),
        3
      )
    )
    .setAttribute("skinIndex", bones)
    .setAttribute("skinWeight", weights);
  shapeRacehorse(skin);
  expect(weights.getW(3)).toBeGreaterThan(weights.getW(0) + 0.15);
  for (let j = 0; j < 4; j++) {
    expect(Math.abs(weights.getComponent(2, j) - weights.getComponent(1, j))).toBeLessThan(0.025);
  }
  skin.dispose();
});

it("carries the lower chest with each shoulder without dragging the sternum or the collar", () => {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.Float32BufferAttribute(
    [0.92, 1.09, -0.19, 0.92, 1.09, 0.19, 0.92, 1.09, 0, 0.92, 1.37, 0.19],
    3
  );
  const index = new THREE.Uint8BufferAttribute(16, 4);
  const weight = new THREE.Uint8BufferAttribute(16, 4, true);
  for (let i = 0; i < position.count; i++) {
    index.setXYZW(i, 0, i === 0 ? 8 : 11, 0, 0);
    weight.setXYZW(i, 0.8, 0.2, 0, 0);
  }
  geometry
    .setAttribute("position", position)
    .setAttribute("normal", new THREE.Float32BufferAttribute(12, 3))
    .setAttribute("skinIndex", index)
    .setAttribute("skinWeight", weight);
  shapeRacehorse(geometry);
  expect(index.getW(0)).toBe(16);
  expect(index.getW(1)).toBe(17);
  expect(weight.getW(0)).toBeGreaterThan(0.4);
  expect(weight.getW(0)).toBe(weight.getW(1));
  expect(weight.getX(2)).toBe(1);
  expect(weight.getW(3)).toBeCloseTo(0.2);
  geometry.dispose();
});

it.each(["GLB", "fallback"])("anchors the sternum while each %s shoulder still follows its own leg", format => {
  const geometry = new THREE.BufferGeometry();
  // Chest centre, outer foreleg, neck transition, distal limb, mirrored shoulders.
  const points = [
    0.61, 0.96, 0, 0.62, 0.96, 0.24, 0.853, 1.485, 0.124, 0.62, 0.61, 0.22, 0.605, 1.61, 0.28, 0.605, 1.61, -0.28,
  ];
  const normals = [0, -1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, -1];
  const ids = [0, 8, 9, 10, 0, 11, 12, 13, 0, 11, 12, 13, 0, 11, 12, 13, 0, 1, 0, 0, 0, 1, 0, 0];
  const values = [2, 253, 0, 0, 2, 253, 0, 0, 187, 68, 0, 0, 0, 71, 184, 0, 255, 0, 0, 0, 255, 0, 0, 0];
  const position = new THREE.Float32BufferAttribute(points, 3);
  const normal = new THREE.Float32BufferAttribute(normals, 3);
  const index = new THREE.Uint16BufferAttribute(ids, 4);
  const weight =
    format === "GLB"
      ? new THREE.Uint8BufferAttribute(values, 4, true)
      : new THREE.Float32BufferAttribute(
          values.map(v => v / 255),
          4
        );
  geometry
    .setAttribute("position", position)
    .setAttribute("normal", normal)
    .setAttribute("skinIndex", index)
    .setAttribute("skinWeight", weight);
  shapeRacehorse(geometry);

  expect(weight.getX(0)).toBe(1);
  expect(index.getY(1)).toBe(11);
  expect(weight.getY(1)).toBeGreaterThan(0.98);
  expect(index.getZ(2)).toBe(1);
  expect(weight.getZ(2)).toBeGreaterThan(0);
  expect(index.getZ(3)).toBe(12);
  expect(weight.getZ(3)).toBeCloseTo(184 / 255);
  expect(position.getZ(4)).toBeGreaterThan(0.295);
  expect(position.getZ(4)).toBeCloseTo(-position.getZ(5));
  for (let i = 0; i < position.count; i++) {
    expect(new THREE.Vector3().fromBufferAttribute(normal, i).length()).toBeCloseTo(1, 6);
    expect(weight.getX(i) + weight.getY(i) + weight.getZ(i) + weight.getW(i)).toBeCloseTo(1, 6);
  }
});

it.each([true, false])("前膝と飛節の外側に丸みを残し、内側は曲がりに合わせて縮む（量子化 %s）", packed => {
  const positions: number[] = [],
    normals: number[] = [];
  for (const x of [-0.64, 0.62]) {
    for (const z of [-0.23, 0.23]) {
      for (const distance of [0.06, -0.06]) {
        positions.push(x + Math.sign(x) * distance, 0.625, z);
        normals.push(Math.sign(x * distance), 0, 0);
      }
    }
  }
  const skin = new THREE.BufferGeometry();
  skin.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  skin.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  const bones = new THREE.Uint8BufferAttribute(32, 4);
  const weights = packed ? new THREE.Uint8BufferAttribute(32, 4, true) : new THREE.Float32BufferAttribute(32, 4);
  for (let i = 0; i < 8; i++) {
    const leg = Math.floor(i / 2);
    bones.setXYZW(i, 0, 2 + 3 * leg, 3 + 3 * leg, 4 + 3 * leg);
    weights.setXYZW(i, 0, 128 / 255, 127 / 255, 0);
  }
  skin.setAttribute("skinIndex", bones);
  skin.setAttribute("skinWeight", weights);
  shapeRacehorse(skin);
  for (let i = 0; i < 8; i++) {
    const leg = Math.floor(i / 2);
    if (i % 2 === 0) expect(bones.getX(i)).toBe(18 + leg);
    expect(bones.getY(i)).toBe(2 + 3 * leg);
    expect(bones.getZ(i)).toBe(3 + 3 * leg);
    expect(weights.getX(i) + weights.getY(i) + weights.getZ(i)).toBeCloseTo(1, 6);
    if (i % 2) expect(weights.getX(i)).toBeLessThan(0.4);
    else expect(weights.getX(i)).toBeGreaterThan(0.9);
  }
  skin.dispose();
});
