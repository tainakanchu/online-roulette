import type { RaceSimulation } from "@tainakanchu/roulette-core";
import type { RunningLine } from "./racePhysics";
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export function easeBetween(t: number, start: number, end: number) {
  const u = clamp((t - start) / (end - start), 0, 1);
  return u * u * (3 - 2 * u);
}

/** Plan in finish-relative seconds using the resolved crossing order and actual run-out paths. */
export function planCelebration(race: RaceSimulation, line: RunningLine, secondsPerUnit: number, halfWidth: number) {
  const winner = race.winner, second = race.order[1];
  if (second === undefined) return null;
  const crossing = race.finishTimes[winner] * secondsPerUnit;
  const start = Math.max(1.9, race.finishTimes[second] * secondsPerUnit - crossing + 0.2);
  const sample = crossing + start;
  const xAt = (i: number) => line.runningDistance(i, line.distanceAt(i, sample));
  const wx = xAt(winner), wz = line.lateralAt(winner, sample);
  const finished = race.order.slice(1).filter(i => race.finishTimes[i] * secondsPerUnit <= sample);
  const gap = (i: number) => Math.hypot(xAt(i) - wx, line.lateralAt(i, sample) - wz);
  const partner = finished.reduce((a, b) => gap(a) <= gap(b) ? a : b, second);
  const dz = line.lateralAt(partner, sample) - wz;
  const side: -1 | 1 = Math.abs(dz) > 0.10 ? (dz > 0 ? 1 : -1) : (wz > 0 ? -1 : 1);
  const meet = Math.max(6.45, start + 2.6 + 0.12 * Math.abs(xAt(partner) - wx) + 0.34 * Math.abs(dz));
  const end = meet + 2.45;
  return { winner, partner, side, start, meet, end, halfWidth };
}
export type Celebration = NonNullable<ReturnType<typeof planCelebration>>;

/** Only the two finishers change their run-out. Their noses have already crossed the timed line. */
export function rideTogether(plan: Celebration, t: number, x: number[], z: number[]) {
  if (t <= plan.start) return;
  const { winner, partner, side, halfWidth } = plan;
  const w = easeBetween(t, plan.start, plan.meet);
  const middle = clamp((z[winner] + z[partner]) * 0.5, -halfWidth + 1.2, halfWidth - 1.2);
  const alongside = (x[winner] + x[partner]) * 0.5;
  for (const [i, offset] of [[winner, -side], [partner, side]]) {
    x[i] += (alongside + (i === winner ? 0.09 : -0.09) - x[i]) * w;
    z[i] += (middle + offset * 0.63 - z[i]) * w;
  }
}
