import * as THREE from "three";
import { assemble, complete, type Schedule } from "./newsAssembly";
import type { ClothDetail } from "./newsMotionBudget";
import { layerContact } from "./newsContact";
import { deskContact } from "./newsDeskContact";
import { bindPalms } from "./newsPalm";
import { fingerFit } from "./newsFingerFit";
import { crewArm, crewShoulderReach, crewShoulderRetraction } from "./newsCrewArm";
import { danceGrip } from "./newsDanceGrip";
import { gripCueCard } from "./newsCardGrip";
import { deskPose } from "./newsHandPose";
import { SleeveFit } from "./newsSleeves";
import { LapContact } from "./newsLap";
import type { NewsHead, Person } from "./newsHead";
import type { CastAssets } from "./newsWardrobe";
import { danceEntryDistance, neutral, stride, type DancePose, type NewsPose } from "./newsActions";

interface RestPose {
  arm: THREE.Vector3Tuple[];
  leg: THREE.Vector3Tuple[];
  fingers: THREE.Vector3Tuple[];
  palm: THREE.Vector4Tuple;
  open: THREE.Vector4Tuple[];
}

const { clamp, smoothstep, lerp } = THREE.MathUtils;

const neckShortening = 0.028;

// AD の顎先はうなじより低い。喉側から先に頭の回転を渡す。
// スキニングは骨の平行移動を法線に反映しないため、首を詰めた分だけ
// 装着時に補正する。毎フレームの面法線再計算は避ける。
function crewNeckWeight(
  point: THREE.Vector3,
  normal: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  i: number
) {
  const base = -0.094;
  const nape = 0.046,
    chin = 0.015,
    depth = 0.065;
  const throat = clamp((point.z - 0.008) / depth, 0, 1);
  const top = lerp(nape, chin, smoothstep(throat, 0, 1));
  const weight = smoothstep(point.y, base, top);
  const fixed = weight === 0 || weight === 1;
  if (fixed) return weight;
  // y' = y - 短縮量 × weight(y,z) のヤコビ行列の逆転置を法線に掛ける。
  const t = (point.y - base) / (top - base);
  const slope = ((chin - nape) * 6 * throat * (1 - throat)) / depth;
  const dy = (neckShortening * 6 * t * (1 - t)) / (top - base);
  const dz = -dy * t * slope;
  const x = normal.getX(i) * (1 - dy);
  const y = normal.getY(i);
  const z = normal.getZ(i) * (1 - dy) + y * dz;
  const length = Math.sqrt(x * x + y * y + z * z) || 1;
  normal.setXYZ(i, x / length, y / length, z / length);
  return weight;
}

// くるぶしを動かすと靴全体が左右へずれる。靴型に当たる甲と
// 履き口から続く足首の表面だけをバインド時に整える。
function pumpFit(geometry: THREE.BufferGeometry) {
  const { position, normal } = geometry.attributes;
  const form = (p: THREE.Vector3, foot: THREE.Vector3) => {
    const side = Math.sign(foot.x);
    const x = side * (p.x - foot.x);
    const y = p.y;
    const z = p.z - foot.z;
    const cuff = smoothstep(y, 0.073, 0.108) * (1 - smoothstep(y, 0.14, 0.216));
    const bone = 1 - smoothstep(Math.abs(z + 0.004), 0.017, 0.04);
    const inside = 0.0027 * smoothstep(y, 0.112, 0.161);
    p.x += side * cuff * bone * (0.00335 * Math.tanh(x / 0.018) - inside);
    const heel = smoothstep(-z, 0.011, 0.042) * (1 - smoothstep(Math.abs(x), 0.005, 0.03));
    p.z -= 0.0083 * heel * smoothstep(y, 0.063, 0.11) * (1 - smoothstep(y, 0.117, 0.176));
    // 一律に足の甲を落とすと靴底を抜ける。親指側だけ革の縁より下に収める。
    const instep = smoothstep(y, 0.021, 0.041) * (1 - smoothstep(y, 0.051, 0.068));
    p.y -= 0.0056 * instep * Math.exp(-(((x + 0.016) / 0.018) ** 2 + ((z - 0.079) / 0.016) ** 2));
    return p;
  };
  const at = new THREE.Vector3();
  const n = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  return (i: number, point: THREE.Vector3, foot: THREE.Vector3) => {
    form(at.copy(point), foot);
    const fixed = at.equals(point);
    if (fixed) return;
    position.setXYZ(i, at.x, at.y, at.z);
    // 面法線の再計算だとUVの継ぎ目が浮く。元の接平面を表面と同じ形に曲げる。
    n.fromBufferAttribute(normal, i).normalize();
    const upright = Math.abs(n.y) < 0.9;
    u.set(upright ? 0 : 1, upright ? 1 : 0, 0)
      .cross(n)
      .normalize();
    v.crossVectors(n, u);
    form(u.multiplyScalar(0.00002).add(point), foot).sub(at);
    form(v.multiplyScalar(0.00002).add(point), foot).sub(at);
    n.crossVectors(u, v).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  };
}

function bone(parent: THREE.Object3D, name: string, offset: THREE.Vector3) {
  const joint = new THREE.Bone();
  joint.name = name;
  joint.position.copy(offset);
  parent.add(joint);
  return joint;
}

// 上腕と前腕、大腿と下腿で共通の二関節IK。肘と膝の向きは目標点だけでは
// 決まらないため、曲げたい方向を軸と直交する平面に射影しておく。
class Limb {
  readonly start: THREE.Vector3;
  deskRest = 0;
  readonly end: THREE.Vector3;
  readonly first: THREE.Bone;
  readonly hinge: THREE.Bone;
  readonly tip: THREE.Bone;
  readonly goal = new THREE.Vector3();
  readonly pole = new THREE.Vector3();
  readonly total: number;
  private readonly base = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly segment = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly world = new THREE.Quaternion();
  private readonly inv = new THREE.Quaternion();
  private readonly a: number;
  private readonly b: number;

  constructor(points: THREE.Vector3Tuple[], names: string[], side: string, parent: THREE.Bone, origin: THREE.Vector3) {
    const [start, middle, end] = points.map(p => new THREE.Vector3(...p));
    this.start = start;
    this.end = end;
    this.first = bone(parent, names[0] + side, start.clone().sub(origin));
    this.hinge = bone(this.first, names[1] + side, middle.clone().sub(start));
    this.tip = bone(this.hinge, names[2] + side, end.clone().sub(middle));
    this.a = this.hinge.position.length();
    this.b = this.tip.position.length();
    this.total = this.a + this.b;
  }

  reachSquared(bend: number) {
    return this.total ** 2 - 2 * this.a * this.b * (1 - Math.cos(bend));
  }

  solve(origin: THREE.Vector3, rotation: THREE.Quaternion, elbowFloor?: number) {
    this.base.copy(this.first.position).applyQuaternion(rotation).add(origin);
    const distance = this.axis.subVectors(this.goal, this.base).length();
    this.axis.normalize();
    const reach = clamp(distance, Math.abs(this.a - this.b) + 1e-6, this.total - 1e-6);
    const x = (this.a * this.a - this.b * this.b + reach * reach) / (2 * reach);
    const h = Math.sqrt(Math.max(0, this.a * this.a - x * x));
    this.pole.addScaledVector(this.axis, -this.pole.dot(this.axis)).normalize();
    if (elbowFloor !== undefined) this.supportElbow(elbowFloor, x, h);
    this.segment.copy(this.axis).multiplyScalar(x).addScaledVector(this.pole, h);
    this.world.setFromUnitVectors(this.tmp.copy(this.hinge.position).normalize(), this.segment.normalize());
    this.first.quaternion.copy(this.inv.copy(rotation).invert()).multiply(this.world);
    this.hinge.quaternion.copy(this.world).invert();
    this.segment.multiplyScalar(-this.a).addScaledVector(this.axis, reach).normalize();
    this.world.setFromUnitVectors(this.tmp.copy(this.tip.position).normalize(), this.segment);
    this.hinge.quaternion.multiply(this.world);
    this.tip.quaternion.copy(this.world).invert();
  }

  // 机に肘を突く姿勢で上体を倒すと肘が天板を突き抜ける。腕の長さと
  // 紙に置いた手首を保ち、肩と手首を結ぶ軸の周りだけで肘を外に逃がす。
  private supportElbow(floor: number, along: number, radius: number) {
    const { axis, base, pole } = this;
    const height = base.y + along * axis.y;
    const clear = height + radius * pole.y >= floor;
    if (clear) return;
    const span = Math.hypot(axis.x, axis.z);
    const flat = radius * span < 1e-5;
    if (flat) return;
    const rise = clamp((floor - height) / (radius * span), -1, 1);
    const out = Math.sign(this.start.x) * Math.sqrt(1 - rise * rise);
    pole.set(axis.z, 0, -axis.x).multiplyScalar(out / span);
    pole.addScaledVector(this.tmp.set(0, 1, 0).addScaledVector(axis, -axis.y), rise / span);
  }
}

function deskSupport(pose: NewsPose) {
  return !pose.dance && (pose.stand < 0 || (!!pose.walkOn && pose.stand < 0.5));
}

const forward = new THREE.Vector3(0, 0, 1);
const lateral = new THREE.Vector3(1, 0, 0);
const up = new THREE.Vector3(0, 1, 0);
const down = new THREE.Vector3(0, -1, 0);
const liftPalm = new THREE.Quaternion().setFromUnitVectors(down, forward);

function sidePhase(sign: number, entry: number, tracked: boolean) {
  const span = 0.63;
  const offset = sign > 0 ? 0.5 : 0;
  const t = entry / span + offset;
  const swing = smoothstep(t % 1, 0.09, 0.91);
  const plant = (Math.floor(t) + swing - offset) * span;
  // 左足だけ、入場の終端が振り上げの頂点に当たる。収録した足首の
  // 高さは保ち、最後の半歩で入場用に加えた高さだけを滑らかに抜く。
  const landing = sign > 0 ? smoothstep(entry, 0, span * 0.25) : 1;
  // 藤沢は画面に入った時点から両足首が映る。横移動用の最後の一歩を
  // そのまま重ねると、ジャンプする前に開脚し、右足だけ二度持ち上がる。
  const weight = tracked ? smoothstep(entry, span / 3, span) : 1;
  return {
    slide: (plant - entry) * weight,
    lift: 0.073 * Math.sin(Math.PI * swing) ** 2 * landing * weight,
  };
}
// 左右で台本を押さえるときの指の曲がり方が異なる。
const restingHand = { L: [0.39, 0.095, 0.36, 0.48, 0.49], R: [0.52, 0, 0.2, 0.48, 0.52] };
// カンペを握るときの指の曲げを残すと、指先だけが接して掌が浮く。
// 腿の奥行きと回転は左右別で、指の伸ばし方は親指から小指の順。
const crewLap = {
  L: {
    reach: 0.55,
    offset: 0.035,
    pitch: 0.357,
    roll: 0.322,
    yaw: -0.037,
    thumb: 0.197,
    fingers: [0.97, 0.909, 0.98, 0.98, 0.934],
  },
  R: {
    reach: 0.68,
    offset: 0.022,
    pitch: 0.334,
    roll: 0.21,
    yaw: 0.064,
    thumb: 0.24,
    fingers: [0.86, 0.872, 0.945, 0.98, 0.972],
  },
};
// 正面の靴間隔と側面の重心線を同じ脚長で満たす。足首の間隔だけを
// 狭めると余った長さで膝が前に出て、スカートまで前に引っ張られる。
const heelInset = 0.064;
const heelSetback = 0.025;
const hipAdvance = 0.018;
const thoracicAdvance = 0.026;

// 映像上で腕が伸び切る付近では、残りの長さの平方根を取ると小さな揺れが
// 奥行きの跳ねに変わる。最小の奥行きとの境界を二乗距離（m²）で丸める。
function armDepth(length: number, x: number, y: number, minimum: number, softness: number) {
  const gap = length * length - x * x - y * y - minimum * minimum;
  return Math.sqrt(minimum * minimum + 0.5 * (gap + Math.hypot(gap, softness)));
}

class Side {
  readonly arm: Limb;
  readonly leg: Limb;
  readonly clavicle: THREE.Bone;
  readonly deltoid: THREE.Bone;
  readonly fold: THREE.Bone;
  readonly kneeFold?: THREE.Bone;
  private readonly shoulderFrame = new THREE.Quaternion();
  private readonly pivot = new THREE.Vector3();
  private readonly humerus = new THREE.Vector3();
  readonly fingers: THREE.Bone[] = [];
  readonly sign: number;
  readonly palm: THREE.Quaternion;
  private readonly wristAxis: THREE.Vector3;
  private readonly palmCenter = new THREE.Vector3();
  private readonly palmAxis = new THREE.Vector3();
  private readonly forearmAxis = new THREE.Vector3();
  readonly open: THREE.Quaternion[];
  private readonly fingerPose: ReturnType<typeof danceGrip>;
  private readonly grip = new THREE.Quaternion();
  private readonly desk?: ReturnType<typeof deskPose>;
  readonly cardGrip: ReturnType<typeof gripCueCard>;
  private readonly skirted: boolean;
  private readonly target = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly rest = new THREE.Quaternion();
  private readonly offset: THREE.Vector3;
  constructor(pose: RestPose, side: string, torso: THREE.Bone, chest: THREE.Vector3, pelvis: THREE.Bone, role: Person) {
    this.skirted = role === "AnchorF";
    this.sign = side === "L" ? 1 : -1;
    const sternum = new THREE.Vector3(this.sign * 0.026, 0.011, 0.024);
    this.clavicle = bone(torso, "Clavicle" + side, sternum);
    this.arm = new Limb(pose.arm, ["Shoulder", "Elbow", "Wrist"], side, this.clavicle, chest.clone().add(sternum));
    this.deltoid = bone(this.clavicle, "Deltoid" + side, this.arm.first.position);
    this.fold = bone(this.arm.first, "ElbowFold" + side, this.arm.hinge.position);
    this.leg = new Limb(pose.leg, ["Hip", "Knee", "Ankle"], side, pelvis, pelvis.position);
    if (!this.skirted) this.kneeFold = bone(this.leg.first, "KneeFold" + side, this.leg.hinge.position);
    this.offset = this.arm.first.position.clone().add(sternum);
    this.open = pose.open.map(q => new THREE.Quaternion(...q));
    this.palm = new THREE.Quaternion(...pose.palm);
    this.palm.y *= this.sign;
    this.palm.z *= this.sign;
    this.cardGrip = gripCueCard(this, role);
    const presenter = role !== "AD";
    this.fingerPose = danceGrip(this, presenter);
    if (presenter) this.desk = deskPose(this, this.skirted);
    for (const [id, name] of ["Thumb", "Index", "Middle", "Ring", "Little"].entries()) {
      let parent = this.arm.tip,
        previous = this.arm.end;
      for (let i = 0; i < 3; i++) {
        const p = new THREE.Vector3(...pose.fingers[3 * id + i]);
        parent = bone(parent, name + (i + 1) + side, p.clone().sub(previous));
        previous = p;
        this.fingers.push(parent);
      }
    }
    // 手首だけでは、指を伸ばしてすれ違うときの接近を拾えない。
    // 手首原点と人差し指から小指の付け根4点の重心を掌の代表点にする。
    for (let i = 3; i < this.fingers.length; i += 3) this.palmCenter.add(this.fingers[i].position);
    this.palmCenter.multiplyScalar(1 / 5);
    this.palmAxis.copy(this.palmCenter).normalize();
    this.forearmAxis.copy(this.arm.tip.position).normalize();
    this.wristAxis = this.arm.tip.position
      .clone()
      .normalize()
      .add(this.fingers[6].position.clone().normalize())
      .multiplyScalar(0.5);
  }

  // 前腕の進捗値は手の頂点で途切れる。手首で屈曲したときに段差が
  // 生じないよう、前腕・掌の両方で骨軸への投影距離を使う。
  wristWeight(point: THREE.Vector3) {
    const distance = this.target.subVectors(point, this.arm.end).dot(this.wristAxis);
    return smoothstep(distance, -0.06, 0.012);
  }

  // 肩甲帯は胸骨側を支点に持ち上がる。上腕と同じ角度で回すと、脇の布まで裏返る。
  private socket(chest: THREE.Vector3, rotation: THREE.Quaternion) {
    const { arm, clavicle } = this;
    const rest = this.pivot.copy(this.offset).sub(clavicle.position);
    const direction = this.humerus.copy(arm.first.position).sub(clavicle.position).normalize();
    arm.first.position.copy(rest);
    clavicle.quaternion.setFromUnitVectors(rest.normalize(), direction);
    this.pivot.copy(clavicle.position).applyQuaternion(rotation).add(chest);
    this.shoulderFrame.multiplyQuaternions(rotation, clavicle.quaternion);
  }

  private volume() {
    // 上腕・肘の屈曲と、着席姿勢から膝を伸ばしたときの断面の潰れを抑える。
    this.deltoid.quaternion.identity().slerp(this.arm.first.quaternion, 0.43);
    if (this.cardGrip.crew) {
      // 関節で三角筋の厚みを調整すると、肘やカンペを持つ手までずれる。
      // 腕を下ろすときは筋腹の補助骨だけを肩峰の下に収める。
      const axis = this.humerus.copy(this.arm.hinge.position).normalize().applyQuaternion(this.arm.first.quaternion);
      const down = 1 - smoothstep(axis.y, -0.77, 0.08);
      const scale = 1 - 0.22 * down;
      const flex = crewShoulderReach(axis, this.sign, down);
      const rearward = crewShoulderRetraction(axis.z, down);
      // 袖だけを詰めると後部が布を突き抜ける。後ろに引くときは
      // 上腕骨を覆う厚みを残し、筋腹を下げずに肩甲骨側へ戻す。
      this.deltoid.position.copy(this.arm.first.position);
      this.deltoid.position.y -= 0.022 * down - 0.003 * flex - 0.004 * rearward;
      this.deltoid.position.x += this.sign * (0.002 * down - 0.016 * flex - 0.02 * rearward);
      this.deltoid.position.z += 0.012 * flex + 0.001 * rearward;
      this.deltoid.scale.set(scale, scale, 1);
      this.deltoid.rotateZ(this.sign * 0.06 * down);
    }
    this.fold.quaternion.identity().slerp(this.arm.hinge.quaternion, 0.5);
    this.kneeFold?.quaternion.identity().slerp(this.leg.hinge.quaternion, 0.5);
  }

  // 正面で観測できる足首の座標を地面へ固定し、膝の横移動はIKの曲げ方向に使う。
  placeFoot(dance: DancePose, hips: THREE.Vector3) {
    const k = this.sign > 0 ? 2 : 0;
    const { leg } = this;
    const p = dance.joints;
    const unit = leg.total / 121;
    const lift = clamp(275 - p[25 + k], 0, 28) * unit;
    leg.goal.set(hips.x + (p[24 + k] - 144) * unit, leg.end.y + lift, hips.z + 0.045 + lift * 0.64);
    // 画面端から入る間だけ足を交互に運ぶ。各歩の接地中は体の移動を相殺する。
    const entering = dance.entry > 0;
    if (entering) {
      const phase = sidePhase(this.sign, dance.entry, this.skirted);
      // 袖で待機中の藤沢には既に踊りの足位置がある。横移動が始まる前に
      // 半歩を足すと左のパンプスが右足を通り抜ける。
      const progress = this.skirted ? smoothstep(danceEntryDistance - dance.entry, 0, 0.18) : 1;
      const width = (p[26] - p[24]) * unit;
      let slide = phase.slide;
      const inward = -this.sign * slide;
      const closing = this.skirted && inward > 0;
      if (closing) {
        // 両足の幅を残し、内へ寄せる分だけを左右で分ける。
        const room = Math.max(0, (width - 0.132) * 0.5);
        slide = -this.sign * room * Math.tanh(inward / Math.max(0.001, room));
      }
      // 踏み替えで靴先が一瞬隠れると、補間後の足首間隔は靴幅より狭くなる。
      // 片足ずつ止めず、両足の中点を保ちながら不足分を滑らかに分ける。
      const gap = width - 0.09;
      const overlap = Math.max(0, 0.008 - Math.abs(gap));
      const extra = Math.max(0, -gap) + (overlap * overlap) / (4 * 0.008);
      const clearance = this.skirted ? 0.5 * extra * smoothstep(dance.entry, 0, 0.04) : 0;
      leg.goal.x += progress * slide + this.sign * clearance;
      leg.goal.y += progress * phase.lift;
    }
  }

  dance(dance: DancePose, pelvis: THREE.Bone, chest: THREE.Vector3, rotation: THREE.Quaternion) {
    this.cardGrip.pressure = 0;
    const side = this.sign;
    const k = side > 0 ? 2 : 0;
    const { arm, leg } = this;
    const p = dance.joints;
    const bend = p[20 + k] - (p[16 + k] + p[24 + k]) * 0.5;
    leg.pole.set(clamp(bend / 21, -1.18, 1.18) + 0.11 * side, 0, 1);
    const sideStep = this.skirted && dance.entry > 0;
    if (sideStep) {
      // 足先を離すだけでは内側へ曲がる両膝が交差する。左右の膝が一緒に
      // 傾く踊りを保つため、股関節と足首の間で狭まる分だけを左右に戻す。
      const span = 0.5 * (p[18] - p[16] + p[26] - p[24]);
      const pinch = Math.max(0, (span - p[22] + p[20]) / 21 - 0.21);
      const stop = smoothstep(dance.entry, 0, 0.25);
      leg.pole.x += side * pinch * 0.5 * stop;
    }
    leg.solve(pelvis.position, pelvis.quaternion);
    leg.tip.rotateY(side * 0.088);
    const lift = leg.goal.y - leg.end.y;
    const swing = smoothstep(lift, 0, this.skirted ? 0.073 : 0.098);
    if (swing) {
      // 膝を上げても靴底を水平に保つと足首だけが反る。つま先を下げ、
      // 遊脚時だけすねの傾きを返す。横歩きのADは蹴り出しが小さい。
      const shin = this.target
        .copy(leg.tip.position)
        .normalize()
        .negate()
        .applyQuaternion(this.turn.copy(leg.tip.quaternion).invert());
      const pitch = this.skirted ? 1 : this.cardGrip.crew ? 0.47 : 0.79;
      const roll = this.skirted ? 0.35 : 0.2;
      leg.tip.rotateX(swing * pitch * (0.14 + 0.45 * shin.z));
      leg.tip.rotateZ(-roll * swing * shin.x);
    }

    arm.deskRest = 0;
    // 肩と骨盤の傾きを独立させる。鎖骨の可動範囲で肩の高さの差を吸収する。
    arm.first.position.copy(this.offset);
    arm.first.position.y += side * clamp((dance.shoulders - dance.sway) * 0.12, -0.026, 0.026);
    const crew = this.cardGrip.crew;
    const cross = dance.armsForward[side > 0 ? 1 : 0];
    // 手首だけが体の正面を通る振りでは肩を出さない。肘も胸の前を横切るときは
    // 鎖骨から前へ送り、上腕が体側に残って反対の肩まで手が届かなくなるのを防ぐ。
    const elbowIn = (p[4 + k] - p[8 + k]) * side;
    const wristIn = (p[4 + k] - p[12 + k]) * side;
    const sweep = smoothstep(elbowIn, 0, 24) * smoothstep(wristIn, 10, 35);
    // 左右の手が入れ替わるところで肩まで押し出すと、反対の指先に袖が当たる。
    const release = (1 - dance.handPass) ** 3;
    const acrossChest = sweep * (crew ? 0.4 : 1) * release;
    arm.first.position.z += 0.018 * cross + 0.032 * acrossChest;
    this.socket(chest, rotation);
    arm.goal.copy(arm.first.position).applyQuaternion(this.shoulderFrame).add(this.pivot);
    const upper = arm.hinge.position.length(),
      lower = arm.tip.position.length();
    const scale = arm.total / 78;
    const elbowX = (p[8 + k] - p[4 + k]) * scale,
      elbowY = (p[5 + k] - p[9 + k]) * scale;
    const wristX = (p[12 + k] - p[8 + k]) * scale,
      wristY = (p[9 + k] - p[13 + k]) * scale;
    const stretch = clamp(Math.hypot(wristX, wristY) / lower, 0, 1);
    // 奥行きは単眼映像では決まらない。上腕の長さと映像上の肘の距離から補う。
    const back = armDepth(upper, elbowX, elbowY, 0, 0.004);
    const drive = cross * (0.079 + 0.055 * stretch) - 0.012 - (1 - cross) * back * 0.36;
    // 胸の前を横切る肘まで一律に外へ逃がすと、正面から見た傾きが映像と逆になる。
    // ADの半袖では肘を内側へ戻せた分だけ前に出し、脇の可動域を確保する。
    const tucked = crew ? cross * smoothstep(stretch, 0.6, 0.91) * smoothstep(-elbowY / upper, 0.68, 0.92) : 0;
    const outside = Math.max(0.018 - 0.038 * tucked - 0.21 * acrossChest, elbowX * side);
    const clearance = 0.34 * Math.max(0, 0.018 - outside) + (crew ? 0.11 * acrossChest : 0);
    arm.pole.set(outside * side, Math.min(-0.075, elbowY), drive + clearance).setLength(upper);
    // 一律に手首を手前へ出すと横振りが縮む。両手が接近する間だけ袖の前に
    // 隙間を残し、それ以外では肘を曲げて掌を反対の肩へ運ぶ。
    const span = Math.hypot(p[14] - p[12], p[15] - p[13]);
    const reachAcross = acrossChest * smoothstep(span, 0, 24);
    const depth = armDepth(lower, wristX, wristY, 0.055 + 0.07 * cross - 0.085 * reachAcross, 0.007);
    const toHand = this.target
      .set(wristX - side * 0.04 * reachAcross, wristY - 0.053 * reachAcross, depth)
      .setLength(lower);
    arm.goal.add(arm.pole).add(toHand);
    if (crew) {
      // 肩を前に残して上腕だけ引くと、胸の前に袖山が突き出す。
      // 手の目標はそのまま、肘の向きに応じて鎖骨を胸骨のまわりに戻す。
      const axis = this.humerus.copy(arm.pole).normalize().applyQuaternion(this.turn.copy(this.shoulderFrame).invert());
      const close = 1 - smoothstep(Math.abs(arm.pole.x / upper), 0.13, 0.43);
      const pull = close * smoothstep(-axis.z, 0.115, 0.34) * (1 - smoothstep(axis.y, -0.77, -0.24));
      if (pull) {
        arm.first.position.applyQuaternion(this.clavicle.quaternion).add(this.clavicle.position);
        arm.first.position.z -= 0.016 * pull;
        arm.first.position.y -= 0.004 * pull;
        this.socket(chest, rotation);
        // 鎖骨が引けた分だけ体側に余裕ができ、肘を肩幅の外まで逃がす必要がなくなる。
        const excess = outside - elbowX * side;
        arm.pole.x -= side * pull * Math.min(0.016, 0.004 + 0.72 * excess);
      }
    }
    // 胴と骨盤が逆に傾くと、半袖でも肘の内側がシャツに入る。
    // 画面上の手首は動かさず、体側に近いときだけ肘を外へ逃がす。
    const flank = this.humerus.copy(lateral).applyQuaternion(rotation);
    const elbow = arm.goal.dot(flank) - toHand.dot(flank) - chest.dot(flank);
    const elbowDepth = arm.goal.z - toHand.z - chest.z;
    const transverse = this.humerus.copy(lateral).applyQuaternion(pelvis.quaternion);
    const hipLine = arm.goal.dot(transverse) - toHand.dot(transverse) - pelvis.position.dot(transverse);
    const width = 0.235;
    const gap = width - side * (0.55 * hipLine + 0.45 * elbow);
    const tight = smoothstep(gap, 0, 0.013) * (1 - smoothstep(Math.abs(elbowDepth), 0.068, 0.145));
    // 強い横風で膨らむポロシャツには、肘の逃げをもう2mm確保する。
    const travel = crew ? 0.065 : 0.063;
    arm.pole.addScaledVector(transverse, side * tight * Math.min(travel, 1.21 * gap));
    const presenter = this.desk !== undefined;
    if (presenter) {
      // 元映像に奥行きの観測値はない。手が当たる肩口と腿の外側でのみ、
      // 目標を手前へ逃がし、手首の XY と指ごとの回転を残す。
      const high = arm.goal.y - pelvis.position.y;
      const front = arm.goal.z - pelvis.position.z;
      const thigh = (1 - smoothstep(high, -0.034, 0.04)) * (1 - smoothstep(front, 0.115, 0.174));
      const shoulder = smoothstep(high, 0.29, 0.37) * (1 - smoothstep(high, 0.51, 0.59));
      const reach = 1 - smoothstep(Math.abs(arm.goal.x - chest.x), 0.19, 0.284);
      // 掌の根元が袖山の前まで戻ると、身頃を避ける分だけではギャザーに届く。
      // 手首が肘の真上に来ると母指球が身頃側に返るため、そのぶん余裕を取る。
      const sleeveDepth =
        0.041 + 0.014 * (1 - smoothstep(front, 0.08, 0.115)) + 0.025 * smoothstep(toHand.y, 0.09, 0.17);
      arm.goal.z += this.skirted
        ? sleeveDepth * shoulder * reach * (1 - smoothstep(front, 0.106, 0.186))
        : 0.027 * thigh * smoothstep(Math.abs(arm.goal.x - pelvis.position.x), 0.193, 0.262);
    }
    const hand = dance.hands[side > 0 ? 1 : 0];
    const [wrist, pronation] = hand;
    this.turn.setFromAxisAngle(forward, Math.PI).multiply(this.palm);
    // 収録値は手の幅の符号付き投影で、角度ではない。原型の掌の向きから
    // 人差し指と小指の並びが参照映像と同じ向きになるように返す。
    this.grip.setFromAxisAngle(up, -side * (1.86 + 0.4 * pronation)).multiply(this.turn);
    toHand.y -= 0.011;
    this.turn.setFromUnitVectors(down, toHand.normalize());
    // 真上では下向きからの最短回転の軸が反転する。正面を経由する
    // 回転に寄せても中指の方向は変わらず、掌が急に裏返らない。
    const highHand = 0.7 * smoothstep(toHand.y, 0.48, 0.99);
    this.turn.slerp(this.rest.setFromUnitVectors(forward, toHand).multiply(liftPalm), highHand);
    this.grip.premultiply(this.turn);
    this.grip.premultiply(this.turn.setFromAxisAngle(forward, 0.78 * wrist));
    // 杉浦の左手は、指を揃えて下ろすと屈曲の検出値が下限に張り付く。
    // 指の開きと親指が動くほど補正を解き、拳は収録した曲げを優先する。
    const support = presenter && !this.skirted && side > 0;
    const relaxed = support ? (1 - 0.45 * cross) * (1 - smoothstep(hand[2], 0, 0.42)) * (1 - hand[3]) : 0;
    this.rollThumb(this.fingerPose(this.fingers, hand, relaxed));
    this.target.copy(this.palmCenter).applyQuaternion(this.grip).add(this.arm.goal);
    if (support) {
      // 手の甲を返す軸を掌の中心に通し、両手のすれ違い判定に使う代表点を動かさない。
      const roll = (1 - cross) * (1 - hand[2]) * clamp(pronation + 0.4, 0, 1);
      this.grip.multiply(this.turn.setFromAxisAngle(this.palmAxis, roll));
    }
    return this.target;
  }

  solveDanceArm(depth: number) {
    const { arm } = this;
    arm.goal.z += depth;
    arm.solve(this.pivot, this.shoulderFrame);
    arm.tip.quaternion.multiply(this.grip);
    // 同じ掌の向きでも、肘が動くと前腕の捻りは変わる。肩の方向と
    // 小指から人差し指への向きを前腕に直交する面で比べ、巻き過ぎを戻す。
    const pole = this.target
      .copy(arm.hinge.position)
      .negate()
      .applyQuaternion(this.turn.copy(arm.hinge.quaternion).invert())
      .projectOnPlane(this.forearmAxis);
    const radial = this.humerus
      .subVectors(this.fingers[3].position, this.fingers[12].position)
      .applyQuaternion(arm.tip.quaternion)
      .projectOnPlane(this.forearmAxis);
    const dot = pole.dot(radial);
    const roll = Math.atan2(pole.cross(radial).dot(this.forearmAxis), dot);
    arm.tip.quaternion.multiply(this.turn.setFromAxisAngle(this.palmAxis, -0.25 * roll));
    this.distributeTwist();
    this.volume();
  }

  // 強く対立させた親指をそのまま机に置くと爪が下を向く。
  // 付け根と基節に回旋を分け、次の関節で打ち消して関節中心を保つ。
  private rollThumb(angle: number) {
    const still = angle === 0;
    if (still) return;
    const [base, middle, tip] = this.fingers;
    const rotation = -this.sign * angle;
    this.rest.setFromAxisAngle(this.target.copy(middle.position).normalize(), 0.49 * rotation);
    base.quaternion.multiply(this.rest);
    middle.quaternion.premultiply(this.rest.invert());
    this.rest.setFromAxisAngle(this.target.copy(tip.position).normalize(), rotation);
    middle.quaternion.multiply(this.rest);
  }

  private distributeTwist() {
    const { arm } = this;
    // 手首にひねりが集中すると線形スキニングで細く潰れる。前腕の長軸に沿った
    // 回転を分離し、肘のほうに分配して手のひらの最終姿勢を保つ。
    const q = arm.tip.quaternion;
    const axis = this.forearmAxis;
    const roll = axis.x * q.x + axis.y * q.y + axis.z * q.z;
    this.turn.set(axis.x * roll, axis.y * roll, axis.z * roll, q.w).normalize();
    arm.hinge.quaternion.multiply(this.turn);
    arm.tip.quaternion.premultiply(this.turn.invert());
  }

  step(pose: NewsPose, pelvis: THREE.Bone) {
    const leg = this.leg;
    leg.goal.copy(leg.end);
    const weight = pose.walkOn?.strideWeight ?? (pose.walking ? 1 : 0);
    const feetTogether = this.skirted && pose.stand >= 0 && weight < 1;
    const heelsTogether = feetTogether && pose.tpose;
    if (feetTogether) {
      leg.goal.x -= this.sign * (heelsTogether ? heelInset : 0.026) * (1 - weight);
      leg.goal.z -= heelSetback * pose.stand * (1 - weight);
    }
    let footPitch = 0;
    if (pose.walking) {
      // 接地中の足の目標はワールド座標で一定。遊脚期だけ前の接地点から次へ補間する。
      const offset = this.sign > 0 ? 0 : 0.5;
      const phase = pose.cycles + offset;
      const t = phase - Math.floor(phase);
      const swing = clamp((t - 0.56) / 0.44, 0, 1);
      leg.goal.z += weight * stride * (Math.floor(phase) - offset + 0.28 + smoothstep(swing, 0, 1) - pose.cycles);
      // 蹴り出しではつま先、次の着地前には踵を支点に靴底を回す。
      footPitch =
        0.36 * smoothstep(swing, 0, 0.32) * (1 - smoothstep(swing, 0.32, 0.78)) -
        0.13 * smoothstep(swing, 0.65, 0.84) * (1 - smoothstep(swing, 0.84, 1));
      footPitch *= weight;
      const lift = (footPitch > 0 ? (this.skirted ? 0.125 : 0.181) : -0.065) * Math.sin(footPitch);
      leg.goal.y += lift + weight * 0.036 * Math.sin(swing * Math.PI) ** 2;
    }
    leg.pole.copy(leg.hinge.position);
    if (pose.stand >= 0 || pose.shift !== 0) leg.pole.set(0, 0, 1);
    leg.solve(pelvis.position, pelvis.quaternion);
    leg.tip.rotateX(footPitch);
    // 動画の正面では靴先が少し離れ、背面ではかかとが寄る。
    // 平行のまま足首を寄せると、パンプスの一番広い部分が重なる。
    if (heelsTogether) leg.tip.rotateY(this.sign * 0.105);
  }

  move(
    pose: NewsPose,
    breath: number,
    yaw: number,
    chest: THREE.Vector3,
    rotation: THREE.Quaternion,
    card?: THREE.Group,
    rest = 0
  ) {
    const arm = this.arm,
      side = this.sign;
    arm.first.position.copy(this.offset);
    arm.first.position.y += breath * 0.003;
    arm.first.position.x += yaw * 0.006;
    arm.first.position.z -= yaw * arm.start.x * 0.09;
    arm.goal.copy(arm.end);
    this.grip.identity();
    const left = side === 1;
    const presenterCard = card && this.desk && !pose.tpose;
    const raise = left && !presenterCard ? pose.raise : 0;
    const reach = left && !presenterCard ? pose.reach : 0;
    const gesture = card ? smoothstep(reach, 0.3, 1) : reach;
    const release = Math.max(raise, reach);
    // 肩を下げるだけでは肘が左右へ開く。肩を少し引き、手首の目標は原稿に残す。
    arm.deskRest = rest * (1 - smoothstep(release, 0, 0.72));
    arm.first.position.y -= 0.011 * arm.deskRest;
    arm.first.position.z -= 0.018 * arm.deskRest;
    this.cardGrip.pressure = card && !pose.tpose ? 1 - smoothstep(release, 0, 0.055) : 0;
    const standing = pose.stand >= 0;
    const crew = this.cardGrip.crew;
    const lap = crew && standing && !card && !pose.walkOn && !pose.tpose && pose.stand < 1;
    const support = left ? crewLap.L : crewLap.R;
    let gripFingers: THREE.Quaternion[] | undefined;
    let elbow = crew ? -0.031 : 0.048;
    if (pose.tpose) {
      arm.first.position.y += this.skirted ? -0.009 : 0.004;
      arm.goal.copy(arm.first.position).applyQuaternion(rotation).add(chest);
      // 正面の腕幅だけで合わせると、横姿では指先が肩の前へ出る。
      // 肩から手首までの距離を保ち、斜め後ろに開く分だけ幅を引く。
      const sweep = this.skirted ? 0.038 : 0;
      arm.goal.x += side * Math.sqrt((arm.total - 0.00035) ** 2 - sweep ** 2);
      arm.goal.z -= sweep;
      arm.goal.y += this.skirted ? -0.004 : 0.002;
      this.grip.setFromAxisAngle(forward, (-side * Math.PI) / 2).multiply(this.palm);
      this.grip.premultiply(this.rest.setFromAxisAngle(lateral, Math.PI / 2));
      if (this.skirted) {
        this.grip.premultiply(this.rest.setFromAxisAngle(forward, -side * 0.084));
        this.grip.premultiply(this.rest.setFromAxisAngle(up, side * 0.126));
      }
    } else if (card) {
      if (crew) arm.first.position.z += 0.012 * (1 - raise);
      gripFingers = this.cardGrip.hold(card, arm.goal, this.grip);
    } else if (standing) {
      // 立位では腕を体側へ下ろし、歩行時は反対脚に合わせて振る。
      const amplitude = 0.125;
      const swing = pose.walking
        ? -side * Math.cos(2 * Math.PI * (pose.cycles - 0.028)) * amplitude * (pose.walkOn?.strideWeight ?? 1)
        : 0;
      const amount = smoothstep(pose.stand, 0, 0.83);
      // AD の骨盤中心は胸骨より右へ 4 cm ずれている。手首だけで避けると
      // 肘が袖山を引くため、立位では鎖骨から少し持ち上げる。
      const atSide = crew && !left && !pose.walkOn;
      const freeStride = atSide && pose.walking;
      if (atSide) arm.first.position.y += 0.004 * smoothstep(pose.stand, 0.66, 1);
      this.target.copy(arm.first.position).applyQuaternion(rotation).add(chest);
      // 振り子の中央で指先がスカートの脇をかすめる。前後に振った
      // 手まで常に外へ開くと、肘ごと張った歩き方になる。
      const walking = pose.walkOn?.strideWeight ?? (pose.walking ? 1 : 0);
      const clearance = 0.069 + 0.012 * walking * (1 - smoothstep(Math.abs(swing), 0.04, 0.11));
      const passing = freeStride ? 1 - (swing / amplitude) ** 2 : 0;
      // 立ち止まったときも、風で身頃と一緒に動く腰帯の厚みを残す。
      const outside = freeStride ? 0.1 + 0.016 * passing : 0.104;
      const offset = this.skirted ? clearance : atSide ? outside : 0.061;
      this.target.x += side * offset;
      if (crew) {
        // 台紙を離した腕は軽く曲げ、前に振り出す側だけ肘をたたむ。
        // 手首を一定量だけ上げると、腕を後ろに引くほど肘が曲がる。
        const bend = 0.265 + 0.145 * walking + 1.06 * swing;
        const reachSq = arm.reachSquared(bend);
        this.target.y -= Math.sqrt(reachSq - offset ** 2 - (swing + 0.029) ** 2);
      } else this.target.y -= Math.sqrt(Math.max(0.02, arm.total ** 2 - swing ** 2)) - 0.026;
      this.target.z += swing + 0.029;
      let slope: number;
      if (lap) {
        // AD の型紙は立位。そこから腿の勾配を延ばすと手の目標が床下へ落ちる。
        // 曲げた左右の腿を別々にたどり、骨盤の前後差を手首で吸収する。
        const hip = this.leg.first;
        const thigh = arm.goal.copy(this.leg.hinge.position).applyQuaternion(hip.quaternion);
        slope = Math.min(0.32, Math.atan2(-thigh.y, thigh.z));
        arm.goal.multiplyScalar(support.reach).add(hip.position).add(hip.parent!.position);
        arm.goal.x += side * support.offset;
        arm.goal.y += 0.1175;
      } else {
        arm.goal.z = 0.221;
        // 太ももの傾きが二人で違うため、手首の高さも脚に合わせる。
        const thigh = this.leg.hinge.position;
        const fall = ((arm.goal.z - this.leg.start.z) * thigh.y) / thigh.z;
        slope = Math.atan2(-thigh.y, thigh.z);
        const restHeight = this.skirted ? (left ? 0.132 : 0.1312) : 0.1349;
        arm.goal.y = this.leg.start.y + fall + restHeight - 0.044 * slope;
        arm.goal.x = side * 0.115;
      }
      // ニュースの後だけは、腿の上でなく天板の原稿に手を置いた姿勢から立つ。
      if (pose.walkOn) arm.goal.copy(this.desk?.goal ?? arm.end);
      arm.goal.lerp(this.target, amount);
      // 手を膝の上へ弧を描いて運ぶ。立位と着座の手首の直線補間は腿の中を通る。
      const arc = Math.sin(Math.PI * pose.stand);
      arm.goal.y += (lap ? 0.096 : 0.19) * arc;
      // 重ねたまま両手を同じ速度で左右に開くと、指が互いの甲をすり抜ける。
      const unstack = pose.walkOn && left && !this.skirted;
      if (unstack) arm.goal.y += 0.3 * pose.stand * (1 - smoothstep(pose.stand, 0, 0.31));
      arm.goal.z += (pose.walkOn ? -0.08 : lap ? 0.06 : 0.106) * arc;
      arm.goal.x += side * (lap ? 0.032 : 0.049) * arc;
      const clearTorso = lap || atSide;
      if (clearTorso) {
        // 肘の向きを下ろした腕のままにすると、膝に手を置く途中で前腕が胴を通る。
        const open = 1 - (atSide ? 0.58 : 1) * smoothstep(pose.stand, 0.66, 1);
        elbow = lerp(elbow, left ? 0.101 : 0.161, open * (1 - 0.25 * arc));
      }
      this.turn.setFromAxisAngle(forward, Math.PI).multiply(this.palm);
      this.grip.setFromAxisAngle(up, -(crew ? 1.21 : 1.33) * side).multiply(this.turn);
      if (crew) this.grip.premultiply(this.rest.setFromAxisAngle(lateral, -0.092 - swing * 1.23));
      const incline = lap ? support.pitch : (left ? 0.008 : 0.058) + (this.skirted ? 0 : 0.089);
      this.turn.setFromAxisAngle(lateral, Math.PI * 0.5 + slope + incline).multiply(this.palm);
      this.turn.premultiply(this.rest.setFromAxisAngle(forward, -side * (lap ? support.roll : 0.405)));
      this.turn.premultiply(this.rest.setFromAxisAngle(up, -side * (lap ? support.yaw : 0.19)));
      if (pose.walkOn) {
        if (this.desk) {
          this.turn.copy(this.desk.wrist);
          gripFingers = this.desk.fingers;
        } else this.turn.identity();
      }
      this.grip.slerp(this.turn, 1 - smoothstep(pose.stand, 0.44, 1));
    } else if (this.desk) {
      arm.goal.copy(this.desk.goal);
      this.grip.copy(this.desk.wrist);
      gripFingers = this.desk.fingers;
    }
    const slideOff = card && reach > 0;
    if (slideOff) {
      // 先に紙に沿って外へ滑らせる。腕のひねりと指を開く動作が
      // 同時に始まると、カンペの角に小指が引っ掛かる。
      const slide = 0.072 * smoothstep(reach, 0, 0.37) * (1 - gesture);
      arm.goal.addScaledVector(this.target.copy(lateral).applyQuaternion(card.quaternion), slide);
    }
    if (gesture > 0) {
      arm.goal.x += 0.106 * gesture;
      arm.goal.y += 0.114 * gesture;
      arm.goal.z -= 0.039 * gesture;
      this.grip.premultiply(this.turn.setFromAxisAngle(this.target.set(0.72, 0.1, 0.69).normalize(), -0.52 * gesture));
    }
    if (raise > 0) {
      // 指が台本の縁を越えるまでは、親指も裏表紙に沿って滑らせる。
      const lift = smoothstep(raise, card ? 0.18 : 0.12, 1);
      const arc = Math.sin(Math.PI * raise);
      if (card) arm.goal.addScaledVector(this.target.copy(lateral).applyQuaternion(card.quaternion), 0.1 * arc);
      else {
        arm.goal.x += 0.1 * arc;
        const clearKnuckles = this.skirted ? 0 : 0.024 * (1 - smoothstep(raise, 0.08, 0.36));
        arm.goal.y += (0.042 + clearKnuckles) * arc;
      }
      this.target.set(chest.x + 0.285, chest.y + (card ? 0.31 : 0.34), chest.z + 0.085);
      arm.goal.lerp(this.target, lift);
      this.turn.setFromAxisAngle(forward, 0.32).multiply(this.palm);
      this.turn.premultiply(this.rest.setFromAxisAngle(lateral, -0.12 * lift));
      this.grip.slerp(this.turn, smoothstep(raise, card ? 0.18 : 0.08, 0.93));
      arm.first.position.y += 0.057 * lift;
      arm.first.position.z += 0.014 * lift;
    }
    arm.pole.copy(arm.hinge.position).applyQuaternion(rotation);
    arm.pole.x += raise * 0.37;
    arm.pole.z -= raise * 0.17;
    if (standing && !card) {
      const swivel = pose.walkOn ? smoothstep(pose.stand, 0, 0.7) : 1;
      arm.pole.lerp(this.target.set(elbow * side, -0.14, -0.16), swivel);
    }
    if (pose.tpose) arm.pole.set(0, -0.45, -1);
    this.socket(chest, rotation);
    const atDesk = this.desk && deskSupport(pose);
    const elbowFloor = this.skirted ? 0.797 : 0.795;
    arm.solve(this.pivot, this.shoulderFrame, atDesk ? elbowFloor : undefined);
    arm.tip.quaternion.multiply(this.grip);
    this.distributeTwist();
    this.volume();
    const seated = standing && !card ? 1 - smoothstep(pose.stand, 0, 0.83) : 0;
    const hand = lap ? support.fingers : left ? restingHand.L : restingHand.R;
    for (const [i, joint] of this.fingers.entries()) {
      const digit = Math.floor(i / 3);
      const delay = (4 - digit) * 0.023 + (i % 3) * 0.013;
      const extend = smoothstep(raise, 0.09 + delay, 0.8 + delay);
      const loose = crew ? 0.77 - 0.066 * digit : 0.28 - 0.038 * digit;
      const relax = standing && !card ? lerp(loose, pose.walkOn ? 0 : hand[digit], seated) : 0;
      // 腿に預けた指は息を吸っても布から浮かせない。
      const motion = gripFingers ? 0 : (0.004 + 0.001 * digit) * breath * (lap ? 1 - seated : 1);
      const amount = pose.tpose ? 0.98 : extend + gesture * (0.61 - 0.085 * digit) + relax + motion;
      if (gripFingers) joint.quaternion.identity().slerp(gripFingers[i], pose.walkOn ? seated : 1);
      else joint.quaternion.identity();
      joint.quaternion.slerp(this.open[i], clamp(amount, 0, 1));
      // 手首を持ち上げると手のひらまで反り返る。付け根から指先だけを伸ばす。
      const fingerBase = pose.tpose && this.skirted && digit > 0 && i % 3 === 0;
      if (fingerBase) {
        const axis = this.target.copy(forward).applyQuaternion(this.turn.copy(this.grip).invert());
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, side * 0.2));
        axis.copy(up).applyQuaternion(this.turn);
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, side * (2 - digit) * 0.05));
      }
      // 藤沢の回転映像では親指が掌の下に沿う。付け根だけで持ち上げると
      // 水かきが折り重なるので、次の関節にも曲げと内寄せを分ける。
      const thumbJoint = this.skirted && i === 1;
      const flatThumb = pose.tpose && (i === 0 || thumbJoint);
      if (flatThumb) {
        this.turn.copy(this.grip);
        if (thumbJoint) this.turn.multiply(this.fingers[0].quaternion);
        this.turn.invert();
        const axis = this.target.copy(forward).applyQuaternion(this.turn);
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, side * (this.skirted ? 0.3 : 0.23)));
        axis.copy(up).applyQuaternion(this.turn);
        const inward = this.skirted ? (thumbJoint ? 0.2 : 0.06) : 0.13;
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, side * inward));
      }
      const thumb = i === 0 && seated > 0 && !pose.walkOn;
      if (thumb) {
        const axis = this.target.copy(forward).applyQuaternion(this.turn.copy(this.grip).invert());
        const roll = lap ? 0.13 : this.skirted ? 0.1 : 0.08;
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, -side * seated * roll));
      }
      // 手の甲の傾きを末節まで与えると指先が布を突き抜ける。
      // 各指の付け根から緩めて、母指球と指腹を腿の丸みに沿わせる。
      const onThigh = lap && seated > 0 && i % 3 === 0;
      if (onThigh) {
        const axis = this.target.copy(lateral).applyQuaternion(this.turn.copy(this.grip).invert());
        const lift = digit === 0 ? support.thumb : 0.24;
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, -seated * lift));
        axis.copy(up).applyQuaternion(this.turn);
        const inward = digit === 0 ? 0.325 : (2.5 - digit) * 0.072;
        joint.quaternion.premultiply(this.rest.setFromAxisAngle(axis, side * seated * inward));
      }
    }
    const atPaper = this.desk?.thumbRoll ?? 0;
    const resting = pose.walkOn ? lerp(0.64, atPaper, seated) : 0.64;
    const handRoll = lap ? lerp(resting, 0.46, seated) : standing ? resting : atPaper;
    const free = pose.tpose ? 1.04 : lerp(handRoll, 1.17, smoothstep(release, 0.2, 0.88));
    // 台紙の端から離れるまでは裏表紙に沿って指を滑らせる。
    const sliding = card && !pose.tpose;
    this.rollThumb(sliding ? 1.17 * smoothstep(release, 0.37, 0.9) : free);
  }
}

export class NewsSkeleton {
  private readonly skeleton: THREE.Skeleton;
  private transition?: Array<{
    joint: THREE.Object3D;
    position: THREE.Vector3;
    rotation: THREE.Quaternion;
  }>;
  private lap!: LapContact;
  private sleeves!: SleeveFit;
  private separate!: ReturnType<typeof layerContact>;
  private readonly palms: (() => void)[] = [];
  private readonly forearms: (() => void)[] = [];
  private deskContact?: () => void;
  private atDesk = false;
  private hasChair = false;
  private readonly studioBlouse?: THREE.Object3D;
  private readonly sides: Side[];
  private readonly cardOrigin?: THREE.Vector3;
  private readonly pelvis: THREE.Bone;
  private readonly torso: THREE.Bone;
  private readonly neck: THREE.Bone;
  private readonly waist?: THREE.Bone;
  private readonly hips: THREE.Vector3;
  private readonly spine: THREE.Vector3;
  private readonly chest = new THREE.Vector3();
  private readonly chestRotation = new THREE.Quaternion();
  private readonly parentInverse = new THREE.Quaternion();
  constructor(
    files: CastAssets,
    role: Person,
    body: THREE.Group,
    private readonly head: NewsHead,
    private readonly card?: THREE.Group,
    schedule: Schedule = complete
  ) {
    this.cardOrigin = card?.position.clone();
    this.studioBlouse = body.getObjectByName("StudioBlouse");
    const poses = files.human.scene.getObjectByName(role + "_Body")!.userData.joints as RestPose[];
    const midpoint = (joint: "arm" | "leg") =>
      new THREE.Vector3(...poses[0][joint][0]).lerp(new THREE.Vector3(...poses[1][joint][0]), 0.5);
    const chest = midpoint("arm");
    this.hips = midpoint("leg");
    this.spine = chest.clone().sub(this.hips);
    this.pelvis = bone(body, "Pelvis", this.hips);
    this.torso = bone(this.pelvis, "Torso", this.spine);
    const onHeels = role === "AnchorF";
    if (onHeels) this.waist = bone(this.pelvis, "Waist", new THREE.Vector3());
    head.position.sub(chest);
    this.neck = bone(this.torso, "Neck", head.position.clone().multiplyScalar(0.52));
    head.position.sub(this.neck.position);
    this.neck.add(head);
    this.sides = poses.map((pose, i) => new Side(pose, i === 0 ? "R" : "L", this.torso, chest, this.pelvis, role));
    const accessories = body.children.filter(
      item => !(item instanceof THREE.SkinnedMesh) && ["Microphone", "Pass", "Radio"].includes(item.userData.garment)
    );
    for (const item of accessories) {
      const { garment } = item.userData;
      const socket = new THREE.Group();
      const belt = garment === "Radio";
      socket.position.copy(belt ? this.hips : chest).negate();
      (belt ? this.pelvis : this.torso).add(socket);
      socket.add(item);
    }
    body.updateMatrixWorld(true);
    const bones: THREE.Bone[] = [];
    this.pelvis.traverse(node => {
      if (node instanceof THREE.Bone) bones.push(node);
    });
    this.skeleton = new THREE.Skeleton(bones);
    schedule(this.bind(body, role, chest));
  }

  private *bind(body: THREE.Group, role: Person, chest: THREE.Vector3) {
    const layers: THREE.SkinnedMesh[] = [];
    body.traverse(object => {
      if (object instanceof THREE.SkinnedMesh) layers.push(object);
    });
    for (const object of layers) {
      const hands = object.name === "Skin";
      if (hands) {
        bindPalms(object.geometry, this.sides);
        for (const side of this.sides) this.palms.push(fingerFit(object.geometry, side));
      }
      this.attach(object, role);
      const uncovered = hands && role === "AD";
      if (uncovered) {
        const { geometry } = object;
        geometry.setAttribute("restPosition", geometry.attributes.position.clone());
        geometry.setAttribute(
          "armMap",
          new THREE.Int16BufferAttribute(geometry.attributes.position.count * 3, 3, true)
        );
        for (const side of this.sides) this.forearms.push(crewArm(object, side.arm));
        geometry.deleteAttribute("_straight");
      }
      yield;
    }
    // バインド前に頭だけ移すと襟に埋まり、首の下端まで一緒に動く。
    // 胸側の頂点を残して首の両節で詰め、髪やヘッドセットは頭ごと下げる。
    const crew = role === "AD";
    if (crew) {
      this.neck.position.y -= neckShortening * 0.5;
      this.head.position.y -= neckShortening * 0.5;
    }
    this.separate = layerContact(body, role, this.pelvis, this.hips);
    this.deskContact = deskContact(body, role);
    yield;
    this.sleeves = yield* assemble(
      defer =>
        new SleeveFit(
          body,
          this.sides.map(side => side.arm),
          role === "AD",
          defer
        )
    );
    yield;
    this.lap = new LapContact(
      body,
      role,
      this.sides.map(side => side.leg)
    );
    // バインドはGLBの原型で終わらせ、最初のフレームから手を紙に沿わせる。
    for (const side of this.sides) {
      side.move(neutral, 0, 0, chest, this.torso.quaternion, this.card);
    }
  }

  private readonly fit = () => {
    this.sleeves.apply();
    if (this.atDesk) this.deskContact?.();
    this.lap.apply(this.torso, this.hasChair);
  };

  settleHem(detail: ClothDetail = "full") {
    for (const update of this.palms) update();
    this.separate(detail, this.fit);
  }

  private attach(mesh: THREE.SkinnedMesh, role: Person) {
    const { position, uv, uv1 } = mesh.geometry.attributes;
    const indices = new THREE.Uint16BufferAttribute(new Uint16Array(position.count * 4), 4);
    const weights = new THREE.Float32BufferAttribute(new Float32Array(position.count * 4), 4);
    const bones = this.skeleton.bones;
    const face = mesh.name === "Face";
    const torso = bones.indexOf(this.torso),
      neck = bones.indexOf(this.neck),
      head = bones.indexOf(this.head);
    const blouse = mesh.name === "StudioBlouse";
    const baseLayer = mesh.name === "BaseLayer";
    const fitPump = baseLayer && role === "AnchorF" ? pumpFit(mesh.geometry) : undefined;
    const hips = baseLayer ? uv : mesh.geometry.attributes._hip;
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      // UV1 records the limb and longitudinal position on a continuous surface.
      // Hand vertices need explicit ownership where the two hands overlap.
      const part = face ? 0 : (uv1?.getX(i) ?? 0);
      const hand = mesh.name === "Skin" && part !== 0;
      const side = this.sides[(part || point.x) > 0 ? 1 : 0];
      const { first: shoulder, hinge: elbow, tip: wrist } = side.arm;
      const set = (a: THREE.Bone, b: THREE.Bone, t: number) => {
        indices.setXYZW(i, bones.indexOf(a), bones.indexOf(b), 0, 0);
        weights.setXYZW(i, 1 - t, t, 0, 0);
      };
      // 帯、タック、インナーに別々の重みを与えると、同じ高さの面が
      // 腰を曲げた瞬間に離れる。袖と脚は高さに関係なく各自の関節を使う。
      const trunk = baseLayer && part === 0 && uv.getX(i) === 0 && uv.getY(i) === 0;
      const tucked = blouse && mesh.geometry.attributes._cloth.getY(i) === 0;
      const atWaist = (trunk || tucked || mesh.name === "Skirt") && point.y < 0.86;
      if (this.waist && atWaist) {
        const below = point.y < 0.74;
        if (below) set(this.pelvis, this.waist, smoothstep(point.y, 0.596, 0.74));
        else set(this.waist, this.torso, smoothstep(point.y, 0.74, 0.86));
        continue;
      }
      // 袖まで一枚の型紙にしたブラウスは SleeveFit が胴座標で両腕を曲げる。
      // 袖の UV を通常のスキン判定に渡すと、胸まで肩と一緒に回ってしまう。
      if (blouse) {
        set(this.torso, this.torso, 0);
        continue;
      }
      if (face) {
        const presenter = role === "AnchorF";
        if (presenter) {
          const weight = Math.max(smoothstep(point.z, 0.056, 0.091), smoothstep(point.y, -0.055, 0.021));
          const below = weight < 0.5;
          if (below) set(this.torso, this.neck, weight * 2);
          else set(this.neck, this.head, weight * 2 - 1);
          continue;
        }
        // 2骨ずつに切り替える境で、横を向くと下顎の裏に稜線ができる。
        // 胸・首・頭の3骨に二次補間で配分し、ADの上下移動量は保つ。
        const t =
          role === "AD"
            ? crewNeckWeight(point, mesh.geometry.attributes.normal, i)
            : lerp(smoothstep(point.y, -0.068, 0.028), 1, smoothstep(point.z, 0.034, 0.087));
        const rest = 1 - t;
        indices.setXYZW(i, torso, neck, head, 0);
        weights.setXYZW(i, rest * rest, 2 * t * rest, t * t, 0);
        continue;
      }
      if (hand) {
        const index = Math.round(Math.abs(uv1.getX(i))) - 1;
        const root = index % 3 === 0;
        const finger = uv1.getY(i);
        // 1頂点2骨に収める。手首より前は手首と指、後ろは前腕と手首。
        const amount = root ? finger - (1 - finger) * (1 - side.wristWeight(point)) : finger;
        const forearm = amount < 0;
        if (forearm) set(elbow, wrist, 1 + amount);
        else set(root ? wrist : side.fingers[index - 1], side.fingers[index], amount);
        continue;
      }
      // 袖丈だけで回すと、鎖骨と上腕の境界で脇が開く。インナーはGNMの
      // 肩の重みをUV0.xの負の範囲に格納し、三角筋の補助骨を経由させる。
      const shoulderBlend = baseLayer && uv.getX(i) < 0;
      if (shoulderBlend) {
        const lift = -uv.getX(i);
        const clavicle = lift < 1;
        const rotation = lift - 1;
        const inner = rotation < 0.43;
        if (clavicle) set(this.torso, side.clavicle, lift);
        else if (inner) set(side.clavicle, side.deltoid, rotation / 0.43);
        else set(side.deltoid, shoulder, (rotation - 0.43) / 0.57);
        continue;
      }
      // UV1の脚区分で骨盤と太腿を切り替えると立位で腰の面が折れる。
      // インナーとスラックスは同じGNMの股関節ウェイトで曲げる。
      const hipBlend = hips && (hips.getX(i) > 0 || hips.getY(i) > 0);
      if (hipBlend) {
        const right = hips.getX(i);
        const left = hips.getY(i);
        // GNMの重みはFloat32で足した後に1を1ulp超えることがある。
        // 補数を負にして骨盤を逆方向に引かない。
        const thigh = Math.min(1, Math.max(left, right));
        set(this.pelvis, this.sides[left > right ? 1 : 0].leg.first, thigh);
        continue;
      }
      const shoe = mesh.userData.garment === "Bottoms" && !uv1;
      if (shoe || Math.abs(part) === 2) {
        const { first: hip, hinge: knee, tip: ankle } = side.leg;
        const t = shoe ? 1 : uv1.getY(i);
        const pivot = role === "AD" ? 0.5 : 22 / 36;
        const foot = t > 0.8;
        if (foot) {
          // パンプスでは裸足のUVとくるぶしの高さがずれる。脚全体の支点を動かすと
          // 着席時の膝までずれるため、ヒールの分だけ足の回転をすねの下端へ引き継ぐ。
          const pumpLeg = role === "AnchorF" && !shoe;
          fitPump?.(i, point, side.leg.end);
          const rise = point.y - side.leg.end.y;
          const heel = 0.046;
          const blend = (heel / Math.max(heel, rise)) * (1 - smoothstep(rise, heel, 0.17));
          set(knee, ankle, pumpLeg ? blend : smoothstep(t, 0.82, 1));
          continue;
        }
        const weight = smoothstep(t, pivot - 0.12, pivot + 0.12);
        // 太腿とすねを直に補間すると膝裏が潰れる。インナーとズボンに同じ中間骨を使う。
        const upper = weight < 0.5;
        if (!side.kneeFold) set(hip, knee, weight);
        else if (upper) set(hip, side.kneeFold, weight * 2);
        else set(side.kneeFold, knee, 2 * weight - 1);
        continue;
      }
      if (uv1 && part === 0 && mesh.name !== "Skin") {
        // 胸に鎖骨の寄与が現れる前に胴へ乗せ切る。服用の高さを共用すると
        // お辞儀で鎖骨側だけが先行する。3人のGNM重みは腰側が背丈の22%まで、
        // 鎖骨側が69%以上なので、その間だけ骨盤から胴へ連続的に移す。
        const height = (point.y - this.hips.y) / this.spine.y;
        const torsoWeight = baseLayer
          ? smoothstep(height, 0.23, 0.68)
          : smoothstep(point.y, role === "AD" ? 0.96 : 0.59, role === "AD" ? 1.34 : 1);
        set(this.pelvis, this.torso, torsoWeight);
        continue;
      }
      if (mesh.userData.garment === "Radio") {
        // 耳との間のたるみは胴の座標で解く。首にも付けると傾きが二重に掛かる。
        const cable = mesh.name === "Headset";
        const anchor = cable ? this.torso : this.pelvis;
        set(anchor, anchor, 0);
        continue;
      }
      const bodice = !uv1 && !uv;
      if (bodice) {
        const cuff = role !== "AD" && point.z > 0.25;
        const waist = role === "AD" ? 0.9 : 0.56;
        const armhole =
          smoothstep(Math.abs(point.x), 0.09, Math.abs(side.arm.start.x)) *
          smoothstep(point.y, side.arm.start.y - 0.18, side.arm.start.y - 0.014);
        if (cuff) set(elbow, elbow, 0);
        else if (armhole > 0) set(this.torso, side.clavicle, armhole);
        else set(this.pelvis, this.torso, smoothstep(point.y, waist, waist + 0.18));
        continue;
      }
      // 袖は肘の前後を含めて SleeveFit が肩座標で解く。
      if (!uv1) {
        set(shoulder, shoulder, 0);
        continue;
      }
      const t = uv1.getY(i);
      if (t < 0.14) set(side.clavicle, side.deltoid, smoothstep(t, 0.017, 0.14));
      else if (t < 0.35) set(side.deltoid, shoulder, smoothstep(t, 0.14, 0.315));
      else if (t < 0.56) set(shoulder, side.fold, smoothstep(t, 0.375, 0.56));
      else if (t < 0.78) set(side.fold, elbow, smoothstep(t, 0.56, 0.752));
      else set(elbow, wrist, side.wristWeight(point));
    }
    mesh.geometry.setAttribute("skinIndex", indices);
    mesh.geometry.setAttribute("skinWeight", weights);
    mesh.bind(this.skeleton, mesh.matrixWorld);
    // 初回描画時の着席姿勢だけでは伸ばした指先や立ち位置が範囲外になる。
    mesh.computeBoundingSphere();
    mesh.boundingSphere!.radius += 0.93;
  }

  private perform(dance: DancePose, pose: NewsPose) {
    const { pelvis, torso, sides } = this;
    const p = dance.joints;
    const origin = pelvis.position.copy(this.hips);
    const leg = sides[0].leg;
    const scale = leg.total / 121;
    origin.x += (0.65 * p[2] + 0.175 * (p[16] + p[18]) - 144) * scale;
    origin.z -= 0.035 + 0.05 * dance.bounce;
    const requested = leg.end.y + leg.total - 0.004 - 0.078 * dance.bounce;
    pelvis.rotation.z = clamp(dance.hips * 0.46, -0.13, 0.13);
    origin.y = requested;
    for (const side of sides) {
      // Unequal hip heights must be accounted for before solving the two chains.
      side.placeFoot(dance, this.hips);
      const base = this.chest.copy(side.leg.first.position).applyQuaternion(pelvis.quaternion).add(origin);
      const dx = side.leg.goal.x - base.x,
        dz = side.leg.goal.z - base.z;
      const reach = Math.sqrt(Math.max(0, (side.leg.total - 0.003) ** 2 - dx * dx - dz * dz));
      origin.y = Math.min(origin.y, side.leg.goal.y + reach - (base.y - origin.y));
    }
    const bank = clamp(dance.sway * 0.87 + dance.shoulders * 0.13, -0.56, 0.56);
    torso.rotation.set(pose.lean, pose.turn, bank, "ZXY");
    const world = this.chestRotation.copy(torso.quaternion);
    torso.quaternion.premultiply(this.parentInverse.copy(pelvis.quaternion).invert());
    torso.position.copy(this.spine).applyQuaternion(torso.quaternion);
    if (this.waist) {
      this.waist.position.z = 0;
      this.waist.quaternion.identity().slerp(torso.quaternion, 0.38);
    }
    this.chest.copy(this.spine).applyQuaternion(world).add(origin);
    const [yaw, pitch, roll, neckRoll] = dance.face;
    // 顔のランドマークから得た向きは正面カメラ基準。胴の傾きを二重に加えない。
    this.neck.rotation.set(
      0.32 * (pitch - pose.lean),
      0.34 * (yaw - pose.turn),
      clamp(neckRoll - bank, -0.32, 0.32),
      "ZXY"
    );
    this.head.rotation.set(pitch, yaw, roll, "ZXY");
    this.head.quaternion.premultiply(this.parentInverse.multiplyQuaternions(world, this.neck.quaternion).invert());
    const right = sides[0].dance(dance, pelvis, this.chest, world);
    const left = sides[1].dance(dance, pelvis, this.chest, world);
    // 手首の距離だけでは、指先が先に重なる瞬間を拾えない。人差し指の
    // 曲げに応じて掌から指先までの長さを見積もり、正面で重なる時だけ
    // 右手を手前に通す。片腕に避けさせると肘が跳ねるので前後に等分する。
    const flex = smoothstep(dance.hands[0][4] + dance.hands[1][4], 0.74, 1.44);
    const reach = 2 - 0.5 * flex;
    const wristR = sides[0].arm.goal,
      wristL = sides[1].arm.goal;
    const wrists = Math.hypot(wristL.x - wristR.x, wristL.y - wristR.y);
    const tips = left.lerpVectors(wristL, left, reach).sub(right.lerpVectors(wristR, right, reach));
    const approach = 1 - smoothstep(Math.min(wrists, Math.hypot(tips.x, tips.y)), 0.08, 0.293);
    const depth = clamp(0.11 - 0.037 * flex + tips.z, 0, 0.19);
    const separation = Math.max(0.145 * dance.handPass, approach * depth);
    sides[0].solveDanceArm(separation / 2);
    sides[1].solveDanceArm(-separation / 2);
  }

  update(breath: number, pose: NewsPose, presenterCard?: THREE.Group) {
    this.articulate(breath, pose, presenterCard);
    // 布は間引けても、肩座標の腕と手首ボーンの掌が別フレームだと紙をめくる瞬間に離れる。
    for (const fit of this.forearms) fit();
  }

  private articulate(breath: number, pose: NewsPose, presenterCard?: THREE.Group) {
    this.atDesk = deskSupport(pose);
    this.hasChair = !!pose.chair;
    if (pose.dance) return this.perform(pose.dance, pose);
    this.neck.quaternion.identity();
    this.pelvis.quaternion.identity();
    const origin = this.pelvis.position.copy(this.hips);
    origin.x += pose.shift;
    origin.y -= Math.abs(pose.shift) * 0.19;
    const leg = this.sides[0].leg;
    const weight = pose.walkOn?.strideWeight ?? (pose.walking ? 1 : 0);
    const upright = this.waist ? Math.max(0, pose.stand) * (1 - weight) : 0;
    if (pose.stand >= 0) {
      const seated = this.card ? 0.562 : this.hips.y;
      let reach = leg.total - (pose.tpose ? 0.003 : 0.012 + weight * 0.022);
      const onHeels = this.waist && pose.tpose;
      if (onHeels) {
        const dx = Math.abs(leg.end.x) - heelInset - Math.abs(leg.start.x);
        const dz = 0.016 - hipAdvance - heelSetback;
        reach = Math.sqrt((leg.total - 0.00022) ** 2 - dx ** 2 - dz ** 2);
      }
      const height = leg.end.y + reach;
      origin.y = lerp(seated, height, pose.stand);
      const ankles = (leg.end.z + this.sides[1].leg.end.z) * 0.5;
      origin.z = lerp(this.card ? ankles - 0.38 : this.hips.z, ankles - 0.016, pose.stand) + hipAdvance * upright;
      if (pose.walking) {
        origin.y -= weight * 0.021 * Math.cos((pose.cycles - 0.024) * 4 * Math.PI);
      }
    }
    // ヒールで立つと腰椎から胸椎にかけて反る。顔まで一緒に上を
    // 向かせないよう首で戻し、骨盤から胸郭へ連続的に重みを移す。
    if (this.waist) {
      this.waist.position.z = 0.019 * upright;
      this.waist.rotation.set(pose.lean * 0.38, pose.turn * 0.38, 0, "YXZ");
    }
    const arch = 0.096 * upright;
    this.neck.rotation.x = arch;
    this.torso.rotation.set(pose.lean - arch, pose.turn, 0, "YXZ");
    this.torso.position.copy(this.spine).applyQuaternion(this.torso.quaternion);
    this.torso.position.z += thoracicAdvance * upright;
    this.chest.addVectors(origin, this.torso.position);
    const releaseCard = this.card?.userData.releaseGrip === true || pose.holdCard === false;
    if (this.card && this.cardOrigin) {
      this.card.visible = !pose.tpose && !releaseCard;
      this.card.position.x = this.cardOrigin.x;
      this.card.position.z = this.cardOrigin.z;
      this.card.position.sub(this.hips).applyQuaternion(this.torso.quaternion).add(origin);
      this.card.position.z += thoracicAdvance * upright;
      this.card.quaternion.premultiply(this.torso.quaternion);
    }
    // AD は静止時の手首が既に紙を握っている。持ち主をキャスターに切り替えた
    // ときだけ腕を下ろし、脚や重心には立ち上がる動作を適用しない。
    const lowerHands = this.card && releaseCard && pose.stand < 0;
    const armPose = lowerHands ? { ...pose, stand: 1 } : pose;
    const resting = this.atDesk && this.studioBlouse?.visible && !presenterCard && !pose.tpose;
    const rest = resting ? 1 - smoothstep(pose.stand, 0, 0.5) : 0;
    for (const side of this.sides) {
      side.step(pose, this.pelvis);
      side.move(
        armPose,
        breath,
        this.head.rotation.y,
        this.chest,
        this.torso.quaternion,
        presenterCard ?? (releaseCard ? undefined : this.card),
        rest
      );
    }
    // 頭だけでうつむくと顎下の面が折り返す。腕と視線に使う向きを
    // 決めた後に首にも回転を分配し、顔と機材の絶対角度を保つ。
    if (this.card) {
      this.neck.quaternion.slerp(this.head.quaternion, 0.4);
      this.head.quaternion.premultiply(this.parentInverse.copy(this.neck.quaternion).invert());
    }
    const leadIn = pose.walkOn;
    if (!leadIn?.first?.dance || !leadIn.ready) return;
    // 収録した最初の足・手の位置まで先に構える。歩行と踊りでIKの目標空間が
    // 違うため、両方を解いてから各関節のローカル回転を補間する。
    this.transition ??= [...this.skeleton.bones, this.head].map(joint => ({
      joint,
      position: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
    }));
    for (const { joint, position, rotation } of this.transition) {
      position.copy(joint.position);
      rotation.copy(joint.quaternion);
    }
    this.perform(leadIn.first.dance, leadIn.first);
    for (const { joint, position, rotation } of this.transition) {
      joint.position.lerp(position, 1 - leadIn.ready);
      joint.quaternion.slerp(rotation, 1 - leadIn.ready);
    }
  }

  dispose() {
    this.skeleton.dispose();
  }
}
