import { positionAt, winnerTime, type RaceSimulation, type RunningStyle } from "@tainakanchu/roulette-core";

/** Real metres from the starting stalls, real seconds from the opening of the doors. */
const TICK = 0.12;
// One second of planning on either side of a manoeuvre gives the horse time to
// lean into the change of line and straighten up. All weights are nonnegative.
const STEERING_WEIGHTS = Array.from({ length: 17 }, (_, i) => (1 + Math.cos(((i - 8) * Math.PI) / 9)) / 18);
const BODY_LENGTH = 3.15;
const PASSING_ROOM = 1.48;
const LOOK_AHEAD = 2.2;
const PACE_ORDER: Record<RunningStyle, number> = { front: 0, stalker: 1, closer: 2, deep: 3 };
const DRIVE_FROM: Record<RunningStyle, number> = { front: 450, stalker: 500, closer: 590, deep: 490 };

function blend(from: number, to: number, value: number) {
  const u = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return u * u * (3 - 2 * u);
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const launchDistance = (seconds: number) => seconds - 1.28 * -Math.expm1(-seconds / 1.28);

function ranks(scores: number[]) {
  const result = new Array<number>(scores.length);
  scores
    .map((_, i) => i)
    .sort((a, b) => scores[b] - scores[a] || a - b)
    .forEach((horse, rank) => {
      result[horse] = rank;
    });
  return result;
}

interface Runner {
  earlyGap: number;
  cruisingGap: number;
  finishGap: number;
  runOut: number;
  recoveryLane: number;
  reaction: number;
  drive: number;
  railOffset: number;
  rhythm: number;
}

/**
 * The draw supplies the finishing order. The presentation supplies distinct breaks, a rail run
 * and a passage outside a slower horse. Store the lateral decisions once so VTR seeking and
 * a dropped render frame reproduce the same trip. Reference: 2024 JRA Arima Kinen replay.
 */
export class RaceField {
  private readonly runners: Runner[];
  /** Finish instants on the presentation clock, including un-timed trailers. */
  readonly finishSeconds: readonly number[];
  private readonly cruise: number;
  private readonly lanes: Float32Array;
  private readonly samples: number;

  constructor(
    race: RaceSimulation,
    styles: RunningStyle[],
    private readonly meters: number,
    duration: number,
    gates: number[],
    halfWidth: number
  ) {
    const first = winnerTime(race);
    const count = race.order.length;
    const stylesAt = (i: number) => styles[i] ?? "stalker";
    const breaks = gates.map((_, i) => positionAt(race, i, first * 0.16));
    const earlyDraw = ranks(breaks);
    const middleDraw = ranks(gates.map((_, i) => positionAt(race, i, first * 0.49)));
    const early = ranks(gates.map((_, i) => -PACE_ORDER[stylesAt(i)] - (earlyDraw[i] / count) * 1.35));
    const middle = ranks(gates.map((_, i) => -PACE_ORDER[stylesAt(i)] * 0.8 - (middleDraw[i] / count) * 2.1));
    // A bunch can be two abreast, or leave daylight behind a front runner.
    // Use the recorded race for the intervals instead of evenly numbering horses down a line.
    const spacing = (base: number) => {
      const gaps = [0];
      for (let rank = 1; rank < count; rank++) {
        const variation = Math.abs(Math.sin(breaks[rank] * 61.7 + rank * 4.9));
        gaps.push(gaps[rank - 1] + base * (0.54 + variation * 0.79));
      }
      return gaps;
    };
    const earlyLengths = spacing(3.35);
    const middleLengths = spacing(count > 12 ? 3.45 : 4.15);
    const finishGaps = new Array<number>(count);
    const runOut = new Array<number>(count);
    const recoveryLane = new Array<number>(count);
    let lastGap = 0;
    let nextStop = 102;
    for (let place = count - 1; place >= 0; place--) {
      const index = race.order[place];
      runOut[index] = nextStop;
      nextStop += 3.38 + 0.36 * (1 + Math.sin(breaks[index] * 7.2 + index));
      // Ease away from the inner rail in loose files after the post.
      recoveryLane[index] = halfWidth * (0.58 - 0.54 * (place % 3)) + 0.75 * Math.sin(index * 4.1);
    }
    race.order.forEach((horse, place) => {
      const crossing = race.finishTimes[horse];
      // The draw stops recording distant trailers. Keep them behind the last timed finisher.
      lastGap = Number.isFinite(crossing) ? (((crossing - first) * duration) / first) * 0.053 : lastGap + 0.55;
      finishGaps[horse] = 12 * -Math.expm1(-lastGap / 12) + place * 0.001;
    });
    // By the post the launch and drive phases have settled. Use the exact
    // same compressed gaps as distanceAt, independent of display frame rate.
    this.finishSeconds = finishGaps.map(gap => duration + gap);
    this.cruise = meters / launchDistance(duration);
    this.runners = gates.map((_, i) => {
      const style = stylesAt(i);
      return {
        earlyGap: earlyLengths[early[i]],
        cruisingGap: middleLengths[middle[i]],
        finishGap: finishGaps[i],
        runOut: runOut[i],
        recoveryLane: recoveryLane[i],
        reaction: 0.02 + (0.11 * earlyDraw[i]) / count,
        drive: DRIVE_FROM[style] + 55 * (0.5 - middleDraw[i] / count),
        railOffset: 0.12 + (earlyDraw[i] % 3) * 0.09,
        rhythm: breaks[i] * 6.35 + i * 2.14,
      };
    });
    const lastStop = Math.max(...this.runners.map(r => r.finishGap + (3 * r.runOut) / this.cruise));
    this.samples = Math.ceil((duration + lastStop + 1) / TICK) + 1;
    const planned = this.planLanes(gates, halfWidth);
    this.lanes = new Float32Array(planned.length);
    for (let frame = 0; frame < this.samples; frame++) {
      for (let k = 0; k < STEERING_WEIGHTS.length; k++) {
        const neighbor = Math.max(0, Math.min(this.samples - 1, frame + k - 8));
        for (let horse = 0; horse < count; horse++) {
          this.lanes[frame * count + horse] += STEERING_WEIGHTS[k] * planned[neighbor * count + horse];
        }
      }
    }
  }

  /** A per-race gait seed taken from this runner's position in the draw,
   * so the field's stride rhythm changes from race to race. */
  gaitSeed(horse: number) {
    const r = this.runners[horse];
    return r ? Math.imul(Math.round(r.rhythm * 4096) ^ 0x27d4eb2d, 0x85ebca6b) >>> 0 : 0;
  }

  /** Follow the reaction used to place this runner without freezing it in
   * the stalls. By hind toe-off the full delay is visible. Let the first
   * galloping strides take it up gradually, without jumping the phase. */
  strideTimeAt(horse: number, seconds: number) {
    if (seconds <= 0 || seconds >= 2.25) return seconds;
    return seconds - this.runners[horse].reaction * blend(0, 0.37, seconds) * (1 - blend(0.86, 2.25, seconds));
  }

  distanceAt(horse: number, seconds: number) {
    const r = this.runners[horse];
    if (!r || seconds <= 0) return 0;
    const covered = launchDistance(seconds) * this.cruise;
    const remaining = this.meters - covered;
    // Horses are already moving on the first stride. The small gate reaction disappears
    // once the field settles, so a fast break has no effect on the official winning time.
    const breakDelay = Math.min(seconds, r.reaction) * Math.min(1, seconds / 0.45) * (1 - blend(10, 55, covered));
    const base = launchDistance(seconds - breakDelay) * this.cruise;
    const settle = blend(this.meters * 0.17, this.meters * 0.48, covered);
    const tempo = Math.sin(covered * 0.021 + r.rhythm) + 0.55 * Math.sin(covered * 0.009 - r.rhythm);
    const gap = lerp(r.earlyGap, r.cruisingGap, settle) + tempo * blend(40, 150, covered);
    const formed = -Math.expm1(-covered / (47 + this.runners.length * 2.7));
    const drive = blend(-r.drive, -18, -remaining);
    // All noses cross in the simulated order. Continue the gallop on the far side of the post.
    return base - lerp(gap * formed, r.finishGap * this.cruise, drive);
  }

  lateralAt(horse: number, seconds: number) {
    const sample = Math.max(0, Math.min(this.samples - 1, seconds / TICK));
    const frame = Math.floor(sample);
    const count = this.runners.length;
    const a = this.lanes[Math.max(0, frame - 1) * count + horse];
    const b = this.lanes[frame * count + horse];
    const c = this.lanes[Math.min(this.samples - 1, frame + 1) * count + horse];
    const d = this.lanes[Math.min(this.samples - 1, frame + 2) * count + horse];
    const t = sample - frame,
      u = 1 - t;
    // A uniform cubic B-spline keeps velocity and acceleration continuous at
    // planning ticks, and stays within the corridor between the planned lines.
    return (a * u ** 3 + b * (4 - 6 * t * t + 3 * t ** 3) + c * (1 + 3 * t + 3 * t * t - 3 * t ** 3) + d * t ** 3) / 6;
  }

  /** Actual distance after easing down; keep the uncompressed distance for the official clock and margins. */
  runningDistance(horse: number, distance: number) {
    if (distance <= this.meters) return distance;
    const runOut = this.runners[horse].runOut;
    const u = Math.min(1, (distance - this.meters) / (3 * runOut));
    // Speed is continuous at the post and reaches exactly zero at each runner's stopping place.
    return this.meters + runOut * u * (3 - 3 * u + u * u);
  }

  private planLanes(gates: number[], halfWidth: number) {
    const count = gates.length;
    const lanes = new Float32Array(this.samples * count);
    lanes.set(gates);
    const inside = halfWidth - 1.42;
    const outside = -halfWidth + 0.78;
    const clearance = Math.min(PASSING_ROOM, (inside - outside) / Math.max(1, count - 1));
    const x = new Float64Array(count);
    const soon = new Float64Array(count);
    const priority = gates.map((_, i) => i);
    for (let frame = 1; frame < this.samples; frame++) {
      const prev = (frame - 1) * count;
      const row = frame * count;
      const seconds = frame * TICK;
      // As the field fans out, start looking for a passing lane a few
      // strides earlier. Compare every runner at the same future instant.
      const runIn = blend(this.meters - 520, this.meters - 340, this.cruise * launchDistance(seconds));
      const lookAhead = LOOK_AHEAD + 0.65 * runIn;
      for (const i of priority) {
        x[i] = this.runningDistance(i, this.distanceAt(i, seconds));
        soon[i] = this.runningDistance(i, this.distanceAt(i, seconds + lookAhead));
      }
      // Inside runner holds their ground. When already on the same line, the horse in
      // front holds the rail and the advancing horse peels out before their noses draw level.
      priority.sort((a, b) => lanes[prev + b] - lanes[prev + a] || x[b] - x[a] || a - b);
      for (let rank = 0; rank < count; rank++) {
        const i = priority[rank];
        const runner = this.runners[i];
        const previous = lanes[prev + i];
        // Unwind the move to the rail before leaving the final bend. Once
        // straight, hold the chosen line even when the horse just passed drops
        // away. A slower horse ahead can still force us to find room outside.
        const home = blend(this.meters - 410, this.meters - 335, x[i]);
        const line = lerp(inside - runner.railOffset, previous, home);
        let available = lerp(line, runner.recoveryLane, blend(this.meters + 25, this.meters + 78, x[i]));
        for (let j = 0; j < rank; j++) {
          const inner = priority[j];
          const gap = x[inner] - x[i];
          const future = soon[inner] - soon[i];
          if (Math.abs(gap) < BODY_LENGTH || Math.abs(future) < BODY_LENGTH || gap * future < 0) {
            available = Math.min(available, lanes[row + inner] - clearance);
          }
        }
        if (x[i] > this.meters && available < previous) {
          // On the run-out an outer horse may already be walking. Give
          // it time to clear the inner runner before changing files.
          for (let j = rank + 1; j < count; j++) {
            const outer = priority[j];
            if (Math.abs(x[outer] - x[i]) < BODY_LENGTH) {
              available = Math.max(available, Math.min(previous, lanes[prev + outer] + clearance));
            }
          }
        }
        const target = lerp(gates[i], Math.max(outside, available), blend(11, 50, x[i]));
        const change = target - previous;
        const inward = 1 - home + blend(this.meters + 25, this.meters + 55, x[i]);
        const steeringSpeed = change < 0 ? 1.95 : 1.32 * inward;
        // Riders can change file while walking out, but planted hooves cannot slide sideways.
        const speed =
          x[i] > this.meters ? Math.min(steeringSpeed, ((soon[i] - x[i]) * 0.45) / lookAhead) : steeringSpeed;
        const maxStep = TICK * Math.max(0, speed);
        lanes[row + i] = previous + Math.sign(change) * Math.min(Math.abs(change), maxStep);
      }
    }
    return lanes;
  }
}
