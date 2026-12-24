import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { PackedSkin } from "../horseSkinSculpt";
import { bakeHorseSkin, LIMBS } from "../thoroughbredSkin";

vi.mock("../models", () => ({ loadModel: vi.fn() }));

// The committed model is baked by the same function at higher resolutions
// (tools/bakeHorseSkin.ts), which packs its joints and weights into bytes.
const baked = [32, 24].map(resolution => {
  const geometry = bakeHorseSkin(resolution);
  const bytes = (key: string, scale: number) =>
    new THREE.BufferAttribute(
      Uint8Array.from(geometry.getAttribute(key).array, value => Math.round(value * scale)),
      4,
      scale > 1
    );
  geometry.setAttribute("skinIndex", bytes("skinIndex", 1)).setAttribute("skinWeight", bytes("skinWeight", 255));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
});
/** The sculpt edits the loaded mesh in place, so each thread loads its own. */
function authoredModel() {
  const scene = new THREE.Group();
  ["Thoroughbred", "ThoroughbredLOD"].forEach((name, i) => {
    const mesh = new THREE.Mesh(baked[i].clone());
    mesh.name = name;
    scene.add(mesh);
  });
  return { scene } as GLTF;
}

// The skins are kept for the life of the page. Give every test a page of its own.
async function openPage() {
  vi.resetModules();
  const { loadModel } = await import("../models");
  const load = vi.mocked(loadModel).mockImplementation(async () => authoredModel());
  return { load, sculpt: await import("../horseSkinSculpt"), skins: await import("../thoroughbredSkin") };
}

/** Runs the real worker file on this thread and hands its buffers over like a browser. */
class InlineWorker {
  onmessage?: (event: { data: PackedSkin[] }) => void;
  onerror?: () => void;
  static readonly terminate = vi.fn();
  readonly terminate = InlineWorker.terminate;
  constructor() {
    vi.stubGlobal("self", {
      postMessage: (skins: PackedSkin[], options: { transfer: Transferable[] }) =>
        this.onmessage?.({ data: structuredClone(skins, options) }),
    });
    void import("../horseSkin.worker");
  }
}

function fit({ fitSkin }: typeof import("../thoroughbredSkin")) {
  const legs = LIMBS.map(({ front }) => {
    const [shoulder, upper, lower, foot] = Array.from({ length: 4 }, () => new THREE.Group());
    return { shoulder, upper, lower, foot, shoe: new THREE.Bone(), load: 0, front };
  });
  return fitSkin(new THREE.Group(), new THREE.Group(), legs, new THREE.MeshBasicMaterial());
}

const sameBytes = (a: ArrayBufferView, b: ArrayBufferView) => {
  const [x, y] = [a, b].map(({ buffer, byteOffset, byteLength }) => new Uint8Array(buffer, byteOffset, byteLength));
  return x.length === y.length && x.every((value, i) => value === y[i]);
};

/** Everything the renderer reads from a geometry, in a stable order. */
function contents(geometry: THREE.BufferGeometry) {
  const { index, morphTargetsRelative, groups, boundingBox, boundingSphere } = geometry;
  const attributes: [string, THREE.BufferAttribute][] = [["index", index!]];
  for (const [key, attribute] of Object.entries(geometry.attributes))
    attributes.push([key, attribute as THREE.BufferAttribute]);
  for (const [key, targets] of Object.entries(geometry.morphAttributes))
    for (const target of targets as THREE.BufferAttribute[]) attributes.push([`morph ${key}`, target]);
  return {
    arrays: attributes.map(([, { array }]) => array),
    layout: attributes.map(([key, { name, itemSize, normalized, version, array }]) => {
      return { key, name, itemSize, normalized, version, type: array.constructor.name };
    }),
    rest: { morphTargetsRelative, groups, boundingBox, boundingSphere },
  };
}
function expectSameGeometry(actual: THREE.BufferGeometry, expected: THREE.BufferGeometry) {
  const [a, b] = [actual, expected].map(contents);
  expect(a.layout).toEqual(b.layout);
  expect(a.rest).toEqual(b.rest);
  expect(a.arrays.map((array, i) => sameBytes(array, b.arrays[i]))).toEqual(b.arrays.map(() => true));
  const [targets, wanted] = [actual, expected].map(geometry => new THREE.Mesh(geometry).morphTargetDictionary);
  expect(targets).toEqual(wanted);
}

beforeEach(() => {
  InlineWorker.terminate.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("returns the same skins, poll maps and rein widths from the worker", async () => {
  vi.stubGlobal("Worker", InlineWorker);
  const { load, sculpt, skins } = await openPage();
  await skins.loadHorseSkin();
  expect(InlineWorker.terminate).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  const { pollProfile } = await import("../pollProfile");
  const { reinProfile } = await import("../neckSurface");

  const horse = fit(skins);
  for (const [i, expected] of (await sculpt.sculptAuthoredSkins()).entries()) {
    // Close-up first, then far enough away for the distant skin.
    horse.setProjectedHeight(i ? 1 : 1000);
    const actual = horse.skin.geometry;
    expectSameGeometry(actual, expected);
    // Both profiles came along. Neither samples the new geometry again.
    const read = vi.spyOn(actual, "getAttribute");
    const [poll, wantedPoll] = [actual, expected].map(geometry => pollProfile(geometry).image.data as Uint8Array);
    expect(sameBytes(poll, wantedPoll)).toBe(true);
    const [rein, wantedRein] = [actual, expected].map(geometry => reinProfile(geometry));
    for (let along = 0.2; along < 0.86; along += 0.03)
      for (let height = -0.2; height < 0.2; height += 0.03)
        expect(rein.sample(along, height, 0.4, -0.7)).toBe(wantedRein.sample(along, height, 0.4, -0.7));
    expect(rein.sample(0.6, 0, 0, 0)).toBeGreaterThan(0.05);
    expect(read).not.toHaveBeenCalled();
  }
});

it("sends its numbers to the page in typed arrays only", async () => {
  const { sculpt } = await openPage();
  // PackedSkin tells what a plain array would do to the page.
  const plain = (value: unknown): unknown[] => {
    if (typeof value !== "object" || value === null || ArrayBuffer.isView(value)) return [];
    if (Array.isArray(value) && value.some(item => typeof item === "number")) return [value];
    return Object.values(value).flatMap(plain);
  };
  const [high, low] = await sculpt.sculptAuthoredSkins();
  expect(plain([sculpt.packSkin(high), sculpt.packSkin(low)])).toEqual([]);
});

it("lets go of the renderer of a closed scene, but keeps what the next one would have to sample", async () => {
  vi.stubGlobal("Worker", InlineWorker);
  const { skins } = await openPage();
  // The scene can be closed before the skins have arrived.
  skins.releaseHorseSkin();
  await skins.loadHorseSkin();
  const { pollProfile } = await import("../pollProfile");
  const horse = fit(skins);
  const shared = [1000, 1].map(height => {
    horse.setProjectedHeight(height);
    const { geometry } = horse.skin;
    // three.js adds a listener like this one to all that it draws.
    const freed = vi.fn();
    geometry.addEventListener("dispose", freed);
    const poll = pollProfile(geometry);
    poll.addEventListener("dispose", freed);
    return { geometry, poll, freed };
  });
  skins.releaseHorseSkin();
  for (const { geometry, poll, freed } of shared) {
    expect(freed).toHaveBeenCalledTimes(2);
    expect(pollProfile(geometry)).toBe(poll);
  }
});

it.each<[string, unknown, string]>([
  ["there is no worker", undefined, "not a constructor"],
  ["the worker fails", InlineWorker, "Interleaved horse skin"],
])("sculpts on this thread if %s, and says why", async (_, Worker, reason) => {
  vi.stubGlobal("Worker", Worker);
  const { load, sculpt, skins } = await openPage();
  if (Worker) load.mockRejectedValueOnce(new TypeError(reason));
  await skins.loadHorseSkin();
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    expect.objectContaining({ message: expect.stringContaining(reason) })
  );
  const [high] = await sculpt.sculptAuthoredSkins();
  expectSameGeometry(fit(skins).skin.geometry, high);
});

it.each<[string, object | undefined, string]>([
  ["cannot load its script", {}, "did not start"],
  ["never answers", undefined, "no answer"],
])("gives up a worker that %s, and tries again with the next visit", async (_, failure, reason) => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "Worker",
    class {
      onerror?: (event: object) => void;
      terminate() {}
      constructor() {
        if (failure) queueMicrotask(() => this.onerror?.(failure));
      }
    }
  );
  vi.resetModules();
  const { sculptHorseSkin } = await import("../horseSkinStore");
  const skins = sculptHorseSkin();
  const rejected = expect(skins).rejects.toThrow(reason);
  await vi.advanceTimersByTimeAsync(30_000);
  await rejected;
  expect(vi.getTimerCount()).toBe(0);
  expect(sculptHorseSkin()).not.toBe(skins);
});

it("keeps the procedural skin while the model is unavailable, and tries again for the next horse", async () => {
  vi.stubGlobal("Worker", undefined);
  const { load, skins } = await openPage();
  load.mockRejectedValueOnce(new Error("offline"));
  await skins.loadHorseSkin();
  const horse = fit(skins);
  const { geometry } = horse.skin;
  horse.setProjectedHeight(1000);
  expect(horse.skin.geometry).toBe(geometry);
  // Fitting the horse asked for the model once more. It changes over when it arrives.
  await skins.loadHorseSkin();
  horse.setProjectedHeight(1000);
  expect(horse.skin.geometry).not.toBe(geometry);
  expect(load).toHaveBeenCalledTimes(2);
  expect(fit(skins).skin.geometry).toBe(horse.skin.geometry);
});
