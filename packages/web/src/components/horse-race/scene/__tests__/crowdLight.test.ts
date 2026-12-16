import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { addCrowdShadows, bakeCrowdLight } from "../crowdLight";
import { standingCount } from "../standWardrobe";

function seats(...centres: number[][]) {
  const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), centres.length);
  centres.forEach(([x, y, z], i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y, z)));
  return mesh;
}

it("keeps shoe shadows on each tread as seated fans rise, omitting lap-only portraits", () => {
  const people = seats([0, 1.52, 0], [1, 1.16, 0], [2, 1.16, 0], [3, 1, 1]);
  people.geometry.setAttribute(
    "aVariant",
    new THREE.InstancedBufferAttribute(
      new Float32Array([1, 1, 0, 0, 2, 1, 1, 0.36, standingCount, 1, 0, 0, 3, 1, 0, 0]),
      4
    )
  );
  addCrowdShadows(people, 3);
  const shadows = people.children[0] as THREE.InstancedMesh;
  const matrix = new THREE.Matrix4();
  expect(shadows.count).toBe(3);
  for (const i of [0, 1]) {
    shadows.getMatrixAt(i, matrix);
    expect(matrix.elements[13]).toBeCloseTo(0.526);
    expect(matrix.elements[10]).toBeLessThan(1.02);
  }
  shadows.getMatrixAt(2, matrix);
  expect(matrix.elements[12]).toBe(3);
  expect(matrix.elements[13]).toBeCloseTo(0.006);
  expect(matrix.elements[10]).toBeGreaterThan(1);
  const dispose = vi.spyOn(shadows, "dispose");
  people.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
});

it("casts from the raised seats onto the standing row and shades the side facing a neighbour", () => {
  const near = seats([2.2, 0, 0], [2.2, 0, 8]);
  const high = seats([3.0, 1.52, 0]);
  bakeCrowdLight(new THREE.Vector3(1, 1, 0), high, [near]);
  const row = near.geometry.getAttribute("crowdLight");
  expect(row.getX(0)).toBeGreaterThan(0);
  expect(row.getY(0)).toBe(0);
  expect(row.getZ(0)).toBeGreaterThan(0);
  expect(row.getW(0)).toBeCloseTo((0.52 + 1.56 - 0.8) / 1.68);
  expect(row.getZ(1)).toBe(0);
  expect(row.getW(1)).toBeLessThan(0);
  const back = high.geometry.getAttribute("crowdLight");
  expect(back.getX(0)).toBeLessThan(0);
  expect(back.getW(0)).toBeLessThan(0);
});

it("keeps diffuse contact on overcast days and lets sun through gaps between spectators", () => {
  const near = seats([0, 0, 0]);
  const high = seats([0.81, 1.52, -0.54], [0.81, 1.52, 0.54]);
  bakeCrowdLight(new THREE.Vector3(1, 1, 0), high, [near]);
  const row = near.geometry.getAttribute("crowdLight");
  expect(row.getX(0)).toBeGreaterThan(0);
  expect(row.getY(0)).toBeCloseTo(0);
  expect(row.getZ(0)).toBeGreaterThan(0);
  expect(row.getW(0)).toBeLessThan(0);
});
