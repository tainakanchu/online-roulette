import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { SAMPLE_STRIDE } from "../../../physics/types";
import { createWheelGeometry } from "../geometry";
import { drawSpinStart, pocketUnder, runSpin, simulateSpin, type SpinResult } from "../simulate";
import { STANDARD } from "./fairnessTools";

const spins = (pockets: number, count: number, quickMode: boolean, seed: number) => {
  const geometry = createWheelGeometry(pockets);
  return Array.from({ length: count }, (_, i) =>
    simulateSpin({ geometry, power: i / (count - 1), quickMode, rng: createSeededRng(seed + i), ...STANDARD })
  );
};

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

describe("simulateSpin", () => {
  it.each([25, 37, 48, 60])("ends with the ball at rest in the reported pocket (%i pockets)", pockets => {
    const geometry = createWheelGeometry(pockets);
    for (const { trajectory, slot, captureTime } of spins(pockets, 40, true, pockets)) {
      const { samples: s, sampleCount, sampleDt, events } = trajectory;
      const at = (i: number) => {
        const o = i * SAMPLE_STRIDE;
        return { x: s[o], y: s[o + 1], z: s[o + 2], angle: s[o + 7] };
      };
      // 確定した後は、最後まで同じポケットの中
      for (let i = Math.ceil(captureTime / sampleDt); i < sampleCount; i++) {
        const { x, z, angle } = at(i);
        expect(pocketUnder(x, z, angle, pockets)).toBe(slot);
      }
      const end = at(sampleCount - 1);
      const before = at(sampleCount - 13);
      const turn = (p: typeof end) => Math.atan2(p.z, p.x) - p.angle;
      expect(Math.abs(Math.sin(turn(end) - turn(before)))).toBeLessThan(0.01);
      expect(end.y).toBeLessThan(geometry.ballRadius - geometry.pocketDepth + 0.0025);

      const slots = events.filter(e => e.type !== "impact");
      expect(slots.at(-1)).toMatchObject({ type: "capture", slot });
      expect(slots.filter(e => e.type === "capture")).toHaveLength(1);
      // 入る・こぼれるが必ず対になっている
      expect(slots.slice(0, -1).every((e, i) => e.type === (i % 2 === 0 ? "enter" : "leave"))).toBe(true);
    }
  });

  it("lasts 7 to 18 s, and 3.5 to 14 s in quick mode, and rarely needs a retry", () => {
    const check = (results: SpinResult[], min: number, max: number) => {
      const durations = results.map(r => r.trajectory.duration);
      expect(Math.min(...durations)).toBeGreaterThan(min);
      expect(Math.max(...durations)).toBeLessThan(max);
      return median(durations);
    };
    const normal = spins(37, 60, false, 500);
    const quick = spins(37, 100, true, 900);
    const normalMedian = check(normal, 7, 18);
    expect(normalMedian).toBeGreaterThan(10);
    expect(normalMedian).toBeLessThan(16);
    const quickMedian = check(quick, 3.5, 14);
    expect(quickMedian).toBeGreaterThan(4.5);
    expect(quickMedian).toBeLessThan(7);
    expect([...normal, ...quick].filter(r => r.attempts > 1).length).toBeLessThanOrEqual(2);
  });

  it("rolls longer the harder it is thrown", () => {
    const geometry = createWheelGeometry(37);
    const dropAt = (power: number) =>
      median(
        Array.from(
          { length: 15 },
          (_, i) => simulateSpin({ geometry, power, quickMode: false, rng: createSeededRng(i), ...STANDARD }).dropTime
        )
      );
    expect(dropAt(1) - dropAt(0)).toBeGreaterThan(1.5);
  });

  it("orders the phases and keeps the ball inside the bowl", () => {
    for (const { trajectory, dropTime, rotorTime, captureTime } of spins(37, 20, false, 40)) {
      expect(dropTime).toBeGreaterThan(0);
      expect(rotorTime).toBeGreaterThan(dropTime);
      expect(captureTime).toBeGreaterThanOrEqual(rotorTime);
      for (let o = 0; o < trajectory.samples.length; o += SAMPLE_STRIDE) {
        expect(Math.hypot(trajectory.samples[o], trajectory.samples[o + 2])).toBeLessThan(0.36);
      }
    }
  });

  it("replays exactly from the same start", () => {
    const geometry = createWheelGeometry(37);
    const start = drawSpinStart({ power: 0.5, quickMode: true, rng: createSeededRng(3) });
    expect(runSpin(geometry, start, STANDARD)).toEqual(runSpin(geometry, start, STANDARD));
  });

  it("throws a discarded run away whole and draws every random number again", () => {
    const geometry = createWheelGeometry(37);
    const source = createSeededRng(11);
    const drawn: number[] = [];
    // 1 回目だけ計算が壊れるようにする（盤の速さの乱数を NaN にする）
    const rng = () => {
      const value = source();
      drawn.push(value);
      return drawn.length === 2 ? Number.NaN : value;
    };
    const result = simulateSpin({ geometry, power: 0.5, quickMode: true, rng, ...STANDARD });
    expect(result.attempts).toBe(2);
    expect(drawn).toHaveLength(8);
    // 引き直した 4 つだけで決まっている
    let next = 4;
    const again = simulateSpin({ geometry, power: 0.5, quickMode: true, rng: () => drawn[next++], ...STANDARD });
    expect(again.slot).toBe(result.slot);
    expect(again.trajectory.duration).toBe(result.trajectory.duration);
  });
});
