import { describe, expect, it } from "vitest";
import {
  displayPositionAt,
  raceTarget,
  simulateHorseRace,
  strengthFromRating,
  winnerTime,
  type RunningStyle,
} from "@tainakanchu/roulette-core";
import { winningTimeSeconds } from "../raceResult";
import {
  MAX_POST_FINISH_SECONDS,
  replayStartTime,
  POST_FINISH_FAST_FORWARD,
  recordingBitsPerSecond,
  liveRaceStep,
} from "../raceTiming";

// 再現性のある疑似乱数（mulberry32）
const seeded = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const STYLES: RunningStyle[] = ["front", "stalker", "closer", "deep"];

/** 実際の走破タイムで再生したときの、レース内部時刻 1 あたりの実時間（RaceScene と同じ換算） */
const secondsPerUnit = (race: ReturnType<typeof simulateHorseRace>, meters: number) =>
  winningTimeSeconds(meters, "dirt", "soft") / winnerTime(race);

describe("中継の時計", () => {
  it.each([1200, 1600, 2500, 3200, 3600])("%im は描画の間隔が変わっても勝ち時計どおりに入線する", meters => {
    const race = simulateHorseRace({
      strengths: [1, 1],
      styles: ["front", "deep"],
      target: raceTarget(meters),
      random: seeded(19),
    });
    const duration = winningTimeSeconds(meters, "turf", "firm");
    const rate = winnerTime(race) / duration;
    for (const frameSeconds of [1 / 60, 1 / 12, 0.42]) {
      let elapsed = 0;
      let raceTime = 0;
      while (elapsed < duration) {
        const dt = Math.min(frameSeconds, duration - elapsed);
        raceTime += liveRaceStep(dt, false, false) * rate;
        elapsed += dt;
      }
      expect(raceTime).toBeCloseTo(winnerTime(race), 7);
    }
  });

  it("ゴール後、掲示板を映している間だけ後続を早送りする", () => {
    expect(liveRaceStep(0.2, true, false)).toBe(0.2 * POST_FINISH_FAST_FORWARD);
    expect(liveRaceStep(0.2, true, true)).toBe(0.2);
    expect(liveRaceStep(0.2, false, false)).toBe(0.2);
  });

  it("18 頭立て 3200m でも、早送りすれば上限の時間までに全馬がゴールする（後ろの馬が走っているうちに確定しない）", () => {
    const random = seeded(11);
    const meters = 3200;
    const n = 18;
    const target = raceTarget(meters);
    let worst = 0;
    for (let k = 0; k < 60; k += 1) {
      const race = simulateHorseRace({
        strengths: Array.from({ length: n }, (_, i) => strengthFromRating(40 + (60 * i) / (n - 1))),
        styles: Array.from({ length: n }, (_, i) => STYLES[i % STYLES.length]),
        target,
        random,
      });
      // 画面に描く位置で、しんがりがゴール線を越える時刻
      const first = winnerTime(race);
      let t = first;
      const unfinished = () => Array.from({ length: n }, (_, i) => displayPositionAt(race, i, t)).some(p => p < target);
      while (unfinished() && t < first * 3) t += 0.05;
      worst = Math.max(worst, (t - first) * secondsPerUnit(race, meters));
    }
    // 勝ち馬のゴール後、掲示板に切り替わるまで（ゴールの瞬間のカットと上位 5 頭の入線、約 8 秒）は等速、その後は早送り
    const beforeBoard = 8;
    const realSeconds = beforeBoard + Math.max(0, worst - beforeBoard) / POST_FINISH_FAST_FORWARD;
    expect(realSeconds).toBeLessThan(MAX_POST_FINISH_SECONDS);
  });
});

describe("ニュースの VTR", () => {
  it.each([1200, 1600, 3200, 3600])("%im は本放送と同じ速さで入線し、入線後も2秒続く", meters => {
    const race = simulateHorseRace({
      strengths: [1, 1],
      styles: ["front", "deep"],
      target: raceTarget(meters),
      random: seeded(meters),
    });
    const finish = winnerTime(race);
    const rate = 1 / secondsPerUnit(race, meters);
    const clip = 9.5;
    const from = replayStartTime(finish, clip, rate);
    for (const elapsed of [0, 3, 7.5, clip]) {
      expect((from + elapsed * rate - finish) / rate).toBeCloseTo(elapsed - (clip - 2), 7);
    }
    expect(replayStartTime(0.01, clip, rate)).toBe(0);
  });
});

describe("録画のビットレート", () => {
  it("短いレースは上限の 8Mbps、長いレースはファイルの大きさが約 90MB に収まるよう下げる", () => {
    expect(recordingBitsPerSecond(60)).toBe(8_000_000);
    const long = recordingBitsPerSecond(300);
    expect(long).toBeLessThan(8_000_000);
    expect((long * 300) / 8 / 1024 / 1024).toBeLessThanOrEqual(90.01);
  });

  it("画質が落ちすぎないよう、下限より下げない", () => {
    expect(recordingBitsPerSecond(100_000)).toBe(2_500_000);
  });
});
