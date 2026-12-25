import { describe, expect, it } from "vitest";
import { BallWorld, RotorFrame } from "../../../physics/ball";
import { createSeededRng, randomRange } from "../../../physics/rng";
import { BALL_RADIUS, BOWL_RADIUS, CUP_FLOOR_Y, DISH, lipHeight, RIM_RADIUS } from "../geometry";
import { createDishColliders, DISH_OMEGA, drawDishInput, simulateDish } from "../simulate";

// 弾み方の違う球でも、皿から飛び出さず、止まらず、時間内に穴へ落ちること。鋼の球は simulate.test.ts で詳しく見る。

const quantile = (values: readonly number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))];

describe.each(["super", "heavy"] as const)("%s ball in the dish", ball => {
  it.each([
    { pace: "final", from: 0.68, to: 0.8, late: 14 },
    { pace: "quick", from: 0.45, to: 0.55, late: 12 },
  ])(
    "drops in time at the $pace pace without leaving the dish",
    ({ from, to, late }) => {
      const rng = createSeededRng(36);
      const runs = 100;
      const segments = Array.from({ length: runs }, (_, i) =>
        simulateDish(drawDishInput(4 + (i % 5), randomRange(rng, from, to), ball, rng))
      ).filter(segment => segment !== null);
      expect(runs - segments.length).toBeLessThanOrEqual(1);
      for (const { holes, trajectory, captureTime } of segments) {
        const { dish } = createDishColliders(holes, new RotorFrame({ angle: 0, omega: 0 }), ball);
        const { samples, sampleDt } = trajectory;
        for (let k = 0; k * sampleDt < captureTime; k++) {
          const o = k * 8;
          const r = Math.hypot(samples[o], samples[o + 2]);
          // 縁の丸みに触れても、中心は縁の内側にとどまる
          if (r > RIM_RADIUS - 0.004) expect.fail("left the dish");
          if (r > BOWL_RADIUS - 0.002 || Math.abs(r - DISH.ringRadius) < DISH.holeRadius + 1e-3) continue;
          const surface = dish.heightAt(r, Math.atan2(samples[o + 2], samples[o]) - samples[o + 7]);
          if (samples[o + 1] - surface < BALL_RADIUS - 1e-4) expect.fail("sank into the dish");
        }
      }
      expect(
        quantile(
          segments.map(s => s.captureTime),
          0.95
        )
      ).toBeLessThan(late);
      // 縁で粘ることも、すっと落ちることもある
      const stays = segments.map(({ encounters }) => encounters[encounters.length - 1]).map(e => e.exit - e.enter);
      expect(quantile(stays, 0.5)).toBeGreaterThan(0.4);
      expect(quantile(stays, 0.05)).toBeLessThan(0.4);
      expect(Math.max(...stays)).toBeLessThan(5);
    },
    60_000
  );

  it("never leaves a hole again", () => {
    // simulate.test.ts と同じく、確定とみなす深さに起こりうるより速い速さで入れる
    const rng = createSeededRng(37);
    for (let i = 0; i < 100; i++) {
      const frame = new RotorFrame({ angle: randomRange(rng, 0, Math.PI * 2), omega: DISH_OMEGA });
      const { dish, cups } = createDishColliders(6, frame, ball);
      const heading = randomRange(rng, 0, Math.PI * 2);
      const speed = randomRange(rng, 0, 0.5);
      const spin = () => randomRange(rng, -80, 80);
      const world = new BallWorld({ radius: BALL_RADIUS, colliders: [dish, cups], maxStep: 1 / 2400 })
        .setPosition(
          DISH.ringRadius * Math.cos(frame.angle),
          lipHeight() - BALL_RADIUS / 2,
          DISH.ringRadius * Math.sin(frame.angle)
        )
        .setVelocity(speed * Math.cos(heading), randomRange(rng, -0.4, 0), speed * Math.sin(heading))
        .setSpin(spin(), spin(), spin());
      let top = -Infinity;
      while (world.time < 3) {
        world.advance(1 / 240);
        top = Math.max(top, world.y);
      }
      expect(top).toBeLessThan(lipHeight());
      expect(world.y).toBeCloseTo(CUP_FLOOR_Y + BALL_RADIUS, 4);
    }
  }, 60_000);
});
