import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { hedgeBatches, seatHedge } from "../coursePlanting";
import { staggerHedgeJoints } from "../hedgeProfile";

// The geometry in this test is already welded, with no atlas or GLTF loader.
vi.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => ({}));
vi.mock("../paddockFlowers", () => ({}));

it("高い外周の生け垣は植え替えた場所で低くなっても高木用の葉の寸法を保つ", () => {
  const heights: number[] = [];
  for (let x = -200; x < 480; x += 6) {
    const matrix = new THREE.Matrix4().makeScale(1, 2.1, 1).setPosition(x, 0, 251);
    seatHedge(matrix, () => 0);
    const crown = new THREE.Vector3(0, 1.6, 0).applyMatrix4(matrix);
    // Crossing the cut-off in hedgeBatches would stretch the short sprays.
    expect(matrix.elements[5]).toBeGreaterThan(1.5);
    heights.push(crown.y);
  }
  expect(Math.min(...heights)).toBeGreaterThan(2.2);
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1);
});

it("高い生け垣でも刈り込み面を越える枝先は小さく、葉先だけが上に出る", () => {
  const top = new THREE.PlaneGeometry(6, 0.54, 20).rotateX(-Math.PI / 2).translate(0, 1.6, 0);
  const body = new THREE.MeshStandardMaterial(),
    leaves = new THREE.MeshStandardMaterial();
  let seed = 42;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const batches = hedgeBatches(top, [new THREE.Matrix4().makeScale(1, 2.1, 1)], body, leaves, false, random);
  const { position, uv } = batches.find(mesh => mesh.material === leaves)!.geometry.attributes;
  const widths: number[] = [];
  for (let i = 1; i < uv.count; i++) {
    // Each plant has two tips on the upper edge of the evergreen tile.
    if (uv.getY(i) < 0.48 || uv.getY(i - 1) < 0.48) continue;
    const width = Math.hypot(position.getX(i) - position.getX(i - 1), position.getZ(i) - position.getZ(i - 1));
    widths.push(width);
    expect(position.getY(i) - position.getY(i - 2)).toBeGreaterThan(0);
  }
  expect(widths.length).toBeGreaterThan(5);
  expect(Math.max(...widths)).toBeLessThan(0.37);
  expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(0.08);
  for (const mesh of batches) {
    mesh.dispose();
    mesh.geometry.dispose();
  }
  top.dispose();
  leaves.dispose();
  body.dispose();
});

it("外周の管理通路に面した端だけを刈り込み、隣接する株の境目は閉じたままにする", () => {
  const row = [0, 6, 12, 30, 36].map((x, i) =>
    new THREE.Matrix4()
      .makeRotationY((i % 2) * Math.PI)
      .scale(new THREE.Vector3(1, 2.1, 1))
      .setPosition(x, 0, 0)
  );
  const source = new THREE.PlaneGeometry(6, 1.37, 20, 1).translate(0, 0.685, 0.6);
  const body = new THREE.MeshStandardMaterial(),
    leaves = new THREE.MeshStandardMaterial();
  const batches = hedgeBatches(source, row, body, leaves, false, () => 0.5);
  try {
    const hedge = batches.find(mesh => mesh.material === body)!;
    const ends = hedge.geometry.getAttribute("hedgeEnds");
    expect(ends.array).toEqual(new Float32Array([1, 0, 0, 0, 0, 1, 0, 1, 0, 1]));
  } finally {
    for (const mesh of batches) {
      mesh.dispose();
      mesh.geometry.dispose();
    }
    source.dispose();
    leaves.dispose();
    body.dispose();
  }
});

it.each([1, 2.1])("勾配上で反転した生け垣の輪郭と日当たりが継ぎ目で連続する（高さ倍率 %s）", height => {
  const ground = (x: number, z: number) => 2.3 - x * 0.04 + z * 0.03;
  const row = Array.from({ length: 10 }, (_, i) =>
    new THREE.Matrix4()
      .makeRotationY((i % 2) * Math.PI)
      .scale(new THREE.Vector3(1, height, 1))
      .setPosition(i * 6, ground(i * 6, 21), 21)
  );
  staggerHedgeJoints(row);
  for (const matrix of row) seatHedge(matrix, ground);
  const side = new THREE.PlaneGeometry(6, 1.37, 20, 1).translate(0, 0.685, 0.6);
  const body = new THREE.MeshStandardMaterial({ vertexColors: true });
  const leaves = new THREE.MeshStandardMaterial();
  let seed = 731;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const batches = hedgeBatches(side, row, body, leaves, false, random);
  try {
    const joints = new Map<number, number[]>();
    const openings: number[] = [],
      growth: number[] = [];
    const exposed: number[] = [];
    // One body and one leafy skirt per profile, no draw per plant.
    expect(batches).toHaveLength(4);
    for (const mesh of batches) {
      if (mesh.material !== body) continue;
      const sites = mesh.geometry.getAttribute("hedgeSites");
      const ends = mesh.geometry.getAttribute("hedgeEnds");
      expect(sites.count).toBe(mesh.count);
      expect(ends.count).toBe(mesh.count);
      for (let i = 0; i < mesh.count; i++) {
        const matrix = new THREE.Matrix4();
        mesh.getMatrixAt(i, matrix);
        for (const end of [-3, 3]) {
          const base = new THREE.Vector3(end, 0, 0).applyMatrix4(matrix);
          expect(base.y).toBeLessThan(ground(base.x, base.z));
          const crown = new THREE.Vector3(end, 1.6, 0).applyMatrix4(matrix);
          if (end < 0 ? ends.getX(i) : ends.getY(i)) exposed.push(Math.round(crown.x * 100));
          const light = end < 0 ? sites.getX(i) : sites.getZ(i);
          const young = end < 0 ? sites.getY(i) : sites.getW(i);
          openings.push(light);
          growth.push(young);
          const key = Math.round(crown.x * 100);
          const other = joints.get(key);
          if (other) {
            expect(crown.y).toBeCloseTo(other[0], 5);
            expect(light).toBeCloseTo(other[1], 5);
            expect(young).toBeCloseTo(other[2], 5);
          } else joints.set(key, [crown.y, light, young]);
        }
      }
    }
    expect(joints.size).toBe(row.length + 1);
    // Both free ends have local x = -3 after reversing the last panel.
    expect(exposed.sort((a, b) => a - b)).toEqual(height > 1.5 ? [-300, 5700] : []);
    for (const values of [openings, growth]) {
      expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.4);
    }
  } finally {
    for (const mesh of batches) {
      mesh.dispose();
      mesh.geometry.dispose();
    }
    side.dispose();
    body.dispose();
    leaves.dispose();
  }
});

it("刈り込んだ生け垣は影に写る物を持たないので影を描かず、障害の生け垣だけが影を落とす", () => {
  const row = [0, 6, 12].map(x => new THREE.Matrix4().setPosition(x, 0, 0));
  const source = new THREE.PlaneGeometry(6, 1.37, 20, 1).translate(0, 0.685, 0.6);
  const body = new THREE.MeshStandardMaterial(),
    leaves = new THREE.MeshStandardMaterial();
  for (const jump of [false, true]) {
    const batches = hedgeBatches(source, row, body, leaves, jump, () => 0.5);
    for (const mesh of batches) {
      expect(mesh.castShadow).toBe(jump && mesh.material === body);
      expect(mesh.receiveShadow).toBe(true);
      mesh.dispose();
      mesh.geometry.dispose();
    }
  }
  source.dispose();
  leaves.dispose();
  body.dispose();
});
