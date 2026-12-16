import { MathUtils } from "three";

// Accumulate time spent in the wake of another runner, not time since
// leaving the gate. Precompute from the racing lines so that jumping to a
// replay frame gives the same stains as watching the whole race.
const step = 0.5;
export class DirtSpray {
  private readonly samples: Float32Array[];

  constructor(
    count: number,
    seconds: number,
    sandDistance: (horse: number, time: number) => number,
    lateral: (horse: number, time: number) => number
  ) {
    const intervals = Math.ceil(seconds / step);
    this.samples = Array.from({ length: count }, () => new Float32Array(intervals + 1));
    const distance = new Float32Array(count),
      lane = new Float32Array(count);
    for (let k = 1; k <= intervals; k++) {
      const t = (k - 0.5) * step;
      for (let i = 0; i < count; i++) {
        distance[i] = sandDistance(i, t);
        lane[i] = lateral(i, t);
      }
      for (let i = 0; i < count; i++) {
        const row = this.samples[i];
        row[k] = row[k - 1];
        if (distance[i] <= 0) continue;
        // A spray fans out, then falls below head height. Use the
        // strongest plume so overlapping lanes do not double the dose.
        let exposure = 0;
        for (let j = 0; j < count; j++) {
          const gap = distance[j] - distance[i];
          if (gap <= 1.8 || gap >= 13) continue;
          const offset = Math.abs(lane[i] - lane[j]);
          const width = 0.68 + 0.115 * gap;
          if (offset >= width) continue;
          const spray = MathUtils.smoothstep(gap, 1.8, 3.5) * (1 - MathUtils.smoothstep(gap, 5, 13));
          exposure = Math.max(exposure, spray * (1 - MathUtils.smoothstep(offset, 0.25, width)));
        }
        row[k] += ((1 - row[k]) * exposure * step) / 19;
      }
    }
  }

  at(horse: number, time: number) {
    const row = this.samples[horse];
    const t = MathUtils.clamp(time / step, 0, row.length - 1);
    return MathUtils.lerp(row[Math.floor(t)], row[Math.ceil(t)], t % 1);
  }
}
