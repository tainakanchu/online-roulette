import { MathUtils, type Object3D } from "three";

const { smootherstep, lerp } = MathUtils;

// One ear picks up a sound before the poll turns. Alternate the near
// and far ear as the horse looks along its stall and then pricks forward.
const listen = (t: number) => smootherstep(t, -0.37, 0.03) * (1 - smootherstep(t, 0.25, 0.72));

/** Small rotations about the existing joints. The first strides use the
 * runner's own break clock, independently of the duration of the countdown. */
export class StallAttention {
  private readonly side: number;
  private readonly height: number;
  private readonly flex: number;
  private readonly alert: number;
  private readonly delay: number;
  private waited = 0;
  time = 0;
  private weight = 0;
  private turn = 0;
  private lift = 0;
  private face = 0;
  private near = 0;
  private far = 0;
  private breathe = 0;

  constructor(seed: number) {
    const mixed = Math.imul(seed ^ (seed >>> 16), 0x85ebca6b);
    const bits = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
    this.side = bits & 1 ? 1 : -1;
    this.height = ((bits >>> 1) & 127) / 63.5 - 1;
    this.flex = ((bits >>> 8) & 255) / 127.5 - 1;
    this.alert = ((bits >>> 16) & 255) / 255;
    this.delay = (bits >>> 24) / 255;
  }

  pose(dt: number, elapsed?: number) {
    const waiting = elapsed !== undefined && elapsed < 0;
    this.waited = waiting ? this.waited + dt : 0;
    if (elapsed === undefined || elapsed >= 1.8) return;
    // Settle into the launch pose just before the doors open. A direct
    // seek into the race yields the same pose as watching the countdown.
    const t = waiting ? Math.min(0, this.waited - 1.92) : elapsed;
    this.time = t;
    this.weight = 1 - smootherstep(t, 0.99, 1.8);
    const sound = t + 1.59 - 0.88 * this.delay;
    const spring = t - 0.33 - 0.19 * this.delay;
    const check = listen(sound - 0.13);
    const brace = listen(spring - 0.23);
    const nod = Math.sin(5.7 * t + 3.1 * this.flex);
    const settle = listen(t - 0.91 - 0.48 * this.delay);
    // Facing +X, a positive yaw turns the nose towards the -Z ear.
    this.turn = -this.side * (0.22 + 0.78 * check - 0.95 * brace + 0.15 * nod + 0.39 * settle);
    this.lift = 0.096 * this.height + 0.049 * check + 0.028 * nod + 0.026 * this.flex * brace;
    this.face = 0.073 * this.flex - 0.041 * check - 0.025 * nod;

    // A short inhale and a backwards flick as the forefeet leave the
    // stalls. At speed the regular stride-driven ear and muzzle take over.
    const flick = listen(spring + 0.15);
    this.near = 0.06 + 0.66 * listen(sound) + (0.18 + 0.66 * this.alert) * flick + 0.64 * this.delay * settle;
    this.far = 0.05 + 0.5 * listen(sound - 0.51) + (0.88 - 0.71 * this.alert) * brace;
    this.breathe = 0.13 * check + (0.23 + 0.22 * this.alert) * listen(spring + 0.32);
    return this;
  }

  orient(neck: Object3D, head: Object3D) {
    const look = this.weight * this.turn;
    neck.rotation.y += 0.055 * look;
    neck.rotation.z += this.weight * this.lift;
    // The skull is parented to the inclined neck. Turn about the
    // horse's vertical and give the ears a little independent cant.
    const s = Math.sin(neck.rotation.z),
      c = Math.cos(neck.rotation.z);
    head.rotation.x += (s * 0.066 + c * 0.024) * look;
    head.rotation.y += (c * 0.066 - s * 0.024) * look;
    head.rotation.z += this.weight * (this.face - 0.64 * this.lift);
  }

  ear(side: number, running: number) {
    return lerp(running, Math.min(0.83, side === this.side ? this.near : this.far), this.weight);
  }

  tension(gallop: number) {
    return Math.max(gallop, 0.52 * this.weight);
  }

  flare(rest: number) {
    return rest + (1 - rest) * this.weight * this.breathe;
  }
}
