import * as THREE from "three";
import { complete, type Schedule } from "./newsAssembly";
import type { CastAssets } from "./newsWardrobe";
import { fitMouth, followLips } from "./newsMouth";
import { followEyelids } from "./newsEyes";
import { lashes } from "./newsLashes";
import { takeNode, type ModelPart } from "./models";

export type Person = "AnchorM" | "AnchorF" | "AD";
export type PersonMaterial = (part: ModelPart) => THREE.Material;

export interface Articulation {
  lips?: number;
  tongue?: number;
  brows?: number;
  cheek?: number;
  reveal?: number;
  alert?: number;
  concern?: number;
  tighten?: number;
}

const expressions = [
  "Blink",
  "Speech",
  "Smile",
  "Round",
  "Wide",
  "Brow",
  "Focus",
  "Cheek",
  "Reveal",
  "Alert",
  "Concern",
  "Tighten",
  "Tongue",
  "Funnel",
] as const;
const { clamp, smoothstep } = THREE.MathUtils;

// 瞼が下りる時間より開ききる時間が長い。発話や注視の拍と独立に一度だけ閉じる。
export function blinkWeight(seconds: number) {
  return smoothstep(seconds, 0, 0.07) * (1 - smoothstep(seconds, 0.074, 0.224));
}
type FaceRig = Record<(typeof expressions)[number], number>;

/** GNM の表情は顔のほか、眼球・歯列・舌にも同じ時刻で適用する。 */
export class NewsHead extends THREE.Bone {
  private gaze?: THREE.Vector2;
  private readonly eyes = new THREE.Vector3();
  private readonly sightline = new THREE.Vector3();
  private blink = 0;
  private down = 0;
  private alert = 0;
  private squeeze = 0;
  private readonly expressions: { weights: number[]; targets: FaceRig }[] = [];

  constructor(
    files: CastAssets,
    person: Person,
    body: THREE.Vector3,
    material: PersonMaterial,
    schedule: Schedule = complete
  ) {
    super();
    schedule(this.build(files, person, body, material));
  }

  private *build(files: CastAssets, person: Person, body: THREE.Vector3, material: PersonMaterial) {
    this.name = `${person}_Head`;
    const parts = ["Head", "Hair", "Strands"];
    if (person === "AnchorF") parts.push("Jewelry");
    if (person === "AD") parts.push("Headset", "Microphone");
    for (const name of parts) {
      const worn = ["Jewelry", "Headset", "Microphone"].includes(name);
      const node = takeNode(worn ? files.equipment : files.human, `${person}_${name}`);
      if (!node) throw new Error(`Missing ${person}_${name}`);
      const face = name === "Head";
      if (face) this.position.copy(node.origin).sub(body);
      for (const part of node.parts) {
        const strands = name === "Strands";
        const geometry = strands ? strandGeometry(part.geometry) : part.geometry;
        const MeshType = part.materialName === "Face" ? THREE.SkinnedMesh : THREE.Mesh;
        const surface = material(part);
        const eye = part.materialName === "Cornea";
        if (eye) {
          this.gaze = surface.userData.gaze;
          this.locateEyes(geometry);
        }
        const mesh = new MeshType(geometry, surface);
        mesh.userData.layer = name === "Microphone" ? "mic" : worn ? "equipment" : face ? "body" : "hair";
        mesh.name = part.materialName;
        mesh.castShadow = !strands;
        mesh.receiveShadow = true;
        this.add(mesh);
        if (!face) continue;
        const weights = mesh.morphTargetInfluences;
        const targets = part.morphTargetDictionary;
        const missing = !targets || expressions.some(key => targets[key] === undefined);
        if (!weights || missing) throw new Error(`Missing GNM expressions on ${person} ${mesh.name}`);
        mesh.morphTargetDictionary = { ...targets };
        this.expressions.push({ weights, targets: targets as FaceRig });
        const skin = part.materialName === "Face";
        if (!skin) continue;
        fitMouth(geometry, person, targets);
        const margin = files.human.scene.getObjectByName(this.name)?.userData.eyelids;
        if (margin) {
          const lashGeometry = lashes(person, geometry, margin, targets.Blink);
          const lashSurface = material({
            geometry: lashGeometry,
            color: new THREE.Color("#372321"),
            materialName: "Lashes",
          });
          const fringe = new THREE.Mesh(lashGeometry, lashSurface);
          fringe.name = "Lashes";
          fringe.userData.layer = "body";
          fringe.morphTargetInfluences = weights;
          fringe.morphTargetDictionary = mesh.morphTargetDictionary;
          this.add(fringe);
        }
      }
      yield;
    }
    const face = this.getObjectByName("Face");
    const eyes = this.getObjectByName("Cornea");
    const rows = files.human.scene.getObjectByName(this.name)?.userData.eyelids;
    const profiled = rows && face instanceof THREE.Mesh && eyes instanceof THREE.Mesh;
    if (profiled) followEyelids(face, eyes, rows, person);
    const teeth = this.getObjectByName("Teeth");
    const inside = this.getObjectByName("MouthInner");
    const articulate = face instanceof THREE.Mesh && teeth instanceof THREE.Mesh && inside instanceof THREE.Mesh;
    if (articulate) followLips(face, teeth, inside);
  }

  /** UV1 は虹彩半径単位。左右の瞳の頂点数が違うので各眼の重心を等分する。 */
  private locateEyes(geometry: THREE.BufferGeometry) {
    const iris = geometry.getAttribute("uv1");
    const position = geometry.getAttribute("position");
    if (!iris) return;
    const point = new THREE.Vector3();
    const sum = [new THREE.Vector3(), new THREE.Vector3()];
    const counts = [0, 0];
    for (let i = 0; i < position.count; i++) {
      const radius = iris.getX(i) ** 2 + iris.getY(i) ** 2;
      if (radius > 0.64) continue;
      point.fromBufferAttribute(position, i);
      const side = point.x < 0 ? 0 : 1;
      sum[side].add(point);
      counts[side]++;
    }
    this.eyes.addVectors(sum[0].divideScalar(counts[0] || 1), sum[1].divideScalar(counts[1] || 1)).multiplyScalar(0.5);
  }

  /** 首が動いても、レンズまたはその横のプロンプタに視線を残す。 */
  lookToCamera(camera: THREE.Vector3, away: number, horizontal: number, vertical: number, headYaw: number) {
    const to = this.worldToLocal(this.sightline.copy(camera)).sub(this.eyes);
    const yaw = THREE.MathUtils.lerp(Math.atan2(to.x, to.z), -headYaw, away) + horizontal;
    const down = -(1 - away) * Math.atan2(to.y, Math.hypot(to.x, to.z)) + vertical;
    // 眼球半径は虹彩半径のおよそ2倍。端では瞼から虹彩が外れない範囲で止める。
    this.setGaze(clamp(1.94 * Math.sin(yaw), -0.821, 0.821) / 0.36, clamp(1.94 * Math.sin(down), -0.421, 0.72) / 0.31);
  }

  setGaze(yaw: number, down: number) {
    this.gaze?.set(0.36 * yaw, -0.31 * down);
    this.down = clamp(down / 2.14, -1, 1);
    this.followGaze();
  }

  // 手動視線は表情の後、放送の視線は表情の前に設定される。
  // 前フレームの重みを足すと、同じ視線でも数秒で閉眼してしまう。
  private followGaze() {
    const lid = this.blink + 0.544 * Math.max(0, this.down) * (1 - this.blink);
    // 下を向くときも上瞼が覆う面積に応じて下縁を緩め、二重に閉じない。
    const squeeze = this.squeeze * (1 - lid) ** 2;
    for (const { weights, targets } of this.expressions) {
      weights[targets.Blink] = lid;
      weights[targets.Tighten] = squeeze;
      weights[targets.Alert] = (1 - lid) * clamp(this.alert - 0.26 * this.down, 0, 1);
    }
  }

  setExpression(openness: number, closure: number, cornerLift = 0, articulation?: Articulation) {
    const lips = articulation?.lips ?? 0;
    const brows = articulation?.brows ?? 0;
    const smile = clamp(cornerLift, 0, 1);
    const jaw = clamp(openness, 0, 1);
    const cheek = articulation?.cheek ?? 0.76 * smile;
    const concern = clamp(articulation?.concern ?? 0, 0, 1);
    const squint = 0.32 * smoothstep(cheek, 0.19, 0.8);
    const tighten = clamp(articulation?.tighten ?? Math.max(squint, -0.55 * brows), 0, 1);
    const reveal = articulation?.reveal ?? smile * smoothstep(jaw, 0.05, 0.59);
    const pucker = clamp(lips, 0, 1);
    const effort = 1 - 0.47 * concern - 0.17 * tighten;
    this.blink = clamp(closure, 0, 1);
    // 自動の目の細め方はどちらも頬の上がりから来る。同じ収縮を
    // 二度足すと、強い笑顔で視線が隠れる。明示された力みだけ重ねる。
    const lift = smoothstep(Math.min(cheek, smile), 0.12, 1);
    const automatic = articulation?.tighten === undefined;
    this.squeeze = automatic ? Math.max(tighten, 0.82 * lift) : tighten + (1 - tighten) * lift;
    this.alert = articulation?.alert ?? 0.34 * Math.max(0, brows);
    this.followGaze();
    // まばたきの間も口角と歯列はそのまま。瞼に重なる筋肉だけを緩める。
    for (const { weights, targets } of this.expressions) {
      weights[targets.Speech] = jaw;
      weights[targets.Tongue] = clamp(articulation?.tongue ?? 0, 0, 1);
      // 発音に入ると頬の表情は残り、唇を横へ引く力だけが緩む。
      weights[targets.Smile] = smile * (1 - 0.49 * pucker);
      weights[targets.Cheek] = clamp(cheek, 0, 1) * (1 - 0.09 * this.blink);
      weights[targets.Reveal] =
        Math.min(clamp(reveal, 0, 1), effort) * smoothstep(jaw, 0.015, 0.18) * (1 - 0.56 * pucker);
      weights[targets.Concern] = concern;
      weights[targets.Round] = pucker;
      weights[targets.Funnel] = jaw * pucker;
      weights[targets.Wide] = clamp(-lips, 0, 1);
      weights[targets.Brow] = clamp(brows, 0, 1);
      weights[targets.Focus] = clamp(-brows, 0, 1);
    }
  }
}

// 1 本分の中心線と接線から近傍の毛を GPU で生やす。GPU への転送はガイドだけ。
function strandGeometry(source: THREE.BufferGeometry) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(source.index);
  for (const [key, attribute] of Object.entries(source.attributes)) geometry.setAttribute(key, attribute);
  geometry.instanceCount = 18;
  return geometry;
}
