import * as THREE from "three";
import { ELBOW, SHOULDER } from "./jockeyAnatomy";
import type { dressJockey } from "./horseRider";
import type { Reins } from "./horseTack";
import type { HorseStirrups } from "./horseStirrups";

type Rider = ReturnType<typeof dressJockey>;
export type HandSide = -1 | 1;
const smooth = THREE.MathUtils.smootherstep;
const PALM = new THREE.Vector3(0.583, 0.155, 0.19);

/** Pose after the gait mixer, so the palm seeks the moving horse or the other rider. */
export class FinishRider {
  private active = false;
  private neckRest = 0;
  private headRest = 0;
  private readonly target = new THREE.Vector3();
  private readonly shoulder = new THREE.Vector3();
  private readonly segment = new THREE.Vector3();
  private readonly lower = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly hinge = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly shoulderRotation = new THREE.Quaternion();

  constructor(private readonly rider: Rider, private readonly seat: THREE.Group, private readonly upper: THREE.Group,
    private readonly neck: THREE.Bone, private readonly horseHead: THREE.Bone, private readonly reins: Reins,
    private readonly stirrups: HorseStirrups) {}

  reset() {
    if (!this.active) return;
    this.active = false;
    this.neck.rotation.z = this.neckRest;
    this.horseHead.rotation.z = this.headRest;
    this.seat.position.set(0.02, 1.86, 0);
    this.upper.rotation.x = this.upper.rotation.y = 0;
    this.rider.head.rotation.y = 0;
    for (const arm of [this.rider.clothes.left, this.rider.clothes.right]) {
      arm.shoulder.quaternion.identity();
      arm.elbow.quaternion.identity();
    }
    this.rider.carryCrop(false);
  }

  private begin() {
    if (this.active) return;
    this.active = true;
    this.neckRest = this.neck.rotation.z;
    this.headRest = this.horseHead.rotation.z;
  }

  /** Two-link IK in jacket coordinates keeps both sleeve lengths fixed. */
  private reach(side: HandSide, world: THREE.Vector3, amount: number, elbowLift = 0) {
    const arm = side < 0 ? this.rider.clothes.left : this.rider.clothes.right;
    this.shoulder.copy(SHOULDER); this.shoulder.z *= side;
    this.segment.subVectors(ELBOW, SHOULDER); this.segment.z *= side;
    this.lower.subVectors(PALM, ELBOW); this.lower.z *= side;
    const a = this.segment.length(), b = this.lower.length();
    this.upper.worldToLocal(this.target.copy(world)).sub(this.shoulder);
    const d = THREE.MathUtils.clamp(this.target.length(), b - a + 0.001, a + b - 0.001);
    this.axis.copy(this.target).normalize();
    this.pole.set(-0.32, -0.65 + elbowLift, side * 0.74);
    this.pole.addScaledVector(this.axis, -this.pole.dot(this.axis)).normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    this.hinge.copy(this.axis).multiplyScalar(along).addScaledVector(this.pole, Math.sqrt(Math.max(0, a * a - along * along)));
    this.shoulderRotation.setFromUnitVectors(this.segment.normalize(), this.shoulder.copy(this.hinge).normalize());
    this.axis.multiplyScalar(d).sub(this.hinge).normalize();
    this.axis.applyQuaternion(this.rotation.copy(this.shoulderRotation).invert());
    this.rotation.setFromUnitVectors(this.lower.normalize(), this.axis);
    arm.elbow.quaternion.identity().slerp(this.rotation, amount);
    arm.shoulder.quaternion.identity().slerp(this.shoulderRotation, amount);
    this.rider.carryCrop(side === 1);
    this.reins.pose(this.neck, this.horseHead, this.seat, this.upper, -side);
  }

  salute(seconds: number) {
    const pet = smooth(seconds, 0.48, 1.38) * (1 - smooth(seconds, 2.97, 3.47));
    const fist = smooth(seconds, 3.28, 3.91) * (1 - smooth(seconds, 4.98, 5.57));
    if (pet + fist === 0) return;
    this.begin();
    const stroke = 0.5 - 0.5 * Math.cos((seconds - 1.38) * Math.PI * 2 / 0.79);
    this.neck.rotation.z += (1.15 - this.neck.rotation.z) * pet;
    this.horseHead.rotation.z -= 0.34 * pet;
    this.seat.position.x += 0.28 * pet;
    this.seat.position.y += 0.105 * pet;
    this.stirrups.poseTack();
    this.upper.rotation.z += 0.43 * fist - 0.15 * pet;
    this.upper.rotation.x -= 0.29 * pet;
    this.rider.head.rotation.z -= 0.27 * pet + 0.30 * fist;
    if (pet > fist) {
      // Brush from the poll towards the near cheek and slide back between the ears.
      this.horseHead.localToWorld(this.target.set(-0.105 + 0.113 * stroke, 0.043 + 0.037 * stroke, -0.105 - 0.035 * stroke));
      this.reach(-1, this.target, pet);
      return;
    }
    const pump = Math.sin(Math.PI * smooth(seconds, 4.12, 4.63));
    this.upper.localToWorld(this.target.set(0.34, 0.91 - 0.14 * pump, -0.31));
    this.reach(-1, this.target, fist, 0.75);
  }

  turnToPartner(side: HandSide, weight: number) {
    this.begin();
    this.upper.rotation.x += side * 0.20 * weight;
    this.upper.rotation.y -= side * 0.34 * weight;
    this.upper.rotation.z += 0.23 * weight;
    this.rider.head.rotation.y -= side * 0.49 * weight;
  }

  shoulderPosition(side: HandSide, out: THREE.Vector3) {
    const arm = side < 0 ? this.rider.clothes.left : this.rider.clothes.right;
    return arm.shoulder.getWorldPosition(out);
  }

  shake(side: HandSide, contact: THREE.Vector3, amount: number) {
    this.reach(side, contact, amount);
  }
}
