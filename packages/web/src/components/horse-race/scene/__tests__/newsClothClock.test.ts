import { expect, it } from "vitest";
import { neutral, sampleAction } from "../newsActions";
import { MotionBudget } from "../newsMotionBudget";
import { ClothClock } from "../newsClothClock";
import { studioAir } from "../newsWind";

it.each([30, 40, 60, 90, 120])("%i fps でも静かな着席時の布は経過時間を捨てず毎秒30回進む", fps => {
  const clock = new ClothClock(false);
  clock.sample(0, neutral, studioAir, false);
  const steps = Array.from({ length: fps }, () => clock.sample(1 / fps, neutral, studioAir, false)).filter(
    step => step !== undefined
  );
  expect(steps).toHaveLength(30);
  expect(steps.reduce((sum, step) => sum + step, 0)).toBeCloseTo(1);
});

it("二人を同じコマに集中させず、寄りから戻った最初の姿勢は必ず解く", () => {
  const clocks = [new ClothClock(false), new ClothClock(true)];
  for (const clock of clocks) clock.sample(0, neutral, studioAir, false);
  for (let frame = 0; frame < 60; frame++) {
    const steps = clocks.map(clock => clock.sample(1 / 60, neutral, studioAir, false));
    expect(steps.filter(Boolean)).toHaveLength(1);
  }
  for (const clock of clocks) {
    clock.reset();
    expect(clock.sample(1 / 60, neutral, studioAir, false)).toBe(1 / 60);
  }
});

it("歩き、挙手、強風、カンペの持ち替え、シークは待たずに姿勢を更新する", () => {
  const clock = new ClothClock(false);
  clock.sample(0, neutral, studioAir, false);
  expect(clock.sample(1 / 120, neutral, studioAir, true)).toBeDefined();
  expect(clock.sample(1 / 120, neutral, { ...studioAir, speed: 3 }, true)).toBeDefined();
  for (const action of ["walk", "raise"] as const) {
    expect(clock.sample(1 / 120, neutral, studioAir, false)).toBeDefined();
    expect(clock.sample(1 / 120, sampleAction(action, 1), studioAir, false)).toBeDefined();
  }
  expect(clock.sample(0, neutral, studioAir, false)).toBeDefined();
});

it("30fpsや単発の遅延で画質を落とさず、負荷が下がった後は連続再生で通常に戻る", () => {
  const budget = new MotionBudget();
  const drive = (count: number, dt: number) => {
    for (let i = 0; i < count; ++i) budget.advance(dt);
    return budget.detail(0);
  };
  expect(drive(1, 0.18)).toBe("full");
  expect(drive(60, 1 / 30)).toBe("full");
  expect(drive(5, 0.05)).not.toBe("full");
  expect(drive(59, 1 / 60)).not.toBe("full");
  expect(drive(1, 1 / 60)).toBe("full");
  expect(drive(6, 0.06)).not.toBe("full");
  expect(drive(1, 0.4)).toBe("full");
});

it("節約中も復帰直後・シーク・強風・カンペを持つ最初のコマは接触を解く", () => {
  const clock = new ClothClock(true);
  const pose = sampleAction("walk", 0.9);
  const sample = (dt = 1 / 30, holding = false, speed = studioAir.speed) => {
    clock.sample(dt, pose, { ...studioAir, speed }, holding);
    return clock.detail;
  };
  clock.requested = "sample";
  expect(sample()).toBe("full");
  expect(sample()).toBe("sample");
  clock.requested = "follow";
  expect(sample()).toBe("follow");
  clock.reset();
  expect(sample()).toBe("full");
  expect(sample(0)).toBe("full");
  expect(sample(1 / 60, true)).toBe("full");
  expect(sample(1 / 60, true, 6)).toBe("full");
});
