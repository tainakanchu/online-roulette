import { describe, expect, it } from "vitest";
import { changeWindForGoing, createRaceWind, parseWindPreset, resolveRaceWind, stretchWind } from "../raceWind";
import * as THREE from "three";
import { CourseWind } from "../../components/horse-race/scene/wind";
import { createCourseUniforms } from "../../components/horse-race/scene/surfaceCommon";

const fixed = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe("createRaceWind", () => {
  it("馬場が渋るほど強い風になる（良は 1〜3m/s、不良は 5〜8m/s の範囲）", () => {
    expect(createRaceWind("firm", fixed(0.5, 0)).speedMps).toBe(1);
    expect(createRaceWind("firm", fixed(0.5, 0.999)).speedMps).toBe(3);
    expect(createRaceWind("soft", fixed(0.5, 0)).speedMps).toBe(5);
    expect(createRaceWind("soft", fixed(0.5, 0.999)).speedMps).toBe(8);
  });

  it("向きは 0 以上 360 未満の整数の角度になる", () => {
    const wind = createRaceWind("good", fixed(0.9999, 0.5));
    expect(wind.directionDeg).toBeGreaterThanOrEqual(0);
    expect(wind.directionDeg).toBeLessThan(360);
    expect(Number.isInteger(wind.directionDeg)).toBe(true);
  });
});

it("2016年皐月賞を共有URLで選ぶと、船橋の発走時の10分平均を直線の追い風に使う", () => {
  const preset = parseWindPreset("satsuki2016");
  const wind = resolveRaceWind(preset, { speedMps: 0, directionDeg: 180 });
  expect(wind.speedMps).toBe(7.2);
  expect(stretchWind(wind)).toBe("tailwind");
});

describe("changeWindForGoing", () => {
  it("馬場状態を変えても風向きは変わらず、強さだけがその馬場の範囲に入る", () => {
    const wind = { directionDeg: 123, speedMps: 2 };
    const changed = changeWindForGoing(wind, "soft", fixed(0.5));
    expect(changed.directionDeg).toBe(123);
    expect(changed.speedMps).toBeGreaterThanOrEqual(5);
    expect(changed.speedMps).toBeLessThanOrEqual(8);
  });
});

describe("stretchWind", () => {
  it("ゴールへ向かって吹けば追い風、逆なら向かい風、横から吹けば横風になる", () => {
    expect(stretchWind({ directionDeg: 10, speedMps: 3 })).toBe("tailwind");
    expect(stretchWind({ directionDeg: 350, speedMps: 3 })).toBe("tailwind");
    expect(stretchWind({ directionDeg: 180, speedMps: 3 })).toBe("headwind");
    expect(stretchWind({ directionDeg: 90, speedMps: 3 })).toBe("crosswind");
    expect(stretchWind({ directionDeg: 260, speedMps: 3 })).toBe("crosswind");
  });
});

it("無風では空気と植生が静止し、横風を反転すると同じ位置の馬が逆から風を受ける", () => {
  const uniforms = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const wind = new CourseWind(uniforms);
  const position = new THREE.Vector3(120, 2, 15),
    sample = new THREE.Vector3();
  wind.set({ directionDeg: 90, speedMps: 0 });
  expect(wind.sample(position, 4, sample).length()).toBe(0);
  expect(uniforms.uWindStrength.value).toBe(0);
  for (const directionDeg of [90, 270]) {
    const sign = directionDeg === 90 ? 1 : -1;
    wind.set({ directionDeg, speedMps: 6 });
    const first = wind.sample(position, 4, sample).clone();
    expect(first.z * sign).toBeGreaterThan(0);
    expect(uniforms.uWindDir.value.y).toBeCloseTo(sign);
    expect(wind.sample(position, 8, sample).distanceTo(first)).toBeGreaterThan(0.1);
    expect(wind.sample(position, 4, sample)).toEqual(first);
  }
});

it("平均6 m/sの風に凪と突風が混じり、風下16 mには同じ揺らぎが2秒遅れて届く", () => {
  const wind = new CourseWind(createCourseUniforms(new THREE.Vector3(0, 1, 0)));
  wind.set({ directionDeg: 0, speedMps: 6 });
  const near = new THREE.Vector3(0, 0, 5),
    far = new THREE.Vector3(16, 0, 5);
  const current = new THREE.Vector3(),
    downstream = new THREE.Vector3(),
    previous = new THREE.Vector3();
  const speeds: number[] = [],
    angles: number[] = [];
  let maxStep = 0,
    maxLagError = 0;
  for (let frame = 0; frame < 30 * 60; frame++) {
    const time = frame / 60;
    wind.sample(near, time, current);
    wind.sample(far, time + 2, downstream);
    speeds.push(Math.hypot(current.x, current.z));
    angles.push(Math.atan2(current.z, current.x));
    if (frame > 0) maxStep = Math.max(maxStep, current.distanceTo(previous));
    maxLagError = Math.max(maxLagError, current.distanceTo(downstream));
    previous.copy(current);
  }
  expect(Math.min(...speeds)).toBeLessThan(3);
  expect(Math.max(...speeds)).toBeGreaterThan(9);
  expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(0.35);
  expect(maxStep).toBeLessThan(0.15);
  expect(maxLagError).toBeLessThan(1e-8);
});
