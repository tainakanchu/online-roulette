import { expect, it } from "vitest";
import { textureImage } from "./textureImage";
import { Group } from "three";
import { MAX_HORSES } from "@tainakanchu/roulette-core";
import { LimbMotion, type LegPose, type UpperBodyPose } from "../limbMotion";

it("蹄の切り返しでは露光中の速度と前の画面に戻す変位を区別する", () => {
  const motion = new LimbMotion();
  const data = textureImage(motion.texture).data;
  const correction = MAX_HORSES * 4 * 16 * 3;
  let position = 0;
  const horse = {
    root: new Group(),
    getUpperBodyPose() {},
    getLegPose(index: number, leg: LegPose) {
      leg.sole.set(position, 0.1, index);
      leg.fetlock.set(-position, 0.25, index);
      leg.joint.set(0.2, 0.5, index);
    },
  };
  const draw = (x: number, dt: number, continuous = true) => {
    position = x;
    motion.pose(0, horse);
    motion.expose(1, continuous, dt);
    return data[8] + data[correction];
  };
  draw(0.09, 0, false);
  expect(draw(0.01, 0.02)).toBeCloseTo(-0.08);
  // x = 100 t² at -30, -10, 0 and +10 ms. At zero the toe is still.
  expect(draw(0, 0.01)).toBeCloseTo(0, 6);
  expect(data[8]).toBeCloseTo(-0.01, 6);
  expect(draw(0.01, 0.01)).toBeCloseTo(0.02, 6);
  expect(data[correction + 4]).toBeCloseTo(-0.01, 6);
  expect(data[correction + 8]).toBe(0);
  expect(draw(0.1, 0.08)).toBeCloseTo(0.09);
  expect(draw(0.12, 0.01)).toBeCloseTo(0.02);
  expect(draw(-0.23, 0.01, false)).toBe(0);
  expect(draw(-0.20, 0.01)).toBeCloseTo(0.03);
  motion.texture.dispose();
});

it("脚を折りたたむときは前膝と蹄の逆向きの動きを描画の間隔で測る", () => {
  const motion = new LimbMotion();
  const root = new Group();
  root.rotation.y = Math.PI / 2;
  let step = 0;
  const horse = {
    root,
    getUpperBodyPose(pose: UpperBodyPose) {
      pose.muzzle.set(2 + step, 2, 0);
      pose.hips.set(0, 2 + step, 0);
      pose.helmet.set(0.7, 2.5, 0);
      pose.switchEnd.set(-2, 1.4, -step);
    },
    getLegPose(index: number, { sole, joint, fetlock, root }: LegPose) {
      joint.set(0.4 + step, 0.7, index);
      sole.set(0.5 - step, 0.03, index);
      fetlock.set(0.51 - step * 0.45, 0.17 + step, index);
      root.set(0.57 + step * 0.2, 1.25, index);
    },
  };
  const data = textureImage(motion.texture).data;
  const offset = (17 * 4 + 3) * 16;
  motion.pose(17, horse);
  motion.expose(18, false, 1 / 60);
  expect(data[offset]).toBeCloseTo(3);
  expect(data[offset + 10]).toBe(0);
  step = 0.05;
  motion.pose(17, horse);
  step = 0.1;
  motion.pose(17, horse);
  motion.expose(18, true, 1 / 60);
  expect(data[offset + 10]).toBeCloseTo(0.1);
  expect(data[offset + 13]).toBeCloseTo(0.1);
  expect(data[offset + 14]).toBeCloseTo(0.045);
  const extra = MAX_HORSES * 4 * 16 + offset;
  expect(data[extra + 10]).toBeCloseTo(-0.1);
  expect(data[extra + 14]).toBeCloseTo(-0.02);
  const upper = (2 * MAX_HORSES + 17) * 4 * 16;
  expect(data[upper + 16 + 14]).toBeCloseTo(-0.1);
  expect(data[upper + 32 + 9]).toBeCloseTo(0.1);
  expect(data[upper + 32 + 13]).toBeCloseTo(0);
  expect(data[upper + 48 + 12]).toBeCloseTo(-0.1);
  step = 0.2;
  motion.pose(17, horse);
  motion.expose(18, false, 1 / 60);
  expect(data[offset + 10]).toBe(0);
  expect(data[offset + 14]).toBe(0);
  expect(Array.from(data.slice(extra + 8, extra + 16))).toEqual(Array(8).fill(0));
  for (let i = 0; i < 4; ++i) {
    const start = upper + 16 * i + 8;
    expect(Array.from(data.slice(start, start + 8))).toEqual(Array(8).fill(0));
  }
  motion.texture.dispose();
});
