import * as THREE from "three";
import { cullInstances } from "./instanceCulling";

// Three tests one sphere per object. Rails, hedges and streets follow a course
// of a mile, so their spheres reach into nearly every view of a long lens and
// into every shadow map, although nothing of them lies there. Look at the
// parts instead. This only leaves out what is outside of the view, and what
// remains is drawn in the same order as before.
//
// The parts are surveyed when a camera first looks at the set, wherever it
// points, and not in the middle of a race. From then on the scenery has to
// stay in place.

let rehearsal = 1;

/**
 * Submit everything once more to the views that its sphere reaches into. Three
 * compiles a shader at the first draw. Call this when the light or the set has
 * changed, to have it happen at that cut and not in the middle of a race.
 */
export function rehearse() {
  rehearsal++;
}

/** Submit a mesh to the views in which `shows` finds some of it, and to a rehearsal of the picture and of its shadow. */
export function submitTo(mesh: THREE.Mesh, shows: (view: THREE.Frustum, rehearsing: boolean) => boolean) {
  let last = 0,
    due = 0;
  mesh.intersectsFrustum = (view: THREE.Frustum) => {
    if (last !== rehearsal) {
      last = rehearsal;
      due = mesh.castShadow ? 2 : 1;
    }
    const rehearsing = due > 0;
    if (rehearsing) due--;
    return shows(view, rehearsing) || rehearsing;
  };
}

/**
 * The same for scenery that has a sphere of its own to rule out most views.
 * `survey` runs once, at the first look at the set, even if that misses the sphere.
 */
function submitNear(mesh: THREE.Mesh, shows: (view: THREE.Frustum) => boolean, survey?: () => void) {
  submitTo(mesh, shows);
  const submit = mesh.intersectsFrustum;
  mesh.intersectsFrustum = (view: THREE.Frustum) => {
    survey?.();
    survey = undefined;
    return view.intersectsObject(mesh) && submit(view);
  };
}

/** Receives the corners of a box in the space of the mesh. Plain numbers, as there are 200,000 of them. */
type Visit = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => void;

/** Visit the box around every triangle. */
function eachTriangle({ geometry }: THREE.Mesh, visit: Visit) {
  const { index } = geometry;
  const position = geometry.getAttribute("position");
  const corners = index?.count ?? position.count;
  for (let i = 0; i < corners; i += 3) {
    const a = index ? index.getX(i) : i,
      b = index ? index.getX(i + 1) : i + 1,
      c = index ? index.getX(i + 2) : i + 2;
    const ax = position.getX(a),
      ay = position.getY(a),
      az = position.getZ(a),
      bx = position.getX(b),
      by = position.getY(b),
      bz = position.getZ(b),
      cx = position.getX(c),
      cy = position.getY(c),
      cz = position.getZ(c);
    visit(
      Math.min(ax, bx, cx),
      Math.min(ay, by, cy),
      Math.min(az, bz, cz),
      Math.max(ax, bx, cx),
      Math.max(ay, by, cy),
      Math.max(az, bz, cz)
    );
  }
}

/** Visit the box around every instance. */
function eachInstance(mesh: THREE.InstancedMesh, visit: Visit) {
  const { geometry } = mesh;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const middle = geometry.boundingBox!.getCenter(new THREE.Vector3()),
    half = geometry.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const e = mesh.instanceMatrix.array;
  for (let i = 0; i < 16 * mesh.count; i += 16) {
    const x = e[i] * middle.x + e[i + 4] * middle.y + e[i + 8] * middle.z + e[i + 12],
      y = e[i + 1] * middle.x + e[i + 5] * middle.y + e[i + 9] * middle.z + e[i + 13],
      z = e[i + 2] * middle.x + e[i + 6] * middle.y + e[i + 10] * middle.z + e[i + 14];
    const dx = Math.abs(e[i]) * half.x + Math.abs(e[i + 4]) * half.y + Math.abs(e[i + 8]) * half.z,
      dy = Math.abs(e[i + 1]) * half.x + Math.abs(e[i + 5]) * half.y + Math.abs(e[i + 9]) * half.z,
      dz = Math.abs(e[i + 2]) * half.x + Math.abs(e[i + 6]) * half.y + Math.abs(e[i + 10]) * half.z;
    visit(x - dx, y - dy, z - dz, x + dx, y + dy, z + dz);
  }
}

function extend({ min, max }: THREE.Box3, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  min.set(Math.min(min.x, x0), Math.min(min.y, y0), Math.min(min.z, z0));
  max.set(Math.max(max.x, x1), Math.max(max.y, y1), Math.max(max.z, z1));
}

/** The cell of a grid on the ground. */
const cellAt = (x: number, z: number, edge: number) => Math.floor(x / edge) * 65536 + Math.floor(z / edge);

/** Edge of the squares of ground that are tested as one (m). */
const SQUARE = 48;
/** The streets fill hundreds of squares. Rule out larger blocks of them first. */
const BLOCK = 5 * SQUARE;
interface Block {
  bounds: THREE.Box3;
  squares: THREE.Box3[];
}

function surveyFootprint(mesh: THREE.Mesh, padding: number) {
  const squares = new Map<number, THREE.Box3>();
  let last = NaN,
    square = new THREE.Box3();
  const enter: Visit = (x0, y0, z0, x1, y1, z1) => {
    const cell = cellAt((x0 + x1) / 2, (z0 + z1) / 2, SQUARE);
    if (cell !== last) {
      last = cell;
      square = squares.get(cell) ?? new THREE.Box3();
      squares.set(cell, square);
    }
    extend(square, x0, y0, z0, x1, y1, z1);
  };
  if (mesh instanceof THREE.InstancedMesh) eachInstance(mesh, enter);
  else eachTriangle(mesh, enter);
  const blocks = new Map<number, Block>();
  for (const box of squares.values()) {
    const { min, max } = box.applyMatrix4(mesh.matrixWorld).expandByScalar(padding);
    const cell = cellAt((min.x + max.x) / 2, (min.z + max.z) / 2, BLOCK);
    const block = blocks.get(cell) ?? { bounds: new THREE.Box3(), squares: [] };
    block.bounds.union(box);
    block.squares.push(box);
    blocks.set(cell, block);
  }
  return [...blocks.values()];
}

/**
 * Leave a mesh out of the views that show none of it. That includes the light:
 * what lies outside of its box cannot leave a trace in the shadow map. Padding
 * covers motion in the vertex shader.
 */
export function cullByFootprint(mesh: THREE.Mesh, padding = 0) {
  let blocks: Block[] = [];
  const shows = (view: THREE.Frustum) =>
    blocks.some(
      ({ bounds, squares }) => view.intersectsBox(bounds) && squares.some(square => view.intersectsBox(square))
    );
  submitNear(mesh, shows, () => (blocks = surveyFootprint(mesh, padding)));
}

/** A branch or a post with fewer corners costs less to draw than to copy again whenever the camera moves. */
const SLIGHT = 3 * 100;

/**
 * Submit only the instances in the view, for the long rows of plants and
 * posts. They must not cast shadows, see cullInstances.
 */
export function cullRow(row: THREE.InstancedMesh, padding: number) {
  const { index, attributes } = row.geometry;
  cullInstances(row, padding, undefined, (index ?? attributes.position).count < SLIGHT);
  submitNear(row, row.intersectsFrustum);
}

/** Consecutive triangles in the index buffer that also lie close together. */
interface Stretch {
  start: number;
  count: number;
  box: THREE.Box3;
}
/** Longest side of a stretch in a merged mesh (m). */
const REACH = 100;
/** This many corners out of view cost less than another draw call. */
const GAP = 3 * 12000;

function surveyStretches(mesh: THREE.Mesh) {
  const stretches: Stretch[] = [];
  let start = 0;
  eachTriangle(mesh, (x0, y0, z0, x1, y1, z1) => {
    let last = stretches.at(-1);
    if (
      !last ||
      Math.max(last.box.max.x, x1) - Math.min(last.box.min.x, x0) > REACH ||
      Math.max(last.box.max.z, z1) - Math.min(last.box.min.z, z0) > REACH
    ) {
      last = { start, count: 0, box: new THREE.Box3() };
      stretches.push(last);
    }
    extend(last.box, x0, y0, z0, x1, y1, z1);
    last.count += 3;
    start += 3;
  });
  for (const { box } of stretches) box.applyMatrix4(mesh.matrixWorld);
  return stretches;
}

/**
 * Draw only the stretches of a merged mesh that are in the view. They stay in
 * their order, and the mesh remains one object with its place in the render
 * list.
 */
export function cullStretches(mesh: THREE.Mesh, survey = () => surveyStretches(mesh)) {
  let stretches: Stretch[] = [];
  // Three only looks at the groups of a geometry next to a list of materials.
  mesh.material = [mesh.material].flat();
  const { groups } = mesh.geometry;
  const shows = (view: THREE.Frustum) => {
    // Always new entries: the render list of the picture still refers to its own while the light goes through the scene.
    groups.length = 0;
    for (const { start, count, box } of stretches) {
      if (!view.intersectsBox(box)) continue;
      const last = groups.at(-1);
      if (last && start - (last.start + last.count) <= GAP) last.count = start + count - last.start;
      else groups.push({ start, count, materialIndex: 0 });
    }
    if (groups.length) return true;
    // Leave something to draw in a rehearsal.
    groups.push({ start: 0, count: 3, materialIndex: 0 });
    return false;
  };
  submitNear(mesh, shows, () => (stretches = survey()));
}

/**
 * Store the triangles of a wide plane tile by tile, there and back like a
 * lawn mower. Returns the tiles for cullStretches, for a mesh that is not moved.
 */
export function sortIntoTiles(plane: THREE.PlaneGeometry, edge: number) {
  const { widthSegments: columns, heightSegments: rows } = plane.parameters;
  const index = plane.index!,
    position = plane.getAttribute("position");
  const before = index.array.slice();
  const corner = new THREE.Vector3();
  const tiles: Stretch[] = [];
  let start = 0;
  for (let top = 0; top < rows; top += edge) {
    for (let i = 0; i < columns; i += edge) {
      const left = tiles.length % (2 * (columns / edge)) < columns / edge ? i : columns - edge - i;
      const box = new THREE.Box3();
      for (let row = top; row <= top + edge; row++) {
        for (let column = left; column <= left + edge; column++) {
          box.expandByPoint(corner.fromBufferAttribute(position, row * (columns + 1) + column));
        }
        if (row === top + edge) break;
        // Three writes the plane row by row, with six corners per quad.
        const quad = 6 * (row * columns + left);
        index.array.set(before.subarray(quad, quad + 6 * edge), start + 6 * edge * (row - top));
      }
      tiles.push({ start, count: 6 * edge * edge, box });
      start += 6 * edge * edge;
    }
  }
  return tiles;
}
