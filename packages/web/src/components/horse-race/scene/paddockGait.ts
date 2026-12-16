import * as THREE from "three";

const { clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const TAU = 2 * Math.PI;
// Heel strike, loading, single support, push-off and swing.
// https://now.aapmr.org/biomechanics-normal-gait/
const STANCE = 0.6;
const STRIDE = 1.28;
const HEEL = -0.064,
  TOE = 0.187,
  SOLE = 0.078;
const LAND = 0.235,
  RELEASE = -0.91;
const LAND_RATE = -1.35,
  RELEASE_RATE = -4.8;
const HIP = 0.914;

// Tangents are per full stride, including at the join between two steps.
function hermite(t: number, start: number, end: number, a: number, b: number, va: number, vb: number) {
  const u = (t - start) / (end - start);
  return lerp(a, b, u * u * (3 - 2 * u)) + (end - start) * u * (1 - u) * ((1 - u) * va - u * vb);
}

type Keys = readonly [phase: number, value: number, slope: number][];
function sample(t: number, keys: Keys) {
  let i = 1;
  while (i < keys.length - 1 && keys[i][0] < t) i++;
  const a = keys[i - 1],
    b = keys[i];
  return hermite(t, a[0], b[0], a[1], b[1], a[2], b[2]);
}

const pitch: Keys = [
  [0, LAND, LAND_RATE],
  [0.105, 0, 0],
  [0.38, 0, 0],
  [0.48, -0.13, -3.35],
  [0.55, -0.563, -7.6],
  [STANCE, RELEASE, RELEASE_RATE],
  [0.637, -0.999, 0],
  [0.74, -0.235, 6.4],
  [0.795, 0, 2.15],
  [0.93, 0.25, 0.7],
  [1, LAND, LAND_RATE],
];
const hipHeight: Keys = [
  [0, 0.882, -0.115],
  [0.027, 0.8805, 0],
  [0.14, 0.907, 0.254],
  [0.26, 0.926, 0],
  [0.382, 0.91, -0.214],
  [0.5, 0.882, -0.115],
];

// Rotate about the contact point, not the ankle. This also gives us the
// ankle's velocity at toe-off and heel strike for the free part of the step.
const reach = (p: number, r: number) => p * (1 - Math.cos(r)) - SOLE * Math.sin(r);
const rise = (p: number, r: number) => SOLE * Math.cos(r) - p * Math.sin(r);
const verticalRate = (p: number, r: number) => -SOLE * Math.sin(r) - p * Math.cos(r);
const swingHeight: Keys = [
  [STANCE, rise(TOE, RELEASE), verticalRate(TOE, RELEASE) * RELEASE_RATE],
  [0.68, 0.224, 0],
  [0.751, 0.179, -0.94],
  [0.832, 0.108, -0.16],
  [0.925, 0.119, 0],
  [1, rise(HEEL, LAND), verticalRate(HEEL, LAND) * LAND_RATE],
];

// Translation in the new local frame and change of heading since the last
// frame. This works at the straight/curve join as well as on a steady bend.
interface StepMotion {
  forward: number;
  sideways: number;
  turn: number;
}

class Footprint {
  private planted = false;
  private x = 0;
  private z = 0;
  private dx = 0;
  private dz = 0;
  private yaw = 0;

  follow(shoe: THREE.Bone, t: number, motion: StepMotion | undefined, amount: number, support: number) {
    const down = t <= STANCE;
    const pos = shoe.position;
    const shift = reach(support, shoe.rotation.z);
    const yaw = shoe.rotation.y;
    const x = pos.x - shift * Math.cos(yaw),
      z = pos.z + shift * Math.sin(yaw);
    if (down && this.planted && motion) {
      // Carry the footprint (the ankle projected with the sole flat) into
      // the new frame. Bound the reach if the procession changes speed.
      const c = Math.cos(motion.turn),
        s = Math.sin(motion.turn);
      this.dx = clamp(c * this.x - s * this.z - motion.forward - x, -0.022, 0.022);
      this.dz = clamp(s * this.x + c * this.z - motion.sideways - z, -0.044, 0.044);
      this.yaw = clamp(this.yaw - motion.turn, -0.16, 0.16);
    } else if (down || !motion) {
      this.dx = this.dz = this.yaw = 0;
    }
    this.planted = down && !!motion;
    const weight = amount * (1 - smoothstep(t, STANCE, 1));
    this.x = x + weight * this.dx;
    this.z = z + weight * this.dz;
    const angle = yaw + weight * this.yaw;
    pos.x = this.x + shift * Math.cos(angle);
    pos.z = this.z - shift * Math.sin(angle);
    shoe.rotation.y = angle;
  }
}

function placeShoe(shoe: THREE.Bone, side: number, t: number, amount: number, stride: number) {
  const yaw = -0.068 * side;
  const roll = sample(t, pitch);
  const support = t < 0.2 ? HEEL : lerp(TOE, HEEL, smoothstep(t, STANCE, 1));
  const cosYaw = Math.cos(yaw);
  let x = (0.26 - t) * stride + reach(support, roll) * cosYaw;
  let y = rise(support, roll);
  let z = side * 0.068 - reach(support, roll) * Math.sin(yaw);
  if (t > STANCE) {
    // The heel continues up after push-off. The lower leg comes through
    // late, decelerating under the knee before the next heel strike.
    const passing = 0.785;
    x =
      t < passing
        ? hermite(
            t,
            STANCE,
            passing,
            -0.34 * stride + reach(TOE, RELEASE) * cosYaw,
            0.03 * stride,
            -stride - rise(TOE, RELEASE) * RELEASE_RATE * cosYaw,
            2.27 * stride
          )
        : hermite(
            t,
            passing,
            1,
            0.03 * stride,
            0.26 * stride + reach(HEEL, LAND) * cosYaw,
            2.27 * stride,
            -stride - rise(HEEL, LAND) * LAND_RATE * cosYaw
          );
    y = sample(t, swingHeight);
    const u = (t - STANCE) / (1 - STANCE);
    z += side * 0.021 * Math.sin(Math.PI * u) ** 2;
  }
  // Blend clearance, not the ankle height, while slowing down. Otherwise
  // a partly rotated shoe cuts through the ground at the end of a walk.
  const pivot = roll > 0 ? HEEL : TOE;
  const clearance = y - rise(pivot, roll);
  const height = rise(pivot, roll * amount) + amount * clearance;
  shoe.position.set(x * amount, height, lerp(0.098 * side, z, amount));
  shoe.rotation.set(0, yaw, roll * amount, "YXZ");
  return support;
}

const forward = new THREE.Vector3(1, 0, 0);
const direction = new THREE.Vector3();

function limb() {
  return {
    thigh: new THREE.Bone(),
    shin: new THREE.Bone(),
    shoe: new THREE.Bone(),
    sleeve: new THREE.Bone(),
    forearm: new THREE.Bone(),
    glove: new THREE.Bone(),
  };
}

/** Solve the flexion plane through a chosen lateral coordinate. Both bones
 * point down their local +X, with a forward knee and a trailing elbow. */
function hinge(
  upper: THREE.Bone,
  lower: THREE.Bone,
  end: THREE.Vector3,
  length: number,
  distal: number,
  z: number,
  sign: 1 | -1
) {
  const start = upper.position,
    dx = end.x - start.x,
    dy = end.y - start.y;
  const reach = Math.hypot(dx, dy);
  const a = length ** 2 - (z - start.z) ** 2,
    b = distal ** 2 - (z - end.z) ** 2;
  const along = (reach * reach + a - b) / (2 * reach);
  const fold = sign * Math.sqrt(Math.max(0, a - along * along));
  lower.position.set(start.x + (along * dx - fold * dy) / reach, start.y + (along * dy + fold * dx) / reach, z);
  upper.quaternion.setFromUnitVectors(forward, direction.subVectors(lower.position, start).normalize());
  lower.quaternion.setFromUnitVectors(forward, direction.subVectors(end, lower.position).normalize());
}

export class GroomGait {
  readonly pelvis = new THREE.Bone();
  readonly chest = new THREE.Bone();
  readonly head = new THREE.Bone();
  readonly left = limb();
  readonly right = limb();
  readonly bones = [this.pelvis, this.chest, this.head, ...Object.values(this.left), ...Object.values(this.right)];
  readonly grip = new THREE.Vector3();
  readonly slack = new THREE.Vector3();
  private cycle = 0;
  private effort = 0;
  private time = 0;
  private stoppedFor = 0;
  private carriage = 0;
  private readonly footprints = [new Footprint(), new Footprint()];

  // The folded lead lags the carrying hand even after the handler stops.
  loopOffset = 0;
  private previousGrip = 0;

  constructor() {
    this.pose(0, 0, 0);
  }

  walk(
    distance: number,
    speed: number,
    dt: number,
    scale: number,
    seed: number,
    bitHeight: number,
    bitForward = 1,
    bitSide = 0.72,
    motion?: StepMotion
  ) {
    const initial = this.time === 0;
    this.time += dt;
    this.carriage = Math.sin(3.71 * seed);
    const stride = STRIDE + 0.041 * Math.sin(seed * 2.32);
    if (distance > 1e-5 || initial) {
      this.effort *= 1 - smoothstep(this.stoppedFor, 0, 0.56);
      this.stoppedFor = 0;
      this.effort = lerp(this.effort, smoothstep(speed, 0.02, 0.74), initial ? 1 : 1 - Math.exp(-dt * 10));
    } else {
      this.stoppedFor += dt;
    }
    this.cycle = (this.cycle + distance / (stride * scale * Math.max(0.32, this.effort))) % 1;
    this.pose(
      (this.cycle + seed * 0.618) % 1,
      this.effort,
      this.time + seed * 1.76,
      bitHeight,
      stride,
      bitForward,
      bitSide,
      motion
    );
    if (initial) this.previousGrip = this.slack.x;
    this.previousGrip = lerp(this.previousGrip, this.slack.x, 1 - Math.exp(-dt * 5));
    this.loopOffset = (this.previousGrip - this.slack.x) * scale;
  }

  pose(
    phase: number,
    effort: number,
    time: number,
    bitHeight = 1.25,
    stride = STRIDE,
    bitForward = 1,
    bitSide = 0.72,
    motion?: StepMotion
  ) {
    const amount = effort * (1 - smoothstep(this.stoppedFor, 0.27, 0.56));
    const a = phase * TAU;
    const step = Math.cos(a - 0.12) * amount,
      lateral = Math.sin(a - 0.2) * amount;
    const hip = this.pelvis.position.set(0, lerp(HIP, sample(phase % 0.5, hipHeight), amount), -0.03 * lateral);
    this.pelvis.rotation.set(0.047 * lateral, -0.109 * step, 0);
    const breath = Math.sin(1.68 * time + 0.36 * Math.sin(time * 0.54));
    const glance = smootherstep(Math.sin(1.14 * time + 0.72 * Math.sin(time * 0.74)), 0.56, 1);
    const counter = Math.cos(a - 0.41) * amount;
    this.chest.position.copy(hip);
    this.chest.rotation.set(
      -0.031 * lateral,
      0.116 * counter - 0.073 - 0.054 * glance,
      -(0.071 + 0.019 * this.carriage) * amount + 0.009 * breath + 0.011 * amount * Math.sin(2 * a - 0.4)
    );
    this.head.position
      .set(-0.004 + 0.016 * amount, 0.531, 0)
      .applyQuaternion(this.chest.quaternion)
      .add(hip);
    this.head.rotation.set(
      -0.012 * lateral,
      -0.054 - 0.51 * glance + 0.021 * counter + 0.03 * Math.sin(time * 2.11),
      -0.034 - 0.046 * amount + 0.174 * glance + 0.015 * amount * Math.sin(2 * a + 0.65) + 0.012 * breath
    );

    for (const side of [-1, 1]) {
      const { thigh, shin, shoe, sleeve, forearm, glove } = side < 0 ? this.left : this.right;
      thigh.position
        .set(0, 0, 0.093 * side)
        .applyQuaternion(this.pelvis.quaternion)
        .add(hip);
      const t = side < 0 ? phase : (phase + 0.5) % 1;
      // Set down the trailing foot first. Only then can the supporting
      // foot leave the ground to come to rest under its own hip.
      const start = t >= 0.5 ? 0 : 0.28;
      const gather = smoothstep(this.stoppedFor, start, start + 0.28);
      const weight = effort * (1 - gather);
      const support = placeShoe(shoe, side, t, weight, stride);
      this.footprints[side < 0 ? 0 : 1].follow(shoe, t, motion, weight, support);
      shoe.position.y += 0.034 * effort * Math.sin(Math.PI * gather) ** 2;
      hinge(thigh, shin, shoe.position, 0.433, 0.426, side * (0.087 - amount * 0.009) + hip.z * 0.6, 1);

      sleeve.position
        .set(0.005, 0.438, 0.174 * side)
        .applyQuaternion(this.chest.quaternion)
        .add(hip);
      const lead = side > 0;
      const bob = hip.y - HIP;
      if (lead) {
        // Follow the bit with a soft elbow. The arm should not pump in
        // time with the other hand or mirror every nod of the horse.
        const height = clamp(bitHeight - 1.25, -0.3, 0.78);
        const pull = clamp(bitForward - 1, -0.32, 0.32);
        glove.position.set(
          0.308 + 0.026 * counter + pull * 0.27 + 0.012 * breath,
          1.184 + 0.31 * height + 0.38 * bob - 0.016 * lateral + 0.041 * this.carriage,
          0.295 + 0.21 * clamp(bitSide - 0.72, -0.24, 0.2) + 0.42 * hip.z
        );
        glove.rotation.set(-0.32, -0.35 - 0.08 * lateral, 0.16 + 0.32 * height + 0.04 * counter);
      } else {
        // The other hand hangs from the shoulder. Let it rise at both
        // ends of its arc, with a little more flexion on the way forward.
        const swing = Math.cos(a - 0.53 - 0.09 * this.carriage);
        const span = 0.481 + 0.023 * this.carriage + 0.014 * swing;
        const x = 0.106 - (0.157 + 0.022 * this.carriage) * swing;
        const z = -0.237 + 0.55 * hip.z + 0.014 * Math.sin(a + 0.64);
        const drop = Math.sqrt(span ** 2 - (x - sleeve.position.x) ** 2 - (z - sleeve.position.z) ** 2);
        glove.position.set(
          lerp(0.202, x, amount),
          lerp(1.014, sleeve.position.y - drop, amount),
          lerp(-0.168, z, amount)
        );
        glove.rotation.set(0.14 + 0.07 * lateral, 0.32 - 0.19 * amount, -0.32 - (0.62 + 0.36 * swing) * amount);
      }
      hinge(sleeve, forearm, glove.position, 0.292, 0.258, side * 0.245 + hip.z, -1);
      const grip = lead ? this.grip : this.slack;
      grip.set(0.071, 0, 0).applyQuaternion(glove.quaternion).add(glove.position);
    }
  }
}

/** One skinned draw per person. All bone transforms are in the same frame
 * as the two rope attachments, including on the first visible frame. */
export class Groom {
  readonly group = new THREE.Group();
  readonly gait = new GroomGait();
  readonly skeleton = new THREE.Skeleton(this.gait.bones);
  headingOffset = 0;
  readonly motion = { forward: 0, sideways: 0, turn: 0 };

  constructor(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    female: boolean,
    readonly seed: number
  ) {
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.18);
    mesh.add(...this.gait.bones);
    mesh.bind(this.skeleton);
    this.group.add(mesh);
    this.group.scale.setScalar((female ? 1.018 : 1.086) + 0.018 * Math.sin(seed * 1.42));
  }

  dispose() {
    this.skeleton.dispose();
  }
}
