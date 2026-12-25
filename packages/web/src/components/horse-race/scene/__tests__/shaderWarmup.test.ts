import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import { Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { ShaderWarmup } from "../shaderWarmup";
import { createInstanceRecorder } from "./instanceRecorder";

beforeEach(() => vi.stubGlobal("navigator", { hardwareConcurrency: 4 }));
afterEach(() => vi.unstubAllGlobals());

interface Asked {
  object: THREE.Object3D;
  material: THREE.Material;
  target: THREE.WebGLRenderTarget | null;
  side: THREE.Side;
  map: THREE.Texture | null;
  lit: boolean;
}

/** Links one program per material, when the test says so. Everything else is as in three.js. */
function studio() {
  const programs: { isReady: () => boolean; getUniforms: () => void }[] = [];
  const asked: Asked[] = [];
  const properties = new Map<object, { uniforms?: Record<string, THREE.IUniform>; __version?: number }>();
  let target: THREE.WebGLRenderTarget | null = null;
  let linked = 0;
  let behindFence = false;
  let tellsWhenReady = false;
  const gl = {
    TIMEOUT_EXPIRED: 1,
    CONDITION_SATISFIED: 2,
    fenceSync: vi.fn(() => ({})),
    deleteSync: vi.fn(),
    flush() {},
    clientWaitSync: () => (behindFence ? 1 : 2),
  };
  const lookedUp: number[] = [];
  const renderer = {
    info: { programs },
    extensions: { has: () => tellsWhenReady },
    getContext: () => gl,
    getRenderTarget: () => target,
    setRenderTarget: (next: typeof target) => (target = next),
    initTexture: vi.fn((texture: THREE.Texture) => (get(texture).__version = texture.version)),
    properties: { has: (key: object) => properties.has(key), get },
    compile(root: THREE.Object3D, _camera: THREE.Camera, scene?: THREE.Scene) {
      const materials = new Set<THREE.Material>();
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        const material = object.material as THREE.MeshStandardMaterial;
        asked.push({
          object,
          material,
          target,
          side: material.side,
          map: material.map ?? null,
          lit: scene !== undefined,
        });
        materials.add(material);
        if (properties.get(material)?.uniforms) return;
        get(material).uniforms = (material as unknown as THREE.ShaderMaterial).uniforms ?? {};
        const id = programs.length;
        programs.push({ isReady: () => id < linked, getUniforms: () => void lookedUp.push(id) });
      });
      return materials;
    },
  };
  function get(key: object) {
    const entry = properties.get(key) ?? {};
    properties.set(key, entry);
    return entry;
  }
  const scene = new THREE.Scene();
  const image = new THREE.WebGLRenderTarget(1, 1);
  const warmup = new ShaderWarmup(
    renderer as unknown as THREE.WebGLRenderer,
    scene,
    new THREE.PerspectiveCamera(),
    image
  );
  const add = (material: THREE.Material = new THREE.MeshStandardMaterial()) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    scene.add(mesh);
    return mesh;
  };
  const link = (count = programs.length) => (linked = count);
  const fence = (isPending: boolean) => (behindFence = isPending);
  const parallel = () => (tellsWhenReady = true);
  return { warmup, scene, image, add, asked, programs, lookedUp, renderer, gl, properties, link, fence, parallel };
}

it("has every program ready that three.js uses at the first draw, shadows included", () => {
  const { renderer } = createInstanceRecorder([]);
  renderer.shadowMap.enabled = true;
  const image = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(),
    sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  scene.add(sun, new THREE.HemisphereLight());
  const leaves = { map: new THREE.Texture(), alphaTest: 0.5, side: THREE.DoubleSide };
  const meshes: THREE.Mesh[] = [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial(leaves)].flatMap(
    material => [new THREE.Mesh(undefined, material), new THREE.InstancedMesh(undefined, material, 2)]
  );
  // A horse is skinned, has morph targets and casts its shadow in a material of its own.
  const muscles = new THREE.PlaneGeometry();
  muscles.morphAttributes.position = [muscles.attributes.position];
  const horse = new THREE.SkinnedMesh(muscles, new THREE.MeshPhysicalMaterial({ sheen: 1 }));
  horse.bind(new THREE.Skeleton([new THREE.Bone()]));
  horse.boundingSphere = new THREE.Sphere();
  horse.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  for (const mesh of [...meshes, horse]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  const programs = () => renderer.info.programs!.map(({ cacheKey }) => cacheKey);
  new ShaderWarmup(renderer, scene, camera, image).ask(scene);
  const asked = programs();
  expect(asked.length).toBeGreaterThan(8);
  renderer.setRenderTarget(image);
  renderer.render(scene, camera);
  expect(programs()).toEqual(asked);
});

it("asks for the picture alone, with its target bound, and passes for the screen in its own colours", () => {
  const { warmup, image, add, asked, renderer } = studio();
  const shown = add(),
    hidden = add();
  hidden.visible = false;
  shown.add(hidden);
  // Private in the real passes. The warm-up looks for them all the same.
  class Grade extends Pass {
    material = new THREE.ShaderMaterial();
    blurs = [new THREE.ShaderMaterial(), new THREE.ShaderMaterial()];
  }
  const passes = [new Grade(), new Grade(), new Grade()];
  passes[2].enabled = false;
  renderer.setRenderTarget(null);
  for (const _ of warmup.askForPicture(passes));
  expect(asked.filter(({ lit }) => lit).map(({ material, target }) => [material, target])).toEqual([
    [shown.material, image],
  ]);
  const quads = asked.filter(({ lit }) => !lit).map(({ target }) => target);
  expect(quads).toEqual([image, image, image, null, null, null]);
  expect(renderer.getRenderTarget()).toBeNull();
});

it("asks for the shadow in the material and on the side that three.js will use", () => {
  const { warmup, add, asked } = studio();
  const map = new THREE.Texture();
  const leaves = add(new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide }));
  const wall = add();
  const coat = add();
  coat.customDepthMaterial = new THREE.MeshDepthMaterial();
  for (const mesh of [leaves, wall, coat]) mesh.castShadow = true;
  add();
  warmup.ask(leaves.parent!);
  const shadows = asked.filter(({ material }) => material instanceof THREE.MeshDepthMaterial);
  expect(shadows.map(({ side, map }) => [side, map])).toEqual([
    [THREE.DoubleSide, map],
    [THREE.BackSide, null],
    [THREE.BackSide, null],
  ]);
  expect(shadows[2].material).toBe(coat.customDepthMaterial);
  // The objects themselves keep their material and their place.
  expect(leaves.material.type).toBe("MeshStandardMaterial");
  expect(leaves.parent).toBe(wall.parent);
});

it("does ahead what the first draw would do all at once, and gives way in between", () => {
  const { warmup, add, link, lookedUp, renderer } = studio();
  const maps = Array.from({ length: 4 }, () => Object.assign(new THREE.Texture(), { version: 1 }));
  for (const map of maps) add(new THREE.MeshStandardMaterial({ map }));
  for (const _ of warmup.askForPicture([]));
  link();
  let time = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (time += 6));
  let pauses = 0;
  for (const _ of warmup.prepareDraw()) pauses++;
  clock.mockRestore();
  expect(new Set(lookedUp)).toEqual(new Set([0, 1, 2, 3]));
  expect(renderer.initTexture.mock.calls.map(([texture]) => texture)).toEqual(maps);
  expect(pauses).toBeGreaterThan(0);
  expect(warmup.isIdle).toBe(true);
  // A second picture only needs what is new.
  for (const _ of warmup.prepareDraw());
  expect(lookedUp).toHaveLength(4);
});

it("keeps only a few programs in the works beside a running picture", () => {
  const { warmup, scene, add, programs, link, lookedUp } = studio();
  for (let i = 0; i < 5; i++) add();
  warmup.add(scene);
  expect(warmup.isIdle).toBe(false);
  // Two of the four cores are left to the page and the GPU process.
  expect([warmup.step(), warmup.step(), warmup.step(), warmup.step()]).toEqual([true, true, false, false]);
  expect(programs).toHaveLength(2);
  // The driver gets the next one before anybody looks at what it has finished.
  link(1);
  expect(warmup.step()).toBe(true);
  expect([programs.length, lookedUp.length]).toEqual([3, 0]);
  expect(warmup.step()).toBe(true);
  expect(lookedUp).toEqual([0]);
  for (let i = 0; i < 9; i++) {
    link();
    warmup.step();
  }
  expect(lookedUp).toEqual([0, 1, 2, 3, 4]);
  expect(warmup.isIdle).toBe(true);
  expect(warmup.step()).toBe(false);
});

it("waits behind a fence where the driver does not tell whether a program is ready", () => {
  const { warmup, scene, add, link, fence, lookedUp, programs } = studio();
  link(Infinity);
  add();
  add();
  warmup.add(scene);
  fence(true);
  warmup.step();
  expect(warmup.isLinked).toBe(false);
  expect(warmup.step()).toBe(false);
  expect([programs.length, lookedUp.length]).toEqual([1, 0]);
  expect(warmup.isInTheWay).toBe(true);
  fence(false);
  expect(warmup.isLinked).toBe(true);
  warmup.step();
  expect([programs.length, lookedUp.length]).toEqual([2, 0]);
  while (warmup.step());
  expect(new Set(lookedUp)).toEqual(new Set([0, 1]));
  expect(warmup.isInTheWay).toBe(false);
});

it("needs no fence where the driver tells, and so waits for no more than it has to", () => {
  const { warmup, scene, add, link, fence, parallel, programs, gl } = studio();
  parallel();
  for (let i = 0; i < 4; i++) add();
  warmup.add(scene);
  // A fence would only pass when all of them are done.
  fence(true);
  while (warmup.step());
  expect(programs).toHaveLength(2);
  expect(warmup.isInTheWay).toBe(false);
  link(1);
  warmup.step();
  expect(programs).toHaveLength(3);
  expect(gl.fenceSync).not.toHaveBeenCalled();
});

it("hands over one texture at a time once the shaders are done, and none twice", () => {
  const { warmup, scene, add, link, renderer } = studio();
  link(Infinity);
  const texture = (version: number) => Object.assign(new THREE.Texture(), { version });
  const shared = texture(1),
    detail = texture(2),
    late = texture(0);
  add(new THREE.MeshStandardMaterial({ map: shared }));
  add(new THREE.MeshStandardMaterial({ map: shared, normalMap: late }));
  add(new THREE.ShaderMaterial({ uniforms: { layers: { value: [detail, shared] }, amount: { value: 1 } } }));
  warmup.add(scene);
  const sent = () => renderer.initTexture.mock.calls.map(([t]) => t);
  const pace: number[] = [];
  while (!warmup.isIdle) {
    warmup.step();
    pace.push(sent().length);
  }
  // The photograph that has not arrived is left to the first draw.
  expect(sent()).toEqual([shared, detail]);
  expect(Math.max(...pace.map((count, i) => count - (pace[i - 1] ?? 0)))).toBe(1);
});

it("forgets what was replaced while it waited", () => {
  const { warmup, scene, add, asked, link, renderer, properties } = studio();
  link(Infinity);
  const gone = add(),
    sold = add(new THREE.MeshStandardMaterial({ map: Object.assign(new THREE.Texture(), { version: 1 }) }));
  warmup.add(scene);
  gone.removeFromParent();
  warmup.finish();
  expect(asked.map(({ material }) => material)).toEqual([sold.material]);
  // three.js drops what it knows about a material when that is disposed.
  properties.delete(sold.material);
  while (!warmup.isIdle) warmup.step();
  expect(renderer.initTexture).not.toHaveBeenCalled();
});

it("asks for everything at once in a hurry, and for nothing after it was disposed", () => {
  const { warmup, scene, add, programs, gl } = studio();
  for (let i = 0; i < 7; i++) add();
  warmup.add(scene);
  warmup.finish();
  expect(programs).toHaveLength(7);
  add();
  warmup.add(scene);
  warmup.dispose();
  warmup.finish();
  while (warmup.step());
  expect(programs).toHaveLength(7);
  expect(gl.deleteSync).toHaveBeenCalled();
});
