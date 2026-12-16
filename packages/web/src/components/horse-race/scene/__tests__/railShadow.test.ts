import { expect, it } from "vitest";
import * as THREE from "three";
import { RailShadow } from "../railShadow";
import { createCourseUniforms, type CourseUniforms } from "../surfaceCommon";

// Bilinear read through the same two texture levels as the ground shader.
function coverage(u: CourseUniforms, x: number, z: number) {
  const area = u.uRailArea.value;
  const a = x / 4 - area.x,
    b = z / 4 - area.y;
  if (a < 0 || b < 0 || a >= area.z || b >= area.w) return 0;
  const cells = u.uRailCells.value!.image;
  const offset = 2 * (Math.floor(b) * cells.width + Math.floor(a));
  const atlas = u.uRailAtlas.value!.image;
  if (!cells.data || !atlas.data) throw new Error("Rail shadow data was not allocated");
  const pixels = atlas.data;
  const tx = cells.data[offset] * 34 + (a % 1) * 32 + 0.5;
  const ty = cells.data[offset + 1] * 34 + (b % 1) * 32 + 0.5;
  const i = Math.floor(tx) + Math.floor(ty) * atlas.width;
  const row = (p: number) => THREE.MathUtils.lerp(pixels[p], pixels[p + 1], tx % 1);
  return THREE.MathUtils.lerp(row(i), row(i + atlas.width), ty % 1) / 255;
}

it("keeps the new rail shadow bound when retiring the previous distance", () => {
  const u = createCourseUniforms(new THREE.Vector3(-1, 1, -1));
  const shade = new RailShadow(u.uSunDir.value);
  shade.add(false, [new THREE.Matrix4().makeTranslation(4, 1, -1)], []);
  const first = shade.bind(u)!;
  const second = shade.bind(u)!;
  const cells = u.uRailCells.value;
  first.dispose();
  expect(u.uRailCells.value).toBe(cells);
  expect(coverage(u, 7, 1.045)).toBeGreaterThan(0.65);
  second.dispose();
  expect(u.uRailCells.value).toBeNull();
});

it("projects both rails down the hill, clips a shortened module and leaves the gap open", () => {
  const u = createCourseUniforms(new THREE.Vector3(-1, 1, -1));
  const shade = new RailShadow(u.uSunDir.value);
  const start = new THREE.Matrix4().makeScale(0.5, 1, 1).setPosition(-2, 1, -1);
  const end = new THREE.Matrix4().makeTranslation(4, 1, -1);
  shade.add(false, [start, end], []);
  const baked = shade.bind(u)!;
  expect(coverage(u, 0.93, 1.045)).toBeGreaterThan(0.65);
  expect(coverage(u, 0.93, 0.55)).toBeGreaterThan(0.3);
  expect(coverage(u, 0.93, 0.81)).toBe(0);
  expect(coverage(u, 2.2, 1.045)).toBe(0);
  expect(coverage(u, 7, 1.045)).toBeGreaterThan(0.65);
  baked.dispose();
  expect(u.uRailArea.value.z).toBe(0);
  expect(u.uRailCells.value).toBeNull();
  expect(u.uRailAtlas.value).toBeNull();
});

it("keeps shadows continuous along and across cell seams, including negative coordinates", () => {
  const u = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const shade = new RailShadow(u.uSunDir.value);
  shade.add(true, [new THREE.Matrix4().makeTranslation(-5, 0, -4)], []);
  const baked = shade.bind(u)!;
  for (const dx of [-0.5, -0.001, 0, 0.001, 0.5]) {
    const value = coverage(u, -4 + dx, -4);
    expect(value).toBeGreaterThan(0.47);
    expect(value).toBeCloseTo(coverage(u, -4 + dx, -4.00001), 3);
    expect(coverage(u, -4 + dx, -4.25)).toBe(0);
  }
  baked.dispose();
});

it("only shades a brace that survived clipping and tolerates an empty layout", () => {
  const u = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const shade = new RailShadow(u.uSunDir.value);
  expect(shade.bind(u)).toBeUndefined();
  const first = new THREE.Matrix4(),
    second = new THREE.Matrix4().makeTranslation(3, 0, 0);
  shade.add(true, [first, second], [first]);
  const baked = shade.bind(u)!;
  expect(coverage(u, 0, -0.9)).toBeGreaterThan(0.15);
  expect(coverage(u, 3, -0.9)).toBe(0);
  baked.dispose();
});

it("switches the turf inserts without dropping permanent shadows in the same cell", () => {
  const u = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const shade = new RailShadow(u.uSunDir.value),
    turf = new RailShadow(u.uSunDir.value);
  const dirt = new RailShadow(u.uSunDir.value);
  shade.add(true, [new THREE.Matrix4().makeTranslation(1, 0, 1)], []);
  turf.add(true, [new THREE.Matrix4().makeTranslation(2, 0, 2)], []);
  dirt.add(false, [new THREE.Matrix4().makeTranslation(2, 0, 3)], []);
  const baked = shade.bind(u, turf, dirt)!;
  const atlas = u.uRailAtlas.value;
  for (const active of [false, true, true, false]) {
    baked.setTurf(active);
    expect(coverage(u, 3, 1)).toBeGreaterThan(0.47);
    for (const x of [3, 4, 4.5]) {
      expect(coverage(u, x, 2) > 0.47).toBe(active);
      expect(coverage(u, x, 3) > 0.43).toBe(!active);
    }
    expect(u.uRailAtlas.value).toBe(atlas);
  }
  baked.dispose();
});

it("casts the wider sleeve across the grass only under an inner post", () => {
  const uniforms = createCourseUniforms(new THREE.Vector3(-1.25, 1, 0));
  const shade = new RailShadow(uniforms.uSunDir.value);
  shade.add(true, [new THREE.Matrix4().makeTranslation(0, 0, 0.45)], []);
  shade.add(false, [new THREE.Matrix4().makeTranslation(0, 0, 2)], []);
  const baked = shade.bind(uniforms)!;
  try {
    // Half a metre down-sun the shaft is 40 cm above the verge,
    // below the bend and clear of the foot's contact shadow.
    const inner = coverage(uniforms, 0.5, 0);
    const outer = coverage(uniforms, 0.5, 2);
    expect(inner).toBeGreaterThan(outer * 1.45);
    expect(outer).toBeCloseTo(0.043 * 8, 2);
    expect(coverage(uniforms, 0.5, 0.21)).toBe(0);
  } finally {
    baked.dispose();
  }
});

it("seats the bent post below survey height and fades contact outside the narrow brace", () => {
  const u = createCourseUniforms(new THREE.Vector3(-1.2, 1, -1));
  const shade = new RailShadow(u.uSunDir.value);
  const upright = new THREE.Matrix4().makeTranslation(5, 0.32, 0.45);
  const brace = new THREE.Matrix4().makeTranslation(5, 0, 0);
  shade.add(true, [upright], [brace], () => 0);
  const baked = shade.bind(u)!;
  // The pole's base is at (5,0,0). A ray from the survey height would
  // slide this mark by almost forty centimetres along the course.
  expect(coverage(u, 5, 0)).toBeGreaterThan(0.65);
  expect(coverage(u, 4.82, 0)).toBeGreaterThan(0.24);
  expect(coverage(u, 4.53, 0)).toBe(0);
  expect(coverage(u, 5, -1.167)).toBeGreaterThan(0.56);
  expect(coverage(u, 4.65, -1.167)).toBe(0);
  baked.dispose();
});
