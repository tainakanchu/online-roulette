import type { RaceSimulation } from "@tainakanchu/roulette-core";
import type { RunningLine } from "./racePhysics";
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export function easeBetween(t: number, start: number, end: number) {
  const u = clamp((t - start) / (end - start), 0, 1);
  return u * u * (3 - 2 * u);
}

/** Plan in finish-relative seconds using the resolved crossing order and actual run-out paths. */
export function planCelebration(
  race: Pick<RaceSimulation, "winner" | "order">,
  line: RunningLine,
  finishSeconds: readonly number[],
  halfWidth: number
) {
  const winner = race.winner,
    second = race.order[1];
  if (second === undefined) return null;
  const crossing = finishSeconds[winner];
  const start = Math.max(1.9, finishSeconds[second] - crossing + 0.2);
  const sample = crossing + start;
  const xAt = (i: number) => line.runningDistance(i, line.distanceAt(i, sample));
  const wx = xAt(winner),
    wz = line.lateralAt(winner, sample);
  const finished = race.order.slice(1).filter(i => finishSeconds[i] <= sample);
  const gap = (i: number) => Math.hypot(xAt(i) - wx, line.lateralAt(i, sample) - wz);
  for (const partner of finished.sort((a, b) => gap(a) - gap(b))) {
    const dz = line.lateralAt(partner, sample) - wz;
    const side: -1 | 1 = Math.abs(dz) > 0.1 ? (dz > 0 ? 1 : -1) : wz > 0 ? -1 : 1;
    const meet = Math.max(6.45, start + 2.6 + 0.12 * Math.abs(xAt(partner) - wx) + 0.34 * Math.abs(dz));
    const plan = { winner, partner, side, start, meet, end: meet + 2.45, halfWidth };
    if (clearRunOut(plan, race.order, line, crossing)) return plan;
  }
  return null;
}
export type Celebration = NonNullable<ReturnType<typeof planCelebration>>;

const RELEASE_SECONDS = 5;
const CHECK_STEP = 1 / 15;

/** Check the approach AND the return to the runners' own stopping places.
 * Skip the handshake in a packed field rather than displacing a third horse. */
function clearRunOut(plan: Celebration, order: readonly number[], line: RunningLine, crossing: number): boolean {
  const x: number[] = [],
    z: number[] = [],
    priorLane: number[] = [];
  const pair = [plan.winner, plan.partner];
  for (let t = plan.start; t < plan.end + RELEASE_SECONDS; t += CHECK_STEP) {
    for (const i of order) {
      x[i] = line.runningDistance(i, line.distanceAt(i, crossing + t));
      z[i] = line.lateralAt(i, crossing + t);
    }
    rideTogether(plan, t, x, z);
    for (const i of pair) {
      // Reject a partner who would need to cut across the field to rejoin
      // their own line. Use the same steering limit as the lane resolver.
      if (priorLane[i] !== undefined && Math.abs(z[i] - priorLane[i]) > CHECK_STEP * 2) return false;
      priorLane[i] = z[i];
      for (const j of order) {
        if (i !== j && Math.abs(x[i] - x[j]) < 2.42 && Math.abs(z[i] - z[j]) < 1.06) return false;
      }
    }
  }
  return true;
}

/** Only the two finishers change their run-out. Their noses have already crossed the timed line. */
export function rideTogether(plan: Celebration, t: number, x: number[], z: number[]) {
  if (t <= plan.start) return;
  const { winner, partner, side, halfWidth } = plan;
  // Once out of the close-up, ease back onto the separate stopping
  // lines, including when a replay seeks directly past the hand-off.
  const w = easeBetween(t, plan.start, plan.meet) * (1 - easeBetween(t, plan.end, plan.end + RELEASE_SECONDS));
  if (w === 0) return;
  const middle = clamp((z[winner] + z[partner]) * 0.5, -halfWidth + 1.2, halfWidth - 1.2);
  const alongside = (x[winner] + x[partner]) * 0.5;
  for (const [i, offset] of [
    [winner, -side],
    [partner, side],
  ]) {
    x[i] += (alongside + (i === winner ? 0.09 : -0.09) - x[i]) * w;
    z[i] += (middle + offset * 0.63 - z[i]) * w;
  }
}
