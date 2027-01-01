import { Bone, Group, MathUtils, Quaternion, SkinnedMesh, Vector3 } from "three";
import type { Person } from "./newsHead";

const { clamp, smoothstep } = MathUtils;
const regions = ["shoulder", "upperArm", "chest", "back", "abdomen"] as const;
type Region = (typeof regions)[number];
type Peaks = { muscleMM: number; fatMM: number };
type Sleeve = { shoulder: number; upperArm: number };

export interface TissueState extends Peaks {
  muscle: boolean;
  fat: boolean;
  totalMM: number;
  regions: Record<Region, Peaks>;
  /** 右、左。袖を押す方向の変位だけをメートルで渡す。 */
  arms: [Sleeve, Sleeve];
}

const peaks = (): Peaks => ({ muscleMM: 0, fatMM: 0 });
const sleeve = (): Sleeve => ({ shoulder: 0, upperArm: 0 });

// 筋の両端は別々の骨に固定する。手を上げる等の動作名に依存させると、
// 同じ角度でもダンスや歩行の途中に筋の長さが飛ぶ。
class Attachment {
  private readonly local: Vector3;
  readonly point = new Vector3();
  constructor(
    private readonly bone: Bone,
    readonly rest: Vector3
  ) {
    this.local = bone.worldToLocal(rest.clone());
  }
  sample() {
    return this.point.copy(this.local).applyMatrix4(this.bone.matrixWorld);
  }
}

interface Influence {
  patch: Patch;
  weight: number;
  axis: Vector3;
  radius: Vector3;
  gradient: Vector3;
}

// 実測した組織定数ではなく、着衣の収まりに合わせた局所ばね。皮下組織は腹側で
// 柔らかく、背中と肩では速く減衰させる。角周波数は rad/s、抵抗は減衰比。
const tissue = {
  shoulder: { gain: 0.09, frequency: 43, damping: 0.78, compliance: 0.24 },
  upperArm: { gain: 0.15, frequency: 37, damping: 0.7, compliance: 0.26 },
  chest: { gain: 0.115, frequency: 36, damping: 0.72, compliance: 0.24 },
  back: { gain: 0.09, frequency: 46, damping: 0.82, compliance: 0.19 },
  abdomen: { gain: 0.28, frequency: 30, damping: 0.64, compliance: 0.27 },
};

class Patch {
  readonly axis: Vector3;
  private readonly length: number;
  private readonly last = new Vector3();
  private readonly velocity = new Vector3();
  private readonly next = new Vector3();
  private readonly force = new Vector3();
  private readonly travel = new Vector3();
  private readonly speed = new Vector3();
  private readonly inverse = new Quaternion();
  private rate = 0;
  strain = 0;
  radial = 0;
  readonly shift = new Vector3();

  constructor(
    readonly region: Region,
    readonly side: number,
    private readonly start: Attachment,
    private readonly end: Attachment,
    private readonly anchor: Bone,
    readonly center: Vector3,
    readonly size: Vector3
  ) {
    this.axis = new Vector3().subVectors(end.rest, start.rest);
    this.length = this.axis.length();
    this.axis.normalize();
  }

  update(dt: number, reset: boolean) {
    const a = this.start.sample(),
      b = this.end.sample();
    const { frequency, damping, compliance, gain } = tissue[this.region];
    const target = clamp(gain * (a.distanceTo(b) / this.length - 1), -0.058, 0.04);
    const point = a.lerp(b, 0.5);
    const jumped = reset || point.distanceToSquared(this.last) > 0.15 ** 2;
    const stiffness = frequency * frequency;
    this.force.set(0, -9.81, 0);
    if (jumped) {
      this.velocity.setScalar(0);
      this.rate = 0;
      this.strain = target;
      this.speed.setScalar(0);
      this.travel.copy(this.force).multiplyScalar(compliance / stiffness);
    } else {
      this.next.subVectors(point, this.last).multiplyScalar(1 / dt);
      this.force
        .addScaledVector(this.velocity, 1 / dt)
        .addScaledVector(this.next, -1 / dt)
        .clampLength(0, 26)
        .multiplyScalar(compliance);
      this.velocity.copy(this.next);
      const steps = Math.ceil(dt * 180),
        h = dt / steps;
      for (let i = 0; i < steps; i++) {
        this.rate += ((target - this.strain) * 48 * 48 - 2 * 0.92 * 48 * this.rate) * h;
        this.strain += this.rate * h;
        this.speed
          .multiplyScalar(1 - 2 * damping * frequency * h)
          .addScaledVector(this.force, h)
          .addScaledVector(this.travel, -stiffness * h);
        this.travel.addScaledVector(this.speed, h).clampLength(0, 0.006);
      }
    }
    this.last.copy(point);
    // 長軸と直交二軸の倍率の積を1に保つ。単純な法線膨張は収縮で全体を太らせる。
    this.radial = 1 / Math.sqrt(1 + this.strain) - 1;
    this.anchor.getWorldQuaternion(this.inverse).invert();
    this.shift.copy(this.travel).applyQuaternion(this.inverse);
  }
}

function patches(layer: SkinnedMesh, crew: boolean) {
  const joint = (name: string) => layer.skeleton.getBoneByName(name)!;
  const pelvis = joint("Pelvis"),
    torso = joint("Torso");
  const hip = pelvis.getWorldPosition(new Vector3()),
    chest = torso.getWorldPosition(new Vector3());
  const all: Patch[] = [];
  for (const [side, suffix] of ["R", "L"].entries()) {
    const sign = side === 0 ? -1 : 1;
    const shoulder = joint("Shoulder" + suffix),
      elbow = joint("Elbow" + suffix);
    const root = shoulder.getWorldPosition(new Vector3()),
      bend = elbow.getWorldPosition(new Vector3());
    const hand = joint("Wrist" + suffix).getWorldPosition(new Vector3());
    const point = (origin: Vector3, x: number, y: number, z: number) => origin.clone().add(new Vector3(sign * x, y, z));
    const arm = (t: number) => root.clone().lerp(bend, t);
    const at = (bone: Bone, location: Vector3) => new Attachment(bone, location);
    all.push(
      new Patch(
        "shoulder",
        side,
        at(torso, point(chest, 0.11, 0.033, 0)),
        at(shoulder, arm(0.34)),
        shoulder,
        arm(0.065),
        new Vector3(0.086, 0.108, 0.08)
      ),
      new Patch(
        "upperArm",
        side,
        at(shoulder, point(root, 0, 0.012, 0.018)),
        at(elbow, bend.clone().lerp(hand, 0.29)),
        shoulder,
        arm(crew ? 0.19 : 0.42),
        new Vector3(0.073, 0.127, 0.101)
      ),
      new Patch(
        "chest",
        side,
        at(torso, point(chest, 0.012, -0.105, 0.06)),
        at(shoulder, point(arm(0.2), 0, 0, 0.018)),
        torso,
        point(chest, 0.066, -0.103, 0.054),
        new Vector3(0.115, 0.14, 0.082)
      ),
      new Patch(
        "back",
        side,
        at(torso, point(chest, 0.012, -0.156, -0.058)),
        at(shoulder, point(arm(0.15), 0, 0, -0.034)),
        torso,
        point(chest, 0.065, -0.104, -0.077),
        new Vector3(0.122, 0.152, 0.073)
      ),
      new Patch(
        "abdomen",
        side,
        at(pelvis, point(hip, 0.041, 0.045, 0.062)),
        at(torso, point(chest, 0.055, -0.125, 0.06)),
        torso,
        point(hip.clone().lerp(chest, 0.43), 0.041, 0, 0.056),
        new Vector3(0.133, 0.16, 0.082)
      )
    );
  }
  return all;
}

// 鎖骨と上腕の間で線形スキニングが失う厚み。肩を下ろすときの肩峰の
// 傾斜と、腕を上げるときの三角筋の丸みは、同じ筋の伸縮だけでは表せない。
class Deltoid {
  private readonly chest: Bone;
  private readonly joint: Bone;
  private readonly root: Vector3;
  private readonly axis: Vector3;
  private readonly arm = new Vector3();
  private readonly up = new Vector3();
  lift = 0;

  constructor(
    layer: SkinnedMesh,
    readonly side: number
  ) {
    const suffix = side === 0 ? "R" : "L";
    this.chest = layer.skeleton.getBoneByName("Torso")!;
    this.joint = layer.skeleton.getBoneByName("Shoulder" + suffix)!;
    this.root = this.joint.getWorldPosition(new Vector3());
    this.axis = layer.skeleton
      .getBoneByName("Elbow" + suffix)!
      .position.clone()
      .normalize();
  }

  update() {
    this.up.setFromMatrixColumn(this.chest.matrixWorld, 1).normalize();
    this.arm.copy(this.axis).transformDirection(this.joint.matrixWorld);
    this.lift = smoothstep(this.arm.dot(this.up), -0.89, -0.07);
  }

  bind(p: Vector3, n: Vector3, taper: number) {
    const offset = p.clone().sub(this.root);
    const sign = this.side === 0 ? -1 : 1;
    const outside = taper === 0 || offset.lengthSq() > 0.15 ** 2 || Math.abs(p.x) < 0.066;
    if (outside) return;
    const radial = offset.clone().addScaledVector(this.axis, -offset.dot(this.axis));
    const relaxed = new Vector3(),
      raised = new Vector3();
    const normalDown = new Vector3(),
      normalUp = new Vector3();
    // 採寸位置は肩関節からの相対値。境界では変位と法線の変化をともにゼロにする。
    const band = (center: Vector3, size: Vector3, amount: number, expand: boolean) => {
      center.x *= sign;
      const local = offset.clone().sub(center).divide(size);
      const w = Math.max(0, 1 - local.lengthSq());
      const scale = amount * w * w * taper;
      const gradient = local.divide(size).multiplyScalar(-4 * amount * w * taper);
      if (expand) {
        raised.addScaledVector(radial, scale);
        normalUp
          .addScaledVector(gradient, -radial.dot(n))
          .addScaledVector(n, -scale)
          .addScaledVector(this.axis, scale * n.dot(this.axis));
      } else {
        relaxed.y += scale;
        normalDown.addScaledVector(gradient, -n.y);
      }
    };
    band(new Vector3(-0.013, 0.047, -0.027), new Vector3(0.058, 0.059, 0.065), -0.0053, false);
    band(new Vector3(-0.053, 0.053, -0.026), new Vector3(0.039, 0.052, 0.056), 0.0019, false);
    band(new Vector3(0, -0.054, 0.021), new Vector3(0.069, 0.077, 0.081), 0.151, true);
    const inactive = relaxed.y === 0 && raised.lengthSq() === 0;
    if (inactive) return;
    return { joint: this, relaxed, raised, normalDown, normalUp };
  }
}

interface Sample {
  id: number;
  rest: Vector3;
  normal: Vector3;
  written: Vector3;
  links: Influence[];
  shoulder: ReturnType<Deltoid["bind"]>;
}

function bind(layer: SkinnedMesh, groups: Patch[], arms: Deltoid[], crew: boolean) {
  const { position, normal, uv1 } = layer.geometry.attributes;
  const samples: Sample[] = [];
  const hip = layer.skeleton.getBoneByName("Pelvis")!.position.y;
  for (let id = 0; id < position.count; id++) {
    const p = new Vector3().fromBufferAttribute(position, id);
    const part = Math.abs(uv1.getX(id));
    const excluded = part > 1 || p.y <= hip;
    if (excluded) continue;
    const along = uv1.getY(id);
    const taper =
      part === 1 ? 1 - smoothstep(along, crew ? 0.2 : 0.4, crew ? 0.25 : 0.51) : smoothstep(p.y - hip, 0, 0.08);
    const links: Influence[] = [];
    let total = 0;
    for (const patch of groups) {
      const offset = p.clone().sub(patch.center);
      const local = offset.clone().divide(patch.size);
      const w = 1 - local.lengthSq();
      const outside = w <= 0 || taper === 0;
      if (outside) continue;
      const weight = w * w * taper;
      const axis = patch.axis.clone().multiplyScalar(offset.dot(patch.axis));
      const gradient = local.divide(patch.size).multiplyScalar(-4 * w * taper);
      total += weight;
      links.push({ patch, weight, axis, radius: offset.sub(axis), gradient });
    }
    const n = new Vector3().fromBufferAttribute(normal, id);
    const shoulder = arms[Number(p.x > 0)].bind(p, n, taper);
    const ignored = links.length === 0 && !shoulder;
    if (ignored) continue;
    const scale = 1 / Math.max(1, total);
    const sumGradient = new Vector3();
    const normalized = total > 1;
    if (normalized) for (const link of links) sumGradient.add(link.gradient);
    for (const link of links) {
      link.weight *= scale;
      link.gradient.addScaledVector(sumGradient, -link.weight).multiplyScalar(scale);
    }
    samples.push({ id, rest: p, normal: n, written: p.clone(), links, shoulder });
  }
  return samples;
}

export class NewsTissue {
  private readonly layer: SkinnedMesh;
  private readonly groups: Patch[];
  private readonly arms: Deltoid[];
  private readonly samples: Sample[];
  private readonly state: TissueState = {
    muscle: true,
    fat: true,
    ...peaks(),
    totalMM: 0,
    arms: [sleeve(), sleeve()],
    regions: { shoulder: peaks(), upperArm: peaks(), chest: peaks(), back: peaks(), abdomen: peaks() },
  };
  private mode = -1;
  constructor(body: Group, role: Person) {
    this.layer = body.getObjectByName("BaseLayer") as SkinnedMesh;
    this.layer.userData.tissue = this.state;
    this.groups = patches(this.layer, role === "AD");
    this.arms = [0, 1].map(side => new Deltoid(this.layer, side));
    this.samples = bind(this.layer, this.groups, this.arms, role === "AD");
  }

  resume() {
    // 休止前の位置と復帰後の位置の差は、皮下組織の加速度に含めない。
    this.mode = -1;
  }

  update(dt: number) {
    const { state, layer } = this;
    const mode = Number(state.muscle) + 2 * Number(state.fat);
    const disabled = mode === 0 && this.mode === 0;
    if (disabled) return;
    const reset = mode !== this.mode || !(dt > 0 && dt <= 0.12);
    this.mode = mode;
    layer.skeleton.getBoneByName("Pelvis")!.updateWorldMatrix(true, true);
    for (const patch of this.groups) patch.update(dt, reset);
    for (const arm of this.arms) arm.update();
    for (const part of regions) {
      state.regions[part].muscleMM = state.regions[part].fatMM = 0;
    }
    for (const arm of state.arms) arm.shoulder = arm.upperArm = 0;
    const { position, normal } = layer.geometry.attributes;
    const muscle = new Vector3(),
      fat = new Vector3(),
      direction = new Vector3(),
      delta = new Vector3(),
      point = new Vector3();
    let maxMuscle = 0,
      maxFat = 0,
      maxTotal = 0;
    for (const { id, rest, normal: n, written, links, shoulder } of this.samples) {
      muscle.setScalar(0);
      fat.setScalar(0);
      direction.copy(n);
      for (const { patch, weight, axis, radius, gradient } of links) {
        const stats = state.regions[patch.region];
        delta.setScalar(0);
        const active = state.muscle;
        if (active) {
          delta.addScaledVector(axis, patch.strain).addScaledVector(radius, patch.radial);
          muscle.addScaledVector(delta, weight);
          stats.muscleMM = Math.max(stats.muscleMM, delta.lengthSq() * weight * weight);
          direction
            .addScaledVector(n, -weight * patch.radial)
            .addScaledVector(patch.axis, weight * (patch.radial - patch.strain) * n.dot(patch.axis));
        }
        const soft = state.fat;
        if (soft) {
          fat.addScaledVector(patch.shift, weight);
          delta.add(patch.shift);
          stats.fatMM = Math.max(stats.fatMM, patch.shift.lengthSq() * weight * weight);
        }
        // 筋の変形勾配の逆転置を一次近似。再計算で肩と腰の補正法線を失わないようにする。
        direction.addScaledVector(gradient, -delta.dot(n));
        const sleeve = patch.region === "shoulder" || patch.region === "upperArm";
        if (sleeve) {
          const arm = state.arms[patch.side];
          arm[patch.region] = Math.max(arm[patch.region], weight * delta.dot(n));
        }
      }
      const deltoid = state.muscle && shoulder;
      if (deltoid) {
        const { joint, relaxed, raised, normalDown, normalUp } = deltoid;
        const up = joint.lift,
          down = 1 - up;
        delta.copy(relaxed).multiplyScalar(down).addScaledVector(raised, up);
        muscle.add(delta);
        direction.addScaledVector(normalDown, down).addScaledVector(normalUp, up);
        const stats = state.regions.shoulder;
        stats.muscleMM = Math.max(stats.muscleMM, delta.lengthSq());
        const arm = state.arms[joint.side];
        arm.shoulder = Math.max(arm.shoulder, delta.dot(n));
      }
      maxMuscle = Math.max(maxMuscle, muscle.lengthSq());
      maxFat = Math.max(maxFat, fat.lengthSq());
      delta.addVectors(muscle, fat);
      maxTotal = Math.max(maxTotal, delta.lengthSq());
      // 採寸用に外部から変更されたインナー頂点はその差分を保持する。
      point.fromBufferAttribute(position, id);
      const edited = !point.equals(written);
      if (edited) rest.add(point.sub(written));
      point.copy(rest).add(delta);
      position.setXYZ(id, point.x, point.y, point.z);
      written.fromBufferAttribute(position, id);
      const deformed = mode !== 0;
      if (deformed) direction.normalize();
      normal.setXYZ(id, direction.x, direction.y, direction.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
    state.muscleMM = 1000 * Math.sqrt(maxMuscle);
    state.fatMM = 1000 * Math.sqrt(maxFat);
    state.totalMM = 1000 * Math.sqrt(maxTotal);
    for (const part of regions) {
      const peak = state.regions[part];
      peak.muscleMM = 1000 * Math.sqrt(peak.muscleMM);
      peak.fatMM = 1000 * Math.sqrt(peak.fatMM);
    }
  }
}
