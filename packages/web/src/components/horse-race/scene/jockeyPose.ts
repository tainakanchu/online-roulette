import * as THREE from "three";

export const STIRRUP_TREAD = { x: 0.12, y: 1.56, z: 0.438 } as const;
export const SADDLE_SEAT_Y = 1.90;

export interface JockeyPoseInput {
  phase: number;
  speed: number;
  effort: number;
  bodyLift: number;
  bodyPitch: number;
  neckPitch: number;
  raceElapsed?: number;
  runOut?: number;
  /** Positive radians lean into a turn toward the horse's local +Z. */
  turnLean?: number;
}

type Side = -1 | 1;

function joint(owner: THREE.Group, name: string) {
  const bone = new THREE.Bone();
  bone.name = "rider-" + name;
  owner.add(bone);
  return bone;
}

function makeSide(owner: THREE.Group, side: Side) {
  const prefix = side < 0 ? "left-" : "right-";
  const make = (name: string) => joint(owner, prefix + name);
  return { side, hip: make("hip"), knee: make("knee"), ankle: make("ankle"), tread: make("tread"),
    shoulder: make("shoulder"), elbow: make("elbow"), grip: make("grip"), wrist: new THREE.Vector3() };
}
export type JockeySide = ReturnType<typeof makeSide>;

const xAxis = new THREE.Vector3(1, 0, 0);
const direction = new THREE.Vector3();
const { clamp, lerp, smootherstep } = THREE.MathUtils;

/** Solve two fixed lengths after accounting for each segment's travel across the
 * horse. Knees fold forward; elbows fold back. Neither boot nor hand has to slide. */
function hinge(start: THREE.Bone, hinge: THREE.Bone, end: THREE.Vector3,
  upper: number, lower: number, hingeZ: number, fold: 1 | -1, grip?: THREE.Vector3) {
  const a = start.position;
  let dx = end.x - a.x, dy = end.y - a.y, d = Math.max(1e-6, Math.hypot(dx, dy));
  const upperSq = upper * upper - (hingeZ - a.z) ** 2;
  const lowerSq = lower * lower - (end.z - hingeZ) ** 2;
  if (grip) {
    // During the transition back to an upright seat the rider takes up the
    // reins. Keep the sleeve and wrist in contact even at full extension.
    const limit = Math.sqrt(upperSq) + Math.sqrt(lowerSq) - 0.012;
    if (d > limit) {
      const shift = limit / d - 1;
      end.x += dx * shift; end.y += dy * shift;
      grip.x += dx * shift; grip.y += dy * shift;
      dx = end.x - a.x; dy = end.y - a.y; d = limit;
    }
  }
  const along = (upperSq - lowerSq + d * d) / (2 * d);
  const across = fold * Math.sqrt(Math.max(0, upperSq - along * along));
  hinge.position.set(a.x + (along * dx - across * dy) / d, a.y + (along * dy + across * dx) / d, hingeZ);
  start.quaternion.setFromUnitVectors(xAxis, direction.subVectors(hinge.position, a).normalize());
  hinge.quaternion.setFromUnitVectors(xAxis, direction.subVectors(end, hinge.position).normalize());
}

/** The saddle, bit and iron are measured in the same pitched horse-body frame.
 * Directly evaluating the gait phase also reconstructs the pose on a replay cut. */
export class JockeyArticulation {
  readonly hips: THREE.Bone;
  readonly chest: THREE.Bone;
  readonly head: THREE.Bone;
  readonly sides: readonly [JockeySide, JockeySide];
  readonly hands: readonly [THREE.Vector3, THREE.Vector3];
  readonly bones: THREE.Bone[];
  private readonly balance: number;
  private readonly beat: number;

  constructor(owner: THREE.Group, seed: number) {
    this.hips = joint(owner, "hips"); this.chest = joint(owner, "chest"); this.head = joint(owner, "head");
    this.sides = [makeSide(owner, -1), makeSide(owner, 1)];
    this.hands = [this.sides[0].grip.position, this.sides[1].grip.position];
    this.bones = [this.hips, this.chest, ...this.sides.flatMap(s => [s.hip, s.knee, s.ankle, s.shoulder, s.elbow])];
    this.balance = ((seed >>> 6) % 109) / 108 - 0.5;
    this.beat = ((seed >>> 2) % 71) / 70 - 0.5;
    this.pose({ phase: 0, speed: 0, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.95 });
  }

  pose({phase, speed, effort, bodyLift, bodyPitch, neckPitch, raceElapsed, runOut = 0, turnLean = 0}: JockeyPoseInput) {
    const p = phase + this.beat * 0.32;
    const gallop = smootherstep(speed, 2.8, 10.8);
    const racing = raceElapsed === undefined ? gallop : 1;
    const ease = smootherstep(runOut, 0, 1);
    const ride = clamp(racing - 0.80 * ease, 0, 1);
    const drive = clamp(effort, 0, 1) * ride;
    const t = raceElapsed ?? Infinity;
    const gather = Math.exp(-(((t - 0.14) / 0.15) ** 2));
    const breakaway = Math.exp(-(((t - 0.39) / 0.20) ** 2));
    const firstLanding = Math.exp(-(((t - 0.65) / 0.15) ** 2));
    const cycle = gallop * (raceElapsed === undefined ? 1 : smootherstep(t, 0.56, 1.05));
    const lean = clamp(turnLean, -0.16, 0.16);
    const reach = cycle * Math.sin(p + 0.55);
    const hip = this.hips.position;
    // The stirrups rise with the saddle. The knees and ankles shorten on the
    // upstroke, leaving the rider's mass comparatively quiet above the irons.
    hip.set(-0.095 - 0.064 * ride + this.balance * 0.029 - 0.045 * gather + 0.074 * breakaway
      + bodyPitch * 0.78 + 0.017 * reach,
      SADDLE_SEAT_Y + 0.139 + 0.178 * ride - 0.68 * bodyLift - 0.040 * gather
      - 0.017 * drive + 0.012 * cycle * Math.sin(2 * p + 0.9),
      lean * 0.20 + 0.008 * cycle * Math.sin(p + 0.72));
    this.hips.rotation.set(lean * 0.43, 0, 0.025 * reach - 0.039 * drive);
    this.chest.position.copy(hip);
    // Elevation above the horizontal; a drive opens and closes the hip angle,
    // not the angle of the whole rider about the saddle.
    const back = lerp(0.99, 0.34, ride) + this.balance * (0.055 + 0.095 * ride)
      - 0.088 * drive - 0.16 * breakaway + 0.042 * firstLanding - 0.76 * bodyPitch
      + cycle * (0.025 + 0.068 * drive) * Math.sin(p - 1.12);
    this.chest.rotation.set(lean * 0.94, 0, back - Math.PI / 2, "XYZ");
    this.head.position.set(0.015, 0.567, 0).applyQuaternion(this.chest.quaternion).add(hip);
    this.head.rotation.set(lean * 0.28, -lean * 0.34,
      -0.045 - 0.82 * bodyPitch + cycle * 0.017 * Math.sin(p - 1.8));

    for (const limb of this.sides) {
      const s = limb.side;
      limb.hip.position.set(0, 0, s * 0.115).applyQuaternion(this.hips.quaternion).add(hip);
      const footPitch = 0.02 + 0.043 * ride + 0.061 * cycle * Math.sin(p - 0.85) + 0.055 * breakaway;
      limb.tread.position.set(STIRRUP_TREAD.x, STIRRUP_TREAD.y, s * STIRRUP_TREAD.z);
      limb.tread.rotation.z = footPitch;
      limb.ankle.position.set(-0.154, 0.079, 0).applyQuaternion(limb.tread.quaternion).add(limb.tread.position);
      limb.ankle.quaternion.copy(limb.tread.quaternion);
      hinge(limb.hip, limb.knee, limb.ankle.position, 0.50, 0.445, s * 0.347 + lean * 0.055, 1);

      limb.shoulder.position.set(0.006, 0.474, s * 0.146).applyQuaternion(this.chest.quaternion).add(hip);
      // Low hands follow the base of the rocking neck. The rider's forearm
      // opens on the drive, then takes the contact back through a bent elbow.
      const handTravel = cycle * (0.023 + 0.054 * drive) * Math.sin(p - 0.52 + s * this.beat * 0.18);
      limb.grip.position.set(0.51 + 0.126 * ride + 0.090 * breakaway + handTravel
        - (neckPitch - 0.78) * 0.17 + 0.016 * this.balance,
        2.125 - 0.080 * ride - 0.033 * breakaway + (neckPitch - 0.78) * 0.18
        - 0.025 * reach, s * (0.213 + 0.014 * ease) + 0.060 * lean);
      limb.grip.rotation.set(0, s * 0.10, -0.11 + 0.11 * reach - 0.06 * drive);
      limb.wrist.set(-0.064, 0.012, s * 0.004).applyQuaternion(limb.grip.quaternion).add(limb.grip.position);
      hinge(limb.shoulder, limb.elbow, limb.wrist, 0.295, 0.31, s * 0.213 + lean * 0.16, -1, limb.grip.position);
    }
  }
}
