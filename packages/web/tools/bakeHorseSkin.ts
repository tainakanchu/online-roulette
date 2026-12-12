// Run "pnpm exec tsx packages/web/tools/bakeHorseSkin.ts" from the repository root
// after changing the horse anatomy. Geometry for each LOD uses the same joint indices.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bakeHorseSkin } from "../src/components/horse-race/scene/thoroughbredSkin";
import { HorseRig, type HorseMotion } from "../src/components/horse-race/scene/horseRig";

const views: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = [];
const accessors: Record<string, unknown>[] = [];
const buffers: Buffer[] = [];
let offset = 0;
function accessor(data: Uint8Array | Uint16Array | Float32Array, size: number, type: string, target?: number, extras = {}) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const bufferView = views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target }) - 1;
  const padding = (4 - bytes.length % 4) % 4;
  buffers.push(bytes, Buffer.alloc(padding));
  offset += bytes.length + padding;
  const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5121;
  return accessors.push({ bufferView, componentType, count: data.length / size, type, ...extras }) - 1;
}
const names = ["Thoroughbred", "ThoroughbredLOD"];
const meshes = [58, 36].map((resolution, i) => {
  const g = bakeHorseSkin(resolution);
  g.computeBoundingBox();
  const position = g.getAttribute("position").array as Float32Array;
  const normal = g.getAttribute("normal").array as Float32Array;
  const joints = Uint8Array.from(g.getAttribute("skinIndex").array);
  const weights = Uint8Array.from(g.getAttribute("skinWeight").array, n => Math.round(n * 255));
  for (let j = 0; j < weights.length; j += 4) {
    let max = j;
    for (let k = j + 1; k < j + 4; k++) if (weights[k] > weights[max]) max = k;
    weights[max] += 255 - (weights[j] + weights[j+1] + weights[j+2] + weights[j+3]);
  }
  const attributes = {
    POSITION: accessor(position, 3, "VEC3", 34962, { min: g.boundingBox!.min.toArray(), max: g.boundingBox!.max.toArray() }),
    NORMAL: accessor(normal, 3, "VEC3", 34962),
    JOINTS_0: accessor(joints, 4, "VEC4", 34962),
    WEIGHTS_0: accessor(weights, 4, "VEC4", 34962, { normalized: true }),
  };
  const indices = accessor(Uint16Array.from(g.index!.array), 1, "SCALAR", 34963);
  return { name: names[i], primitives: [{ attributes, indices }] };
});
const rig = new HorseRig();
rig.body.updateMatrixWorld(true);
const { bones } = rig;
const jointIds = bones.map((_, i) => meshes.length + i);
const boneNodes = bones.map(bone => ({
  name: bone.name,
  translation: bone.position.toArray(),
  rotation: bone.quaternion.toArray(),
  children: bone.children.length ? bone.children.map(child => meshes.length + bones.indexOf(child as typeof bone)) : undefined,
}));
const matrices = bones.flatMap(bone => bone.matrixWorld.clone().invert().toArray());
const inverseBindMatrices = accessor(new Float32Array(matrices), 16, "MAT4");
const frames = Array.from({ length: 49 }, (_, i) => i / 48);
const input = accessor(Float32Array.from(frames), 1, "SCALAR", undefined, { min: [0], max: [1] });

function bakeClip(name: HorseMotion) {
  const samples = bones.map(() => ({ translation: [] as number[], rotation: [] as number[] }));
  for (const phase of frames) {
    rig.pose(name, phase);
    bones.forEach((bone, i) => {
      samples[i].translation.push(...bone.position.toArray());
      samples[i].rotation.push(...bone.quaternion.toArray());
    });
  }
  const samplers = [];
  const channels = [];
  for (const [i, sample] of samples.entries()) {
    for (const path of ["translation", "rotation"] as const) {
      const size = path === "translation" ? 3 : 4;
      const values = sample[path];
      // Include constant tracks: switching clips must also restore joints that
      // moved in the launch pose or the preceding gait.
      const output = accessor(Float32Array.from(values), size, path === "translation" ? "VEC3" : "VEC4");
      channels.push({ sampler: samplers.length, target: { node: jointIds[i], path } });
      samplers.push({ input, output, interpolation: "LINEAR" });
    }
  }
  return { name, samplers, channels };
}
const animations = (["idle", "walk", "gallop"] as const).map(bakeClip);
const bin = Buffer.concat(buffers);
const gltf = { asset: { version: "2.0", generator: "bakeHorseSkin.ts" }, buffers: [{ byteLength: bin.length }], bufferViews: views,
  accessors, meshes, animations, skins: [{ inverseBindMatrices, joints: jointIds, skeleton: jointIds[0] }],
  nodes: [...names.map((name, mesh) => ({ name, mesh, skin: 0 })), ...boneNodes],
  scenes: [{ nodes: [0, 1, jointIds[0]] }], scene: 0 };
const json = Buffer.from(JSON.stringify(gltf));
const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
json.copy(padded);
const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
header.write("glTF"); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + padded.length + bin.length, 8);
header.writeUInt32LE(padded.length, 12); header.write("JSON",16);
binHeader.writeUInt32LE(bin.length); binHeader.write("BIN\0",4);
writeFileSync(fileURLToPath(new URL("../public/models/thoroughbred.glb", import.meta.url)), Buffer.concat([header,padded,binHeader,bin]));
