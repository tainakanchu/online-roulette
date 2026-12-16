import { MathUtils } from "three";
import { gallopPhase } from "./horseGait";
import { gallopBeat } from "./horseGallop";

const TAU = Math.PI * 2;
const driveStrides = 20;
const foreDelay = gallopBeat(true, 0);

/** The rider asks for a change once the horse has straightened. Schedule
 * it on a whole stride before the race so a replay can enter mid-change. */
export class HomeStraight {
  changeAt = Infinity;
  private gain = 0;

  plan(seed: number, seconds: number, metres: number) {
    const stride = gallopPhase(seconds, metres, seed) / TAU;
    // Mix different bits from the ones used for the cruising cadence.
    const style = Math.imul(seed ^ (seed >>> 16), 0x9e3779b1) >>> 0;
    this.changeAt = Math.ceil(stride) + 1 + (style >>> 29);
    this.gain = 0.35 * ((style & 0xffff) / 32767.5 - 1);
  }

  private progress(base: number) {
    return MathUtils.clamp((base / TAU - this.changeAt - 1) / driveStrides, 0, 1);
  }

  // At full effort some horses lengthen, others quicken. Ease a fraction
  // of a stride in over several seconds without changing distance or time.
  phase(base: number) {
    const u = this.progress(base);
    return base + TAU * this.gain * u * u * (3 - 2 * u);
  }

  // Derivative of phase with respect to the unmodified stride clock. The
  // planted toe must still move back at track speed during the adjustment.
  rate(base: number) {
    const u = this.progress(base);
    return 1 + (this.gain * 6 * u * (1 - u)) / driveStrides;
  }

  // Right lead on Nakayama's bends. Reverse the fore pair first, then
  // the hinds, with one rotary stride in between. Each exchange fits
  // strictly between the last toe-off and the next landing of the pair.
  // https://company.jra.jp/equinst/magazine/pdf/Y-2011-9.pdf#page=2
  leftLead(stride: number, front: boolean) {
    // Take up the timing change at the two ends of the swing, where
    // the foot turns around, to keep its fastest sweep smooth.
    const t = stride - this.changeAt + (front ? 1 - foreDelay : 0);
    return 0.5 * (MathUtils.smoothstep(t, 0.46, 0.75) + MathUtils.smoothstep(t, 0.71, 1));
  }
}

/** Unwrapped foot clock. Keep the same physical leg and contact history
 * when the right (+Z) and left (-Z) legs exchange their roles. */
export function footCycle(stride: number, front: boolean, lead: number) {
  return stride - gallopBeat(front, lead);
}
