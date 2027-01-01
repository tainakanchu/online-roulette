import { readFileSync } from "node:fs";
import { MeshStandardMaterial, type SkinnedMesh, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expect, it } from "vitest";
import { expandNormals } from "../models";
import { sampleAction } from "../newsActions";
import { NewsAnchor } from "../newsAnchors";
import { NewsCrew } from "../newsCrew";
import { sampleFrame, type Choreography } from "../newsDance";
import type { TissueState } from "../newsTissue";

const dance: Choreography = JSON.parse(
  readFileSync(new URL("../../../../../public/models/news/dance.json", import.meta.url), "utf8")
);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function read(name: string) {
  const data = readFileSync(new URL(`../../../../assets/models/news-${name}.glb`, import.meta.url));
  return expandNormals(await loader.parseAsync(Uint8Array.from(data).buffer, ""));
}
const assets = new Map<string, ReturnType<typeof read>>();
function asset(name: string) {
  const loaded = assets.get(name) ?? read(name);
  assets.set(name, loaded);
  return loaded;
}

const cast = ["main", "sub", "AD"] as const;
async function model(role: (typeof cast)[number]) {
  const [human, wardrobe, equipment] = await Promise.all([
    asset(role === "AD" ? "ad" : "anchors"),
    asset("wardrobe"),
    asset("equipment"),
  ]);
  const files = { human, wardrobe, equipment };
  const material = () => new MeshStandardMaterial();
  const actor = role === "AD" ? new NewsCrew(files, material) : new NewsAnchor(files, role, material);
  const layer = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const clothes = actor.group.getObjectByName(
    role === "AD" ? "StaffShirt" : role === "sub" ? "StudioBlouse" : "Shirt"
  ) as SkinnedMesh;
  const state: TissueState = layer.userData.tissue;
  return { actor, state, layer, clothes };
}

function maximum(source: ArrayLike<number>, target: ArrayLike<number>, includes?: (i: number) => boolean) {
  let peak = 0;
  for (let i = 0; i < target.length; i += 3) {
    const excluded = includes && !includes(i);
    if (excluded) continue;
    const x = target[i] - source[i],
      y = target[i + 1] - source[i + 1],
      z = target[i + 2] - source[i + 2];
    peak = Math.max(peak, x * x + y * y + z * z);
  }
  return Math.sqrt(peak) * 1000;
}

// 胴の座標で、肩の関節から外向きに測った帯の上端と厚みを比較する。
function shoulderBand(layer: SkinnedMesh, from: number, to: number) {
  layer.updateMatrixWorld(true);
  const chest = layer.skeleton.getBoneByName("Torso")!;
  const root = layer.skeleton.getBoneByName("ShoulderL")!.getWorldPosition(new Vector3());
  chest.worldToLocal(root);
  const matrix = chest.matrixWorld.clone().invert().multiply(layer.matrixWorld);
  const p = new Vector3();
  let top = -Infinity,
    bottom = Infinity;
  for (let i = 0; i < layer.geometry.attributes.position.count; i++) {
    layer.getVertexPosition(i, p).applyMatrix4(matrix).sub(root);
    const inside = p.x >= from && p.x < to;
    if (inside) {
      top = Math.max(top, p.y);
      bottom = Math.min(bottom, p.y);
    }
  }
  return { top, thickness: top - bottom };
}

it.each(cast)("%sの筋収縮と重力による皮下変形は個別に切り替えられ、着衣に伝わる", { timeout: 20000 }, async role => {
  const { actor, state, layer, clothes } = await model(role);
  const pos = layer.geometry.attributes.position;
  const garment = clothes.geometry.attributes.position;
  const unloaded = pos.array.slice();
  const normal = layer.geometry.attributes.normal;
  const authored = normal.array.slice();
  const peak = { muscle: 0, fat: 0, combined: 0, cloth: 0 };
  const parts = new Map<string, number>();
  for (const action of ["stand", "tpose", "raise", "bow", "sit"] as const) {
    const pose = sampleAction(action, action === "sit" ? 2.8 : 1.3, role === "AD");
    state.muscle = state.fat = false;
    actor.update(0, pose);
    // 着座した腿には筋収縮と揺れを止めても椅子の反力が残る。
    // 同じ姿勢・荷重のまま両方を切った形からの差を測る。
    const supported = role === "sub" && pose.stand <= 0;
    const rest = supported ? pos.array.slice() : unloaded;
    const normals = supported ? normal.array.slice() : authored;
    if (supported) {
      expect(maximum(rest, unloaded)).toBeGreaterThan(1);
      const hip = layer.skeleton.getBoneByName("Pelvis")!.position.y;
      const aboveSeat = (i: number) => unloaded[i + 1] >= hip;
      expect(maximum(rest, unloaded, aboveSeat)).toBe(0);
      expect(maximum(normals, authored, aboveSeat)).toBe(0);
    } else {
      expect(maximum(pos.array, rest)).toBe(0);
      expect(maximum(normal.array, normals)).toBe(0);
    }
    const baseline = garment.array.slice();
    const horizontalArm = action === "tpose" && role === "sub";
    const restingArm = horizontalArm ? shoulderBand(layer, 0.04, 0.075).thickness : 0;
    state.muscle = true;
    actor.update(0, pose);
    const contracted = pos.array.slice();
    expect(maximum(contracted, rest)).toBeCloseTo(state.muscleMM, 3);
    expect(state.fatMM).toBe(0);
    const standing = action === "stand";
    if (standing) {
      const neckSide = shoulderBand(layer, -0.055, -0.035);
      const outside = shoulderBand(layer, -0.025, 0.005);
      expect(neckSide.top - outside.top).toBeGreaterThan(0.003);
    }
    if (horizontalArm) expect(shoulderBand(layer, 0.04, 0.075).thickness - restingArm).toBeGreaterThan(0.002);
    for (const [region, value] of Object.entries(state.regions))
      parts.set(region, Math.max(parts.get(region) ?? 0, value.muscleMM));
    peak.muscle = Math.max(peak.muscle, state.muscleMM);
    state.muscle = false;
    state.fat = true;
    actor.update(0, pose);
    expect(maximum(pos.array, rest)).toBeCloseTo(state.fatMM, 3);
    expect(state.muscleMM).toBe(0);
    peak.fat = Math.max(peak.fat, state.fatMM);
    state.muscle = true;
    actor.update(0, pose);
    expect(maximum(pos.array, rest)).toBeCloseTo(state.totalMM, 3);
    expect(maximum(pos.array, contracted)).toBeCloseTo(state.fatMM, 3);
    peak.combined = Math.max(peak.combined, state.totalMM);
    peak.cloth = Math.max(peak.cloth, maximum(baseline, garment.array));
    state.muscle = state.fat = false;
    actor.update(0, pose);
    expect(maximum(pos.array, rest)).toBe(0);
    expect(maximum(normal.array, normals)).toBe(0);
  }
  expect(peak.muscle).toBeGreaterThan(0.2);
  expect(peak.fat).toBeGreaterThan(0.5);
  expect(peak.combined).toBeLessThan(7);
  expect(Math.min(...parts.values())).toBeGreaterThan(0.02);
  expect(peak.cloth).toBeGreaterThan(0.001);
  actor.dispose();
});

it("同じ動きの皮下組織は毎秒30コマと60コマで近い位置に収束する", { timeout: 20000 }, async () => {
  const run = async (hz: number) => {
    const { actor, state, layer } = await model("main");
    const pose = sampleAction("stand", 0);
    state.muscle = false;
    actor.update(0, pose);
    for (let frame = 1; frame <= hz / 2; frame++) {
      actor.update(1 / hz, { ...pose, shift: 0.02 * (1 - Math.cos((frame * 12) / hz)) });
    }
    const result = layer.geometry.attributes.position.array.slice();
    actor.dispose();
    return result;
  };
  const delta = maximum(await run(30), await run(60));
  expect(delta).toBeLessThan(0.25);
});

it.each(cast)(
  "%sの皮下組織は動作後に減衰し、長い中断や時間の巻き戻しで初期化される",
  { timeout: 20000 },
  async role => {
    const { actor, state, layer } = await model(role);
    const { position, normal } = layer.geometry.attributes;
    const pose = sampleAction("stand", 1, role === "AD");
    state.muscle = false;
    actor.update(0, pose);
    const steady = position.array.slice();
    const shifted = { ...pose, shift: 0.021 };
    actor.update(1 / 30, shifted);
    const lag = maximum(position.array, steady);
    for (let i = 0; i < 16; i++) actor.update(1 / 30, shifted);
    const recovered = maximum(position.array, steady);
    expect(lag).toBeGreaterThan(0.25);
    expect(recovered).toBeLessThan(0.05);
    state.muscle = true;
    let dancePeak = 0;
    for (let frame = 410; frame < 430; frame++) {
      actor.update(1 / 30, sampleFrame(dance, frame).actors[cast.indexOf(role)]);
      dancePeak = Math.max(dancePeak, state.totalMM);
    }
    expect(dancePeak).toBeGreaterThan(1);
    expect(dancePeak).toBeLessThan(8);
    expect(normal.array.every(Number.isFinite)).toBe(true);
    actor.update(1.7, pose);
    const reset = position.array.slice();
    actor.update(0, pose);
    expect(maximum(position.array, reset)).toBe(0);
    actor.dispose();
  }
);
