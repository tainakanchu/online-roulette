import { expect, it } from "vitest";
import { Group, Vector3 } from "three";
import { NECK_LENGTH, NECK_ROOT, noseProjection } from "../horseAnatomy";
import { StallAttention } from "../stallAttention";

const field = [2475652791, 4115619848, 4077630024, 1442007589, 3303216448, 3741071818, 2799717662, 3101127333];

function pose(attention: StallAttention, pitch = 0.94, jaw = -1.62) {
  const neck = new Group(),
    head = new Group();
  neck.position.set(...NECK_ROOT);
  neck.rotation.z = pitch;
  head.position.x = NECK_LENGTH;
  head.rotation.z = jaw;
  neck.add(head);
  attention.orient(neck, head);
  return {
    nose: head.localToWorld(new Vector3(0.707, -0.042, 0)),
    reach: noseProjection(0, neck.rotation.z, head.rotation.z),
    ears: [-1, 1].map(side => attention.ear(side, 0.28)),
    flare: attention.flare(0.17),
  };
}

it("枠内では片耳が先に動き、顔を向けても鼻先は前扉と左右の仕切りに届かない", () => {
  let maxReach = 0,
    maxSide = 0;
  for (const seed of field) {
    const attention = new StallAttention(seed);
    let earPeak = 0,
      turnPeak = 0,
      earTime = 0,
      turnTime = 0;
    for (let i = 0; i < 130; i++) {
      const { nose, reach, ears } = pose(attention.pose(1 / 60, -1)!);
      maxReach = Math.max(maxReach, reach, nose.x);
      maxSide = Math.max(maxSide, Math.abs(nose.z));
      const turn = Math.abs(nose.z),
        swivel = Math.max(...ears);
      if (turn > turnPeak) {
        turnPeak = turn;
        turnTime = i;
      }
      if (swivel > earPeak) {
        earPeak = swivel;
        earTime = i;
      }
    }
    expect(turnPeak).toBeGreaterThan(0.05);
    expect(earTime).toBeLessThan(turnTime);
  }
  expect(maxReach).toBeLessThan(2.15);
  expect(maxSide).toBeLessThan(0.16);
});

it("発走前と発走直後の姿勢をつなぎ、途中再生でも同じ馬は同じ方向を見る", () => {
  for (const seed of field) {
    const attention = new StallAttention(seed);
    expect(pose(attention.pose(2.16, -1)!)).toEqual(pose(attention.pose(0, 0)!));
    for (const t of [0.05, 0.4, 0.66, 1.33]) {
      expect(pose(attention.pose(1 / 60, t)!)).toEqual(pose(new StallAttention(seed).pose(0, t)!));
    }
    expect(attention.pose(0, 1.8)).toBeUndefined();
    expect(attention.pose(0, 64)).toBeUndefined();
    expect(attention.pose(1 / 60)).toBeUndefined();
  }
});

it("飛び出す馬ごとに首の高さ・耳の角度・吸気量が異なる", () => {
  const runners = field.map(seed => pose(new StallAttention(seed).pose(0, 0.58)!, 0.76, -1.5));
  const range = (v: number[]) => Math.max(...v) - Math.min(...v);
  expect(range(runners.map(h => h.nose.y))).toBeGreaterThan(0.12);
  expect(range(runners.map(h => h.nose.z))).toBeGreaterThan(0.07);
  expect(range(runners.map(h => h.ears[0]))).toBeGreaterThan(0.18);
  expect(range(runners.map(h => h.flare))).toBeGreaterThan(0.04);
});
