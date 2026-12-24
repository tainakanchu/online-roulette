import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { SimEvent } from "../../../physics/types";
import { createPlayback } from "../../ball-game/director";
import { createWheelGeometry } from "../geometry";
import { planSpin } from "../presentation";
import { simulateSpin } from "../simulate";

const spinWith = (events: SimEvent[], captureTime: number) => ({
  trajectory: { sampleDt: 1 / 240, samples: new Float32Array(8), sampleCount: 1, duration: captureTime + 1, events },
  slot: 5,
  captureTime,
  dropTime: 6,
  rotorTime: 7,
});

describe("planSpin", () => {
  it("announces only what the ball really did", () => {
    const { cues, slowZones } = planSpin(
      spinWith(
        [
          { type: "impact", time: 6.5, surface: "deflector", speed: 1 },
          // 一瞬かすめただけ
          { type: "enter", time: 7, slot: 1 },
          { type: "leave", time: 7.01, slot: 1 },
          { type: "enter", time: 7.2, slot: 2 },
          { type: "leave", time: 7.4, slot: 2 },
          { type: "enter", time: 8, slot: 3 },
          { type: "leave", time: 8.1, slot: 3 },
          { type: "enter", time: 9, slot: 5 },
          { type: "capture", time: 10.5, slot: 5 },
        ],
        10.5
      ),
      false
    );
    expect(cues.map(({ kind, slot }) => `${kind}:${slot}`)).toEqual([
      "stall:-1",
      "drop:-1",
      "reach:2",
      "spill:2",
      "hot:3",
      "spill:3",
      "capture:5",
    ]);
    expect(cues.map(c => c.time)).toEqual(cues.map(c => c.time).sort((a, b) => a - b));
    // 止まる回だけスローの具合が違うと、結果が先にわかってしまう
    expect(new Set(slowZones.map(z => z.scale)).size).toBe(1);
    expect(slowZones).toHaveLength(3);
  });

  it("does not call it a spill when the ball lands back in the same pocket", () => {
    const { cues, slowZones } = planSpin(
      spinWith(
        [
          { type: "enter", time: 8, slot: 5 },
          { type: "leave", time: 8.2, slot: 5 },
          { type: "enter", time: 8.26, slot: 5 },
          { type: "leave", time: 8.4, slot: 5 },
          { type: "enter", time: 8.42, slot: 5 },
          { type: "capture", time: 9, slot: 5 },
        ],
        9
      ),
      false
    );
    expect(cues.map(c => c.kind)).toEqual(["stall", "drop", "reach", "hop", "capture"]);
    expect(slowZones).toHaveLength(1);
  });

  it("asks before the ball goes in, and never reports a spill that did not happen", () => {
    const geometry = createWheelGeometry(37);
    let spills = 0;
    for (let seed = 0; seed < 60; seed++) {
      const quickMode = seed % 2 === 0;
      const spin = simulateSpin({ geometry, power: (seed % 5) / 4, quickMode, rng: createSeededRng(seed) });
      const { cues, slowZones } = planSpin(spin, quickMode);
      const playback = createPlayback(spin.trajectory.duration, slowZones);
      const visits = spin.trajectory.events.flatMap(e => (e.type === "enter" ? [e] : []));
      const reach = cues.find(c => c.kind === "reach");
      // スローは、入る 0.14 秒前から始まる
      const lead = playback.wallTimeAt(slowZones[0].from + 0.14) - playback.wallTimeAt(reach?.time ?? Infinity);
      // 溝から直接ポケットへ落ちたときだけは、落ち始めより前に出せないので短くなる
      if (reach && reach.time > spin.dropTime) expect(lead).toBeGreaterThan(quickMode ? 0.4 : 0.75);
      for (const [i, cue] of cues.entries()) {
        if (cue.kind !== "spill") continue;
        spills++;
        const next = cues.slice(i + 1).find(c => c.kind === "hot" || c.kind === "spill" || c.kind === "capture");
        expect(next?.slot).not.toBe(cue.slot);
        expect(visits.some(e => e.time >= cue.time && e.slot === next?.slot)).toBe(true);
      }
    }
    expect(spills).toBeGreaterThan(5);
  });

  it("works when the ball stops in the first pocket it enters", () => {
    const { cues } = planSpin(
      spinWith(
        [
          { type: "enter", time: 8, slot: 5 },
          { type: "capture", time: 8.01, slot: 5 },
        ],
        8.01
      ),
      true
    );
    expect(cues.map(c => c.kind)).toEqual(["stall", "drop", "reach", "capture"]);
  });

  it("keeps the whole playback within a bearable length", () => {
    const geometry = createWheelGeometry(37);
    for (const quickMode of [true, false]) {
      const extra = Array.from({ length: 30 }, (_, i) => {
        const spin = simulateSpin({ geometry, power: 0.5, quickMode, rng: createSeededRng(i) });
        const { slowZones, replayFrom } = planSpin(spin, quickMode);
        expect(replayFrom).toBeLessThan(spin.captureTime);
        return createPlayback(spin.trajectory.duration, slowZones).wallDuration - spin.trajectory.duration;
      });
      expect(Math.max(...extra)).toBeLessThan(quickMode ? 4 : 11);
      expect(Math.min(...extra)).toBeGreaterThan(0);
    }
  });
});
