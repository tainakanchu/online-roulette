import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { SimEvent } from "../../../physics/types";
import { createPlayback } from "../../ball-game/director";
import { GRAVITY_KINDS } from "../../ball-game/tuning";
import { createWheelGeometry } from "../geometry";
import { planSpin } from "../presentation";
import { simulateSpin } from "../simulate";
import { STANDARD } from "./fairnessTools";

const spinWith = (events: SimEvent[], captureTime: number) => ({
  trajectory: { sampleDt: 1 / 240, samples: new Float32Array(8), sampleCount: 1, duration: captureTime + 1, events },
  slot: 5,
  captureTime,
  dropTime: 6,
  rotorTime: 7,
  ...STANDARD,
});

describe("planSpin", () => {
  it("announces only what the ball really did", () => {
    const { cues } = planSpin(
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
      )
    );
    expect(cues.map(({ kind, slot }) => `${kind}:${slot}`)).toEqual([
      "reach:2",
      "spill:2",
      "hot:3",
      "spill:3",
      "capture:5",
    ]);
    expect(cues.map(c => c.time)).toEqual(cues.map(c => c.time).sort((a, b) => a - b));
  });

  it("does not call it a spill when the ball lands back in the same pocket", () => {
    const { cues } = planSpin(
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
      )
    );
    expect(cues.map(c => c.kind)).toEqual(["reach", "capture"]);
  });

  it("asks before the ball goes in, and never reports a spill that did not happen", () => {
    const geometry = createWheelGeometry(37);
    let spills = 0;
    for (let seed = 0; seed < 60; seed++) {
      const quickMode = seed % 2 === 0;
      const spin = simulateSpin({
        geometry,
        power: (seed % 5) / 4,
        quickMode,
        rng: createSeededRng(seed),
        ...STANDARD,
      });
      const { cues } = planSpin(spin);
      const visits = spin.trajectory.events.flatMap(e => (e.type === "enter" ? [e] : []));
      const reach = cues.find(c => c.kind === "reach");
      expect(visits.some(e => e.time >= (reach?.time ?? Infinity) && e.slot === reach?.slot)).toBe(true);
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
      )
    );
    expect(cues.map(c => c.kind)).toEqual(["reach", "capture"]);
  });

  it("starts the replay before the ball settles", () => {
    const geometry = createWheelGeometry(37);
    for (let i = 0; i < 20; i++) {
      const spin = simulateSpin({ geometry, power: 0.5, quickMode: i % 2 === 0, rng: createSeededRng(i), ...STANDARD });
      const { replayFrom } = planSpin(spin);
      expect(replayFrom).toBeLessThan(spin.captureTime);
      expect(spin.captureTime - replayFrom).toBeLessThanOrEqual(4);
    }
  });

  it("shows about the same part of the fall in the replay under every gravity", () => {
    const geometry = createWheelGeometry(37);
    const windows = GRAVITY_KINDS.map(gravity =>
      Array.from({ length: 8 }, (_, i) => {
        const spin = simulateSpin({
          geometry,
          power: 0.5,
          quickMode: true,
          rng: createSeededRng(i),
          ball: "super",
          gravity,
        });
        const { replayFrom, slowUntil } = planSpin(spin);
        // 回転盤に触れる前から見せる。長く跳ねた回だけは、途中から見せる
        const length = spin.captureTime - replayFrom;
        expect(replayFrom <= Math.max(0, spin.rotorTime - 0.4) || length >= 4 - 1e-9).toBe(true);
        // 当選のポケットに入るところは必ず見せる
        const entry = spin.trajectory.events.filter(e => e.type === "leave" && e.slot !== spin.slot).at(-1)?.time ?? 0;
        const enter = spin.trajectory.events.find(e => e.type === "enter" && e.slot === spin.slot && e.time >= entry);
        expect(replayFrom).toBeLessThan(enter?.time ?? 0);
        const { wallTimeAt } = createPlayback(spin.trajectory.duration, [
          { from: 0, to: slowUntil, scale: 0.45, ramp: 0.4 },
        ]);
        return wallTimeAt(spin.captureTime) - wallTimeAt(replayFrom);
      })
    );
    expect(Math.max(...windows.flat())).toBeLessThanOrEqual(13);
  });
});
