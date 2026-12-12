import * as THREE from "three";
import { FLAG_SIZE } from "./flag";
import type { SoftBody, SoftBodyWorld } from "./softBodyPhysics";
import type { CourseWind } from "./wind";

// 旗の布を物理エンジン（softBodyPhysics.ts の Jolt Physics）で動かす。
// 布は格子の点を三角形の面でつなぎ、伸び・せん断・曲げ（二面角）の拘束で布らしい硬さにする。竿の側の列は竿に固定する。
// 空気との相対速度から各面に力を加え、布の折れ方は拘束と重力で決まる。

const COLUMNS = 10;
const ROWS = 6;
const STEP = 1 / 60;
const AREA = FLAG_SIZE.width * FLAG_SIZE.height;
const INV_MASS = COLUMNS * ROWS / (0.18 * AREA); // 180 g/m²
const AIR_DENSITY = 1.2;
const TANGENTIAL_DRAG = 0.09;

const vertexIndex = (column: number, row: number) => row * COLUMNS + column;

export interface ClothFlagHandle {
  dispose: () => void;
}

class ClothFlag {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly body: SoftBody;
  private readonly pin = new THREE.Vector3();
  private readonly air = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly edge = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly relative = new THREE.Vector3();
  private readonly impulses = new Float32Array(COLUMNS * ROWS * 3);
  private readonly dragWeights = new Float32Array(COLUMNS * ROWS);
  private readonly positions = new Float32Array(COLUMNS * ROWS * 3);
  private readonly velocities = new Float32Array(COLUMNS * ROWS * 3);
  private readonly faces: number[] = [];
  /** 面ごとの、竿からの距離（0 = 竿の側、1 = 先端）。はためきの波の位相に使う */
  private readonly faceAlong: number[] = [];
  /** 旗ごとにはためきの位相をずらす */
  private phase = Math.random() * 2 * Math.PI;

  constructor(
    world: SoftBodyWorld,
    private readonly anchor: THREE.Object3D,
    material: THREE.Material,
    downwind: THREE.Vector3
  ) {
    const vertices = this.restPositions(downwind).map((position, i) => ({
      position,
      // 竿の側の列は竿に固定する
      invMass: i % COLUMNS === 0 ? 0 : INV_MASS,
    }));
    for (let row = 0; row < ROWS - 1; row += 1) {
      for (let column = 0; column < COLUMNS - 1; column += 1) {
        const a = vertexIndex(column, row);
        const b = vertexIndex(column + 1, row);
        const c = vertexIndex(column, row + 1);
        const d = vertexIndex(column + 1, row + 1);
        this.faces.push(a, c, b, b, c, d);
        const along = (column + 0.5) / (COLUMNS - 1);
        this.faceAlong.push(along, along);
      }
    }
    this.body = world.createSoftBody(
      vertices,
      // 弱い風では垂れ下がるよう、せん断と曲げは柔らかめにする（伸びだけは硬く）
      { vertexRadius: 0.01, iterations: 6, cloth: { compliance: 1e-5, shearCompliance: 5e-4, bendCompliance: 250 } },
      (builder) => {
        for (let i = 0; i < this.faces.length; i += 3) builder.face(this.faces[i], this.faces[i + 1], this.faces[i + 2]);
      }
    );

    const uvs = new Float32Array(COLUMNS * ROWS * 2);
    for (let row = 0; row < ROWS; row += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const i = vertexIndex(column, row);
        // 竿の側 u = 0 → 先端 1、上端 v = 1 → 下端 0（旗の絵の向き）
        uvs[i * 2] = column / (COLUMNS - 1);
        uvs[i * 2 + 1] = 1 - row / (ROWS - 1);
      }
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aFlagUv", new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(this.faces);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.anchor.getWorldPosition(this.mesh.position);
    this.body.setOrigin(this.mesh.position);
    this.sync();
  }

  /** 竿から風下へ水平に広げた形 */
  private restPositions(downwind: THREE.Vector3) {
    const flat = new THREE.Vector3(downwind.x, 0, downwind.z);
    if (flat.lengthSq() < 1e-6) flat.set(1, 0, 0);
    flat.normalize();
    const result: THREE.Vector3[] = [];
    for (let row = 0; row < ROWS; row += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const u = column / (COLUMNS - 1);
        const v = row / (ROWS - 1);
        // 完全な平面から始めると、無風時に面内の重力だけでは折り目が生まれにくい。
        const fold = 0.045 * u * Math.sin(v * 2 * Math.PI + u);
        result.push(new THREE.Vector3(
          flat.x * u * FLAG_SIZE.width - flat.z * fold,
          -v * FLAG_SIZE.height,
          flat.z * u * FLAG_SIZE.width + flat.x * fold
        ));
      }
    }
    return result;
  }

  beforeStep(dt: number, time: number, wind: CourseWind) {
    const target = this.anchor.getWorldPosition(this.pin);
    const poleMoved = !this.mesh.position.equals(target);
    if (poleMoved) {
      this.mesh.position.copy(target);
      this.body.setOrigin(target);
    }
    const air = wind.sample(target, time, this.air);
    const windSpeed = air.length();
    this.side.set(-air.z, 0, air.x).normalize();
    // 瞬間風速を経過時間に掛けると、突風や長いレースで波の位相が飛ぶ。
    this.phase = (this.phase + dt * (2 + 2.2 * windSpeed)) % (2 * Math.PI);
    const p = this.positions;
    const v = this.velocities;
    const point = this.point;
    for (let i = 0; i < this.body.count; i += 1) {
      this.body.getPosition(i, point);
      p[i * 3] = point.x;
      p[i * 3 + 1] = point.y;
      p[i * 3 + 2] = point.z;
      this.body.getVelocity(i, point);
      v[i * 3] = point.x;
      v[i * 3 + 1] = point.y;
      v[i * 3 + 2] = point.z;
    }
    const dv = this.impulses;
    dv.fill(0);
    this.dragWeights.fill(0);
    const e1 = this.edge;
    const normal = this.normal;
    const relative = this.relative;
    for (let f = 0; f < this.faces.length; f += 3) {
      const a = this.faces[f];
      const b = this.faces[f + 1];
      const c = this.faces[f + 2];
      e1.set(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]);
      normal.set(p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]);
      normal.cross(e1);
      const doubleArea = normal.length();
      if (doubleArea < 1e-8) continue;
      normal.divideScalar(doubleArea);
      const along = this.faceAlong[f / 3];
      const wake = windSpeed * 0.10 * along * Math.sin(this.phase - 4.8 * along);
      relative.copy(air).addScaledVector(this.side, wake);
      relative.x -= (v[a * 3] + v[b * 3] + v[c * 3]) / 3;
      relative.y -= (v[a * 3 + 1] + v[b * 3 + 1] + v[c * 3 + 1]) / 3;
      relative.z -= (v[a * 3 + 2] + v[b * 3 + 2] + v[c * 3 + 2]) / 3;
      const k = 0.5 * AIR_DENSITY * (doubleArea / 2) * relative.length() * INV_MASS * dt / 3;
      const normalSpeed = normal.dot(relative);
      relative.multiplyScalar(TANGENTIAL_DRAG).addScaledVector(normal, (1 - TANGENTIAL_DRAG) * normalSpeed);
      const { x: fx, y: fy, z: fz } = relative;
      for (const i of [a, b, c]) {
        this.dragWeights[i] += k;
        dv[i * 3] += fx * k;
        dv[i * 3 + 1] += fy * k;
        dv[i * 3 + 2] += fz * k;
      }
    }
    for (let i = 0; i < this.body.count; i += 1) {
      if (i % COLUMNS === 0) continue;
      // 複数の面から抗力を受けても、一度に相対風速を追い越さないよう陰的に減衰させる。
      const damping = 1 / (1 + this.dragWeights[i]);
      this.body.addVelocity(i, dv[i * 3] * damping, dv[i * 3 + 1] * damping, dv[i * 3 + 2] * damping);
    }
  }

  /** 物理で動いた点を描画用の頂点へ写し、法線を作り直す */
  sync() {
    const point = this.point;
    for (let i = 0; i < this.body.count; i += 1) {
      this.body.getPosition(i, point);
      this.positions[i * 3] = point.x;
      this.positions[i * 3 + 1] = point.y;
      this.positions[i * 3 + 2] = point.z;
    }
    this.geometry.getAttribute("position").needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  dispose() {
    this.body.dispose();
    this.geometry.dispose();
    this.mesh.removeFromParent();
  }
}

/**
 * 物理で動かす旗をまとめる。各メッシュの原点が旗竿の留め具になる
 */
export class ClothFlags {
  readonly group = new THREE.Group();
  private readonly flags = new Set<ClothFlag>();
  private remainder = 0;

  constructor(
    private readonly world: SoftBodyWorld,
    private readonly wind: CourseWind
  ) {}

  /**
   * 旗を足す
   * @param anchor 竿の上端（布の竿の側の上の角）。竿は鉛直に立っているものとする
   * @param material 物理用の旗のマテリアル（createFlagMaterial の simulated）
   */
  create(anchor: THREE.Object3D, material: THREE.Material): ClothFlagHandle {
    anchor.updateWorldMatrix(true, false);
    const downwind = this.wind.sample(anchor.getWorldPosition(new THREE.Vector3()), 0, new THREE.Vector3());
    const flag = new ClothFlag(this.world, anchor, material, downwind);
    this.flags.add(flag);
    this.group.add(flag.mesh);
    return {
      dispose: () => {
        if (!this.flags.delete(flag)) return;
        flag.dispose();
      },
    };
  }

  update(dt: number, time: number) {
    const paused = dt <= 0 || this.flags.size === 0;
    if (paused) return;
    // タブ復帰時の長い空白は捨てる。風の力と Jolt は同じ固定刻みで進める。
    this.remainder += Math.min(dt, 0.1);
    const steps = Math.floor((this.remainder + 1e-9) / STEP);
    if (steps === 0) return;
    for (let i = 0; i < steps; i++) {
      this.remainder -= STEP;
      for (const flag of this.flags) flag.beforeStep(STEP, time - this.remainder, this.wind);
      this.world.step(STEP);
    }
    for (const flag of this.flags) flag.sync();
  }

  dispose() {
    for (const flag of this.flags) flag.dispose();
    this.flags.clear();
  }
}
