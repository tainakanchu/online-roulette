import { describe, expect, it } from "vitest";
import { BallWorld, RotorFrame } from "../../../physics/ball";
import { createSeededRng, randomRange } from "../../../physics/rng";
import { BALL_RADIUS, CUP_FLOOR_Y, DISH, lipHeight } from "../geometry";
import { NEAR_MISS_DEPTH } from "../program";
import { createDishColliders, DISH_OMEGA, type DishSegment, drawDishInput, simulateDish } from "../simulate";

const quantile = (values: readonly number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))];

/** 樋の終わりの速さ（chute.test.ts で確かめている範囲） */
const ENTRY_SPEED = { final: { from: 0.68, to: 0.8 }, quick: { from: 0.45, to: 0.55 } };

describe("dish", () => {
  const run = (holes: number, pace: keyof typeof ENTRY_SPEED, count: number, seed: number) => {
    const rng = createSeededRng(seed);
    const { from, to } = ENTRY_SPEED[pace];
    return Array.from({ length: count }, () =>
      simulateDish(drawDishInput(holes, randomRange(rng, from, to), "steel", rng))
    );
  };

  it("has no resting place other than the holes", () => {
    // 面の低いほうへ少しずつ進むと、どこから始めても穴に着く（穴の間のくぼみで止まらない）
    const rng = createSeededRng(21);
    for (const holes of [4, 5, 6, 7, 8]) {
      const { dish } = createDishColliders(holes, new RotorFrame({ angle: 0, omega: 0 }), "steel");
      // 皿が回っているぶんの遠心力も入れる
      const height = (x: number, z: number) =>
        dish.heightAt(Math.hypot(x, z), Math.atan2(z, x)) - (DISH_OMEGA ** 2 * (x * x + z * z)) / (2 * 9.81);
      for (let i = 0; i < 40; i++) {
        const theta = randomRange(rng, 0, Math.PI * 2);
        const r = randomRange(rng, 0.03, 0.14);
        let x = r * Math.cos(theta);
        let z = r * Math.sin(theta);
        let reached = false;
        for (let step = 0; step < 4000 && !reached; step++) {
          const d = 1e-5;
          const gx = (height(x + d, z) - height(x - d, z)) / (2 * d);
          const gz = (height(x, z + d) - height(x, z - d)) / (2 * d);
          const size = Math.hypot(gx, gz) || 1;
          x -= (gx / size) * 1e-4;
          z -= (gz / size) * 1e-4;
          reached = dish.distanceToHole(x, z) < DISH.holeRadius;
        }
        expect(reached).toBe(true);
      }
    }
  });

  it("settles into the cup of the reported hole and records an honest history", () => {
    const segments = run(8, "final", 60, 31);
    // 穴の間のてっぺんに止まった球は null になる（丸ごと捨てて打ち直す）
    expect(segments.filter(s => s === null).length).toBeLessThanOrEqual(1);
    for (const segment of segments) {
      if (!segment) continue;
      const { trajectory, encounters, captureTime, slot, holes } = segment;
      const o = (trajectory.sampleCount - 1) * 8;
      const { samples } = trajectory;
      const [x, y, z, angle] = [samples[o], samples[o + 1], samples[o + 2], samples[o + 7]];
      const theta = angle + (slot * Math.PI * 2) / holes;
      const offset = Math.hypot(x - DISH.ringRadius * Math.cos(theta), z - DISH.ringRadius * Math.sin(theta));
      expect(offset).toBeLessThan(DISH.holeRadius - BALL_RADIUS + 1e-4);
      expect(y).toBeCloseTo(CUP_FLOOR_Y + BALL_RADIUS, 4);

      expect(encounters.filter(e => e.captured)).toEqual([encounters[encounters.length - 1]]);
      expect(encounters[encounters.length - 1]).toMatchObject({ slot, exit: captureTime });
      encounters.forEach((e, i) => {
        expect(e.exit).toBeGreaterThanOrEqual(e.enter);
        if (i > 0) expect(e.enter).toBeGreaterThanOrEqual(encounters[i - 1].exit);
      });
      expect(trajectory.events.filter(e => e.type === "capture")).toHaveLength(1);
    }
  }, 20_000);

  it("stays on the surface the scene draws", () => {
    // 記録した位置が、メッシュを作るのと同じ高さの式より下にもぐらない
    const segments = run(5, "final", 12, 32).filter((s): s is DishSegment => s !== null);
    const { dish } = createDishColliders(5, new RotorFrame({ angle: 0, omega: 0 }), "steel");
    for (const { trajectory, captureTime } of segments) {
      for (let k = 0; k * trajectory.sampleDt < captureTime; k++) {
        const o = k * 8;
        const { samples } = trajectory;
        const r = Math.hypot(samples[o], samples[o + 2]);
        if (r > 0.14 || Math.abs(r - DISH.ringRadius) < DISH.holeRadius + 1e-3) continue;
        const surface = dish.heightAt(r, Math.atan2(samples[o + 2], samples[o]) - samples[o + 7]);
        expect(samples[o + 1] - surface).toBeGreaterThan(BALL_RADIUS - 1e-4);
      }
    }
  });

  it.each([
    { pace: "final" as const, holes: 6, median: [6, 10], late: 15 },
    { pace: "quick" as const, holes: 6, median: [3, 6], late: 11 },
  ])(
    "keeps the $pace pace within its time budget",
    ({ pace, holes, median, late }) => {
      const segments = run(holes, pace, 90, 33);
      // 時間切れはまれ（起きても、丸ごと捨てて打ち直すだけ）
      expect(segments.filter(s => s === null).length).toBeLessThanOrEqual(1);
      const settled = segments.filter((s): s is DishSegment => s !== null);
      const times = settled.map(s => s.captureTime);
      expect(quantile(times, 0.5)).toBeGreaterThan(median[0]);
      expect(quantile(times, 0.5)).toBeLessThan(median[1]);
      expect(quantile(times, 0.95)).toBeLessThan(late);
    },
    20_000
  );

  it("fights around the lip before it drops, and often gets away", () => {
    const segments = run(6, "final", 110, 34).filter((s): s is DishSegment => s !== null);
    const last = segments.map(s => s.encounters[s.encounters.length - 1]);
    const stays = last.map(e => e.exit - e.enter);
    expect(quantile(stays, 0.5)).toBeGreaterThan(0.5);
    // いつも粘るわけではなく、すっと落ちることもある。いつまでも回り続けることはない
    expect(quantile(stays, 0.05)).toBeLessThan(0.3);
    expect(Math.max(...stays)).toBeLessThan(5);

    // 落ちる前に穴のまわりを回った角度（皿の座標で、縁より上にいる間だけ数える）
    const loops = segments.map(({ trajectory: { samples, sampleDt }, holes, slot }, i) => {
      let turned = 0;
      let previous: number | null = null;
      for (let k = Math.ceil(last[i].enter / sampleDt); k * sampleDt < last[i].exit; k++) {
        const o = k * 8;
        const r = Math.hypot(samples[o], samples[o + 2]);
        const delta = Math.atan2(samples[o + 2], samples[o]) - samples[o + 7] - (slot * Math.PI * 2) / holes;
        const u = r * Math.cos(delta) - DISH.ringRadius;
        const s = r * Math.sin(delta);
        const angle = Math.atan2(s, u);
        const outside = Math.hypot(u, s) > 0.0035 && samples[o + 1] > lipHeight();
        if (outside && previous !== null) {
          const step = angle - previous;
          turned += step - Math.round(step / (Math.PI * 2)) * Math.PI * 2;
        }
        previous = outside ? angle : null;
      }
      return Math.abs(turned) / (Math.PI * 2);
    });
    expect(loops.filter(turns => turns > 1).length / loops.length).toBeGreaterThan(0.1);

    // 縁の近くまで下りてから飛び出す場面
    const escapes = segments.map(s => s.encounters.filter(e => !e.captured && e.depth >= NEAR_MISS_DEPTH).length);
    expect(escapes.reduce((sum, n) => sum + n, 0) / escapes.length).toBeGreaterThan(1.8);
    expect(escapes.filter(n => n > 0).length / escapes.length).toBeGreaterThan(0.85);
  }, 20_000);

  it("never lets a captured ball out again", () => {
    // 確定とみなす深さに、起こりうるより速い速さでどの向きに入れても、穴から出てこない
    const rng = createSeededRng(35);
    for (let i = 0; i < 150; i++) {
      const frame = new RotorFrame({ angle: randomRange(rng, 0, Math.PI * 2), omega: DISH_OMEGA });
      const { dish, cups } = createDishColliders(6, frame, "steel");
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
  }, 20_000);
});
