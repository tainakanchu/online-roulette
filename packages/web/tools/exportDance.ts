// ブラウザで使う骨格とカメラを描画なしでサンプリングし、3人分を同じ空間に書き出す。
import { readFileSync, writeFileSync } from "node:fs";
import * as THREE from "three";
import { sampleActors } from "./newsSampleActors";
import { newsCast } from "../src/components/horse-race/scene/newsCast";
import {
  frameCamera,
  placeDancers,
  sampleFrame,
  type Choreography,
} from "../src/components/horse-race/scene/newsDance";

const [target, mode, ...extra] = process.argv.slice(2);
const studio = mode === "--studio";
const invalid = !target || target.startsWith("-") || (mode !== undefined && !studio) || extra.length > 0;
if (invalid) throw new Error("使い方　exportDance.ts 出力先.json [--studio]");
const data: Choreography = JSON.parse(
  readFileSync(new URL("../public/models/news/dance.json", import.meta.url), "utf8")
);
const { actors, dispose } = await sampleActors();
const skeletons = actors.map(a => (a.group.getObjectByName("Skin") as THREE.SkinnedMesh).skeleton.bones);
const cast = skeletons.map((bones, i) => ({
  id: data.name[i],
  name: newsCast[data.name[i] as keyof typeof newsCast].name,
  bones: bones.map(b => b.name),
  parents: bones.map(b => bones.indexOf(b.parent as THREE.Bone)),
}));
const dimensions = studio ? [1920, 1080] : data.imageSize;
const camera = new THREE.PerspectiveCamera(30, dimensions[0] / dimensions[1], 0.05, 60);
const p = new THREE.Vector3(),
  q = new THREE.Quaternion(),
  s = new THREE.Vector3();
function transform(node: THREE.Object3D) {
  node.matrixWorld.decompose(p, q, s);
  const values = [...p.toArray(), ...q.toArray()];
  if (!values.every(Number.isFinite)) throw new Error("Invalid transform " + node.name);
  return values.map(n => Math.round(n * 1e6) / 1e6);
}
function cameraState(optical: number[], wide: boolean) {
  const focus = frameCamera(camera, optical, wide);
  camera.updateMatrixWorld();
  return { transform: transform(camera), verticalFov: camera.fov, focus };
}
const frames = data.tracks.map((_, frame) => {
  const sample = sampleFrame(data, frame);
  // 横長の放送では元映像の外にいる間も入場の動きが見える。
  placeDancers(actors, sample.actors, 1 / data.fps, studio ? frame : undefined);
  const people = actors.map((actor, i) => {
    actor.group.updateMatrixWorld(true);
    return { visible: actor.group.visible, pose: skeletons[i].map(transform) };
  });
  return { frame, camera: cameraState(sample.camera, false), people };
});
const doc = {
  fps: data.fps,
  dimensions,
  ...(studio ? { wideCamera: cameraState(sampleFrame(data, 0).camera, true) } : {}),
  space: "world, metres, right-handed, Y up, camera looks along local -Z",
  transform: ["x", "y", "z", "qx", "qy", "qz", "qw"],
  cast,
  frames,
};
writeFileSync(target, JSON.stringify(doc) + "\n");
console.log(JSON.stringify({ target, frames: frames.length, joints: cast.map(c => c.bones.length) }));
dispose();
