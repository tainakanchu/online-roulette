import * as THREE from "three";
import { LEVEL_ERRORS, type PackedLevels, type PackedMesh } from "./meshLevels";
import { orderLevels } from "./meshLevelStore";

// Draw every mesh of a runner with as many triangles as the camera, or the
// shadow map, can tell apart. The renderer reads the index of a geometry right
// before each draw call. Exchange it there, and put the original back right
// after, so that nothing but the graphics card ever sees a simplified mesh.

/** The error most of a surface may show, in pixels of the picture. A few spots in the folds of the skin come to about one. */
const PICTURE_ERROR = 0.25;
/** In a portrait only the runners in the background are small enough for a simplified mesh. */
const PORTRAIT_ERROR = 0.125;
/** The same for a shadow, in texels of the map. Blurred as it is, it may be one level behind the picture it falls in. */
const SHADOW_ERROR = 0.25;
/** Room a level needs before it takes over from a finer one, so that a zoom cannot swing between the two. */
const HYSTERESIS = 0.8;
/** No part of a runner is closer to the lens than its middle by more than this. */
const REACH = 1.5;
/** How many meshes go to the worker at a time. Posting copies their vertex data, and all 6 MB of a runner would cost
 * a slow machine a frame. A handful takes a millisecond or two, and lasts the worker for longer than a frame. */
const BATCH = 5;

interface Levels {
  index: THREE.BufferAttribute;
  runs: PackedLevels["runs"];
}
const levels = new WeakMap<THREE.BufferGeometry, Levels>();

export function setLevels(geometry: THREE.BufferGeometry, { index, runs }: PackedLevels) {
  levels.set(geometry, { index: new THREE.BufferAttribute(index, 1), runs });
}

/** Zero stands for the original mesh, the rest for the entries of LEVEL_ERRORS. */
export function pickLevel(current: number, error: number) {
  let level = 0;
  while (level < LEVEL_ERRORS.length && LEVEL_ERRORS[level] <= (level < current ? error : error * HYSTERESIS)) level++;
  return level;
}

/** The largest scale at which a camera shows any part of a runner. */
export function pixelsPerMetre(camera: THREE.Camera, height: number, middle: THREE.Vector3) {
  const view = camera.matrixWorldInverse.elements,
    lens = camera.projectionMatrix.elements;
  const depth = -(view[2] * middle.x + view[6] * middle.y + view[10] * middle.z + view[14]);
  // The last row of the matrix divides by the depth, or by one behind a parallel lens.
  return (height * 0.5 * lens[5]) / Math.max(0.1, lens[15] - lens[11] * (depth - REACH));
}

/** A mesh with a geometry of its own. */
export interface RunnerPart {
  mesh: THREE.Mesh;
  /** How many times smaller its errors have to be than those of the other parts. */
  care?: number;
  /** How far apart its joints can carry the same point, in metres. */
  swing?: number;
}

function pack({ mesh, care = 1, swing = 0 }: RunnerPart): PackedMesh {
  const { index, attributes, morphAttributes, groups } = mesh.geometry;
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const whole = { start: 0, count: index!.count };
  const stops: number[] = mesh.userData.layers ?? [0, index!.count];
  const layers = stops.slice(1).map((end, i) => ({ start: stops[i], count: end - stops[i] }));
  return {
    index: index!.array as PackedMesh["index"],
    position: attributes.position.array as Float32Array,
    attributes: Object.entries(attributes).map(([name, { array, itemSize }]) => ({
      name,
      values: array,
      size: itemSize,
    })),
    morphs: (morphAttributes.position ?? []).map(({ array }) => array as Float32Array),
    parts: (groups.length ? groups : [whole]).map(({ start, count }) =>
      layers.filter(layer => layer.start >= start && layer.start < start + count)
    ),
    care,
    swing,
    // Cut-out hair consists of nothing but open edges.
    sewn: !material.transparent,
    farSide: mesh.userData.farSide,
  };
}

/** What the current draw call has replaced. */
const original = { index: null as THREE.BufferAttribute | null, start: 0, count: 0 };

// A mesh with several materials is drawn group by group. The type declarations
// of the hooks take these groups for 3D objects.
type DrawGroup = THREE.GeometryGroup | null;

function exchange(mesh: THREE.Mesh, geometry: THREE.BufferGeometry, level: number, group: unknown) {
  const built = level ? levels.get(geometry) : undefined;
  if (!built) return;
  const range = (group as DrawGroup) ?? geometry.drawRange;
  const part = Math.max(0, geometry.groups.indexOf(range));
  const { start, count } = built.runs[level - 1][part][mesh.userData.farSide ?? 0];
  original.index = geometry.index;
  original.start = range.start;
  original.count = range.count;
  geometry.index = built.index;
  range.start = start;
  range.count = count;
}

function restore(geometry: THREE.BufferGeometry, group: unknown) {
  if (!original.index) return;
  const range = (group as DrawGroup) ?? geometry.drawRange;
  geometry.index = original.index;
  range.start = original.start;
  range.count = original.count;
  original.index = null;
}

export class RunnerDetail {
  /** The level for each camera, and whether it is about to draw this frame. */
  private readonly views = new Map<THREE.Camera, { level: number; aimed: boolean }>();
  private shadow = 0;
  private readonly parts: RunnerPart[] = [];
  private readonly cancels: (() => void)[] = [];

  /** @param skin comes with its own levels, because the whole field shares it */
  constructor(skin: THREE.Mesh) {
    this.attach(skin);
  }

  /** The meshes of the horse, or those of its rider, who is dressed much later. */
  add(parts: readonly RunnerPart[]) {
    for (const { mesh } of parts) this.attach(mesh);
    this.parts.push(...parts);
    for (let i = 0; i < parts.length; i += BATCH) {
      const batch = parts.slice(i, i + BATCH);
      const deliver = (built: PackedLevels[]) => built.forEach((one, k) => setLevels(batch[k].mesh.geometry, one));
      this.cancels.push(orderLevels(() => batch.map(pack), deliver));
    }
  }

  private attach(mesh: THREE.Mesh) {
    const prepare = mesh.onBeforeRender;
    mesh.onBeforeRender = (renderer, scene, camera, geometry, material, group) => {
      prepare.call(mesh, renderer, scene, camera, geometry, material, group);
      const view = this.views.get(camera);
      if (view?.aimed) exchange(mesh, geometry, view.level, group);
    };
    mesh.onBeforeShadow = (_renderer, _object, _camera, _light, geometry, _material, group) =>
      exchange(mesh, geometry, this.shadow, group);
    mesh.onAfterRender = (_renderer, _scene, _camera, geometry, _material, group) => restore(geometry, group);
    mesh.onAfterShadow = (_renderer, _object, _camera, _light, geometry, _material, group) => restore(geometry, group);
  }

  /** Choose the level for a camera that is about to draw the runner into a picture of this height. */
  aim(camera: THREE.Camera, height: number, middle: THREE.Vector3, portrait = false) {
    const view = this.views.get(camera) ?? { level: LEVEL_ERRORS.length, aimed: true };
    const error = portrait ? PORTRAIT_ERROR : PICTURE_ERROR;
    view.level = pickLevel(view.level, error / pixelsPerMetre(camera, height, middle));
    view.aimed = true;
    this.views.set(camera, view);
  }

  /** Choose the level for a shadow map with texels of this size, in metres, after aiming the camera that looks at it. */
  cast(camera: THREE.Camera, texel: number) {
    const { level } = this.views.get(camera)!;
    this.shadow = Math.min(pickLevel(LEVEL_ERRORS.length, SHADOW_ERROR * texel), level + 1);
  }

  /** End the frame. A camera which does not aim first gets the original meshes. */
  rest() {
    for (const view of this.views.values()) view.aimed = false;
    this.shadow = 0;
  }

  /** Call before disposing of the geometries. */
  dispose() {
    for (const cancel of this.cancels) cancel();
    // three.js frees the buffers it finds on a disposed geometry. Leave the second index among its attributes.
    for (const { mesh } of this.parts) {
      const built = levels.get(mesh.geometry);
      if (built) mesh.geometry.setAttribute("levels", built.index);
    }
  }
}
