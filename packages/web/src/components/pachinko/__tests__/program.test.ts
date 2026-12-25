import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails } from "../geometry";
import { createTable } from "../layout";
import { boardTimeAt, buildProgram, buildReplay, clipTime, NEAR_MISS_DEPTH, REACH_TURNS, reachTime } from "../program";
import { type PachinkoRun, simulatePachinko } from "../simulate";

const play = (options: number, seed: number, quick = false): PachinkoRun => {
  const rng = createSeededRng(seed);
  return simulatePachinko({
    table: createTable(options),
    nails: leanNails(rng),
    power: 0.6,
    quick,
    ball: "steel",
    rng,
  });
};

const single = Array.from({ length: 14 }, (_, i) => play(5, 100 + i));
const double = Array.from({ length: 5 }, (_, i) => play(40, 200 + i));

describe("buildProgram", () => {
  it("plays board, chutes and dishes back to back", () => {
    for (const run of [...single, ...double]) {
      const { clips, duration } = buildProgram(run, false);
      expect(clips.map(clip => clip.kind)).toEqual(["board", ...run.dishes.flatMap(() => ["chute", "dish"])]);
      clips.forEach((clip, i) => {
        const end = clip.start + clip.duration;
        expect(end).toBeCloseTo(clips[i + 1]?.start ?? duration, 9);
      });
    }
  });

  it("opens the signs after the launch and before any ball can enter", () => {
    for (const run of [...single, ...double]) {
      for (const quick of [true, false]) {
        const { cues } = buildProgram(run, quick);
        const at = (type: string) => cues.find(cue => cue.type === type)?.time ?? NaN;
        expect(at("signs")).toBeGreaterThan(0);
        expect(at("signs")).toBeLessThan(at("enter") - 0.5);
      }
    }
  });

  it("fires, enters once and lets the other balls fall out", () => {
    for (const run of [...single, ...double]) {
      const { cues, clips } = buildProgram(run, false);
      const { balls, entry } = run.volley;
      const fires = cues.filter(cue => cue.type === "fire");
      expect(fires.map(cue => cue.ball)).toEqual(balls.map((_, i) => i));
      const enters = cues.filter(cue => cue.type === "enter");
      expect(enters).toHaveLength(1);
      expect(enters[0]).toMatchObject({ ball: entry.ball, pocket: entry.pocket, time: clips[1].start });
      expect(fires[fires.length - 1].time).toBeLessThan(enters[0].time);
      const outs = cues.flatMap(cue => (cue.type === "out" ? [cue.ball] : []));
      expect(outs.sort((a, b) => a - b)).toEqual(balls.flatMap((ball, i) => (ball.entered ? [] : [i])));
    }
  });

  it("keeps the board running after the entry until the last ball is gone", () => {
    const run = single[0];
    const program = buildProgram(run, false);
    expect(boardTimeAt(program, run, 0)).toBe(0);
    expect(boardTimeAt(program, run, run.volley.entry.time)).toBeCloseTo(run.volley.entry.time, 9);
    expect(boardTimeAt(program, run, 999)).toBe(run.volley.duration);
    const quick = buildProgram(run, true);
    expect(boardTimeAt(quick, run, quick.clips[1].start)).toBeCloseTo(run.volley.entry.time, 9);
  });

  it("announces the winner exactly once, after a silent pause", () => {
    for (const run of [...single, ...double]) {
      for (const quick of [true, false]) {
        const { cues, duration } = buildProgram(run, quick);
        const wins = cues.filter(cue => cue.type === "win");
        expect(wins).toHaveLength(1);
        expect(wins[0]).toMatchObject({ option: run.winner });
        const captures = cues.filter(cue => cue.type === "capture");
        const last = captures[captures.length - 1];
        expect(last.final).toBe(true);
        expect(wins[0].time - last.time).toBeCloseTo(quick ? 0.9 : 1.5, 9);
        expect(wins[0].time).toBeLessThan(duration);
        // 間の途中で軌跡が尽きて皿が止まらない
        const { captureTime, trajectory } = run.dishes[run.dishes.length - 1];
        expect(trajectory.duration - captureTime).toBeGreaterThan((duration - last.time) * (quick ? 1.3 : 1) - 0.01);
      }
    }
  });

  it("only hypes what the ball really does", () => {
    for (const run of [...single, ...double]) {
      const program = buildProgram(run, false);
      const near = run.dishes.flatMap(dish =>
        dish.encounters.filter(e => !e.captured && e.depth >= NEAR_MISS_DEPTH).map(e => e.slot)
      );
      const misses = program.cues.filter(cue => cue.type === "nearMiss");
      expect(misses.length).toBeGreaterThanOrEqual(Math.min(1, near.length));
      for (const { slot } of misses) expect(near).toContain(slot);
      // 縁で粘っても、音は続けざまに鳴らない
      for (let i = 1; i < misses.length; i++) expect(misses[i].time - misses[i - 1].time).toBeGreaterThan(1);
      expect(program.cues.filter(cue => cue.type === "reach").length).toBeLessThanOrEqual(1);
    }
  });

  it("never slows the ball down on its first showing", () => {
    for (const run of [...single, ...double]) {
      const program = buildProgram(run, false);
      expect(program.boardRate).toBe(1);
      for (const clip of program.clips) {
        // 画面の 1 秒が計算の 1 秒
        const end = clip.playback.simTimeAt(Infinity);
        for (let t = 0; t < clip.duration; t += 0.1) {
          expect(clipTime(clip, clip.start + t)).toBeCloseTo(Math.min(t, end), 6);
        }
      }
    }
  });

  it("is shorter in quick mode", () => {
    const run = single[0];
    expect(buildProgram(run, true).duration).toBeLessThan(buildProgram(run, false).duration * 0.85);
  });

  it("keeps the whole show within a reasonable length", () => {
    for (const run of single) expect(buildProgram(run, false).duration).toBeLessThan(42);
    for (const run of double) expect(buildProgram(run, false).duration).toBeLessThan(58);
  });
});

describe("reachTime", () => {
  it("leaves at most the announced number of turns", () => {
    let found = 0;
    for (const run of single) {
      const [dish] = run.dishes;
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
    const [dish] = single[0].dishes;
    const { from, playback } = buildReplay(dish);
    expect(from).toBeLessThan(dish.captureTime);
    expect(dish.captureTime - from).toBeLessThan(4);
    expect(playback.scaleAt(dish.captureTime)).toBeLessThan(0.6);
  });
});
