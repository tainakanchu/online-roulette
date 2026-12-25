import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import * as THREE from "three";
import { HorseModel } from "../horseModel";
import { LEVEL_ERRORS, type PackedLevels, type PackedMesh } from "../meshLevels";
import { orderLevels, pauseLevels, resumeLevels } from "../meshLevelStore";
import { pickLevel, pixelsPerMetre, RunnerDetail, setLevels } from "../runnerDetail";

// The portraits, silks and cloths are painted at construction. Only their size matters here.
const context: unknown = new Proxy(
  {},
  {
    get: (_, key) => {
      if (key === "getImageData" || key === "createImageData") {
        return (a: number, b: number, width = a, height = b) => ({ data: new Uint8ClampedArray(4 * width * height) });
      }
      if (key === "measureText") return () => ({ width: 10 });
      if (String(key).startsWith("create")) return () => ({ addColorStop() {} });
      return () => {};
    },
    set: () => true,
  }
);

type Answer = { data: PackedLevels[] };
/** Runs the real worker file on this thread, but only answers when told to. The one for the skin stays silent. */
class ManualWorker {
  static readonly all: ManualWorker[] = [];
  onmessage?: (event: Answer) => void;
  onerror?: () => void;
  readonly posted: PackedMesh[][] = [];
  private answered = 0;
  readonly terminate = vi.fn();
  constructor({ href }: URL) {
    if (href.includes("meshLevels")) ManualWorker.all.push(this);
  }
  postMessage(meshes: PackedMesh[]) {
    this.posted.push(structuredClone(meshes));
  }
  async answer() {
    const scope: { onmessage?: (event: { data: PackedMesh[] }) => Promise<void>; postMessage?: unknown } = {};
    const result = new Promise<Answer>(resolve => {
      scope.postMessage = (levels: PackedLevels[], options: { transfer: Transferable[] }) =>
        resolve({ data: structuredClone(levels, options) });
    });
    vi.stubGlobal("self", scope);
    vi.resetModules();
    await import("../meshLevels.worker");
    await scope.onmessage!({ data: this.posted[this.answered++] });
    this.onmessage?.(await result);
  }
  /** Until nobody waits for it any more. */
  async finish() {
    while (!this.terminate.mock.calls.length) await this.answer();
  }
}
/** A complete runner takes a second to build, and one more to simplify. Leave room for a busy machine. */
const PATIENCE = 30_000;
const lead = (seed: number) => new HorseModel({ number: 1, name: "Test", color: "#c33", seed });
/** In the saddle, while the scene is on the air. */
const build = (seed: number) => {
  const horse = lead(seed);
  horse.setJockeyVisible(true);
  resumeLevels();
  return horse;
};
const meshes = (horse: HorseModel) => {
  const list: THREE.Mesh[] = [];
  horse.root.traverse(object => {
    if (object instanceof THREE.Mesh) list.push(object);
  });
  return list;
};

beforeAll(() => {
  const createElement = () => ({ width: 1, height: 1, style: {}, addEventListener() {}, getContext: () => context });
  vi.stubGlobal("document", { createElement, createElementNS: createElement });
  vi.stubGlobal("Path2D", class {});
});
afterEach(() => {
  ManualWorker.all.length = 0;
});
afterAll(() => vi.unstubAllGlobals());

const scene = new THREE.Scene(),
  renderer = {} as THREE.WebGLRenderer;
const material = new THREE.MeshBasicMaterial();

/** A lens that shows a runner at the origin at this many pixels per metre. */
function lens(scale: number, height = 1000) {
  const camera = new THREE.PerspectiveCamera(20, 16 / 9, 0.1, 5000);
  camera.position.set(0, 1.4, 1.5 + (0.5 * height * camera.projectionMatrix.elements[5]) / scale);
  camera.updateMatrixWorld();
  return camera;
}

/** The part of the index which WebGLRenderer would draw, from between the two hooks around a draw call. */
function drawn(mesh: THREE.Mesh, camera: THREE.Camera, shadow = false) {
  const { geometry } = mesh;
  const parts: (THREE.GeometryGroup | null)[] = geometry.groups.length ? geometry.groups : [null];
  return parts.map(part => {
    const group = part as unknown as THREE.Group;
    if (shadow) mesh.onBeforeShadow(renderer, scene, camera, camera, geometry, material, group);
    else mesh.onBeforeRender(renderer, scene, camera, geometry, material, group);
    const { index, drawRange } = geometry;
    const start = Math.max(drawRange.start, part?.start ?? 0),
      end = Math.min(drawRange.start + drawRange.count, part ? part.start + part.count : Infinity, index!.count);
    if (shadow) mesh.onAfterShadow(renderer, scene, camera, camera, geometry, material, group);
    else mesh.onAfterRender(renderer, scene, camera, geometry, material, group);
    return { index: index!, start, count: end - start };
  });
}
const triangles = (runs: ReturnType<typeof drawn>) => runs.reduce((sum, { count }) => sum + count / 3, 0);
const highest = ({ index, start, count }: ReturnType<typeof drawn>[number]) => {
  let vertex = 0;
  for (let i = start; i < start + count; i++) vertex = Math.max(vertex, index.getX(i));
  return vertex;
};
/** Everything the rest of the scene can read from a mesh between two frames. */
const state = ({ geometry }: THREE.Mesh) => ({
  index: geometry.index,
  range: { ...geometry.drawRange },
  groups: geometry.groups.map(group => ({ ...group })),
});

it("takes the coarsest level within the error, and leaves some room before it goes coarser", () => {
  expect(pickLevel(0, 0)).toBe(0);
  expect(pickLevel(0, LEVEL_ERRORS[0] * 0.99)).toBe(0);
  expect(pickLevel(0, 1)).toBe(LEVEL_ERRORS.length);
  LEVEL_ERRORS.forEach((error, i) => {
    // On the way in the level has to go as soon as its error shows.
    expect(pickLevel(i + 1, error * 1.001)).toBe(i + 1);
    expect(pickLevel(i + 1, error * 0.999)).toBe(i);
    // On the way out it waits, but never holds up a level that fits with ease.
    expect(pickLevel(i, error * 1.2)).toBe(i);
    expect(pickLevel(i, error * 1.3)).toBe(i + 1);
  });
  // A zoom that trembles around the threshold settles on one side.
  let level = 0;
  const seen = new Set<number>();
  for (let i = 0; i < 200; i++) {
    level = pickLevel(level, LEVEL_ERRORS[2] * (1 + 0.1 * Math.sin(i)));
    if (i > 20) seen.add(level);
  }
  expect(seen.size).toBe(1);
});

it("measures the scale where the runner is closest to the lens", () => {
  const middle = new THREE.Vector3(12, 1.4, -30);
  const camera = new THREE.PerspectiveCamera(14, 1.6, 0.1, 3000);
  camera.position.set(-20, 6, 25);
  camera.lookAt(10, 1, -29);
  camera.updateMatrixWorld();
  const height = 1296;
  const scale = pixelsPerMetre(camera, height, middle);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const project = (p: THREE.Vector3) => p.clone().project(camera).y * 0.5 * height;
  for (let i = 0; i < 40; i++) {
    const part = new THREE.Vector3(Math.cos(i), Math.sin(3 * i), Math.sin(i)).setLength(1.5).add(middle);
    const pixels = (project(part.clone().addScaledVector(up, 0.01)) - project(part)) / 0.01;
    expect(pixels).toBeLessThan(scale * 1.001);
    expect(pixels).toBeGreaterThan(scale * 0.9);
  }
  // The line-scan camera looks at the finish line without perspective.
  const sensor = new THREE.OrthographicCamera(-1, 1, 1.08, -1.08, 0.1, 220);
  sensor.position.set(0, 2, 60);
  sensor.updateMatrixWorld();
  expect(pixelsPerMetre(sensor, 256, middle)).toBeCloseTo(256 / 2.16);
});

it("shows each camera its own level, and the original to everyone else", { timeout: PATIENCE }, async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const horse = build(31);
  const [worker] = ManualWorker.all;
  const list = meshes(horse);
  const before = list.map(state);
  const count = (camera: THREE.Camera, shadow = false) =>
    list.reduce((sum, mesh) => sum + triangles(drawn(mesh, camera, shadow)), 0);
  const expectOriginals = (camera: THREE.Camera, shadow = false) => {
    for (const [i, mesh] of list.entries())
      for (const { index, start, count } of drawn(mesh, camera, shadow)) {
        expect(index).toBe(before[i].index);
        expect(start + count).toBeLessThanOrEqual(index.count);
      }
  };
  const full = count(lens(1));
  const near = lens(700);
  // One for each level, from the finest to the coarsest.
  const cameras = [180, 90, 45, 22, 11].map(scale => lens(scale));
  const aim = () => {
    for (const camera of [near, ...cameras]) horse.aimDetail(camera, 1000);
  };
  aim();
  horse.detail.cast(cameras[4], 0.041);
  // Nothing has arrived yet.
  expectOriginals(cameras[4]);
  expectOriginals(cameras[4], true);

  await worker.finish();
  expectOriginals(near);
  let last = full;
  for (const camera of cameras) {
    for (const mesh of list)
      for (const run of drawn(mesh, camera))
        expect(highest(run)).toBeLessThan(mesh.geometry.getAttribute("position").count);
    expect(count(camera)).toBeLessThan(0.9 * last);
    last = count(camera);
  }
  expect(last).toBeLessThan(0.15 * full);
  // The texel is as large as the error of the fourth level allows.
  expect(count(near, true)).toBe(count(cameras[3]));
  // But a close-up shows more of the shadow than its map can resolve.
  horse.detail.cast(near, 0.041);
  expect(count(near, true)).toBe(count(cameras[0]));
  // Between two draw calls the meshes are as they were built.
  expect(list.map(state)).toEqual(before);
  for (const [i, mesh] of list.entries()) expect(mesh.geometry.index).toBe(before[i].index);

  // The next frame may use the same camera without aiming it, to warm up the shaders for example.
  horse.detail.rest();
  for (const camera of cameras) expectOriginals(camera);
  expectOriginals(near, true);
  aim();
  expect(count(cameras[4])).toBe(last);
  horse.dispose();
});

it("sorts the mane from its far side at every level", { timeout: PATIENCE }, async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const horse = build(32);
  const [worker] = ManualWorker.all;
  const mane = horse.root.getObjectByName("Mane") as THREE.Mesh;
  horse.root.updateMatrixWorld(true);
  const left = lens(60),
    right = lens(60);
  right.position.z *= -1;
  right.rotation.y = Math.PI;
  right.updateMatrixWorld();
  // The order is on its way to the worker when the camera changes sides.
  drawn(mane, right);
  await worker.finish();
  for (const camera of [left, right]) horse.aimDetail(camera, 1000);
  /** Where the triangles of the first and of the last third are in the full mesh, as this camera wants it sorted. */
  const places = (camera: THREE.Camera) => {
    const [{ index, start, count }] = drawn(mane, camera);
    const full = mane.geometry.index!;
    expect(index).not.toBe(full);
    const place = new Map<number, number>();
    for (let i = 0; i < full.count; i++) if (!place.has(full.getX(i))) place.set(full.getX(i), i / full.count);
    const mean = (from: number, to: number) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += place.get(index.getX(i))!;
      return sum / (to - from);
    };
    const third = Math.floor(count / 3);
    return [mean(start, start + third), mean(start + count - third, start + count)];
  };
  const sides = [left, right, left].map(camera => {
    const [first, last] = places(camera);
    expect(first).toBeLessThan(last - 0.25);
    return mane.geometry.index!.array.slice(0, 6);
  });
  expect(sides[0]).toEqual(sides[2]);
  expect(sides[0]).not.toEqual(sides[1]);
  horse.dispose();
});

it("leaves a rider who joins later as he is until his own levels arrive", { timeout: PATIENCE }, async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const horse = lead(33);
  const camera = lens(20);
  const count = (list: THREE.Mesh[], shadow = false) => {
    horse.aimDetail(camera, 1000);
    horse.detail.cast(camera, 0.041);
    return list.reduce((sum, mesh) => sum + triangles(drawn(mesh, camera, shadow)), 0);
  };
  const mount = meshes(horse);
  const full = count(mount);
  resumeLevels();
  await ManualWorker.all[0].finish();
  const thinned = count(mount);
  expect(thinned).toBeLessThan(0.4 * full);
  // Nothing is asked for twice.
  resumeLevels();
  expect(ManualWorker.all).toHaveLength(1);

  horse.setJockeyVisible(true);
  const rider = meshes(horse).filter(mesh => !mount.includes(mesh));
  const dressed = [count(rider), count(rider, true)];
  expect(dressed[0]).toBeGreaterThan(50_000);
  expect(count(mount)).toBe(thinned);
  resumeLevels();
  expect([count(rider), count(rider, true)]).toEqual(dressed);
  await ManualWorker.all[1].finish();
  for (const shadow of [false, true]) expect(count(rider, shadow)).toBeLessThan(0.4 * dressed[0]);
  expect(count(mount)).toBe(thinned);
  horse.dispose();
});

it("asks for no more levels once a horse has left with its rider half dressed", { timeout: PATIENCE }, async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const horse = lead(34);
  resumeLevels();
  const [worker] = ManualWorker.all;
  await worker.answer();
  const isBuilt = () => meshes(horse).filter(({ geometry }) => geometry.hasAttribute("levels")).length;
  expect([horse.tailor(), horse.tailor()]).toEqual([null, null]);
  // The next order is in the worker.
  horse.dispose();
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  const freed = isBuilt();
  expect(freed).toBeGreaterThan(0);
  await worker.answer();
  // The scene can come across it once more, with the steps that it had planned.
  expect(horse.mount()).toEqual([]);
  resumeLevels();
  expect(ManualWorker.all).toHaveLength(1);
  expect(isBuilt()).toBe(freed);
});

/** Stands in for a runner where only the queue matters. */
function sheet() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 30, 30));
  const detail = new RunnerDetail(new THREE.Mesh());
  detail.add([{ mesh }]);
  resumeLevels();
  const camera = lens(20);
  return {
    detail,
    count() {
      detail.aim(camera, 1000, new THREE.Vector3(0, 1.4, 0));
      detail.cast(camera, 0.041);
      const picture = triangles(drawn(mesh, camera));
      expect(triangles(drawn(mesh, camera, true))).toBe(picture);
      return picture;
    },
  };
}
const FULL = 1800;

it("builds one runner after the other, and forgets those that leave in the meantime", async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const [first, second, , , fifth, sixth] = Array.from({ length: 6 }, sheet);
  expect(ManualWorker.all).toHaveLength(1);
  const [worker] = ManualWorker.all;
  // The worker has a few in advance, so that a busy page does not hold it up.
  expect(worker.posted).toHaveLength(4);
  // One leaves while the worker has it, another one before its turn.
  first.detail.dispose();
  fifth.detail.dispose();
  for (let i = 0; i < 4; i++) await worker.answer();
  expect(worker.posted).toHaveLength(5);
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(sixth.count()).toBe(FULL);
  await worker.answer();
  expect(worker.posted).toHaveLength(5);
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect([first.count(), fifth.count()]).toEqual([FULL, FULL]);
  for (const one of [second, sixth]) expect(one.count()).toBeLessThan(0.1 * FULL);
  // A later entrant gets a worker of its own. It goes as soon as nobody is waiting for it.
  const late = sheet();
  expect(ManualWorker.all).toHaveLength(2);
  late.detail.dispose();
  expect(ManualWorker.all[1].terminate).toHaveBeenCalledTimes(1);
});

it("rests before the first frame and between two scenes, and keeps the orders of the skins", () => {
  vi.stubGlobal("Worker", ManualWorker);
  const pack = vi.fn((): PackedMesh[] => []),
    deliver = vi.fn();
  orderLevels(pack, deliver);
  expect(ManualWorker.all).toHaveLength(0);
  resumeLevels();
  resumeLevels();
  expect(ManualWorker.all).toHaveLength(1);
  // The scene is closed while the worker is at it, or hangs.
  pauseLevels();
  expect(ManualWorker.all[0].terminate).toHaveBeenCalledTimes(1);
  expect(deliver).not.toHaveBeenCalled();
  resumeLevels();
  expect(pack).toHaveBeenCalledTimes(2);
  ManualWorker.all[1].onmessage!({ data: [] });
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(ManualWorker.all[1].terminate).toHaveBeenCalledTimes(1);
});

it("hands both index buffers of a mesh to the renderer when it frees the geometry", { timeout: PATIENCE }, async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const horse = build(35);
  await ManualWorker.all[0].finish();
  const camera = lens(60);
  horse.aimDetail(camera, 1000);
  let freed = 0;
  for (const mesh of meshes(horse)) {
    const used = new Set([mesh.geometry.index, ...drawn(mesh, camera).map(({ index }) => index)]);
    // What WebGLGeometries deletes on this event.
    mesh.geometry.addEventListener("dispose", ({ target }) => {
      const found = new Set<unknown>([target.index, ...Object.values(target.attributes)]);
      for (const index of used) expect(found.has(index)).toBe(true);
      freed += used.size;
    });
  }
  horse.dispose();
  expect(freed).toBeGreaterThan(55);
});

it("carries on with the original meshes where there are no workers, or when they break down", () => {
  vi.stubGlobal("Worker", undefined);
  expect(sheet().count()).toBe(FULL);
  vi.stubGlobal("Worker", ManualWorker);
  const [first, second] = [sheet(), sheet()];
  const [broken] = ManualWorker.all;
  broken.onerror!();
  expect(broken.terminate).toHaveBeenCalledTimes(1);
  expect([first.count(), second.count()]).toEqual([FULL, FULL]);
  // The next runner tries again.
  const third = sheet();
  expect(ManualWorker.all).toHaveLength(2);
  ManualWorker.all[1].onmessage!({ data: [] });
  expect(third.count()).toBe(FULL);
  for (const { detail } of [first, second, third]) detail.dispose();
});

it("never hands the levels of one mesh to another when the page has no memory left to post one", async () => {
  vi.stubGlobal("Worker", ManualWorker);
  const first = sheet();
  const [worker] = ManualWorker.all;
  vi.spyOn(worker, "postMessage").mockImplementationOnce(() => {
    throw new DOMException("Data cannot be cloned, out of memory.", "DataCloneError");
  });
  const second = sheet();
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  const third = sheet();
  await ManualWorker.all[1].finish();
  expect([first.count(), second.count()]).toEqual([FULL, FULL]);
  expect(third.count()).toBeLessThan(0.1 * FULL);
});

it("shares the levels of the skin among the field, but not the choice between them", () => {
  const geometry = new THREE.PlaneGeometry(1, 1, 8, 8);
  const [near, far] = [0, 1].map(() => new THREE.Mesh(geometry));
  const packed: PackedLevels = {
    index: new Uint16Array(geometry.index!.array.slice(0, 60)),
    runs: LEVEL_ERRORS.map((_, i) => [[{ start: 12 * i, count: 12 }]]),
  };
  vi.stubGlobal("Worker", undefined);
  const details = [near, far].map(mesh => new RunnerDetail(mesh));
  const camera = lens(60);
  details[0].aim(camera, 1000, new THREE.Vector3(0, 1.4, camera.position.z - 3));
  details[1].aim(camera, 1000, new THREE.Vector3(0, 1.4, 0));
  expect(drawn(far, camera)[0].index).toBe(geometry.index);
  setLevels(geometry, packed);
  expect(drawn(near, camera)).toEqual([{ index: geometry.index, start: 0, count: geometry.index!.count }]);
  expect(drawn(far, camera)).toEqual([
    { index: expect.objectContaining({ array: packed.index }), start: 24, count: 12 },
  ]);
  // A runner that leaves must not take the skin away from the others.
  details[1].dispose();
  expect(geometry.getAttribute("levels")).toBeUndefined();
});
