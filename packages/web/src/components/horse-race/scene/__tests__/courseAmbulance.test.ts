import { afterAll, expect, it } from "vitest";
import * as THREE from "three";
import { ambulanceContacts, courseAmbulance, seatAmbulance } from "../courseAmbulance";

const van = courseAmbulance();
const part = (name: string) => van.parts.find(p => p.materialName === name)!.geometry;

afterAll(() => van.parts.forEach(({ geometry }) => geometry.dispose()));

it("救急車の部品を材質ごとにまとめ、元の描画グループ数と三角形の予算に収める", () => {
  const materials = new Set(van.parts.map(p => p.materialName));
  expect(materials.size).toBe(van.parts.length);
  expect(materials.size).toBeLessThanOrEqual(8);
  let triangles = 0;
  for (const { geometry } of van.parts) {
    const { normal, position } = geometry.attributes;
    triangles += geometry.index!.count / 3;
    expect(Array.from(normal.array).every(Number.isFinite)).toBe(true);
    expect((geometry.attributes.color ?? geometry.attributes.uv).count).toBe(position.count);
  }
  expect(triangles).toBeLessThanOrEqual(4000);
});

it("両側の塗装の文字を進行方向に合わせ、タイヤの開口を塞がない", () => {
  const ray = new THREE.Raycaster();
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const g = part(side < 0 ? "LiveryFrontU0" : "LiveryFrontU1");
    const { uv, position } = g.attributes;
    expect((uv.getX(1) - uv.getX(0)) * side).toBeGreaterThan(0);
    expect(position.getZ(0) * side).toBeGreaterThan(1.2);
    const panel = new THREE.Mesh(g, material);
    for (const { x } of ambulanceContacts.filter(p => p.z * side > 0)) {
      ray.set(new THREE.Vector3(x, 0.83, 2 * side), new THREE.Vector3(0, 0, -side));
      expect(ray.intersectObject(panel)).toHaveLength(0);
      ray.ray.origin.y = 0.991;
      expect(ray.intersectObject(panel).length).toBeGreaterThan(0);
    }
  }
  material.dispose();
});

it("四輪の平らな接地面と影の中心を一致させ、道路の縦横の傾きにも追従させる", () => {
  const tires = part("Tire").attributes.position;
  const road = (x: number, z: number) => 1.8 + 0.041 * x - 0.023 * z;
  const transform = new THREE.Matrix4()
    .makeRotationY(1.22)
    .scale(new THREE.Vector3(0.78, 0.78, 0.78))
    .setPosition(43, 0, -12);
  seatAmbulance(transform, road);
  expect(ambulanceContacts).toHaveLength(4);
  const point = new THREE.Vector3();
  for (const wheel of ambulanceContacts) {
    const footprint = new THREE.Box3();
    for (let i = 0; i < tires.count; i++) {
      point.fromBufferAttribute(tires, i);
      if (point.y === 0 && point.distanceTo(wheel) < 0.3) footprint.expandByPoint(point);
    }
    expect(footprint.getSize(point).x).toBeGreaterThan(0.15);
    expect(footprint.getSize(point).z).toBeGreaterThan(0.17);
    expect(footprint.getCenter(point).distanceTo(wheel)).toBeLessThan(0.025);
    point.copy(wheel).applyMatrix4(transform);
    expect(point.y - road(point.x, point.z)).toBeCloseTo(-0.009, 3);
  }
});
