import { expect, it } from "vitest";
import * as THREE from "three";
import { NAKAYAMA_INNER } from "../../../../utils/trackPath";
import { createRailStay, railStayProfile, railStayTransforms } from "../railStays";

it.each([
  { inner: true, top: 0.78248, heel: -0.36667, toe: -1.167 },
  { inner: false, top: 0.83, heel: 0, toe: -0.84 },
])(
  "fits the rail stay to a sloping verge without pulling the top off its post (inner=$inner)",
  ({ inner, top, heel, toe }) => {
    const post = new THREE.Matrix4()
      .makeRotationY(0.78)
      .scale(new THREE.Vector3(0.52, 1.08, 1))
      .setPosition(810, 2, 810);
    const ground = (x: number, z: number) => 1.65 + 0.12 * (x - 810) - 0.09 * (z - 810);
    const original = post.clone();
    const [stay] = railStayTransforms(inner, [post], ground);
    const attach = new THREE.Vector3(0, top, heel);
    expect(attach.clone().applyMatrix4(stay).distanceTo(attach.applyMatrix4(post))).toBeLessThan(1e-6);
    expect(post.equals(original)).toBe(true);
    const base = new THREE.Vector3(0, 0, toe).applyMatrix4(stay);
    expect(base.y).toBeCloseTo(ground(base.x, base.z), 6);
    const upright = new THREE.Vector3(0, 0, heel).applyMatrix4(stay);
    expect(upright.y).toBeCloseTo(ground(upright.x, upright.z), 6);
    const offset = base.clone().sub(upright).setY(0);
    expect(offset.length()).toBeCloseTo(heel - toe, 6);
    // Look squarely at a bank of rails. Both feet must remain distinct
    // and neither can lean back onto the running line.
    expect(offset.dot(new THREE.Vector3(1, 0, 0).transformDirection(post))).toBeLessThan(-0.6);
    expect(offset.dot(new THREE.Vector3(0, 0, 1).transformDirection(post))).toBeLessThan(-0.2);
    const mesh = createRailStay(inner);
    const positions = mesh.getAttribute("position");
    const verge = mesh.getAttribute("verge");
    const socket: number[] = [];
    const blades: number[][] = [[], []];
    for (let i = 0; i < positions.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(stay);
      if (verge.getX(i)) {
        // A tilted module must not lift the shorter tufts off the verge,
        // nor carry a tip more than 15 cm towards the runners.
        expect(positions.getZ(i)).toBeLessThan(0.15);
        const root = positions.getZ(i) < (toe + heel) / 2 ? 0 : 1;
        blades[root].push(p.y - ground(p.x, p.z));
        continue;
      }
      if (Math.hypot(p.x - base.x, p.z - base.z) < 0.08) socket.push(p.y - ground(p.x, p.z));
    }
    for (const heights of blades) {
      expect(Math.min(...heights)).toBeLessThan(-0.03);
      expect(Math.max(...heights)).toBeGreaterThan(0.05);
    }
    expect(Math.min(...socket)).toBeLessThan(-0.05);
    expect(Math.max(...socket)).toBeGreaterThan(0.05);
    mesh.dispose();
  }
);

it("leaves slivers and intersections free of diagonal braces", () => {
  const p = NAKAYAMA_INNER.pointAt(0);
  const crossing = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
  const sliver = new THREE.Matrix4().makeScale(0.12, 1, 1).setPosition(810, 2, 810);
  expect(railStayTransforms(true, [crossing, sliver], () => 0)).toHaveLength(0);
});

it.each([true, false])("seats the socket under the actual upright on a banked bend (inner=%s)", inner => {
  const post = new THREE.Matrix4()
    .makeRotationY(1.1)
    .scale(new THREE.Vector3(0.68, 1.02, 1))
    .setPosition(802, 2.3, 807);
  const ground = (x: number, z: number) => 2.09 - 0.19 * (x - 802) - 0.036 * (z - 807);
  const [stay] = railStayTransforms(inner, [post], ground);
  const target = new THREE.Vector3(0, 0, inner ? -0.45 : 0).applyMatrix4(post);
  target.y = ground(target.x, target.z);
  const mesh = createRailStay(inner);
  const position = mesh.getAttribute("position");
  const uv = mesh.getAttribute("uv");
  const verge = mesh.getAttribute("verge");
  const sleeve: THREE.Vector3[] = [];
  for (let i = 0; i < position.count; i++) {
    if (verge.getX(i) || uv.getY(i) !== 1) continue;
    const point = new THREE.Vector3().fromBufferAttribute(position, i);
    // The sleeve keeps its physical height while the stay stretches.
    point.y /= stay.elements[5];
    sleeve.push(point.applyMatrix4(stay));
  }
  const base = sleeve.slice(0, 8),
    lip = sleeve.slice(-8);
  expect(lip).toHaveLength(8);
  for (const ring of [base, lip]) {
    const centre = ring.reduce((p, v) => p.add(v), new THREE.Vector3()).divideScalar(ring.length);
    expect(centre.x).toBeCloseTo(target.x, 6);
    expect(centre.z).toBeCloseTo(target.z, 6);
  }
  for (const p of base) expect(p.y - ground(p.x, p.z)).toBeLessThan(-0.05);
  const inverse = post.clone().invert();
  for (const p of lip) {
    expect(Math.abs(p.y - ground(p.x, p.z) - 0.092)).toBeLessThan(inner ? 1e-5 : 0.008);
    // The top must close inside the tube even on a shortened pitch.
    const local = p.clone().applyMatrix4(inverse);
    expect(Math.hypot(local.x, local.z + (inner ? 0.45 : 0))).toBeLessThan(0.041);
  }
  mesh.dispose();
});

it.each([true, false])("keeps the stay normals radial from the socket to the collar (inner=%s)", inner => {
  const mesh = createRailStay(inner);
  const position = mesh.getAttribute("position");
  const normal = mesh.getAttribute("normal");
  const verge = mesh.getAttribute("verge");
  const uv = mesh.getAttribute("uv");
  const { top, heel, toe } = railStayProfile(inner);
  const start = new THREE.Vector3(0, 0.108, toe + 0.019);
  const end = new THREE.Vector3(0, top, heel);
  const vertices = Array.from({ length: position.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(position, i)
  );
  const joint = vertices.map((_, i) => i).filter(i => !verge.getX(i) && uv.getX(i) === 1);
  expect(joint).toHaveLength(8);
  for (const upper of joint) {
    const radial = vertices[upper].clone().sub(end);
    const socket = start.clone().add(radial);
    const lower = vertices.findIndex(p => p.distanceTo(socket) < 1e-6);
    expect(lower).toBeGreaterThanOrEqual(0);
    expect(uv.getX(lower)).toBe(0);
    radial.normalize();
    for (const i of [lower, upper]) {
      expect(new THREE.Vector3().fromBufferAttribute(normal, i).distanceTo(radial)).toBeLessThan(1e-5);
    }
  }
  mesh.dispose();
});

it.each([true, false])("keeps the soil under both feet and out of the running lane (inner=%s)", inner => {
  const mesh = createRailStay(inner);
  const uv = mesh.getAttribute("uv");
  const positions = mesh.getAttribute("position");
  const [stay] = railStayTransforms(inner, [new THREE.Matrix4().makeTranslation(802, 0, 807)], () => 0);
  const centres: THREE.Vector3[] = [];
  for (let i = 0; i < positions.count; i++) {
    if (uv.getY(i) !== 2) continue;
    const p = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(stay);
    expect(p.z).toBeLessThan(807.15);
    if (uv.getX(i) === 0) {
      centres.push(p);
      expect(p.y).toBeGreaterThan(0);
    } else {
      expect(p.y).toBeLessThan(0);
    }
  }
  expect(centres).toHaveLength(2);
  expect(centres[0].z).toBeCloseTo(inner ? 806.55 : 807, 5);
  const toe = new THREE.Vector3(0, 0, railStayProfile(inner).toe).applyMatrix4(stay);
  expect(centres[1].setY(0).distanceTo(toe)).toBeLessThan(1e-6);
  mesh.dispose();
});

it.each([true, false])("uses full two-sided tuft UVs within the existing brace triangle budget (inner=%s)", inner => {
  const mesh = createRailStay(inner);
  const verge = mesh.getAttribute("verge");
  const uv = mesh.getAttribute("uv");
  const index = mesh.getIndex()!;
  const tiles = new Map<number, Set<string>>();
  let triangles = 0;
  for (let i = 0; i < index.count; i += 3) {
    const tile = verge.getX(index.getX(i));
    if (!tile) continue;
    const corners = tiles.get(tile) ?? new Set<string>();
    for (let j = 0; j < 3; j++) {
      const v = index.getX(i + j);
      expect(verge.getX(v)).toBe(tile);
      corners.add(`${uv.getX(v)},${uv.getY(v)}`);
    }
    tiles.set(tile, corners);
    triangles++;
  }
  expect(tiles.size).toBe(10);
  expect(triangles).toBe(40);
  const position = mesh.getAttribute("position");
  for (const [tile, corners] of tiles) {
    expect(corners).toEqual(new Set(["0,0", "1,0", "0,1", "1,1"]));
    const first = verge.array.indexOf(tile);
    const corner = (offset: number) => new THREE.Vector3().fromBufferAttribute(position, first + offset);
    const base = corner(0).distanceTo(corner(1));
    const tips = corner(2).distanceTo(corner(3));
    expect(tips).toBeGreaterThan(base);
    expect(Math.abs(corner(2).y - corner(3).y)).toBeGreaterThan(0.002);
  }
  mesh.dispose();
});
