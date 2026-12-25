import { beforeAll, expect, it } from "vitest";
import * as THREE from "three";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildLevels, LEVEL_ERRORS, type PackedMesh } from "../meshLevels";

beforeAll(() => MeshoptSimplifier.ready);

function pack(geometry: THREE.BufferGeometry, options: Partial<PackedMesh> = {}): PackedMesh {
  const { index, attributes } = geometry;
  return {
    index: index!.array as Uint16Array,
    position: attributes.position.array as Float32Array,
    attributes: Object.entries(attributes).map(([name, { array, itemSize }]) => ({
      name,
      values: array,
      size: itemSize,
    })),
    morphs: [],
    parts: [[{ start: 0, count: index!.count }]],
    care: 1,
    swing: 0.1,
    sewn: true,
    ...options,
  };
}
const build = (mesh: PackedMesh) => buildLevels(MeshoptSimplifier, mesh);

/** A flat strap with waves 6 mm high, dyed in two colours. */
function strap() {
  const geometry = new THREE.PlaneGeometry(1.2, 0.3, 120, 40);
  const { position } = geometry.attributes;
  const colors: number[] = [];
  for (let i = 0; i < position.count; i++) {
    position.setZ(i, 0.006 * Math.sin(20 * position.getX(i)) * Math.cos(15 * position.getY(i)));
    colors.push(position.getX(i) < 0.1 ? 0.4 : 0.02, 0.02, 0.02);
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The triangles of one run, as a mesh to aim at. */
function surface(
  { position }: PackedMesh,
  index: ArrayLike<number>,
  { start, count } = { start: 0, count: index.length }
) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setIndex(Array.from(index).slice(start, start + count));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}

// Four thousand rays against ten thousand triangles. Leave room for a busy machine.
it("thins out a mesh from level to level, within the error of each", { timeout: 30_000 }, () => {
  const mesh = pack(strap());
  const before = structuredClone(mesh);
  const { index, runs } = build(mesh);
  expect(mesh).toEqual(before);
  expect(index).toBeInstanceOf(Uint16Array);
  expect(runs).toHaveLength(LEVEL_ERRORS.length);
  const original = surface(mesh, mesh.index);
  const ray = new THREE.Raycaster(),
    down = new THREE.Vector3(0, 0, -1);
  let last = mesh.index.length;
  runs.forEach(([[run]], level) => {
    expect(run.count % 3).toBe(0);
    expect(run.count).toBeLessThan(last);
    last = run.count;
    const thinned = surface(mesh, index, run);
    let sum = 0,
      samples = 0;
    for (let x = -0.58; x < 0.59; x += 0.031)
      for (let y = -0.14; y < 0.141; y += 0.028) {
        ray.set(new THREE.Vector3(x, y, 1), down);
        const [a, b] = [original, thinned].map(target => ray.intersectObject(target)[0]?.point.z);
        expect(Math.abs(a - b)).toBeLessThan(2 * LEVEL_ERRORS[level]);
        sum += (a - b) ** 2;
        samples++;
      }
    expect(Math.sqrt(sum / samples)).toBeLessThan(LEVEL_ERRORS[level]);
  });
  expect(last).toBeLessThan(0.05 * mesh.index.length);
});

it("keeps the line between two dyes sharp and in place", () => {
  const mesh = pack(strap());
  const { index, runs } = build(mesh);
  const red = mesh.attributes.find(({ name }) => name === "color")!.values;
  const { start, count } = runs[2][0][0];
  // Everywhere outside of the last column before the change and the first one after it.
  for (let i = start; i < start + count; i += 3) {
    const corners = [index[i], index[i + 1], index[i + 2]];
    const shades = corners.map(vertex => red[3 * vertex]);
    if (Math.max(...shades) - Math.min(...shades) < 0.01) continue;
    for (const vertex of corners) expect(Math.abs(mesh.position[3 * vertex] - 0.095)).toBeLessThan(0.03);
  }
});

it("never lets a thin ring vanish before it is far below a pixel", () => {
  const ring = new THREE.TorusGeometry(0.027, 0.0036, 12, 48);
  const { index, runs } = build(pack(ring));
  const area = (list: ArrayLike<number>, start: number, count: number) => {
    const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3());
    let sum = 0;
    for (let i = start; i < start + count; i += 3) {
      [a, b, c].forEach((corner, k) => corner.fromBufferAttribute(ring.attributes.position, list[i + k]));
      sum += new THREE.Triangle(a, b, c).getArea();
    }
    return sum;
  };
  const full = area(ring.index!.array, 0, ring.index!.count);
  for (const [[{ start, count }]] of runs.slice(0, 3)) expect(area(index, start, count)).toBeGreaterThan(0.7 * full);
});

it("thins out a part that needs four times the care two levels later", () => {
  const [plain, careful] = [1, 4].map(care => build(pack(strap(), { care })).runs.map(([[{ count }]]) => count));
  plain.forEach((count, level) => expect(careful[level]).toBeGreaterThan(count));
  careful.slice(2).forEach((count, level) => expect(Math.abs(count / plain[level] - 1)).toBeLessThan(0.1));
});

it("leaves the open ends of a sleeve where they are sewn on", () => {
  const sleeve = new THREE.CylinderGeometry(0.05, 0.04, 0.5, 24, 30, true);
  const mesh = pack(sleeve);
  const loose = build(pack(sleeve, { sewn: false }));
  const { index, runs } = build(mesh);
  for (const [[{ start, count }]] of runs) {
    const used = new Set(index.subarray(start, start + count));
    for (let i = 0; i < sleeve.attributes.position.count; i++)
      if (Math.abs(sleeve.attributes.position.getY(i)) > 0.2499) expect(used.has(i)).toBe(true);
  }
  expect(loose.runs.at(-1)![0][0].count).toBeLessThan(runs.at(-1)![0][0].count);
});

it("follows a morph target and the joints as closely as the surface", () => {
  // Flat at rest. The first half bulges, the second one bends.
  const flat = new THREE.PlaneGeometry(1, 0.2, 100, 20);
  const { position } = flat.attributes;
  const bulge = new Float32Array(position.array.length),
    share = new Float32Array(4 * position.count),
    joints = new Uint16Array(4 * position.count);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    bulge[3 * i + 2] = x < 0 ? 0.02 * Math.sin(Math.PI * 4 * x) : 0;
    share[4 * i + 1] = THREE.MathUtils.smoothstep(x, 0.1, 0.4);
    share[4 * i] = 1 - share[4 * i + 1];
    joints[4 * i + 1] = 1;
  }
  const still = build(pack(flat));
  const morphed = build(pack(flat, { morphs: [bulge] }));
  flat.setAttribute("skinIndex", new THREE.BufferAttribute(joints, 4));
  flat.setAttribute("skinWeight", new THREE.BufferAttribute(share, 4));
  const jointed = build(pack(flat, { swing: 1 }));
  /** Rows across the sheet that keep a vertex besides those on the sewn edge. */
  const rows = ({ index, runs }: ReturnType<typeof build>, side: number) => {
    const [[{ start, count }]] = runs[1];
    const found = new Set<number>();
    for (const vertex of index.subarray(start, start + count))
      if (side * position.getX(vertex) > 0.02 && Math.abs(position.getY(vertex)) < 0.09)
        found.add(position.getX(vertex));
    return found.size;
  };
  const count = [still, morphed, jointed].map(levels => [rows(levels, -1), rows(levels, 1)]);
  expect(count[1][0]).toBeGreaterThan(3);
  expect(count[2][1]).toBeGreaterThan(3);
  // Whatever stays flat costs next to nothing.
  expect(Math.max(...count[0], count[1][1], count[2][0])).toBeLessThan(3);
});

it("keeps the layers of blended hair on top of each other, in both drawing orders", () => {
  const geometry = mergeGeometries([0, 1, 2].map(i => strap().translate(0, 0, 0.02 * i)));
  const count = geometry.index!.count / 3,
    vertices = geometry.attributes.position.count / 3;
  const layers = [0, 1, 2].map(i => ({ start: i * count, count }));
  // Two layers share a material.
  const parts = [layers.slice(0, 2), layers.slice(2)];
  const near = build(pack(geometry, { parts, sewn: false, farSide: 0 })),
    far = build(pack(geometry, { parts, sewn: false, farSide: 1 }));
  type Built = typeof near;
  const triangles = ({ index }: Built, { start, count }: { start: number; count: number }) =>
    Array.from({ length: count / 3 }, (_, i) => Array.from(index.subarray(start + 3 * i, start + 3 * i + 3)));
  near.runs.forEach((level, i) =>
    level.forEach(([given, turned], part) => {
      const list = triangles(near, given);
      const order = list.map(([vertex]) => Math.floor(vertex / vertices));
      expect(order).toEqual([...order].sort());
      expect([...new Set(order)]).toEqual(part ? [2] : [0, 1]);
      const back = [0, 1, 2].flatMap(layer => list.filter((_, k) => order[k] === layer).reverse());
      expect(triangles(near, turned)).toEqual(back);
      // The hair may already be turned when its mesh is sent off.
      expect(triangles(far, far.runs[i][part][1])).toEqual(list);
      expect(triangles(far, far.runs[i][part][0])).toEqual(back);
    })
  );
});
