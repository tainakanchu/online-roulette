import { expect, it } from "vitest";
import * as THREE from "three";
import { WebGLRenderList } from "three/src/renderers/webgl/WebGLRenderLists.js";
import { compareOpaque, drawAsGround, SKY_ORDER } from "../drawOrder";

const samples = 300;
/** Nothing rises above this row of the picture. */
const horizon = 270;
/** The depth the buffer is cleared to. The sky lies there and nothing else does. */
const far = 9;

let seed = 5;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

type Layer = {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  /** Three's distance of the whole object, for sorting. */
  z: number;
  /** One depth per sample, or Infinity beside the object. */
  depth: number[];
};

/** Which layer is left in each sample, and how many samples each of them had to shade. */
function paint(layers: Layer[], compare?: typeof compareOpaque) {
  const list = new WebGLRenderList({} as never);
  for (const { mesh, z } of layers) {
    const { id, geometry, material, renderOrder } = mesh;
    list.opaque.push({
      id,
      object: mesh,
      geometry,
      material,
      materialVariant: 0,
      groupOrder: 0,
      renderOrder,
      z,
      group: null,
    });
  }
  list.sort(compare as typeof compareOpaque, compareOpaque, false);
  const nearest = new Array<number>(samples).fill(far);
  const shown = new Array<number>(samples).fill(-1);
  const shaded = layers.map(() => 0);
  for (const { object, material } of list.opaque) {
    const layer = layers.findIndex(({ mesh }) => mesh === object);
    layers[layer].depth.forEach((depth, i) => {
      if (material.depthFunc === THREE.LessDepth ? depth >= nearest[i] : depth > nearest[i]) return;
      if (material.depthWrite) nearest[i] = depth;
      shown[i] = layer;
      shaded[layer]++;
    });
  }
  return { shown, shaded };
}

/** The same course twice: as Three would order it, and with the ground and the sky last. */
function course(props: number) {
  const depths = (low: number, high: number, cover: number) =>
    Array.from({ length: samples }, (_, i) =>
      i < horizon && random() < cover ? low + Math.floor(random() * (high - low + 1)) : Infinity
    );
  const geometry = new THREE.BufferGeometry();
  // In the order in which RaceScene makes them. The paint of the furlong poles comes even before the environment.
  const looks = ["pole", "sky", "verge", "turf", "dirt", "blades", "rail", "horse", "stand"] as const;
  const ground = ["pole", "verge", "turf", "dirt"];
  const parts = [
    ...(["sky", "verge", "verge", "verge", "turf", "turf", "turf", "dirt", "dirt", "pole", "blades"] as const),
    ...Array.from({ length: props }, (_, i) => looks[6 + (i % 3)]),
  ].map((look, i) => ({
    look,
    z: Math.floor(random() * 4),
    depth: i ? depths(3, i > 10 ? 8 : 6, i > 10 ? 0.3 : 0.6) : new Array<number>(samples).fill(far),
  }));
  return [false, true].map(last => {
    const materials = new Map(
      looks.map(look => [look, new THREE.MeshBasicMaterial({ depthWrite: look !== "sky" && look !== "blades" })])
    );
    return parts.map(({ look, z, depth }): Layer => {
      const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(geometry, materials.get(look));
      if (look === "blades") mesh.renderOrder = 1;
      if (last && look === "sky") mesh.renderOrder = SKY_ORDER;
      if (last && ground.includes(look)) drawAsGround(mesh);
      return { mesh, z, depth };
    });
  });
}

it("leaves the same surface in every sample, including those at exactly the same depth", () => {
  let ties = 0;
  for (let i = 0; i < 60; i++) {
    const [before, after] = course(7);
    const old = paint(before);
    expect(paint(after, compareOpaque).shown).toEqual(old.shown);
    // Without the reversed order the wrong one of two coplanar strips would remain.
    const plain = paint(after).shown;
    ties += old.shown.filter((layer, k) => layer !== plain[k]).length;
  }
  expect(ties).toBeGreaterThan(100);
});

it("shades the ground and the sky only where nothing stands in front of them", () => {
  const [before, after] = course(7);
  const scenery = ({ shaded }: ReturnType<typeof paint>) => shaded.slice(0, 9).reduce((sum, n) => sum + n);
  // One prop close to the lens covers the whole picture.
  const covered = (layers: Layer[]) =>
    layers.map((layer, i) => (i === 11 ? { ...layer, depth: new Array<number>(samples).fill(2) } : layer));
  expect(scenery(paint(covered(before)))).toBeGreaterThan(2 * samples);
  expect(scenery(paint(covered(after), compareOpaque))).toBe(0);
  // The sky alone used to run over every sample.
  const { shown, shaded } = paint(after, compareOpaque);
  expect(shaded[0]).toBeGreaterThanOrEqual(samples - horizon);
  expect(shaded[0]).toBeLessThan(samples / 4);
  expect(shown.filter(layer => layer === 0)).toHaveLength(shaded[0]);
});

it("keeps Three's own order for everything that is not part of the ground", () => {
  const [layers] = course(12);
  const old = paint(layers);
  expect(paint(layers, compareOpaque)).toEqual(old);
});
