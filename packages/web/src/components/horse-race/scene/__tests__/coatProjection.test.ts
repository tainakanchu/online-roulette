import { expect, it } from "vitest";
import * as THREE from "three";
import { fitCoatUV } from "../coatProjection";
import { barrel, NECK_ANGLE, NECK_ROOT, NECK_SECTIONS } from "../horseAnatomy";

it("keeps the shoulder and croup on the same coat landmarks on both sides", () => {
  const mesh = new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-0.65, 1.45, -0.3, -0.65, 1.45, 0.3, 0.52, 1.45, -0.29, 1.2, 2.1, -0.26, -0.67, 0.41, 0.23, 0.52, 1.45, 0],
      3
    )
  );
  const uv = fitCoatUV(mesh).getAttribute("coatProjection");
  expect(uv.getX(0)).toBeCloseTo(338 / 1536);
  expect(uv.getX(2)).toBeCloseTo(1176 / 1536);
  expect(uv.getX(0)).toBe(uv.getX(1));
  expect(uv.getY(0)).toBe(uv.getY(1));
  expect(uv.getY(2)).toBeCloseTo(1 - 444 / 1024);
  expect([0, 1, 2, 3, 4, 5].map(i => uv.getZ(i))).toEqual([1, 1, 1, 0, 0, 0]);
  mesh.dispose();
});

it("fades both profile photographs into the underside of the throat before their edges can mirror", () => {
  const vertices = [];
  // At several stations along the neck, travel from the throat around
  // to the cheek. Use the same section heights as the rest pose.
  for (const [x, top, bottom, radius] of NECK_SECTIONS.slice(2, 5)) {
    for (const t of [0, 0.03, 0.12, 0.24, 0.5]) {
      const y = THREE.MathUtils.lerp(bottom, top, t);
      const z = radius * 2 * Math.sqrt(t * (1 - t));
      vertices.push(
        NECK_ROOT[0] + x * Math.cos(NECK_ANGLE) - y * Math.sin(NECK_ANGLE),
        NECK_ROOT[1] + x * Math.sin(NECK_ANGLE) + y * Math.cos(NECK_ANGLE),
        z
      );
    }
  }
  const mesh = fitCoatUV(
    new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3))
  );
  const neck = mesh.getAttribute("neckProjection");
  const body = mesh.getAttribute("coatProjection");
  for (let i = 0; i < neck.count; i += 5) {
    expect(neck.getZ(i)).toBe(0);
    expect(neck.getZ(i + 1)).toBeLessThan(0.03);
    expect(body.getZ(i + 1)).toBeLessThan(0.05);
    expect(neck.getZ(i + 2)).toBeGreaterThan(neck.getZ(i + 1));
    expect(neck.getZ(i + 3)).toBeGreaterThan(neck.getZ(i + 2));
    expect(neck.getZ(i + 4)).toBeGreaterThan(0.6);
  }
  mesh.dispose();
});

it("attaches bounded coordinates without moving vertices or changing saddle UVs", () => {
  const mesh = barrel();
  const position = mesh.getAttribute("position").array.slice();
  const original = mesh.getAttribute("uv").array.slice();
  const uv = fitCoatUV(mesh).getAttribute("coatProjection");
  expect(uv.count).toBe(position.length / 3);
  expect(uv.array.every(v => v >= 0 && v <= 1)).toBe(true);
  expect(mesh.getAttribute("position").array).toEqual(position);
  expect(mesh.getAttribute("uv").array).toEqual(original);
  mesh.dispose();
});

it("shades a recessed shoulder on both sides without darkening the exposed muscle or moving legs", () => {
  const exposure = (side: number, shoulder: number, lip: number) => {
    const geometry = new THREE.BufferGeometry();
    const points = [
      [0, 0],
      [-0.09, 0],
      [0.09, 0],
      [0, -0.09],
      [0, 0.09],
    ];
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        points.flatMap(([x, y], i) => [0.62 + x, shoulder + y, side * (0.25 + (i ? lip : 0))]),
        3
      )
    );
    geometry.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(
        points.flatMap(() => [0, 0, side]),
        3
      )
    );
    const projection = fitCoatUV(geometry).getAttribute("coatProjection");
    geometry.dispose();
    return projection.getW(0);
  };
  const pocket = exposure(1, 1.46, 0.028);
  expect(pocket).toBeLessThan(0.85);
  expect(pocket).toBeGreaterThan(0.4);
  expect(exposure(-1, 1.46, 0.028)).toBeCloseTo(pocket);
  expect(exposure(1, 1.46, -0.028)).toBe(1);
  expect(exposure(1, 1.46, 0)).toBe(1);
  expect(exposure(1, 0.55, 0.028)).toBe(1);
});

it("spreads highlights along both shoulder blades but not over the chest, limbs or jaw", () => {
  const mesh = new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0.62, 1.45, 0.28, 0.62, 1.45, -0.28, 0.55, 1.67, 0.25, 0.83, 1.67, 0.25, 0.62, 1.45, 0, 0.62, 0.62, 0.25, 1.2,
        1.95, 0.19,
      ],
      3
    )
  );
  const neck = fitCoatUV(mesh).getAttribute("neckProjection");
  expect(neck.getW(0)).toBe(1);
  expect(neck.getW(1)).toBe(neck.getW(0));
  expect(neck.getW(2)).toBeGreaterThan(neck.getW(3));
  expect(neck.getW(3)).toBeGreaterThan(0);
  expect([4, 5, 6].map(i => neck.getW(i))).toEqual([0, 0, 0]);
  mesh.dispose();
});

it("softens the gluteal groove on both sides while keeping the croup and hock glossy", () => {
  const mesh = new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-0.7, 1.41, 0.32, -0.7, 1.41, -0.32, -0.7, 1.82, 0.1, -0.67, 0.75, 0.2, -0.63, 1.55, 0.28, 0.62, 1.45, 0.28],
      3
    )
  );
  const spread = fitCoatUV(mesh).getAttribute("neckProjection");
  expect(spread.getW(0)).toBe(spread.getW(1));
  expect(spread.getW(4)).toBeGreaterThan(0);
  expect(spread.getW(0)).toBeLessThan(spread.getW(5));
  expect(spread.getW(2)).toBeCloseTo(0, 5);
  expect(spread.getW(3)).toBe(0);
  mesh.dispose();
});

it("blends the shoulder into the throat without double exposing the two plates", () => {
  const mesh = new THREE.BufferGeometry().setAttribute(
    "position",
    new THREE.Float32BufferAttribute([0.12, 1.42, 0.32, 0.78, 1.58, 0.24, 1.07, 1.91, 0.18, 1.07, 1.91, -0.18], 3)
  );
  const coat = fitCoatUV(mesh).getAttribute("coatProjection");
  const neck = mesh.getAttribute("neckProjection");
  expect(neck.getZ(0)).toBe(0);
  expect(neck.getZ(1)).toBeGreaterThan(0);
  expect(neck.getZ(2)).toBe(1);
  expect(neck.getX(2)).toBe(neck.getX(3));
  expect(neck.getY(2)).toBe(neck.getY(3));
  for (let i = 0; i < neck.count; i++) {
    expect(neck.getZ(i) + coat.getZ(i)).toBeLessThanOrEqual(1.000001);
  }
  mesh.dispose();
});
