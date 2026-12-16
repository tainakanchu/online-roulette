import * as THREE from "three";
import type { GateContact } from "./gateContact";

/** Once the horses clear the stalls the rear crew take four short
 * steps towards their wing. All distances are in gate space. */
export class GateWalk {
  readonly body = new THREE.Bone();
  private readonly legs = [
    { knee: new THREE.Bone(), boot: new THREE.Bone() },
    { knee: new THREE.Bone(), boot: new THREE.Bone() },
  ];
  private readonly hands = [new THREE.Bone(), new THREE.Bone()];
  readonly bones = [this.body, ...this.legs.flatMap(leg => [leg.knee, leg.boot]), ...this.hands];
  private readonly z: number[] = [];
  private previous = 0;

  constructor(
    private readonly contact: GateContact,
    private readonly first: number,
    private readonly direction: number,
    private readonly phase: number
  ) {}

  bind() {
    for (let i = 0; i < 3; i++) this.z[i] = this.contact.instanceMatrix.getComponent(this.first + i, 14);
  }

  update(elapsed: number) {
    const roll = Math.sin(this.phase);
    const count = THREE.MathUtils.clamp((elapsed - 1.61 - 0.09 * roll) / (0.4 + 0.026 * roll), 0, 4);
    if (this.previous === count) return;
    this.previous = count;
    const stride = this.direction * (0.365 + 0.017 * roll);
    const mid = count < 1 ? 0.5 * count * count : count > 3 ? 3 - 0.5 * (4 - count) ** 2 : count - 0.5;
    this.body.position.z = stride * mid;
    this.body.position.y = 0.026 * Math.sin(count * Math.PI) ** 2;
    this.body.position.x = 0.031 * Math.sin(count * Math.PI);
    this.contact.follow(this.first, this.z[0] + this.body.position.z, 0.27);
    // The planted ankle is fixed through its entire support phase.
    // Bend the knee forward during swing and unload the contact patch.
    for (let i = 0; i < 2; i++) {
      const { knee, boot } = this.legs[i];
      const beat = Math.max(count - i, 0);
      const strideOffset = 0.5 * (this.z[1] + this.z[2]) - this.z[i + 1];
      const reach =
        ((1 + i) * stride + strideOffset) * THREE.MathUtils.smootherstep(beat, 0, 1) +
        ((2 - i) * stride - strideOffset) * THREE.MathUtils.smootherstep(beat, 2, 3);
      const swing = Math.max(0, Math.sin(Math.PI * beat)) ** 2;
      boot.position.set(0, 0.089 * swing, reach);
      knee.position.lerpVectors(boot.position, this.body.position, 0.53);
      knee.position.z += 0.098 * this.direction * swing;
      // Counter-swing the hanging glove against the leg beneath it.
      const hand = this.hands[i];
      hand.position.copy(this.body.position);
      hand.position.z -= 0.36 * (reach - this.body.position.z);
      hand.position.y += 0.013 * swing;
      this.contact.follow(this.first + i + 1, this.z[i + 1] + boot.position.z, 0.8 - 0.61 * swing);
    }
  }
}
