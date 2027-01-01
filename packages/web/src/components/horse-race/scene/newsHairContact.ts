import * as THREE from "three";
import { fitEarPads } from "./newsEquipment";
import type { Person } from "./newsHead";

const { clamp, smoothstep } = THREE.MathUtils;

// 髪は頭部のローカル座標で揺れる。襟と肩の判定まで頭と一緒に
// 回すと、お辞儀や横を向いたときに毛先が襟の内側へ入ってしまう。
export class HairContact {
  private readonly intoChest = new THREE.Matrix4();
  private readonly intoHead = new THREE.Matrix4();
  private readonly shoulder = new THREE.Vector3();
  private readonly other = new THREE.Vector3();
  private readonly near = new THREE.Vector3();
  private readonly left = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly delta = new THREE.Vector3();
  private readonly earphone?: THREE.Object3D;
  private readonly pads?: ReturnType<typeof fitEarPads>;
  private torso?: THREE.Object3D;
  private armL?: THREE.Object3D;
  private armR?: THREE.Object3D;
  private readonly neckRadius: number;
  private readonly back: number;
  private collarTop = 0;
  private readonly collar = new THREE.Vector4();
  private equipment = false;

  constructor(
    private readonly person: Person,
    private readonly head: THREE.Object3D,
    private readonly body: THREE.Group
  ) {
    this.neckRadius = person === "AnchorF" ? 0.05 : person === "AD" ? 0.054 : 0.057;
    this.back = person === "AD" ? -0.004 : -0.008;
    this.earphone = head.children.find(child => child.name === "Headset");
    this.pads = fitEarPads(head);
  }

  // 耳当てのメッシュがない旧モデルは楕円近似の CPU 判定を残す。
  get canBindGuides() {
    return !this.earphone || !!this.pads;
  }

  // 複数の毛で共有する格子の変位だけを送る。表と裏の2頂点は必ず同じ
  // 格子点を参照させる。
  bindGuides(
    material: THREE.ShaderMaterial,
    geometry: THREE.BufferGeometry,
    particles: THREE.Vector3[],
    indices: Uint16Array,
    weights: Float32Array
  ) {
    const count = indices.length * 2;
    const ids = new Uint8Array(count);
    const gains = new Float32Array(count);
    for (let i = 0; i < indices.length; i += 4) {
      for (let k = 0; k < 4; k++) {
        const a = i * 2 + k;
        ids[a] = ids[a + 4] = indices[i + k];
        gains[a] = gains[a + 4] = weights[i + k];
      }
    }
    geometry.setAttribute("hairIndices", new THREE.BufferAttribute(ids, 4));
    geometry.setAttribute("hairWeights", new THREE.BufferAttribute(gains, 4));
    material.defines.HAIR_PARTICLES = particles.length;
    this.pads?.bindGuides(material, geometry);
    Object.assign(material.uniforms, {
      guideOffset: { value: particles },
      intoChest: { value: this.intoChest },
      intoHead: { value: this.intoHead },
      shoulderL: { value: this.left },
      shoulderR: { value: this.right },
      collar: { value: this.collar },
    });
  }

  update() {
    // リグの親子関係は衣装を読み込んだ後に決まる。
    this.torso ??= this.body.getObjectByName("Torso");
    this.armL ??= this.body.getObjectByName("ShoulderL");
    this.armR ??= this.body.getObjectByName("ShoulderR");
    this.equipment = !!this.earphone?.visible;
    if (!this.torso) return;
    this.head.updateWorldMatrix(true, false);
    const inverse = this.intoHead.copy(this.torso.matrixWorld).invert();
    this.intoChest.multiplyMatrices(inverse, this.head.matrixWorld);
    const span = this.person === "AnchorF" ? 0.159 : 0.175;
    this.left.set(span, 0, 0);
    this.right.set(-span, 0, 0);
    if (this.armL) this.armL.getWorldPosition(this.left).applyMatrix4(inverse);
    if (this.armR) this.armR.getWorldPosition(this.right).applyMatrix4(inverse);
    this.intoHead.copy(this.intoChest).invert();
    const blouse = this.body.children.find(child => child.name === "StudioBlouse");
    const covered = this.body.children.some(child => child.userData.layer === "clothes" && child.visible);
    this.collarTop = !covered ? 0 : blouse?.visible ? 0.082 : this.person === "AD" ? 0.059 : 0.073;
    this.collar.set(this.collarTop, this.neckRadius, this.back, this.person === "AnchorF" ? 0.058 : 0.063);
  }

  // ヘッドバンドは頭に固定。外へ押し出すと髪が機材を覆うので、
  // バンドの内周と耳当ての内面までに毛束の動ける範囲を絞る。
  private headset(p: THREE.Vector3, rest?: ArrayLike<number>, start = 0) {
    this.pads?.project(p, rest, start);
    const dy = p.y - 0.131,
      dz = p.z - 0.008;
    const reach = this.pads ? 0.017 : 0.014;
    const band = Math.abs(dz) < reach && dy > 0;
    if (band) {
      const r = Math.hypot(p.x / 0.086, dy / 0.116);
      const influence = 1 - smoothstep(Math.abs(dz), this.pads ? 0.011 : 0.007, reach);
      const inside = this.pads ? 0.993 : 1;
      const scale = 1 - influence * Math.max(0, 1 - inside / Math.max(r, 0.001));
      p.x *= scale;
      p.y = 0.131 + dy * scale;
    }
    if (this.pads) return;
    const cup = p.x > 0;
    const section = cup
      ? ((p.y - 0.103) / 0.038) ** 2 + ((p.z - 0.013) / 0.029) ** 2
      : (dy / 0.015) ** 2 + (dz / 0.017) ** 2;
    if (section >= 1) return;
    const edge = (cup ? 0.1 : 0.094) - (cup ? 0.011 : 0.006) * Math.sqrt(1 - section) - 0.001;
    p.x = Math.sign(p.x) * Math.min(Math.abs(p.x), edge);
  }

  project(p: THREE.Vector3, padding: number, rest?: ArrayLike<number>, start = 0) {
    if (this.equipment) this.headset(p, rest, start);
    const clear = !this.torso || p.y > 0.118;
    if (clear) return;
    const point = this.near.copy(p).applyMatrix4(this.intoChest);
    const height = point.y;
    if (height > 0.143) return;
    const end = point.x > 0 ? this.left : this.right;
    const axis = this.shoulder.copy(end);
    const u = clamp(point.dot(axis) / Math.max(1e-6, axis.lengthSq()), 0, 1);
    const center = this.other.copy(axis).multiplyScalar(u);
    // 肩の上面から袖山への丸み。接線方向の速度は残す。
    const delta = this.delta.subVectors(point, center);
    const radius = (this.person === "AnchorF" ? 0.058 : 0.063) + padding;
    const distance = delta.lengthSq();
    if (distance < radius * radius) {
      delta.y = Math.max(delta.y, 0.001);
      point.copy(center).addScaledVector(delta.normalize(), radius);
    }
    // 襟の縁を丸め、首と布の接触位置を連続につなぐ。
    const collar = this.collarTop > 0 ? 1 - smoothstep(point.y, this.collarTop - 0.005, this.collarTop + 0.006) : 0;
    const neck = this.neckRadius + 0.0125 * collar + padding;
    const offset = point.z - this.back;
    const r = Math.hypot(point.x, offset);
    const inside = r < neck && point.y < 0.129;
    if (inside) {
      const blend = 1 - smoothstep(point.y, 0.102, 0.129);
      const reach = 1 + blend * (neck / Math.max(r, 0.0001) - 1);
      point.x *= reach;
      point.z = this.back + offset * reach;
    }
    p.copy(point).applyMatrix4(this.intoHead);
  }
}
