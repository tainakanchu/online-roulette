import * as THREE from "three";
import { complete, type Schedule } from "./newsAssembly";
import type { Person } from "./newsHead";
import { HairContact } from "./newsHairContact";
import { AirSurface, stillAir, type NewsWind, type SurfaceKind } from "./newsWind";

const STEP = 1 / 120;
const gravityStep = -9.81 * STEP * STEP;
const TAU = 2 * Math.PI;
const { smoothstep, clamp } = THREE.MathUtils;

const garments = new Set(["JacketF", "SuitM", "Tie", "Blouse", "Shirt", "StaffShirt"]);

// 圧縮配信・試着用の未圧縮GLBのどちらでも、物理演算には単位を復元した成分を使う。
function packed(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
  const { array } = attribute;
  const direct = attribute instanceof THREE.BufferAttribute && array instanceof Float32Array && !attribute.normalized;
  if (direct) return array;
  const size = attribute.itemSize;
  const values = new Float32Array(attribute.count * size);
  for (let i = 0; i < attribute.count; i++)
    for (let j = 0; j < size; j++) values[i * size + j] = attribute.getComponent(i, j);
  return values;
}

// 毛の太さは投影時に与えるので、ガイドの左右は同じ位置と拘束を共有する。
// 独立した毛先や縫い合わせ前の布までまとめないよう読込時に両端を確認する。
function pairedGuides(rest: Float32Array, uv: Float32Array, contact?: Float32Array) {
  const unpaired = rest.length % 6 !== 0;
  if (unpaired) return false;
  for (let i = 0; i < rest.length / 3; i += 2) {
    const differentLength = uv[2 * i + 1] !== uv[2 * i + 3];
    if (differentLength) return false;
    for (let k = 3 * i; k < 3 * i + 3; k++) {
      const separate = rest[k] !== rest[k + 3];
      if (separate) return false;
    }
    if (!contact) continue;
    for (let k = 4 * i; k < 4 * i + 4; k++) {
      const differentSurface = contact[k] !== contact[k + 4];
      if (differentSurface) return false;
    }
  }
  return true;
}

class Particle {
  readonly position: THREE.Vector3;
  readonly previous: THREE.Vector3;
  readonly target: THREE.Vector3;
  readonly offset = new THREE.Vector3();
  readonly airForce = new THREE.Vector3();
  readonly radial = new THREE.Vector3();

  constructor(
    readonly rest: THREE.Vector3,
    readonly pinned: boolean
  ) {
    this.position = rest.clone();
    this.previous = rest.clone();
    this.target = rest.clone();
  }
}

interface Link {
  a: Particle;
  b: Particle;
  length: number;
  alpha: number;
  denominator: number;
  multiplier: number;
}

// 毛束の中心線、布の縦糸・横糸・斜め方向の長さを拘束する。描画用の
// 高密度な三角形を直接解くと、端末によってサブステップ数が足りなくなる。
class Lattice {
  readonly points: Particle[] = [];
  private readonly sleeves: Lattice[] = [];
  private readonly stitches: { root: Particle; panel: Particle }[] = [];
  private readonly rowFrames: THREE.Quaternion[] = [];
  private readonly air: AirSurface;
  private readonly links: Link[] = [];
  private readonly deform: (() => void)[] = [];
  private readonly separations: { a: Particle; b: Particle; minimum: number }[] = [];
  private readonly delta = new THREE.Vector3();
  private readonly inverse = new THREE.Quaternion();
  private readonly frame = new THREE.Quaternion();
  private readonly bottom = new THREE.Quaternion();
  private readonly gravity: THREE.Vector3[] = [];
  private root?: THREE.Object3D;
  private end?: THREE.Object3D;
  private readonly velocity = new THREE.Vector3();
  private readonly lastOrigin = new THREE.Vector3();
  private readonly inertia = new THREE.Vector3();
  private readonly knees = ["KneeR", "KneeL"].map(name => ({
    name,
    bone: undefined as THREE.Object3D | undefined,
    previous: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    acceleration: new THREE.Vector3(),
  }));
  private readonly inertiaPoint = new THREE.Vector3();
  private readonly next = new THREE.Vector3();
  private initialized = false;

  constructor(
    private readonly kind: SurfaceKind,
    readonly columns: number,
    readonly rows: number,
    rest: (angle: number, t: number) => THREE.Vector3,
    cuff = false,
    private readonly upper = "Torso",
    private readonly lower = upper,
    private readonly joined = false
  ) {
    for (let i = 0; i <= rows; i++) {
      this.gravity.push(new THREE.Vector3());
      if (joined) this.rowFrames.push(new THREE.Quaternion());
      const center = new THREE.Vector3();
      for (let j = 0; j < columns; j++) {
        const a = new Particle(
          rest((TAU * j) / columns, i / rows),
          (!joined && i === 0) || (cuff && i === rows) || (kind === "front" && j === columns - 1)
        );
        this.points.push(a);
        center.add(a.rest);
      }
      center.multiplyScalar(1 / columns);
      for (let j = 0; j < columns; j++) {
        const a = this.points[i * columns + j];
        a.radial.subVectors(a.rest, center).normalize();
      }
    }
    this.air = new AirSurface(this.points, columns, kind);
    const blouse = kind === "blouse";
    const shear = blouse ? 0.14 : 0.28;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < columns; j++) {
        const k = i * columns + j;
        const next = i * columns + ((j + 1) % columns);
        this.link(k, k + columns, 0.95);
        if (kind === "hair") {
          // 2 区間をまたぐ曲げ拘束で、毛先が折り返すのを抑える。
          if (i + 2 <= rows) this.link(k, k + 2 * columns, 0.24);
          const a = this.points[k + columns],
            b = this.points[next + columns];
          this.separations.push({ a, b, minimum: a.rest.distanceTo(b.rest) * 0.73 });
          continue;
        }
        if (i + 2 <= rows) this.link(k, k + 2 * columns, blouse ? 0.09 : 0.18);
        const openEdge = (kind === "tie" || kind === "front") && j === columns - 1;
        if (openEdge) continue;
        this.link(k + columns, next + columns, 0.68);
        this.link(k, next + columns, shear);
        this.link(next, k + columns, shear);
      }
    }
  }

  resume(rotation?: THREE.Quaternion) {
    this.initialized = false;
    this.velocity.set(0, 0, 0);
    this.inertia.set(0, 0, 0);
    for (const joint of this.knees) {
      joint.velocity.set(0, 0, 0);
      joint.acceleration.set(0, 0, 0);
    }
    for (const { position, previous } of this.points) {
      if (rotation) position.applyQuaternion(rotation);
      previous.copy(position);
    }
    for (const sleeve of this.sleeves) sleeve.resume();
  }

  // 重力の向きはスタジオに固定する。袖は肘の上下で別々の座標系を使う。
  orient(body: THREE.Group, elapsed: number, chest?: THREE.Quaternion) {
    this.root ??= body.getObjectByName(this.upper) ?? body;
    this.end ??= this.lower === this.upper ? this.root : (body.getObjectByName(this.lower) ?? this.root);
    this.root.getWorldQuaternion(this.frame).invert();
    this.end.getWorldQuaternion(this.bottom).invert();
    const front = this.kind === "front" || this.kind === "skirt";
    if (front) {
      const origin = this.root.getWorldPosition(this.delta);
      if (this.initialized) {
        const dt = Math.max(elapsed, STEP);
        const next = origin
          .clone()
          .sub(this.lastOrigin)
          .multiplyScalar(1 / dt);
        this.inertia
          .subVectors(this.velocity, next)
          .multiplyScalar(1 / dt)
          .clampLength(0, 10)
          .applyQuaternion(this.frame);
        this.velocity.copy(next);
      }
      if (this.kind === "skirt") {
        const dt = Math.max(elapsed, STEP);
        for (const joint of this.knees) {
          joint.bone ??= body.getObjectByName(joint.name);
          if (!joint.bone) continue;
          const point = joint.bone.getWorldPosition(this.inertiaPoint);
          if (this.initialized) {
            const next = this.next.subVectors(point, joint.previous).multiplyScalar(1 / dt);
            joint.acceleration
              .subVectors(joint.velocity, next)
              .multiplyScalar(1 / dt)
              .clampLength(0, 15)
              .applyQuaternion(this.frame);
            joint.velocity.copy(next);
          }
          joint.previous.copy(point);
        }
      }
      this.lastOrigin.copy(origin);
      this.initialized = true;
    }
    for (let i = 0; i <= this.rows; i++) {
      const t = smoothstep(i / this.rows, 0.38, 0.74);
      this.inverse.slerpQuaternions(this.frame, this.bottom, t);
      if (chest) {
        this.inverse.slerp(chest, 1 - smoothstep(i / this.rows, 0, 0.25));
        this.rowFrames[i].copy(this.inverse);
      }
      this.gravity[i].set(0, gravityStep, 0).applyQuaternion(this.inverse);
      if (front) this.gravity[i].addScaledVector(this.inertia, STEP * STEP);
    }
    for (const arm of this.sleeves) arm.orient(body, elapsed, this.frame);
  }

  // 袖の先頭リングは胴の穴と同じ頂点。自由端にすると腕を上げた時に
  // 袖側の張力が身頃に伝わらず、固定端にすると縫い目だけ動かなくなる。
  sew(arm: Lattice, shoulder: number, center: number) {
    this.sleeves.push(arm);
    for (const root of arm.points.slice(0, arm.columns)) {
      const { x, y, z } = root.rest;
      const u = (Math.atan2(x * 0.53, z - center) / TAU + 1) % 1;
      const col = Math.round(u * this.columns) % this.columns;
      const row = clamp(Math.round(((shoulder - y) / 0.32) * this.rows), 0, this.rows);
      this.stitches.push({ root, panel: this.points[row * this.columns + col] });
    }
  }

  private link(i: number, j: number, stiffness: number) {
    const a = this.points[i],
      b = this.points[j];
    if (a.pinned && b.pinned) return;
    const compliance = (1 / stiffness - 1) * 0.00008;
    const alpha = compliance / (STEP * STEP);
    // 固定点と質量は着付け後に変わらない。逆数の乗算にすると反復の丸めが変わる。
    const denominator = (a.pinned || b.pinned ? 1 : 2) + alpha;
    this.links.push({ a, b, alpha, denominator, multiplier: 0, length: a.rest.distanceTo(b.rest) });
  }

  // 変形前の頂点を残す。動いた表面に静止した模様を投影すると繊維が滑る。
  bind(
    geometry: THREE.BufferGeometry,
    shoulder: number,
    center: number,
    right?: Lattice,
    hair?: { obstacle: HairContact; eyeY: number; cap: boolean; sideburns: boolean; fibers?: THREE.ShaderMaterial },
    collar?: "fitted" | "pinned"
  ) {
    const tucked = this.sleeves.length === 2;
    const particles = right ? this.points.concat(right.points) : this.points.concat(...this.sleeves.map(s => s.points));
    const obstacle = hair?.obstacle;
    const rest = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    const contact = geometry.getAttribute("_contact");
    const tip = new THREE.Vector3();
    const margin = geometry instanceof THREE.InstancedBufferGeometry ? 0.0028 : 0.0014;
    const position = new THREE.Float32BufferAttribute(new Float32Array(rest.count * 3), 3);
    position.setUsage(THREE.DynamicDrawUsage);
    // 袖を縫った身頃には腕の動きが伝わる。着付けの変位を次の
    // 物理ステップの初期値に混ぜると、風や重力による揺れと区別できない。
    const simulated = this.kind === "sleeve" || tucked || collar === "fitted";
    geometry.setAttribute("position", simulated ? position.clone() : position);
    if (simulated) geometry.setAttribute("simulatedPosition", position);
    geometry.setAttribute("restPosition", rest);
    const stride = tucked ? 8 : 4;
    const source = packed(rest),
      coords = hair && packed(uv),
      surface = contact && packed(contact);
    const paired = coords && geometry instanceof THREE.InstancedBufferGeometry && pairedGuides(source, coords, surface);
    const step = paired ? 2 : 1;
    const output = position.array;
    output.set(source);
    const indices = new Uint16Array((rest.count / step) * stride);
    const weights = new Float32Array(indices.length);
    const cut = geometry.getAttribute("_cloth");
    for (let i = 0, index = 0; i < rest.count; i += step, index += stride) {
      const x = source[i * 3],
        y = source[i * 3 + 1],
        z = source[i * 3 + 2];
      const angle = this.kind === "hair" ? Math.atan2(x, z) : Math.atan2(x * 0.53, z - center);
      const u = right || this.kind === "skirt" ? uv.getX(i) * this.columns : ((angle / TAU + 1) % 1) * this.columns;
      const t = tucked ? (shoulder - y) / 0.32 : this.kind === "torso" ? (shoulder - y) / 0.49 : uv.getY(i);
      const v = clamp(t, 0, 1) * this.rows;
      const row = Math.min(Math.floor(v), this.rows - 1);
      const col = Math.floor(u);
      const base = row * this.columns + (right && x > 0 ? this.points.length : 0);
      // 袖の縫い目は u=0 と u=1 が同じ粒子を参照する。
      const a = base + (col % this.columns);
      const b = base + ((col + 1) % this.columns);
      const s = u - col,
        f = v - row;
      // 前髪の下地は額に折り返す。襟足や上に重なる毛先まで固定すると風になびかない。
      const hairline =
        hair?.cap && contact
          ? smoothstep(t, 0.62, 0.9) *
            smoothstep(y - hair.eyeY, 0, 0.015) *
            smoothstep(z, 0.018, 0.04) *
            (1 - smoothstep(contact.getW(i), 0, 0.008))
          : 0;
      // 短い産毛も毛先の UV は 1 になる。長い襟足と同じだけ動かすと頭頂で跳ね上がる。
      const crown = hair ? smoothstep(y - hair.eyeY, 0.014, 0.088) : 0;
      // 耳の前だけを押さえると、短いもみあげに繋がる耳輪の上の下地が風で浮く。
      const sideburn = hair?.sideburns
        ? smoothstep(Math.abs(x), 0.049, 0.059) *
          (1 - smoothstep(y - hair.eyeY, 0.006, 0.032)) *
          smoothstep(z, -0.037, -0.017) *
          (1 - smoothstep(z, 0.054, 0.074))
        : 0;
      // カフス・手元と着座部は動かさない。毛束は生え際で頭皮から離さない。
      const sleeveWeight = tucked ? cut.getX(i) : 0;
      let gain = tucked
        ? (1 - sleeveWeight) * smoothstep(y, 0.752, 0.812) * (1 - smoothstep(y, 0.97, 1.046))
        : this.kind === "skirt"
          ? smoothstep(t, 0.015, 0.65)
          : right
            ? 1
            : this.kind === "hair"
              ? smoothstep(t, 0, 0.68) * (1 - hairline) * (1 - 0.96 * crown) * (1 - 0.976 * sideburn)
              : (1 - 0.72 * smoothstep(t, 0.78, 1)) * (1 - smoothstep(z, 0.19, 0.32));
      // ADの襟と首紐は同じ格子に留める。首紐だけに慣性を残すと、旋回で生地に潜る。
      if (collar) gain *= 1 - smoothstep(y, shoulder - 0.085, shoulder + 0.006);
      indices.set([a, b, a + this.columns, b + this.columns], index);
      weights.set([gain * (1 - s) * (1 - f), gain * s * (1 - f), gain * (1 - s) * f, gain * s * f], index);
      const onSleeve = sleeveWeight > 0;
      if (onSleeve) {
        const side = cut.getY(i) > 0 ? 1 : 0;
        const arm = this.sleeves[side];
        const x = uv.getX(i) * arm.columns,
          y = uv.getY(i) * arm.rows;
        const row = Math.min(Math.floor(y), arm.rows - 1);
        const base = this.points.length + side * arm.points.length + row * arm.columns;
        const a = base + (Math.floor(x) % arm.columns),
          b = base + ((Math.floor(x) + 1) % arm.columns);
        const s = x - Math.floor(x),
          f = y - row;
        indices.set([a, b, a + arm.columns, b + arm.columns], index + 4);
        weights.set(
          [
            sleeveWeight * (1 - s) * (1 - f),
            sleeveWeight * s * (1 - f),
            sleeveWeight * (1 - s) * f,
            sleeveWeight * s * f,
          ],
          index + 4
        );
      }
    }
    if (simulated) geometry.getAttribute("position").array.set(position.array);
    geometry.computeBoundingSphere();
    if (geometry.boundingSphere) geometry.boundingSphere.radius += tucked ? 0.04 : 0.025;
    const shader = paired && hair?.fibers;
    if (shader) {
      hair.obstacle.bindGuides(
        shader,
        geometry,
        particles.map(point => point.offset),
        indices,
        weights
      );
      return;
    }
    // 格子の変位は毎回更新される。頂点ごとに粒子番号を引き直すと
    // 3人分の布で同じ間接参照が繰り返されるため、変位への参照だけを束ねる。
    const offsets = Array.from(indices, index => particles[index].offset);
    this.deform.push(() => {
      for (let i = 0, index = 0; i < rest.count; i += step, index += stride) {
        const p = i * 3;
        let x = source[p],
          y = source[p + 1],
          z = source[p + 2];
        // 1枚の格子につき4点。袖がつながった身頃では2枚目も同じ加算順で重ねる。
        for (let k = index; k < index + stride; k += 4) {
          const a = offsets[k],
            b = offsets[k + 1],
            c = offsets[k + 2],
            d = offsets[k + 3];
          const s = weights[k],
            t = weights[k + 1],
            u = weights[k + 2],
            v = weights[k + 3];
          x = x + a.x * s + b.x * t + c.x * u + d.x * v;
          y = y + a.y * s + b.y * t + c.y * u + d.y * v;
          z = z + a.z * s + b.z * t + c.z * u + d.z * v;
        }
        // 襟と耳当てで圧縮されたときも、最後に個人の肌の境界を優先する。
        const looseHair = obstacle && coords && coords[i * 2 + 1] > 0;
        if (looseHair) {
          obstacle.project(tip.set(x, y, z), margin, source, p);
          x = tip.x;
          y = tip.y;
          z = tip.z;
        }
        // 型紙を着せたときの接触面をスキニング前の座標で解く。
        // 関節を曲げても、肘の内側が反対側の腕の表面に飛ばない。
        if (surface) {
          const k = i * 4;
          const nx = surface[k],
            ny = surface[k + 1],
            nz = surface[k + 2];
          const gap = surface[k + 3] + nx * (x - source[p]) + ny * (y - source[p + 1]) + nz * (z - source[p + 2]);
          const correction = Math.max(0, -gap);
          x += nx * correction;
          y += ny * correction;
          z += nz * correction;
        }
        output[p] = x;
        output[p + 1] = y;
        output[p + 2] = z;
        if (paired) {
          output[p + 3] = x;
          output[p + 4] = y;
          output[p + 5] = z;
        }
      }
      position.needsUpdate = true;
      // 接触検査に使う型紙座標は残し、腕の曲げ補正には全体を一度だけ渡す。
      if (tucked) {
        const fitted = geometry.getAttribute("position");
        fitted.array.set(position.array);
        fitted.needsUpdate = true;
      }
    });
  }

  // 結び目と上着のボタンの下は固定し、間のシルクだけをシャツの変形に加算する。
  overlay(geometry: THREE.BufferGeometry, side = 0, button = 0) {
    const { position, restPosition: rest } = geometry.attributes;
    const weights: number[] = [];
    const tie = this.kind === "tie";
    for (let i = 0; i < rest.count; i++) {
      const x = rest.getX(i),
        y = rest.getY(i),
        z = rest.getZ(i);
      const t = clamp(tie ? (1.058 - y) / 0.228 : (button - y) / (button - 0.503), 0, 1);
      const u = clamp(tie ? 0.5 + x / 0.05 : (x * side - 0.025 * t * t) / 0.135, 0, 1);
      const gain = tie
        ? Math.sin(Math.PI * t)
        : smoothstep(x * side, 0, 0.003) *
          smoothstep(z, 0.015, 0.055) *
          smoothstep(t, 0, 0.38) *
          (1 - smoothstep(u, 0.34, 1));
      const col = Math.min(this.columns - 2, Math.floor(u * (this.columns - 1)));
      const row = Math.min(this.rows - 1, Math.floor(t * this.rows));
      if (gain > 0) weights.push(i, row * this.columns + col, u * (this.columns - 1) - col, t * this.rows - row, gain);
    }
    this.deform.push(() => {
      const delta = this.delta;
      for (let k = 0; k < weights.length; k += 5) {
        const i = weights[k],
          first = weights[k + 1],
          u = weights[k + 2],
          t = weights[k + 3],
          gain = weights[k + 4];
        delta
          .copy(this.points[first].offset)
          .multiplyScalar((1 - u) * (1 - t))
          .addScaledVector(this.points[first + 1].offset, u * (1 - t))
          .addScaledVector(this.points[first + this.columns].offset, (1 - u) * t)
          .addScaledVector(this.points[first + this.columns + 1].offset, u * t);
        position.setXYZ(
          i,
          position.getX(i) + gain * (tie ? delta.x : side * Math.max(-0.74 * side * rest.getX(i), side * delta.x)),
          position.getY(i) + gain * delta.y,
          position.getZ(i) + gain * Math.max(0, delta.z)
        );
      }
      position.needsUpdate = true;
    });
  }

  step(rotation: THREE.Quaternion, breath: number, lift: number, wind: NewsWind, time: number) {
    this.integrate(rotation, breath, lift, wind, time);
    for (const sleeve of this.sleeves) sleeve.integrate(rotation, breath, lift, wind, time);
    for (let pass = 0; pass < 3; pass++) {
      for (const { root, panel } of this.stitches) {
        // 共有頂点の両側で、型紙からの3軸の変位を揃える。襟側は固定。
        const d = this.delta.subVectors(root.position, root.rest).sub(panel.position).add(panel.rest);
        root.position.addScaledVector(d, panel.pinned ? -0.8 : -0.4);
        if (!panel.pinned) panel.position.addScaledVector(d, 0.4);
      }
      this.relax(rotation);
      for (const sleeve of this.sleeves) sleeve.relax(rotation);
    }
  }

  private integrate(rotation: THREE.Quaternion, breath: number, lift: number, wind: NewsWind, time: number) {
    const windy = wind.speed > 0;
    if (windy) this.air.sample(wind, time, STEP, this.frame, this.joined ? this.rowFrames : undefined);
    const damping = Math.exp(-(this.kind === "hair" ? 14 : 19) * STEP);
    const stiffness =
      this.kind === "hair"
        ? 310
        : this.kind === "tie"
          ? 164
          : this.kind === "skirt"
            ? 112
            : this.kind === "front"
              ? 198
              : 510;
    const d = this.delta;
    for (let index = 0; index < this.points.length; index++) {
      const { position, previous, rest, target, pinned, radial, airForce } = this.points[index];
      target.copy(rest);
      if (this.kind === "hair") {
        target.applyQuaternion(rotation);
      } else if (this.kind === "sleeve") {
        // 袖山は肩に追従し、机に置いた袖口は固定。曲げた肘に余る布は
        // 周長の拘束と腕の接触面の間で外に逃げ、袖の折り目になる。
        const t = Math.floor(index / this.columns) / this.rows;
        const shoulder = (1 - t) ** 2;
        // 肩の移動自体は同じ骨格に追従する。ここでは生地に伝わる分だけを入力する。
        target.x += rotation.y * 0.006 * shoulder;
        target.y += (breath * 0.001 + lift * 0.002) * shoulder;
        target.z -= rotation.y * rest.x * 0.045 * shoulder;
        const compression = lift * 0.003 - breath * 0.0013 - rotation.y * rest.x * 0.047;
        const crease = Math.sin(27 * t + radial.z * 2.4 + radial.y);
        target.addScaledVector(radial, compression * crease * Math.sin(Math.PI * t));
      } else if (this.kind === "torso" || this.kind === "blouse") {
        const t = -rest.y / (this.sleeves.length ? 0.32 : 0.49);
        const arm = smoothstep(Math.abs(rest.x), 0.12, 0.23);
        const chest = Math.sin(Math.PI * Math.min(1, t * 1.55));
        target.z += (breath * (0.004 + 0.005 * chest) * rest.z) / 0.12;
        target.y += breath * 0.003 + lift * arm * 0.006;
        target.x += rotation.y * 0.026 * (1 - t) ** 3;
        target.z -= rotation.y * rest.x * 0.24 * (1 - t) ** 2;
      }
      if (pinned) {
        position.copy(target);
        previous.copy(target);
        continue;
      }
      // Verlet 積分。頭と一緒に積分空間まで回すと、振り向きの慣性が消える。
      d.subVectors(position, previous).multiplyScalar(damping);
      previous.copy(position);
      position.add(d);
      position.lerp(target, stiffness * STEP * STEP);
      // ネクタイの静止形状は既に自重で垂れた状態。
      position.add(this.gravity[Math.floor(index / this.columns)]);
      if (this.kind === "tie") position.y -= gravityStep;
      if (this.kind === "skirt") {
        const mix = smoothstep(rest.x, -0.1, 0.1);
        const factor = STEP * STEP * 0.72 * smoothstep(index / this.points.length, 0.16, 0.92);
        position.addScaledVector(this.knees[0].acceleration, factor * (1 - mix));
        position.addScaledVector(this.knees[1].acceleration, factor * mix);
      }
      if (windy) position.add(airForce);
    }
    for (const link of this.links) link.multiplier = 0;
  }

  private relax(rotation: THREE.Quaternion) {
    const d = this.delta;
    for (const link of this.links) {
      const { a, b, length, alpha, denominator } = link;
      // 一時 Vector3 を毎回書き換えると、3 回の反復で全拘束の読み書きが増える。
      const left = a.position,
        right = b.position;
      const x = right.x - left.x,
        y = right.y - left.y,
        z = right.z - left.z;
      const distance = Math.max(Math.sqrt(x * x + y * y + z * z), 1e-7);
      const change = (distance - length - alpha * link.multiplier) / denominator;
      link.multiplier += change;
      const scale = change / distance;
      if (!a.pinned) {
        left.x += scale * x;
        left.y += scale * y;
        left.z += scale * z;
      }
      if (!b.pinned) {
        right.x -= scale * x;
        right.y -= scale * y;
        right.z -= scale * z;
      }
    }
    // 隣り合う毛束が重なるときだけ押し分ける。横糸のように引き合わせると
    // 首を振ったときに髪全体が一枚の布のように動く。
    for (const { a, b, minimum } of this.separations) {
      d.subVectors(b.position, a.position);
      const separated = d.lengthSq() >= minimum * minimum;
      if (separated) continue;
      const length = d.length();
      const collapsed = length < 1e-8;
      if (collapsed) d.subVectors(b.rest, a.rest).applyQuaternion(rotation);
      d.setLength((minimum - length) * 0.5);
      a.position.sub(d);
      b.position.add(d);
    }
    // 頭皮・胴体にめり込む方向だけ接触面で止める。
    for (const { position, target, pinned, radial } of this.points) {
      if (pinned) continue;
      d.subVectors(position, target);
      if (this.kind === "tie" || this.kind === "front") {
        d.z = Math.max(0, d.z);
        position.addVectors(target, d.clampLength(0, 0.024));
        continue;
      }
      const blouse = this.kind === "blouse";
      if (blouse) {
        // たるみを使い切るほど張力を増やす。一律に変位を切ると強風時に
        // 布が上限で静止する。実際の肌との間隔は型紙の頂点ごとに解く。
        d.clampLength(0, 0.034);
        d.multiplyScalar(1 / (1 + 120 * d.lengthSq()));
      } else {
        d.clampLength(0, this.kind === "skirt" ? 0.062 : this.kind === "hair" ? 0.021 : 0.012);
      }
      if (this.kind === "sleeve" || this.kind === "leg") {
        d.addScaledVector(radial, Math.max(0, -0.0015 - d.dot(radial)));
        position.addVectors(target, d);
        continue;
      }
      const radius = Math.hypot(target.x, target.z);
      const inward = (target.x * d.x + target.z * d.z) / Math.max(radius, 1e-6);
      const push = Math.max(0, -inward - (blouse ? 0.009 : 0.0015)) / Math.max(radius, 1e-6);
      d.x += push * target.x;
      d.z += push * target.z;
      position.addVectors(target, d);
    }
  }

  apply(rotation: THREE.Quaternion) {
    for (const sleeve of this.sleeves) sleeve.apply(rotation);
    this.inverse.copy(rotation).invert();
    for (const { offset, position, rest } of this.points) {
      offset.copy(position);
      if (this.kind === "hair") offset.applyQuaternion(this.inverse);
      offset.sub(rest);
    }
    for (const write of this.deform) write();
  }
}

// 生成した袖の実際の断面を間引く。短袖と長袖で肘の位置と曲がり方が異なる。
function sleeve(geometry: THREE.BufferGeometry, side: number, crew: boolean, joined = false) {
  const cols = joined ? 12 : crew ? 8 : 9;
  const rows = joined ? 14 : crew ? 7 : 8;
  const grid: THREE.Vector3[] = [];
  const { position, uv, _cloth: cut } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const opposite = (joined ? cut.getY(i) : position.getX(i)) * side <= 0;
    if (opposite) continue;
    const u = uv.getX(i) * cols,
      v = uv.getY(i) * rows;
    const sampled = Math.abs(u - Math.round(u)) < 0.001 && Math.abs(v - Math.round(v)) < 0.001;
    if (sampled)
      grid[Math.round(v) * cols + (Math.round(u) % cols)] ??= new THREE.Vector3().fromBufferAttribute(position, i);
  }
  return new Lattice(
    "sleeve",
    cols,
    rows,
    (angle, t) => grid[Math.round(t * rows) * cols + Math.round((angle / TAU) * cols)],
    !crew,
    side > 0 ? "ShoulderL" : "ShoulderR",
    crew ? undefined : side > 0 ? "ElbowL" : "ElbowR",
    joined
  );
}

export class NewsDynamics {
  private readonly hair: Lattice;
  private readonly contact: HairContact;
  private readonly clothing: Lattice[] = [];
  private readonly loose: Lattice[] = [];
  private time = 0;
  private readonly last = new THREE.Quaternion();
  private readonly current = new THREE.Quaternion();
  private remainder = 0;
  private waking = false;
  private breath = 0;
  private lift = 0;

  constructor(
    role: Person,
    private readonly body: THREE.Group,
    private readonly head: THREE.Object3D,
    schedule: Schedule = complete
  ) {
    const female = role === "AnchorF",
      crew = role === "AD";
    this.contact = new HairContact(role, head, body);
    this.hair = new Lattice("hair", 16, 6, (angle, t) => {
      const radius = 0.03 + 0.073 * Math.sin(t * 2.1);
      const length = 0.118 + (female ? 0.11 : 0.064) * (1 - Math.cos(angle)) * 0.5;
      return new THREE.Vector3(radius * Math.sin(angle), (crew ? 0.243 : 0.212) - length * t, radius * Math.cos(angle));
    });
    schedule(this.bind(female, crew));
  }

  private *bind(female: boolean, crew: boolean) {
    const { head, body } = this;
    const shoulder = crew ? 1.395 : female ? 1.049 : 1.101;
    const center = crew ? 0.083 : -0.024;
    let chest: Lattice | undefined;
    const eyeY = crew ? 0.123 : female ? 0.095 : 0.092;
    for (const mesh of head.children) {
      yield;
      const cap = mesh.name === "HairF" || mesh.name === "HairM";
      const hair = mesh instanceof THREE.Mesh && (mesh.userData.layer === "hair" || cap);
      if (!hair) continue;
      this.hair.bind(mesh.geometry, 0, 0, undefined, {
        obstacle: this.contact,
        eyeY,
        cap,
        sideburns: !female,
        fibers:
          this.contact.canBindGuides && mesh.name === "Fibers" && mesh.material instanceof THREE.ShaderMaterial
            ? mesh.material
            : undefined,
      });
    }
    for (const mesh of body.children) {
      yield;
      if (!(mesh instanceof THREE.Mesh)) continue;
      const blouse = mesh.name === "StudioBlouse";
      if (blouse) {
        const top = new Lattice(
          "blouse",
          24,
          10,
          (angle, t) => new THREE.Vector3(0.17 * Math.sin(angle), -0.32 * t, 0.1 * Math.cos(angle)),
          true
        );
        for (const side of [-1, 1]) top.sew(sleeve(mesh.geometry, side, false, true), shoulder, center);
        top.bind(mesh.geometry, shoulder, center);
        this.clothing.push(top);
        continue;
      }
      if (mesh.name === "Skirt") {
        const skirt = new Lattice(
          "skirt",
          20,
          10,
          (a, t) =>
            new THREE.Vector3((0.117 + 0.074 * t) * Math.sin(a), 0.758 - 0.636 * t, (0.088 + 0.058 * t) * Math.cos(a)),
          false,
          "Pelvis"
        );
        skirt.bind(mesh.geometry, shoulder, center);
        this.clothing.push(skirt);
        this.loose.push(skirt);
        continue;
      }
      const trouser = ["Trousers", "StaffPants"].includes(mesh.name);
      if (trouser) {
        const leg = (side: number) =>
          new Lattice(
            "leg",
            10,
            6,
            (angle, t) =>
              new THREE.Vector3(side * 0.095 + 0.06 * Math.sin(angle), 0.46 - 0.34 * t, 0.065 * Math.cos(angle)),
            false,
            side > 0 ? "KneeL" : "KneeR"
          );
        const left = leg(-1),
          right = leg(1);
        left.bind(mesh.geometry, shoulder, center, right);
        this.clothing.push(right, left);
        continue;
      }
      const arm = ["SleeveF", "SleeveM", "StaffSleeve"].includes(mesh.name);
      if (arm) {
        const left = sleeve(mesh.geometry, -1, crew);
        const right = sleeve(mesh.geometry, 1, crew);
        left.bind(mesh.geometry, shoulder, center, right);
        for (const shirt of body.children) {
          const longSleeve = shirt.userData.underJacket;
          if (longSleeve && shirt instanceof THREE.Mesh) left.bind(shirt.geometry, shoulder, center, right);
        }
        this.clothing.push(right, left);
        continue;
      }
      const followsChest = garments.has(mesh.name) || mesh.userData.garment === "Pass";
      if (followsChest) {
        // 袖と一体のブラウスは専用の格子で解く。試着用の上着がないときに
        // 空の格子を毎秒120回動かさない。
        if (!chest) {
          chest = new Lattice(
            "torso",
            20,
            9,
            (angle, t) => new THREE.Vector3(0.23 * Math.sin(angle), -0.49 * t, 0.12 * Math.cos(angle))
          );
          this.clothing.push(chest);
        }
        const fitToShoulder = mesh.name === "StaffShirt" || mesh.name === "Lanyard";
        const collar = crew ? (fitToShoulder ? "fitted" : "pinned") : undefined;
        chest.bind(mesh.geometry, shoulder, center, undefined, undefined, collar);
      }
      const jacket = mesh.name === "SuitM" || mesh.name === "JacketF";
      if (jacket) {
        const button = female ? 0.795 : 0.83;
        for (const side of [-1, 1]) {
          const panel = new Lattice("front", 5, 9, (angle, t) => {
            const u = (angle / TAU) * 1.25;
            return new THREE.Vector3(
              side * (0.025 * t * t + u * 0.135),
              THREE.MathUtils.lerp(button, 0.503, t),
              0.097 - 0.042 * u * u + 0.009 * t * t
            );
          });
          panel.overlay(mesh.geometry, side, button);
          this.clothing.push(panel);
        }
      }
      if (mesh.name === "Tie") {
        const tie = new Lattice(
          "tie",
          5,
          12,
          (angle, t) =>
            new THREE.Vector3(
              0.05 * ((angle / TAU) * 1.25 - 0.5),
              1.058 - 0.228 * t,
              0.083 + 0.006 * Math.sin(t * Math.PI)
            ),
          true
        );
        tie.overlay(mesh.geometry);
        this.clothing.push(tie);
      }
    }
  }

  resume() {
    this.waking = true;
  }

  update(dt: number, breath: number, lift = 0, wind: NewsWind = stillAir, follow = false) {
    // スカートは膝の加速度で大きく振れる。物理を交互に解く間も
    // 手足に密着しない裾と髪の格子は同じ時間軸で積分する。
    const active = follow ? this.loose : this.clothing;
    const elapsed = this.waking ? 0 : Math.max(0, Math.min(0.1, dt));
    if (this.waking) {
      // 休止中の首の回転は慣性に含めず、毛束の頭に対する形だけを引き継ぐ。
      const turn = this.head.quaternion.clone().multiply(this.current.invert());
      this.hair.resume(turn);
      for (const cloth of this.clothing) cloth.resume();
      this.current.copy(this.head.quaternion);
      this.remainder = 0;
      this.waking = false;
    }
    // 復帰直後は追いつく時間を制限。フレーム境界で頭部姿勢を飛ばさない。
    // 休止中も裾の接触補正は毎回、物理演算直後の形から適用する。
    this.remainder += elapsed;
    const moved = this.remainder >= STEP;
    if (moved) {
      this.hair.orient(this.body, elapsed);
      for (const cloth of active) cloth.orient(this.body, elapsed);
    }
    while (this.remainder >= STEP) {
      this.time += STEP;
      this.remainder -= STEP;
      const alpha = 1 - this.remainder / elapsed;
      this.current.slerpQuaternions(this.last, this.head.quaternion, alpha);
      this.hair.step(this.current, 0, 0, wind, this.time);
      for (const cloth of active)
        cloth.step(
          this.current,
          THREE.MathUtils.lerp(this.breath, breath, alpha),
          THREE.MathUtils.lerp(this.lift, lift, alpha),
          wind,
          this.time
        );
    }
    this.last.copy(this.head.quaternion);
    this.breath = breath;
    this.lift = lift;
    // 一時停止中の姿勢変更でも、前フレームの押し戻しを累積させない。
    this.contact.update();
    if (!follow) this.hair.apply(this.current);
    for (const cloth of active) cloth.apply(this.current);
  }
}
