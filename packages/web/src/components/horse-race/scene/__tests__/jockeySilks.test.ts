import { expect, it } from "vitest";
import * as THREE from "three";
import { contour, sweptForm } from "../horseAnatomy";
import { BREECHES_SIDES } from "../jockeyBreeches";
import {
  armholeVertex,
  cutArmholes,
  cutJacket,
  fillJacket,
  gatherSleeve,
  layWarp,
  sewSleeve,
  SLEEVE_SIDES,
} from "../jockeySilks";

it("袖の丸みを陰にせず、脇から縦に伸びるひだは縫い目をまたいで拾う", () => {
  const sleeve = sweptForm(
    Array.from({ length: 7 }, (_, i) => [0, -0.07 * i, 0.2, 0.071, 0.052]),
    SLEEVE_SIDES
  );
  const { position, normal, uv } = sleeve.attributes;
  const bent = position.clone();
  const point = new THREE.Vector3(),
    n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    uv.setY(i, 0.004 + 0.386 * uv.getY(i));
    if (i % SLEEVE_SIDES !== 0) continue;
    point.fromBufferAttribute(position, i).addScaledVector(n.fromBufferAttribute(normal, i), -0.004);
    bent.setXYZ(i, point.x, point.y, point.z);
  }
  sleeve.morphAttributes.position = [bent];
  sleeve.morphAttributes.normal = [normal];
  layWarp(sleeve, SLEEVE_SIDES);
  const dip = sleeve.getAttribute("silkPleat");
  const row = Math.floor(position.count / SLEEVE_SIDES / 2) * SLEEVE_SIDES;
  for (let i = row; i < row + SLEEVE_SIDES; i++) expect(dip.getX(i)).toBeCloseTo(0, 4);
  expect(dip.getY(row)).toBeGreaterThan(0.3);
  expect(dip.getY(row + 1)).toBeLessThan(-0.15);
  expect(dip.getY(row + SLEEVE_SIDES - 1)).toBeCloseTo(dip.getY(row + 1), 4);
  sleeve.dispose();
});

it("背から肩の縦糸を頂点で共有し、身頃の両端や袖ぐりでも方向を反転させない", () => {
  const jacket = cutJacket(42);
  const { position, silkWarp, silkPleat } = jacket.attributes;
  const thread = new THREE.Vector3();
  expect(silkWarp.count).toBe(position.count);
  let error = 0,
    forward = 1;
  for (let i = 0; i < position.count; i++) {
    thread.fromBufferAttribute(silkWarp, i);
    error = Math.max(error, Math.abs(thread.length() - 1));
    forward = Math.min(forward, thread.y);
  }
  expect(error).toBeLessThan(1e-6);
  expect(forward).toBeGreaterThan(0);
  expect(silkPleat.count).toBe(position.count);
  expect(silkPleat.array.every(d => Math.abs(d) <= 1)).toBe(true);
  for (const side of [-1, 1]) {
    for (let i = 0; i < SLEEVE_SIDES; i++) {
      const j = armholeVertex(side, i);
      expect(Math.abs(silkPleat.getX(j)) + Math.abs(silkPleat.getY(j))).toBe(0);
    }
  }
  jacket.dispose();
});

it("keeps wind off the waist, armholes and collar in both phases of a moving fold", () => {
  const jacket = cutJacket(42);
  const { position } = jacket.attributes;
  const locked = new Set(Array.from({ length: BREECHES_SIDES }, (_, i) => i));
  for (const side of [-1, 1]) {
    for (let i = 0; i < SLEEVE_SIDES; i++) locked.add(armholeVertex(side, i));
  }
  const [sine, cosine, leeward] = jacket.morphAttributes.position!.slice(1);
  const offset = new THREE.Vector3(),
    point = new THREE.Vector3();
  let amplitude = 0,
    drift = 0;
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const travel = Math.hypot(...[sine, cosine].map(target => offset.fromBufferAttribute(target, i).distanceTo(point)));
    const across = offset.fromBufferAttribute(leeward, i).sub(point);
    if (locked.has(i) || point.y > 0.16) expect(travel + across.length()).toBe(0);
    if (across.z < -1e-6) throw Error("Cloth moved against the wind");
    drift = Math.max(drift, across.z);
    amplitude = Math.max(amplitude, travel);
  }
  expect(amplitude).toBeGreaterThan(0.005);
  expect(amplitude).toBeLessThan(0.008);
  expect(drift).toBeGreaterThan(0.004);
  expect(drift).toBeLessThan(0.0141);
  jacket.dispose();
});

it("presses the flank downwind when the horse turns and cancels a matching tailwind", () => {
  const weights = [0.52, 0, 0, 0];
  const wind = new THREE.Vector3(10, 0, 0);
  fillJacket(weights, 10, 21, 8, wind, 0);
  expect(Math.hypot(...weights.slice(1))).toBe(0);
  fillJacket(weights, 10, 21, 8, wind, Math.PI);
  expect(Math.hypot(weights[1], weights[2])).toBeCloseTo(1);
  expect(weights[3]).toBeCloseTo(0);
  fillJacket(weights, 10, 21, 8, wind, Math.PI / 2);
  const across = weights.slice();
  expect(across[3]).toBeGreaterThan(0);
  fillJacket(weights, 10, 21, 8, wind, -Math.PI / 2);
  expect(weights[3]).toBeCloseTo(-across[3]);
  expect(weights.slice(0, 3)).toEqual(across.slice(0, 3));
  expect(weights[0]).toBe(0.52);
});

it("drives airflow with speed and replay time without resetting the rider's reach", () => {
  const weights = [0.73, 0, 0, 0];
  fillJacket(weights, 17, 56.72, 7);
  const before = weights.slice();
  expect(Math.hypot(...before.slice(1))).toBeCloseTo(1);
  fillJacket(weights, 17, 56.76, 7);
  expect(weights).not.toEqual(before);
  fillJacket(weights, 1.5, 0, 7);
  expect(Math.hypot(...weights.slice(1))).toBe(0);
  fillJacket(weights, 17, 56.72, 7);
  expect(weights).toEqual(before);
  expect(weights[0]).toBe(0.73);
});

it.each([0, 43, 986])("allows the back of jacket %i to relax without pulling away from a sewn edge", seed => {
  const jacket = cutJacket(seed);
  const { position, normal } = jacket.attributes;
  const [loose] = jacket.morphAttributes.position!;
  const [relaxed] = jacket.morphAttributes.normal!;
  const fixed = new Set(Array.from({ length: BREECHES_SIDES }, (_, i) => i));
  for (let i = 0; i < SLEEVE_SIDES; i++) {
    fixed.add(armholeVertex(-1, i));
    fixed.add(armholeVertex(1, i));
  }
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  let travel = 0,
    tilt = 0;
  for (let i = 0; i < position.count; i++) {
    const delta = a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(loose, i));
    if (fixed.has(i) || a.y > 0.07) expect(delta).toBe(0);
    if (a.x < -0.1 && a.y > -0.075) {
      travel = Math.max(travel, delta);
      tilt = Math.max(tilt, a.fromBufferAttribute(normal, i).distanceTo(b.fromBufferAttribute(relaxed, i)));
    }
  }
  expect(travel).toBeGreaterThan(0.005);
  expect(travel).toBeLessThan(0.019);
  expect(tilt).toBeGreaterThan(0.04);
  jacket.dispose();
});

it("sews a matching sleeve around every open edge of both shoulders", () => {
  const chest = new THREE.Bone();
  chest.rotation.set(0.1, -0.05, -1.4);
  chest.position.set(0.1, 2.2, -0.05);
  const torso = new THREE.Mesh(
    contour(
      Array.from({ length: 9 }, (_, i) => [0.05 * i - 0.15, 0.13, -0.1, 0.16] as [number, number, number, number]),
      BREECHES_SIDES
    ).rotateZ(Math.PI / 2)
  );
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  cutArmholes(torso.geometry);

  // The closed torso has no boundary until the two armholes are cut.
  const index = torso.geometry.getIndex()!;
  const edges = new Set<string>();
  for (let i = 0; i < index.count; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = index.getX(i + j),
        b = index.getX(i + ((j + 1) % 3));
      if (!edges.delete(b + ":" + a)) edges.add(a + ":" + b);
    }
  }
  expect(edges.size).toBe(2 * SLEEVE_SIDES);
  for (const side of [-1, 1]) {
    const arm = sweptForm(
      Array.from(
        { length: 6 },
        (_, i) => [0.5, 2.24 - i * 0.05, side * 0.2, 0.064, 0.062] as [number, number, number, number, number]
      ),
      SLEEVE_SIDES
    );
    sewSleeve(torso, arm, chest, side);
    for (let i = 0; i < SLEEVE_SIDES; i++) {
      const a = armholeVertex(side, i),
        b = armholeVertex(side, (i + 1) % SLEEVE_SIDES);
      expect(edges.delete(b + ":" + a)).toBeTruthy();
      const bodyPoint = new THREE.Vector3()
        .fromBufferAttribute(torso.geometry.getAttribute("position"), a)
        .applyMatrix4(torso.matrix)
        .applyMatrix4(chest.matrix);
      const armPoint = new THREE.Vector3().fromBufferAttribute(arm.getAttribute("position"), i);
      expect(armPoint.distanceTo(bodyPoint)).toBeLessThan(1e-6);
    }
    arm.dispose();
  }
  expect(edges.size).toBe(0);
  torso.geometry.dispose();
});

it.each([-1, 1])("keeps the inside of sleeve %i moving down the arm through the shoulder cap", side => {
  const chest = new THREE.Bone();
  chest.rotation.z = -Math.PI / 2;
  const torso = new THREE.Mesh(cutJacket(27), new THREE.MeshBasicMaterial());
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  // Model a low hand with the elbow clear of the ribs. The old cap
  // doubled back above the first biceps ring on its inner meridian.
  const sleeve = sweptForm(
    [0, 0.02, 0.04, 0.06, 0.08, 0.13].map(d => [0.474, -d, side * (0.146 + 0.33 * d), 0.062, 0.058]),
    SLEEVE_SIDES
  );
  sewSleeve(torso, sleeve, chest, side);
  for (let i = 0; i < SLEEVE_SIDES; i++) {
    if (side * Math.sin((i * Math.PI * 2) / SLEEVE_SIDES) > -0.8) continue;
    const at = (row: number) =>
      new THREE.Vector3().fromBufferAttribute(sleeve.attributes.position, row * SLEEVE_SIDES + i);
    const before = at(12).sub(at(11)).normalize(),
      after = at(13).sub(at(12)).normalize();
    expect(before.dot(after)).toBeGreaterThan(0.9);
  }
  sleeve.dispose();
  torso.geometry.dispose();
  torso.material.dispose();
});

it.each([-1, 1])("continues the yoke over the exposed deltoid on side %i without doubling back", side => {
  const chest = new THREE.Bone();
  chest.rotation.z = -Math.PI / 2;
  const torso = new THREE.Mesh(cutJacket(27), new THREE.MeshBasicMaterial());
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  const sleeve = sweptForm(
    [0, 0.02, 0.04, 0.06, 0.08, 0.13].map(d => [0.474, -d, side * (0.146 + 0.33 * d), 0.062, 0.058]),
    SLEEVE_SIDES
  );
  sewSleeve(torso, sleeve, chest, side);
  const frame = new THREE.Matrix3().getNormalMatrix(new THREE.Matrix4().multiplyMatrices(chest.matrix, torso.matrix));
  for (const col of [4, 6, 8]) {
    const i = side > 0 ? col : SLEEVE_SIDES - col;
    const shoulder = new THREE.Vector3().fromBufferAttribute(torso.geometry.attributes.normal, armholeVertex(side, i));
    const cap = new THREE.Vector3().fromBufferAttribute(sleeve.attributes.normal, i);
    expect(cap.dot(shoulder.applyNormalMatrix(frame))).toBeGreaterThan(0.75);
    const point = (row: number) =>
      new THREE.Vector3().fromBufferAttribute(sleeve.attributes.position, row * SLEEVE_SIDES + i);
    const along = point(12).sub(point(0)).normalize();
    for (let j = 1; j <= 12; j++)
      expect(
        point(j)
          .sub(point(j - 1))
          .dot(along)
      ).toBeGreaterThan(0);
  }
  sleeve.dispose();
  torso.geometry.dispose();
  torso.material.dispose();
});

it.each([-1, 1])("gathers sleeve %i away from the body without shifting its seams", side => {
  const sleeve = sweptForm(
    [
      [0, 0, side * 0.2, 0.07, 0.065],
      [0, -0.26, side * 0.2, 0.05, 0.05],
      [0.15, -0.46, side * 0.2, 0.035, 0.035],
    ],
    SLEEVE_SIDES
  );
  const { uv, position } = sleeve.attributes;
  const original = position.clone();
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.004 + 0.386 * uv.getY(i));
  gatherSleeve(sleeve, side, 27);
  const [flexed] = sleeve.morphAttributes.position!;
  const [normals] = sleeve.morphAttributes.normal!;
  const rest = new THREE.Vector3(),
    bent = new THREE.Vector3();
  let travel = 0;
  for (let i = 0; i < uv.count; i++) {
    rest.fromBufferAttribute(position, i);
    bent.fromBufferAttribute(flexed, i);
    if (uv.getY(i) > 0.389 || uv.getY(i) < 0.16 || side * rest.z <= 0.15) {
      expect(rest).toEqual(new THREE.Vector3().fromBufferAttribute(original, i));
      expect(bent).toEqual(rest);
    }
    travel = Math.max(travel, rest.distanceTo(bent));
  }
  expect(normals.array.every(Number.isFinite)).toBe(true);
  expect(travel).toBeGreaterThan(0.004);
  expect(travel).toBeLessThanOrEqual(0.0101);
  sleeve.dispose();
});
