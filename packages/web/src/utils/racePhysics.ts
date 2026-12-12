import RAPIER from "@dimforge/rapier3d-compat";
import type { RaceSimulation } from "@tainakanchu/roulette-core";
import type { RaceField } from "./raceField";

let ready: Promise<void> | undefined;
export function initRacePhysics() {
  ready ??= RAPIER.init().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

export type RunningLine = Pick<RaceField, "distanceAt" | "lateralAt" | "runningDistance">;
const STEP = 1 / 30;

/** Resolve all runners together in track coordinates before the start. The
 * broadcast, finish camera and replay sample the same recorded crossings. */
export function resolveRaceContacts(plan: RunningLine, draw: RaceSimulation, meters: number,
  secondsPerUnit: number, gates: number[], halfWidth: number) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  world.timestep = STEP;
  const count = gates.length;
  const times = gates.map(() => Infinity);
  const distances = gates.map(() => [0]);
  const lanes = gates.map(lane => [lane]);
  const desired = gates.map(() => 0);
  let end = 0;
  try {
    for (const sign of [-1, 1]) {
      world.createCollider(RAPIER.ColliderDesc.cuboid(meters + 1000, 1, 0.1)
        .setTranslation(0, 0, sign * halfWidth).setFriction(0));
    }
    const bodies = gates.map(z => {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 0, z).enabledTranslations(true, false, true).lockRotations());
      world.createCollider(RAPIER.ColliderDesc.roundCuboid(1.04, 0.25, 0.33, 0.15).setFriction(0), body);
      return body;
    });
    const duration = draw.finishTimes[draw.winner] * secondsPerUnit;
    const limit = Math.ceil((duration * 2 + 30) / STEP);
    let finished = 0;
    for (let frame = 1; frame <= limit && finished < count; frame++) {
      end = frame * STEP;
      bodies.forEach((body, i) => {
        const next = plan.distanceAt(i, end);
        const pace = (next - desired[i]) / STEP;
        desired[i] = next;
        // As the pack settles, runners aim for an inside line. A blocked
        // runner loses ground because its drive supplies speed, not position.
        const converge = Math.min(1, next / 80) * 0.38;
        const lane = plan.lateralAt(i, end) * (1 - converge) + (halfWidth - 1.5) * converge;
        const steer = Math.max(-2, Math.min(2, (lane - body.translation().z) * 4));
        body.setLinvel({ x: pace, y: 0, z: steer }, true);
      });
      world.step();
      bodies.forEach((body, i) => {
        const { x, z } = body.translation();
        const previous = distances[i][frame - 1];
        distances[i].push(x);
        lanes[i].push(z);
        const crossed = times[i] === Infinity && x >= meters;
        if (crossed) {
          times[i] = end - STEP + STEP * (meters - previous) / (x - previous);
          finished++;
        }
      });
    }
    if (finished !== count) throw new Error("競走馬の到着時刻を計算できませんでした");
  } finally {
    world.free();
  }
  function sample(curve: number[], seconds: number) {
    const index = Math.max(0, Math.min(curve.length - 1, seconds / STEP));
    const frame = Math.floor(index);
    return curve[frame] + (curve[Math.min(frame + 1, curve.length - 1)] - curve[frame]) * (index - frame);
  }
  const field: RunningLine = {
    distanceAt(i, seconds) {
      const distance = sample(distances[i], seconds);
      return seconds <= end ? distance : distance + plan.distanceAt(i, seconds) - plan.distanceAt(i, end);
    },
    lateralAt(i, seconds) {
      const lane = sample(lanes[i], seconds);
      const recovery = Math.max(0, Math.min(1, (seconds - end) / 6));
      return lane + recovery * (plan.lateralAt(i, seconds) - lane);
    },
    runningDistance: (i, distance) => plan.runningDistance(i, distance),
  };
  const order = gates.map((_, i) => i).sort((a, b) => times[a] - times[b] || a - b);
  const samples = distances.map((curve) => curve.map(x => x * draw.target / meters));
  const race: RaceSimulation = { target: draw.target, dt: STEP / secondsPerUnit, samples,
    finishTimes: times.map(t => t / secondsPerUnit), order, winner: order[0] };
  return { race, field };
}
