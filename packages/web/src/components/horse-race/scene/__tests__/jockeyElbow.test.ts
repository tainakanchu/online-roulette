import { expect, it } from "vitest";
import * as THREE from "three";
import { sweptForm } from "../horseAnatomy";
import { shapeElbow } from "../jockeyElbow";
import { gatherSleeve, SLEEVE_SIDES } from "../jockeySilks";

it("上腕で一列だけ尖った布をならし、袖の縦糸はその折れ目をまたいでつなぐ", () => {
  const sleeve = sweptForm(
    Array.from({ length: 17 }, (_, i) => [0, -0.035 * i, 0.2, 0.05, 0.05]),
    SLEEVE_SIDES
  );
  const { uv, position } = sleeve.attributes;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.004 + 0.386 * uv.getY(i));
  gatherSleeve(sleeve, 1, 27);
  const i = 10 * SLEEVE_SIDES;
  position.setX(i, 0.06);
  shapeElbow(sleeve, 1);
  expect(position.getX(i)).toBeGreaterThan(0.05);
  expect(position.getX(i)).toBeLessThan(0.056);
  const warp = sleeve.getAttribute("silkWarp");
  expect(warp.count).toBe(position.count);
  const a = new THREE.Vector3().fromBufferAttribute(warp, i - SLEEVE_SIDES);
  const b = new THREE.Vector3().fromBufferAttribute(warp, i + SLEEVE_SIDES);
  expect(a.y).toBeLessThan(-0.98);
  expect(a.dot(b)).toBeGreaterThan(0.98);
  sleeve.dispose();
});

it.each([-1, 1] as const)("flexes sleeve %i independently and preserves the armhole and wrist", side => {
  const sleeve = sweptForm(
    Array.from({ length: 17 }, (_, i) => [0.001 * i * i, -0.035 * i, side * 0.2, 0.05, 0.05]),
    SLEEVE_SIDES
  );
  const { position, normal, uv } = sleeve.attributes;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.004 + 0.386 * uv.getY(i));
  gatherSleeve(sleeve, side, 27);
  shapeElbow(sleeve, side);
  const index = side === -1 ? 0 : 1;
  const poses = sleeve.morphAttributes.position!;
  const normals = sleeve.morphAttributes.normal!;
  const dip = sleeve.getAttribute("silkPleat");
  expect(poses[1 - index]).toBe(position);
  expect(normals[1 - index]).toBe(normal);
  const p = new THREE.Vector3(),
    change = new THREE.Vector3();
  let travel = 0,
    contrast = 0,
    valley = 0,
    crest = 0;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    change.fromBufferAttribute(poses[index], i).sub(p);
    if (uv.getY(i) > 0.389 || uv.getY(i) < 0.04) {
      expect(change.length()).toBe(0);
      expect(Math.abs(dip.getX(i)) + Math.abs(dip.getY(i))).toBe(0);
    }
    if (side * p.z > 0.235) {
      contrast = Math.max(contrast, Math.abs(dip.getX(i) - dip.getY(i)));
      valley = Math.max(valley, dip.getY(i));
      crest = Math.min(crest, dip.getY(i));
    }
    if (uv.getY(i) > 0.13 && uv.getY(i) < 0.17) travel = Math.max(travel, change.length());
  }
  expect(normals[index].array.every(Number.isFinite)).toBe(true);
  expect(travel).toBeGreaterThan(0.004);
  expect(travel).toBeLessThan(0.009);
  expect(contrast).toBeGreaterThan(0.1);
  expect(valley).toBeGreaterThan(0.25);
  expect(crest).toBeLessThan(-0.25);
  // The outside of the bend pushes the panel back. A loose circular
  // cuff would move the crook just as far and pinch the side panels.
  const hinge = 29 * SLEEVE_SIDES;
  const held = (column: number) => new THREE.Vector3().fromBufferAttribute(poses[index], hinge + column);
  const travelAt = (column: number) =>
    held(column).sub(new THREE.Vector3().fromBufferAttribute(position, hinge + column));
  expect(travelAt(SLEEVE_SIDES / 2).x).toBeLessThan(-0.005);
  expect(travelAt(0).length()).toBeLessThan(0.002);
  expect(held(SLEEVE_SIDES / 4).distanceTo(held((3 * SLEEVE_SIDES) / 4))).toBeGreaterThan(0.11);
  sleeve.dispose();
});

it.each([-1, 1] as const)("前腕の外側は手を引くと袖口の手前でたるみ、内側は手首に沿う (%i)", side => {
  const sleeve = sweptForm(
    Array.from({ length: 17 }, (_, i) => [0.035 * i, 0, side * 0.21, 0.041, 0.037]),
    SLEEVE_SIDES
  );
  const { position, uv } = sleeve.attributes;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.004 + 0.386 * uv.getY(i));
  gatherSleeve(sleeve, side, 27);
  shapeElbow(sleeve, side);
  const held = sleeve.morphAttributes.position![side < 0 ? 0 : 1];
  const dip = sleeve.getAttribute("silkPleat");
  let raised = 0,
    tucked = 0,
    inside = 0,
    relief = 0;
  for (let i = 0; i < position.count; i++) {
    if (uv.getY(i) < 0.044 || uv.getY(i) > 0.098) continue;
    const dz = side * (held.getZ(i) - position.getZ(i));
    if (side * position.getZ(i) < 0.21) {
      inside = Math.max(inside, Math.abs(dz));
    } else {
      raised = Math.max(raised, dz);
      tucked = Math.min(tucked, dz);
      relief = Math.max(relief, Math.abs(dip.getX(i) - dip.getY(i)));
    }
  }
  expect(raised).toBeGreaterThan(0.002);
  expect(raised).toBeLessThan(0.009);
  expect(tucked).toBeLessThan(-0.002);
  expect(inside).toBeLessThan(raised * 0.5);
  expect(relief).toBeGreaterThan(0.1);
  sleeve.dispose();
});
