import { describe, expect, it } from "vitest";
import { createSeededRng, randomAngle, randomRange } from "../rng";
import { channelAt, createPose, poseAt, TrajectoryRecorder } from "../trajectory";
import { SAMPLE_STRIDE } from "../types";

const at = (x: number, q: [number, number, number, number] = [0, 0, 0, 1]) => ({
  x,
  y: x * 2,
  z: -x,
  qx: q[0],
  qy: q[1],
  qz: q[2],
  qw: q[3],
});

describe("rng", () => {
  it("種が同じなら同じ列、範囲を守り、平均が偏らない", () => {
    const a = createSeededRng(5);
    const b = createSeededRng(5);
    expect(Array.from({ length: 5 }, a)).toEqual(Array.from({ length: 5 }, b));
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const v = randomRange(a, -2, 4);
      expect(v >= -2 && v < 4).toBe(true);
      sum += v;
      const angle = randomAngle(a);
      expect(angle >= 0 && angle < Math.PI * 2).toBe(true);
    }
    expect(sum / 20000).toBeCloseTo(1, 1);
  });
});

describe("trajectory", () => {
  it("記録した並びと長さが型の約束どおり。容量を超えても広がる", () => {
    const recorder = new TrajectoryRecorder({ sampleDt: 0.01, expectedDuration: 0.02, channels: 1 });
    for (let i = 0; i <= 100; i++) {
      recorder.push(at(i), i * 0.1);
      recorder.setChannel(0, i * 3);
    }
    const t = recorder.finish([
      { type: "capture", time: 0.5, slot: 2 },
      { type: "impact", time: 0.1, surface: "nail", speed: 1 },
    ]);
    expect(t.sampleCount).toBe(101);
    expect(t.samples).toHaveLength(101 * SAMPLE_STRIDE);
    expect(t.duration).toBeCloseTo(1, 12);
    expect(t.events.map(e => e.time)).toEqual([0.1, 0.5]);
    expect(Array.from(t.samples.slice(8, 16), v => Number(v.toFixed(5)))).toEqual([1, 2, -1, 0, 0, 0, 1, 0.1]);
    expect(channelAt(recorder.channel(0), 0.01, 0.995)).toBeCloseTo(298.5, 3);
  });

  it("間を補間し、両端で止まる", () => {
    const recorder = new TrajectoryRecorder({ sampleDt: 0.5 });
    recorder.push(at(0), 0);
    recorder.push(at(1), 1);
    recorder.push(at(3), 2);
    const t = recorder.finish([]);
    const pose = createPose();
    expect(poseAt(t, 0.75, pose)).toBe(pose);
    expect(pose.x).toBeCloseTo(2, 6);
    expect(pose.rotorAngle).toBeCloseTo(1.5, 6);
    expect(poseAt(t, -1, pose).x).toBe(0);
    expect(poseAt(t, 99, pose).x).toBe(3);
    expect(poseAt(t, Number.NaN, pose).x).toBe(0);
  });

  it("符号の反転した四元数でも近い側を回り、長さ 1 を保つ", () => {
    const recorder = new TrajectoryRecorder({ sampleDt: 1 });
    const half = 0.2;
    recorder.push(at(0, [0, 0, 0, 1]), 6.2);
    recorder.push(at(0, [0, -Math.sin(half), 0, -Math.cos(half)]), 0.1);
    const pose = poseAt(recorder.finish([]), 0.5, createPose());
    expect(2 * Math.atan2(pose.qy, pose.qw)).toBeCloseTo(half, 6);
    expect(Math.hypot(pose.qx, pose.qy, pose.qz, pose.qw)).toBeCloseTo(1, 9);
    // 2π をまたぐ角度も逆回転しない
    expect(pose.rotorAngle).toBeCloseTo((6.2 + 0.1 + Math.PI * 2) / 2, 5);
  });

  it("空でも 1 点だけでも壊れない", () => {
    const recorder = new TrajectoryRecorder({ sampleDt: 1 });
    expect(poseAt(recorder.finish([]), 0, createPose()).qw).toBe(1);
    recorder.push(at(4), 0);
    expect(poseAt(recorder.finish([]), 3, createPose()).x).toBe(4);
  });
});
