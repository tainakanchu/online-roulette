import { beforeEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import { cullByFootprint, cullRow, cullStretches, rehearse, sortIntoTiles } from "../viewCulling";

let seed = 3;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
beforeEach(() => {
  seed = 3;
});

const material = new THREE.MeshBasicMaterial();

/** A long lens somewhere above the course, or every fourth time the box of the light. */
function randomView(i: number, extent = 600) {
  const camera =
    i % 4
      ? new THREE.PerspectiveCamera(2 + 30 * random() ** 2, 16 / 9, 0.45, 3000)
      : new THREE.OrthographicCamera(-42, 42, 42, -42, 1, 260);
  camera.position.set(extent * (random() - 0.5), 4 + 60 * random(), extent * (random() - 0.5));
  camera.lookAt(extent * (random() - 0.5), 1, extent * (random() - 0.5));
  camera.updateMatrixWorld();
  const clip = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
  return new THREE.Frustum().setFromProjectionMatrix(clip);
}

/** Houses along a winding street, in random order unless they are numbered. */
function street(count: number, numbered = false) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, count);
  const places = Array.from({ length: count }, (_, i) => i);
  if (!numbered) places.sort(() => random() - 0.5);
  places.forEach((s, i) => {
    const pose = new THREE.Matrix4().makeRotationY(s * 0.7).scale(new THREE.Vector3(9, 4 + 3 * random(), 6));
    mesh.setMatrixAt(i, pose.setPosition(s * 1.9 - 280, 2, 90 * Math.sin(s * 0.03)));
  });
  return mesh;
}

/** The same houses as one geometry. */
function merged(source: THREE.InstancedMesh) {
  const { position, normal } = source.geometry.attributes;
  const { index } = source.geometry;
  const positions: number[] = [],
    indices: number[] = [];
  const matrix = new THREE.Matrix4(),
    corner = new THREE.Vector3();
  for (let i = 0; i < source.count; i++) {
    source.getMatrixAt(i, matrix);
    for (let k = 0; k < index!.count; k++) indices.push(i * position.count + index!.getX(k));
    for (let k = 0; k < normal.count; k++) {
      positions.push(...corner.fromBufferAttribute(position, k).applyMatrix4(matrix).toArray());
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return new THREE.Mesh(geometry, material);
}

/** Which triangles have a corner in the view. */
function trianglesIn(view: THREE.Frustum, mesh: THREE.Mesh) {
  const { index, attributes } = mesh.geometry;
  const corner = new THREE.Vector3();
  const seen: number[] = [];
  for (let i = 0; i < index!.count; i++) {
    corner.fromBufferAttribute(attributes.position, index!.getX(i)).applyMatrix4(mesh.matrixWorld);
    if (view.containsPoint(corner)) seen.push(Math.floor(i / 3));
  }
  return [...new Set(seen)];
}

it("submits scattered and merged scenery to every view that shows some of it, and to few others", () => {
  const houses = street(300);
  const place = new THREE.Group();
  place.position.set(40, 0, -25);
  place.rotation.y = 0.4;
  const block = merged(houses);
  place.add(houses, block);
  place.updateMatrixWorld();
  const box = new THREE.Box3(),
    matrix = new THREE.Matrix4();
  const instanceIn = (view: THREE.Frustum) => {
    houses.geometry.computeBoundingBox();
    for (let i = 0; i < houses.count; i++) {
      houses.getMatrixAt(i, matrix);
      box.copy(houses.geometry.boundingBox!).applyMatrix4(matrix.premultiply(houses.matrixWorld));
      if (view.intersectsBox(box)) return true;
    }
    return false;
  };
  for (const mesh of [houses, block]) {
    cullByFootprint(mesh);
    mesh.intersectsFrustum(randomView(1)); // The rehearsal.
  }
  let near = 0,
    empty = 0,
    skipped = 0;
  for (let i = 0; i < 1500; i++) {
    const view = randomView(i);
    const shown = houses.intersectsFrustum(view);
    if (!shown && instanceIn(view)) throw new Error(`View ${i} lost a house`);
    if (trianglesIn(view, block).length && !block.intersectsFrustum(view)) throw new Error(`View ${i} lost a wall`);
    if (!view.intersectsObject(houses)) continue;
    near++;
    if (instanceIn(view)) continue;
    empty++;
    if (!shown) skipped++;
  }
  // Three's sphere lets most of the views through that show no house at all.
  expect(empty).toBeGreaterThan(near / 3);
  expect(skipped).toBeGreaterThan(0.7 * empty);
});

it("adds the reach of the vertex shader to the footprint", () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 1);
  mesh.setMatrixAt(0, new THREE.Matrix4());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50);
  cullByFootprint(mesh, 0.6);
  const lens = (x: number) => {
    const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 20);
    camera.position.set(x, 0, 10);
    camera.updateMatrixWorld();
    const clip = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
    return new THREE.Frustum().setFromProjectionMatrix(clip);
  };
  mesh.intersectsFrustum(lens(0));
  expect(mesh.intersectsFrustum(lens(3))).toBe(true);
  expect(mesh.intersectsFrustum(lens(3.2))).toBe(false);
});

it.each([
  { kind: "plants of a row", detail: 5, together: 1 },
  { kind: "groups of branches", detail: 1, together: 24 },
])("hands every view the $kind that it shows, in the order in which they are stored", ({ detail, together }) => {
  const row = street(300, true);
  row.geometry = new THREE.BoxGeometry(1, 1, 1, detail, detail, detail);
  const stored = row.instanceMatrix;
  const matrix = new THREE.Matrix4();
  row.geometry.computeBoundingBox();
  const plants = Array.from({ length: row.count }, (_, i) => {
    row.getMatrixAt(i, matrix);
    return row.geometry.boundingBox!.clone().applyMatrix4(matrix);
  });
  cullRow(row, 0);
  row.intersectsFrustum(randomView(1));
  let partial = 0;
  for (let i = 0; i < 1500; i++) {
    const view = randomView(i);
    const groups = plants.map((box, plant) => view.intersectsBox(box) && Math.floor(plant / together));
    const shown = [...plants.keys()].filter(plant => groups.includes(Math.floor(plant / together)));
    expect(row.intersectsFrustum(view)).toBe(shown.length > 0);
    if (!shown.length) continue;
    expect(row.count).toBe(shown.length);
    // Every plant has a place of its own.
    for (const component of [12, 14]) {
      const [drawn, own] = [row.instanceMatrix, stored].map(
        ({ array }) =>
          (k: number) =>
            array[16 * k + component]
      );
      if (!shown.every((plant, slot) => drawn(slot) === own(plant))) throw new Error(`Wrong plants in view ${i}`);
    }
    if (shown.length < plants.length) partial++;
  }
  expect(partial).toBeGreaterThan(200);
});

it("submits everything once more after the light or the set has changed, for the picture and for the shadow", () => {
  const houses = street(60);
  houses.castShadow = true;
  const fence = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 1);
  const row = street(60);
  // Within the sphere of the street, but well off the road.
  const camera = new THREE.PerspectiveCamera(3);
  camera.position.set(-224, 60, 0);
  camera.lookAt(-224, 100, 0);
  camera.updateMatrixWorld();
  const clip = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
  const view = new THREE.Frustum().setFromProjectionMatrix(clip);
  for (const mesh of [houses, fence, row]) {
    mesh.setMatrixAt(0, new THREE.Matrix4().setPosition(-224, 0, 0));
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-224, 0, 0), 200);
  }
  cullByFootprint(houses);
  cullByFootprint(fence);
  cullRow(row, 0);
  for (let light = 0; light < 2; light++) {
    expect([1, 2, 3].map(() => houses.intersectsFrustum(view))).toEqual([true, true, false]);
    expect([1, 2].map(() => fence.intersectsFrustum(view))).toEqual([true, false]);
    // A draw without instances is enough to compile the shader.
    expect([1, 2].map(() => row.intersectsFrustum(view))).toEqual([true, false]);
    expect(row.count).toBe(0);
    rehearse();
  }
  // Out of the reach of the sphere nothing changes.
  camera.position.x = 400;
  camera.lookAt(400, 100, 0);
  camera.updateMatrixWorld();
  view.setFromProjectionMatrix(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
  for (const mesh of [houses, fence, row]) expect(mesh.intersectsFrustum(view)).toBe(false);
});

it("surveys the set at the first look, wherever the camera points, and not when it first comes near", () => {
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), material);
  const survey = vi.fn(() => [{ start: 0, count: 6, box: new THREE.Box3().setFromObject(strip) }]);
  cullStretches(strip, survey);
  expect(survey).not.toHaveBeenCalled();
  const view = randomView(0);
  view.intersectsObject = () => false;
  expect(strip.intersectsFrustum(view)).toBe(false);
  expect(survey).toHaveBeenCalledTimes(1);
  view.intersectsObject = () => true;
  strip.intersectsFrustum(view);
  expect(survey).toHaveBeenCalledTimes(1);
});

it("draws every visible triangle of a merged mesh once and in its original order", () => {
  const block = merged(street(300, true));
  cullStretches(block);
  expect(block.material).toEqual([material]);
  const { groups, index } = block.geometry;
  block.intersectsFrustum(randomView(1));
  expect(groups.length).toBeGreaterThan(0);
  let corners = 0,
    views = 0;
  for (let i = 0; i < 1500; i++) {
    const view = randomView(i);
    const shown = block.intersectsFrustum(view);
    const seen = trianglesIn(view, block);
    if (!shown) {
      expect(seen).toEqual([]);
      continue;
    }
    views++;
    let end = 0;
    for (const { start, count } of groups) {
      expect(start).toBeGreaterThanOrEqual(end);
      end = start + count;
      corners += count;
    }
    expect(end).toBeLessThanOrEqual(index!.count);
    for (const triangle of seen) {
      if (!groups.some(({ start, count }) => 3 * triangle >= start && 3 * triangle < start + count)) {
        throw new Error(`Triangle ${triangle} is missing in view ${i}`);
      }
    }
  }
  expect(views).toBeGreaterThan(200);
  expect(corners / views).toBeLessThan(index!.count / 2);
});

it("spends another draw on a gap only when it is a long one", () => {
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(900, 1, 900, 40).rotateX(-Math.PI / 2), material);
  const tiles = sortIntoTiles(strip.geometry as THREE.PlaneGeometry, 20);
  cullStretches(strip, () => tiles);
  const { groups, index } = strip.geometry;
  const view = new THREE.Frustum();
  // Stand in for a lens that sees both ends of the strip, but not its middle.
  const hide = (metres: number) => {
    view.intersectsObject = () => true;
    view.intersectsBox = ({ min, max }) => max.x < -metres / 2 || min.x > metres / 2;
    expect(strip.intersectsFrustum(view)).toBe(true);
    return groups.reduce((sum, { count }) => sum + count, 0);
  };
  // 200 m of a row of tiles are 8,000 triangles. Two draws would cost more.
  expect(hide(200)).toBe(index!.count);
  expect(groups).toHaveLength(1);
  // The second row runs back from the far end, so that the two right-hand parts are one stretch.
  expect(hide(400)).toBeLessThan(0.6 * index!.count);
  expect(groups).toHaveLength(3);
});

it("sorts a plane into tiles without losing or turning a triangle", () => {
  const plain = new THREE.PlaneGeometry(1560, 1560, 24, 24).rotateX(-Math.PI / 2);
  const tiled = plain.clone();
  const height = tiled.getAttribute("position");
  for (let i = 0; i < height.count; i++) height.setY(i, Math.sin(i));
  const tiles = sortIntoTiles(tiled as THREE.PlaneGeometry, 6);
  const triangles = ({ index }: THREE.BufferGeometry) =>
    Array.from({ length: index!.count / 3 }, (_, i) => [0, 1, 2].map(k => index!.getX(3 * i + k)).join());
  expect(triangles(tiled)).not.toEqual(triangles(plain));
  expect(triangles(tiled).sort()).toEqual(triangles(plain).sort());
  expect(tiles).toHaveLength(16);
  let next = 0;
  const corner = new THREE.Vector3();
  for (const { start, count, box } of tiles) {
    expect(start).toBe(next);
    next += count;
    for (let i = start; i < next; i++) {
      expect(box.containsPoint(corner.fromBufferAttribute(height, tiled.index!.getX(i)))).toBe(true);
    }
    expect(box.max.x - box.min.x).toBeCloseTo(390, 3);
    expect(box.max.z - box.min.z).toBeCloseTo(390, 3);
  }
  expect(next).toBe(tiled.index!.count);
  // Neighbours in the buffer touch, so a view usually takes in one stretch per row.
  for (let i = 1; i < tiles.length; i++) {
    const [a, b] = [tiles[i - 1].box, tiles[i].box];
    expect(Math.abs(a.min.x - b.min.x) + Math.abs(a.min.z - b.min.z)).toBeCloseTo(390, 3);
  }
});
