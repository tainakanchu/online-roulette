import * as THREE from "three";
import type { JockeyRig } from "./horseRider";
import type { ManeContact } from "./horseMane";
import type { Reins } from "./horseTack";

export type HandSide = -1 | 1;
const smooth = THREE.MathUtils.smootherstep;

/** Pose after the riding pose, so the palm seeks the moving horse or the other rider. */
export class FinishRider {
  private readonly target = new THREE.Vector3();
  private readonly local = new THREE.Vector3();
  private readonly reinHands: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];

  constructor(
    private readonly rider: JockeyRig,
    private readonly seat: THREE.Group,
    private readonly neck: THREE.Group,
    private readonly horseHead: THREE.Group,
    private readonly reins: Reins,
    private readonly mane: ManeContact
  ) {}

  private reach(side: HandSide, world: THREE.Vector3, amount: number, elbowLift = 0) {
    this.seat.updateWorldMatrix(true, false);
    this.rider.articulation.reach(side, this.seat.worldToLocal(this.local.copy(world)), amount, elbowLift);
    // Both reins pass through the hand that stays at the withers.
    const holding = this.rider.hands[side < 0 ? 1 : 0];
    const handoff = smooth(amount, 0, 0.35);
    for (let i = 0; i < 2; i++) {
      this.reinHands[i].lerpVectors(this.rider.hands[i], holding, handoff);
      this.reinHands[i].z += (i === 0 ? -0.009 : 0.009) * handoff;
    }
    this.mane.pose(this.neck, this.rider.hands);
    this.reins.pose(this.neck, this.horseHead, this.reinHands);
  }

  salute(seconds: number) {
    const pet = smooth(seconds, 0.48, 1.38) * (1 - smooth(seconds, 2.97, 3.47));
    const fist = smooth(seconds, 3.28, 3.91) * (1 - smooth(seconds, 4.98, 5.57));
    if (pet + fist === 0) return;
    const stroke = 0.5 - 0.5 * Math.cos(((seconds - 1.38) * Math.PI * 2) / 0.79);
    const rig = this.rider.articulation;
    rig.bendTorso(-0.06 * pet, 0, 0.34 * fist + 0.1 * pet);
    rig.turnHead(0, -0.12 * pet - 0.08 * fist);
    if (pet > fist) {
      // Follow the near side of the crest in the animated neck's own frame.
      // Keep the horse's gait, skin and bridle in the same pose during the pat.
      this.neck.localToWorld(this.target.set(0.31 + 0.13 * stroke, 0.242 - 0.017 * stroke, -0.128));
      this.reach(-1, this.target, pet);
      return;
    }
    const pump = Math.sin(Math.PI * smooth(seconds, 4.12, 4.63));
    rig.chest.updateWorldMatrix(true, false);
    rig.chest.localToWorld(this.target.set(0.34, 0.91 - 0.14 * pump, -0.31));
    this.reach(-1, this.target, fist, 0.75);
  }

  turnToPartner(side: HandSide, weight: number) {
    const rig = this.rider.articulation;
    rig.bendTorso(side * 0.2 * weight, -side * 0.34 * weight, 0.23 * weight);
    rig.turnHead(-side * 0.49 * weight, 0);
  }

  shoulderPosition(side: HandSide, out: THREE.Vector3) {
    const limb = this.rider.articulation.sides[side < 0 ? 0 : 1];
    limb.shoulder.updateWorldMatrix(true, false);
    return limb.shoulder.getWorldPosition(out);
  }

  shake(side: HandSide, contact: THREE.Vector3, amount: number) {
    this.reach(side, contact, amount);
  }
}
