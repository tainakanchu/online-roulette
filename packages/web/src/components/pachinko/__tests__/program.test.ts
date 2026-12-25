import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { createLayout } from "../layout";
import { buildProgram, buildReplay, clipTime, NEAR_MISS_DEPTH, REACH_TURNS, reachTime } from "../program";
import { type PachinkoRun, simulatePachinko } from "../simulate";

const play = (options: number, seed: number, quick = false): PachinkoRun => {
  const rng = createSeededRng(seed);
  return simulatePachinko({ layout: createLayout(options, rng), power: 0.6, quick, rng });
};

/** もう一球が起きる run を探す */
const playWithReplay = (): PachinkoRun => {
  for (let seed = 1; seed < 200; seed++) {
    const run = play(57, seed, true);
    if (run.balls.length > 1) return run;
  }
  throw new Error("no replay found");
};

const single = Array.from({ length: 14 }, (_, i) => play(5, 100 + i));
const double = Array.from({ length: 5 }, (_, i) => play(20, 200 + i));
const replayed = playWithReplay();

describe("buildProgram", () => {
  it("plays board, pipe and dishes back to back for every ball", () => {
    for (const run of [...single, ...double, replayed]) {
      const { clips, duration } = buildProgram(run, false);
      const expected = run.balls.flatMap(ball => ["board", ...ball.dishes.flatMap(() => ["pipe", "dish"])]);
      expect(clips.map(clip => clip.kind)).toEqual(expected);
      clips.forEach((clip, i) => {
        const end = clip.start + clip.duration;
        expect(end).toBeCloseTo(clips[i + 1]?.start ?? duration, 9);
      });
    }
  });

  it("announces the winner exactly once, after the ball has dropped", () => {
    for (const run of [...single, ...double, replayed]) {
      const { cues, duration } = buildProgram(run, false);
      const wins = cues.filter(cue => cue.type === "win");
      expect(wins).toHaveLength(1);
      expect(wins[0]).toMatchObject({ option: run.winner });
      expect(cues[cues.length - 1]).toBe(wins[0]);
      const captures = cues.filter(cue => cue.type === "capture");
      expect(wins[0].time).toBeGreaterThan(captures[captures.length - 1].time);
      expect(wins[0].time).toBeLessThan(duration);
      expect(cues.filter(cue => cue.type === "again")).toHaveLength(run.balls.length - 1);
    }
  });

  it("only hypes what the ball really does", () => {
    for (const run of [...single, ...double]) {
      const program = buildProgram(run, false);
      const near = run.balls[0].dishes.flatMap(dish =>
        dish.encounters.filter(e => !e.captured && e.depth >= NEAR_MISS_DEPTH).map(e => e.slot)
      );
      expect(program.cues.flatMap(cue => (cue.type === "nearMiss" ? [cue.slot] : []))).toEqual(near);
      expect(program.cues.filter(cue => cue.type === "reach").length).toBeLessThanOrEqual(1);
    }
  });

  it("never slows the ball down on its first showing", () => {
    for (const run of [...single, ...double, replayed]) {
      for (const clip of buildProgram(run, false).clips) {
        if (clip.kind === "pipe") continue;
        // 画面の 1 秒が計算の 1 秒。軌跡が終わった後は、球が止まったまま待つ
        const end = clip.playback?.simTimeAt(Infinity) ?? 0;
        for (let t = 0; t < clip.duration; t += 0.1) {
          expect(clipTime(clip, clip.start + t)).toBeCloseTo(Math.min(t, end), 6);
        }
      }
    }
  });

  it("is shorter in quick mode", () => {
    const run = single[0];
    expect(buildProgram(run, true).duration).toBeLessThan(buildProgram(run, false).duration * 0.8);
  });

  it("keeps the whole show within a reasonable length", () => {
    for (const run of single) expect(buildProgram(run, false).duration).toBeLessThan(32);
    for (const run of double) expect(buildProgram(run, false).duration).toBeLessThan(48);
  });
});

describe("reachTime", () => {
  it("leaves at most the announced number of turns", () => {
    let found = 0;
    for (const run of single) {
      const [dish] = run.balls[0].dishes;
      const time = reachTime(dish);
      if (time === null) continue;
      found++;
      const { samples, sampleDt } = dish.trajectory;
      let turned = 0;
      let previous: number | null = null;
      for (let i = Math.round(time / sampleDt); i * sampleDt <= dish.captureTime; i++) {
        const angle = Math.atan2(samples[i * 8 + 2], samples[i * 8]) - samples[i * 8 + 7];
        if (previous !== null) {
          const step = angle - previous;
          turned += step - Math.round(step / (Math.PI * 2)) * Math.PI * 2;
        }
        previous = angle;
      }
      // 間を取るために早めた場合だけ、少し多く残る
      expect(Math.abs(turned) / (Math.PI * 2)).toBeLessThan(REACH_TURNS + 0.6);
      expect(dish.captureTime - time).toBeGreaterThan(0.85);
    }
    expect(found).toBeGreaterThan(10);
  });
});

describe("buildReplay", () => {
  it("starts shortly before the drop and shows it slower than the first time", () => {
    const [dish] = single[0].balls[0].dishes;
    const { from, playback } = buildReplay(dish);
    expect(from).toBeLessThan(dish.captureTime);
    expect(dish.captureTime - from).toBeLessThan(4);
    expect(playback.scaleAt(dish.captureTime)).toBeLessThan(0.6);
  });
});
