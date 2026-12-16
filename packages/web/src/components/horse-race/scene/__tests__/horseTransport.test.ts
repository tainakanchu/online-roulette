import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { horseTransport, seatHorseTransport, transportContacts } from "../horseTransport";

// Only the unmodified wheel positions matter here. The box fillets and
// the batch merger live in Three's ESM-only addons.
vi.mock("three/examples/jsm/geometries/RoundedBoxGeometry.js", () => ({
  RoundedBoxGeometry: class extends THREE.BoxGeometry {
    constructor(d: number, h: number, w: number) {
      super(d, h, w);
    }
  },
}));
vi.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => ({
  mergeGeometries(parts: THREE.BufferGeometry[]) {
    const positions = parts.flatMap(g => Array.from(g.getAttribute("position").array));
    return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  },
}));

it("馬運車のタイヤの接地面が影の中心と一致し、坂の頂上でも四輪が浮かない", () => {
  const { parts } = horseTransport();
  const tires = parts.find(p => p.materialName === "Tire")!.geometry.getAttribute("position");
  const transform = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(49.22, 0, 79);
  // Measured grade on both sides of the crest of the first service spur.
  const road = (_x: number, z: number) => -0.033 + 0.063 * Math.min(0, z - 78.5);
  seatHorseTransport(transform, road);
  expect(transportContacts).toHaveLength(4);
  const point = new THREE.Vector3();
  for (const center of transportContacts) {
    const patch = new THREE.Box3();
    for (let i = 0; i < tires.count; i++) {
      point.fromBufferAttribute(tires, i);
      if (Math.abs(point.y) < 1e-6 && point.distanceToSquared(center) < 0.1) patch.expandByPoint(point);
    }
    expect(patch.getSize(point).x).toBeGreaterThan(0.16);
    expect(patch.getSize(point).z).toBeGreaterThan(0.18);
    expect(patch.getCenter(point).distanceTo(center)).toBeLessThan(0.001);
    point.applyMatrix4(transform);
    const gap = point.y - road(point.x, point.z);
    expect(gap).toBeGreaterThan(-0.01);
    expect(gap).toBeLessThanOrEqual(0);
  }
  parts.forEach(p => p.geometry.dispose());
});
