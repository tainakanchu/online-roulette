import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { createLayout } from "../layout";
import { buildProgram, buildReplay, clipAt, clipTime, NEAR_MISS_DEPTH, REACH_TURNS, reachTime } from "../program";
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
      const simulationTime = (time: number) => clipTime(clipAt(program, time), time);
      const last = run.balls[0].dishes[run.balls[0].dishes.length - 1];
      const near = run.balls[0].dishes.flatMap(dish =>
        dish.encounters.filter(e => !e.captured && e.depth >= NEAR_MISS_DEPTH).map(e => e.slot)
      );
      expect(program.cues.flatMap(cue => (cue.type === "nearMiss" ? [cue.slot] : []))).toEqual(near);
      for (const cue of program.cues) {
        if (cue.type === "hot") {
          // 直後に、本当にその穴の縁へ差しかかる
          const time = simulationTime(cue.time);
          const next = last.encounters.find(e => e.enter >= time - 0.01 && e.slot === cue.slot);
          expect(next).toBeDefined();
          expect((next?.enter ?? Infinity) - time).toBeLessThan(0.18);
          expect(next?.captured || (next?.depth ?? 0) >= NEAR_MISS_DEPTH).toBe(true);
        }
      }
      expect(program.cues.filter(cue => cue.type === "reach").length).toBeLessThanOrEqual(1);
    }
  });

  it("leaves every telop on screen long enough to read", () => {
    let nearMisses = 0;
    let reaches = 0;
    for (const quick of [false, true]) {
      for (const run of [...single, ...double]) {
        const { cues } = buildProgram(run, quick);
        cues.forEach((cue, i) => {
          const until = (type: string) => (cues.slice(i + 1).find(c => c.type === type)?.time ?? Infinity) - cue.time;
          if (cue.type === "nearMiss") {
            nearMisses++;
            // 激アツの終わりが後から来ると、「惜しい」を消してしまう
            const hot = until("hot");
            if (until("hotEnd") < hot) expect(until("hotEnd")).toBe(Infinity);
          }
          if (cue.type === "reach") {
            reaches++;
            expect(until("hot")).toBeGreaterThan(0.79);
            // 激アツの最中ではない
            expect(until("hot")).toBeLessThan(until("hotEnd"));
          }
          if (cue.type === "hotEnd") expect(cues[i + 1].type).toMatch(/nearMiss|capture/);
        });
      }
    }
    expect(nearMisses).toBeGreaterThan(20);
    expect(reaches).toBeGreaterThan(15);
  });

  it("slows down for the drop, and treats misses the same way", () => {
    let misses = 0;
    for (const run of single) {
      const program = buildProgram(run, false);
      const dish = program.clips[program.clips.length - 1];
      const scales = run.balls[0].dishes[0].encounters.flatMap(e => {
        const scale = dish.playback?.scaleAt((e.enter + e.exit) / 2) ?? 1;
        if (e.captured) expect(scale).toBeLessThan(0.76);
        return !e.captured && scale < 0.76 ? [scale] : [];
      });
      misses += scales.length;
    }
    // 落ちる場面だけスローにすると結果がばれる
    expect(misses).toBeGreaterThan(3);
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
