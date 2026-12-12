import * as THREE from "three";
import { gallopElevation, gallopPitch } from "./horseGait";

// Rest-pose anatomy, shared by the geometry bake and the animated joints.
export const NECK_ROOT = [0.78, 1.58, 0] as const;
export const NECK_ANGLE = 0.82;
export const HIP_HEIGHT = 1.265;
export const UPPER_LENGTH = 0.64;
export const CANNON_LENGTH = 0.485;
export const LIMBS = [
  { x: -0.64, z: -0.23, offset: 0, front: false }, { x: -0.64, z: 0.23, offset: 0.12, front: false },
  { x: 0.62, z: -0.225, offset: 0.39, front: true }, { x: 0.62, z: 0.225, offset: 0.51, front: true },
];

interface Leg {
  hipX: number;
  upper: THREE.Bone;
  lower: THREE.Bone;
  foot: THREE.Bone;
  offset: number;
  front: boolean;
}

export type HorseMotion = "idle" | "walk" | "gallop";
export const WALK_STRIDE = 1.75;
const WALK_LEG_OFFSET = [0, 0.5, 0.25, 0.75];

function bone(name: string) {
  const joint = new THREE.Bone();
  joint.name = name;
  return joint;
}

export class HorseRig {
  readonly body = bone("Body");
  readonly neck = bone("Neck");
  readonly head = bone("Head");
  readonly footTarget = new THREE.Vector3();
  readonly legs = LIMBS.map(({ x, z, offset, front }, index) => {
    const prefix = ["HindLeft", "HindRight", "ForeLeft", "ForeRight"][index];
    const upper = bone(prefix + "Upper"), lower = bone(prefix + "Lower"), foot = bone(prefix + "Foot");
    upper.position.set(x, HIP_HEIGHT, z);
    lower.position.y = -UPPER_LENGTH;
    foot.position.y = -CANNON_LENGTH;
    upper.add(lower);
    lower.add(foot);
    this.body.add(upper);
    return { hipX: x, upper, lower, foot, offset, front };
  });
  readonly bones = [this.body, this.neck, ...this.legs.flatMap(leg => [leg.upper, leg.lower, leg.foot]), this.head];

  constructor() {
    this.neck.position.set(...NECK_ROOT);
    this.neck.rotation.z = NECK_ANGLE;
    this.head.position.set(0.98, 0, 0);
    this.head.rotation.z = -1.6;
    this.body.add(this.neck);
    this.neck.add(this.head);
  }

  // Sample one full stride in local metres. The asset baker and the offline
  // fallback share the same joints and ground-contact IK.
  pose(motion: HorseMotion, cycle: number, speedFraction = 1) {
    const p = cycle * 2 * Math.PI;
    const gallop = motion === "gallop", walk = motion === "walk";
    this.body.position.y = gallop ? gallopElevation(p, speedFraction) : Math.sin(walk ? 2 * p : p) * (walk ? 0.012 : 0.015);
    this.body.rotation.z = gallop ? gallopPitch(p, speedFraction) : 0;
    this.neck.rotation.z = gallop ? 0.74 + Math.sin(p + 1.8) * 0.12 * speedFraction
      : walk ? 0.92 + Math.sin(p * 2 + 0.8) * 0.05 : 0.95 + Math.sin(p - 0.5) * 0.06;
    this.head.rotation.z = gallop ? -1.47 + Math.sin(p + 1.15) * 0.09 : walk ? -1.62 + Math.sin(p * 2 + 1.4) * 0.03 : -1.65;
    this.legs.forEach((leg, index) => {
      const phase = THREE.MathUtils.euclideanModulo(cycle - (walk ? WALK_LEG_OFFSET[index] : leg.offset), 1);
      if (gallop) this.legTarget(leg, phase, 0.245, 0.82, (leg.front ? 0.63 : 0.60) * (0.58 + 0.42 * speedFraction));
      else if (walk) this.legTarget(leg, phase, 0.6, WALK_STRIDE * 0.30, 0.15);
      else this.footTarget.set(leg.front ? 0.025 : -0.04, 0, 0);
      this.placeHoof(leg, this.footTarget.x, this.footTarget.y, this.footTarget.z);
    });
  }

  legTarget(leg: Leg, cycle: number, stance: number, stride: number, lift: number) {
    // A planted hoof travels straight back relative to the moving horse. Only
    // after toe-off does it move through the folded recovery arc.
    if (cycle <= stance) {
      this.footTarget.set(stride * (1 - 2 * cycle / stance), 0, -0.17 * THREE.MathUtils.smoothstep(cycle / stance, 0.72, 1));
      return;
    }
    const t = (cycle - stance) / (1 - stance);
    const swing = Math.sin(Math.PI * t);
    const reach = -stride * Math.cos(Math.PI * t) - (leg.front ? 0.29 : 0.13) * Math.sin(2 * Math.PI * t);
    const fold = Math.pow(swing, 1.45) * (1 + (leg.front ? 0.20 : -0.12) * Math.cos(Math.PI * t));
    this.footTarget.set(reach, lift * fold, -0.17 * (1 - t) - (leg.front ? 0.98 : 0.74) * fold);
  }

  placeHoof(leg: Leg, reach: number, clearance: number, pitch: number) {
    // Solve the knee/hock against the ground in the pitched body's local space.
    // Sliding of the scapula and hip lets an extended limb reach through the stride.
    const worldX = leg.hipX + reach, worldY = 0.173 + clearance - this.body.position.y;
    const cos = Math.cos(this.body.rotation.z), sin = Math.sin(this.body.rotation.z);
    const x = worldX * cos + worldY * sin, y = worldY * cos - worldX * sin;
    const upperLength = UPPER_LENGTH, lowerLength = CANNON_LENGTH;
    leg.upper.position.x = leg.hipX + reach * 0.20;
    const dx = x - leg.upper.position.x;
    const maxReach = upperLength + lowerLength - 0.003;
    leg.upper.position.y = Math.min(HIP_HEIGHT, y + Math.sqrt(Math.max(0, maxReach * maxReach - dx * dx)));
    const dy = leg.upper.position.y - y;
    const cosBend = (dx * dx + dy * dy - upperLength ** 2 - lowerLength ** 2) / (2 * upperLength * lowerLength);
    const bend = (leg.front ? -1 : 1) * Math.acos(THREE.MathUtils.clamp(cosBend, -1, 1));
    const angle = Math.atan2(dx, dy) - Math.atan2(lowerLength * Math.sin(bend), upperLength + lowerLength * Math.cos(bend));
    leg.upper.rotation.z = angle;
    leg.lower.rotation.z = bend;
    leg.foot.rotation.z = pitch - this.body.rotation.z - angle - bend;
  }

}
