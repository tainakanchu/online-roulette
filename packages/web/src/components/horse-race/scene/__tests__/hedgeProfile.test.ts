import { expect, it } from "vitest";
import * as THREE from "three";
import { NAKAYAMA_INNER, TURF_HALF_WIDTH } from "../../../../utils/trackPath";
import { clippedHedge, hedgeShade, jumpShade, roundBrushFence, staggerHedgeJoints } from "../hedgeProfile";

it("changes the spacing along a hedge without splitting joins or moving either edge of a service gate", () => {
  const yaw = 0.65;
  const direction = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const stations = [0, 6, 12, 18, 30, 36, 42];
  const sections = stations.map((s, i) =>
    new THREE.Matrix4().makeRotationY(yaw + (i % 2) * Math.PI).setPosition(direction.clone().multiplyScalar(s))
  );
  staggerHedgeJoints(sections);
  const end = (i: number, sign: number) => new THREE.Vector3((i % 2 ? -3 : 3) * sign, 0, 0).applyMatrix4(sections[i]);
  const spans = sections.map((_, i) => end(i, 1).distanceTo(end(i, -1)));
  expect(Math.min(...spans)).toBeGreaterThan(4);
  expect(Math.max(...spans)).toBeLessThan(8);
  expect(Math.max(...spans) - Math.min(...spans)).toBeGreaterThan(0.6); // Two original profile intervals.
  for (const i of [0, 1, 2, 4, 5]) expect(end(i, 1).distanceTo(end(i + 1, -1))).toBeLessThan(1e-6);
  for (const [i, sign] of [
    [0, -1],
    [3, 1],
    [4, -1],
    [6, 1],
  ]) {
    const original = direction.clone().multiplyScalar(stations[i] + 3 * sign);
    expect(end(i, sign).distanceTo(original)).toBeLessThan(1e-6);
  }
});

it("covers the outer shoulder along Nakayama's final bend without closing a service gap", () => {
  const stations = Array.from({ length: 22 }, (_, i) => 1467 + 6 * i).filter(s => s !== 1551);
  const centers = stations.map(s => NAKAYAMA_INNER.pointAt(s, -TURF_HALF_WIDTH - 7.5));
  const sign = (i: number) => (i % 2 ? -1 : 1);
  const sections = centers.map(({ x, z, dirX, dirZ }, i) =>
    new THREE.Matrix4().makeRotationY(Math.atan2(-dirZ, dirX) + (i % 2) * Math.PI).setPosition(x, 0, z)
  );
  const at = (i: number, end: number, z = 0) =>
    new THREE.Vector3(3 * end * sign(i), 0, z * sign(i)).applyMatrix4(sections[i]);
  const gate = stations.indexOf(1557);
  const clear = [at(gate - 1, 1), at(gate, -1)];
  expect(at(1, -1).distanceTo(at(0, 1))).toBeGreaterThan(0.7);
  staggerHedgeJoints(sections);
  for (let i = 1; i < sections.length; i++) {
    if (i === gate) continue;
    const p = centers[i - 1],
      q = centers[i];
    const axis = new THREE.Vector3(q.x - p.x, 0, q.z - p.z).normalize();
    for (const side of [-0.6, 0, 0.6]) {
      const gap = at(i, -1, side)
        .sub(at(i - 1, 1, side))
        .dot(axis);
      expect(gap).toBeLessThan(1e-5);
      expect(gap).toBeGreaterThan(-0.11);
    }
  }
  expect(at(gate - 1, 1).distanceTo(clear[0])).toBeLessThan(1e-6);
  expect(at(gate, -1).distanceTo(clear[1])).toBeLessThan(1e-6);
});

it.each([0, 0.48, 1.37])("projects a taller hedge farther from the sun after a half-turn at %f", angle => {
  const sun = new THREE.Vector3(-0.53, 0.704, -0.47).normalize();
  const project = (yaw: number, height: number) => {
    const matrix = new THREE.Matrix4().makeRotationY(yaw).setPosition(77, 1, 42);
    matrix.elements[5] = height;
    const centers: THREE.Vector3[] = [];
    hedgeShade(matrix, sun, (frame, p) => centers.push(p.clone().applyMatrix4(frame)));
    expect(centers.shift()).toEqual(new THREE.Vector3(77, 1, 42));
    return centers;
  };
  const low = project(angle, 1);
  const high = project(angle + Math.PI, 2).reverse();
  expect(low).toHaveLength(3);
  low.forEach((p, i) => {
    const offset = high[i].sub(p);
    expect(offset.x).toBeGreaterThan(0);
    expect(offset.z).toBeGreaterThan(0);
    expect(offset.x / offset.z).toBeCloseTo(sun.x / sun.z);
  });
});

it.each([0, 1.48, Math.PI])("grounds each jump rail and projects the brush away from the sun at %f", yaw => {
  const sun = new THREE.Vector3(-0.53, 0.45, -0.47).normalize();
  const matrix = new THREE.Matrix4().makeRotationY(yaw).setPosition(12, 0, 7);
  for (const bamboo of [false, true]) {
    const anchors: THREE.Vector3[] = [];
    jumpShade(matrix, sun, bamboo, (frame, center) => {
      expect(frame.determinant()).toBeGreaterThan(0);
      anchors.push(center.clone().applyMatrix4(frame));
    });
    const scale = (bamboo ? 1.8 : 1.9) / (2 * sun.y);
    expect(anchors.some(p => Math.hypot(p.x - 12 + sun.x * scale, p.z - 7 + sun.z * scale) < 1e-5)).toBe(true);
    const span = bamboo ? 0.64 : 0.96;
    for (const x of [-span, span])
      for (const z of [-2.84, 2.84]) {
        const foot = new THREE.Vector3(x, 0, z).applyMatrix4(matrix);
        expect(anchors.some(p => p.distanceTo(foot) < 1e-6)).toBe(true);
      }
  }
});

it("keeps adjoining hedge sections and roots fixed while varying the upper foliage", () => {
  // A six-metre side sampled with the same section spacing as HedgeSegment.
  const side = new THREE.PlaneGeometry(6, 1.37, 20, 1).translate(0, 0.685, 0.6);
  const source = side.attributes.position;
  const crowns = [0, 1].map(i => clippedHedge(side, i));
  for (const crown of crowns) {
    const { position, normal, color } = crown.attributes;
    const crest: number[] = [];
    for (let i = 0; i < source.count; i++) {
      const point = new THREE.Vector3().fromBufferAttribute(source, i);
      if (point.y < 0.1 || Math.abs(point.x) === 3) {
        expect(new THREE.Vector3().fromBufferAttribute(position, i)).toEqual(point);
      } else {
        crest.push(position.getY(i));
      }
      expect(new THREE.Vector3().fromBufferAttribute(normal, i).length()).toBeCloseTo(1);
      expect(color.getY(i)).toBeGreaterThan(0);
    }
    expect(Math.max(...crest) - Math.min(...crest)).toBeGreaterThan(0.15);
  }
  expect(crowns[0].attributes.position.array).not.toEqual(crowns[1].attributes.position.array);
});

it("continues the lighting across the end caps when the next row is turned around", () => {
  const source = new THREE.BoxGeometry(6, 1.37, 1.2, 20).translate(0, 0.685, 0);
  const normalAt = (variant: number, x: number, z: number) => {
    const { position, normal } = clippedHedge(source, variant).attributes;
    const point = new THREE.Vector3(x, 1.37, z);
    const vertex = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      if (vertex.fromBufferAttribute(position, i).distanceTo(point) < 1e-5) {
        return new THREE.Vector3().fromBufferAttribute(normal, i);
      }
    }
    throw new Error("missing hedge corner");
  };
  const left = normalAt(0, 3, 0.6);
  const right = normalAt(1, 3, -0.6).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  expect(left.dot(right)).toBeGreaterThan(0.999);
  expect(left.z).toBeGreaterThan(0.9);
});

it("rounds the brush fence and keeps its footing and shoots between the jump rails", () => {
  const points = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.725, 0, -3),
    new THREE.Vector3(0.32, 1.9, 0),
    new THREE.Vector3(0.725, 1.67, 0),
    new THREE.Vector3(0.725, 1.67, 3),
    new THREE.Vector3(-0.86, 1.85, 0),
    new THREE.Vector3(0.86, 1.85, 0),
  ]);
  const pos = points.getAttribute("position");
  const root = new THREE.Vector3().fromBufferAttribute(pos, 0);
  roundBrushFence(points);
  expect(new THREE.Vector3().fromBufferAttribute(pos, 0)).toEqual(root);
  expect(pos.getY(1)).toBeGreaterThan(1.8);
  expect(pos.getY(2)).toBeLessThan(1.55);
  expect(pos.getX(3)).toBeLessThan(pos.getX(2));
  expect(pos.getZ(3)).toBeLessThan(3);
  for (let i = 0; i < pos.count; i++) expect(Math.abs(pos.getX(i))).toBeLessThan(0.861);
});

it("shapes a second tier of branches without folding the bevel or changing the mesh budget", () => {
  // One face of the clipped row, with its two original bevel rings.
  const face = new THREE.PlaneGeometry(6, 1.6, 20, 3);
  const levels = [
    [1.6, 0.264],
    [1.55, 0.48],
    [1.37, 0.6],
    [0, 0.6],
  ];
  const p = face.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [y, z] = levels[Math.floor(i / 21)];
    p.setXYZ(i, p.getX(i), y, z);
  }
  for (const variant of [0, 1]) {
    const crown = clippedHedge(face, variant);
    const q = crown.attributes.position;
    expect(crown.index!.count).toBe(face.index!.count);
    expect(q.count).toBe(p.count);
    // One continuous cut along the top. Keep the distinct bulges
    // between individual plants lower on the side of the hedge.
    const variation = (start: number) => {
      const row = Array.from({ length: 21 }, (_, i) => q.getY(start + i));
      return Math.max(...row) - Math.min(...row);
    };
    expect(variation(0)).toBeLessThan(0.08);
    expect(variation(0)).toBeGreaterThan(0.02);
    expect(variation(42)).toBeGreaterThan(0.15);
    // Order along and across the branches must survive the stagger.
    for (let i = 0; i < q.count; i++) {
      if (i % 21) expect(q.getX(i)).toBeGreaterThan(q.getX(i - 1));
      if (i >= 21) expect(q.getY(i)).toBeLessThan(q.getY(i - 21));
      expect(q.getZ(i)).toBeLessThan(0.75);
    }
    const middle = 2 * 21 + 10;
    expect(q.getY(middle)).toBeGreaterThan(0.55);
    expect(q.getY(middle)).toBeLessThan(1.15);
    expect(q.getX(middle)).not.toBeCloseTo(q.getX(middle - 21), 3);
  }
});
