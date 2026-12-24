import { describe, expect, it } from "vitest";
import { RotorFrame } from "../../../physics/ball";
import { createSeededRng, randomRange } from "../../../physics/rng";
import {
  BALL_RADIUS,
  BUMPER,
  CUP_FLOOR_Y,
  DISH,
  FIELD_RADIUS,
  INNER_WALL,
  NAILS,
  OUTER_WALL,
  RAIL_RADIUS,
  WINDMILL,
  WINDMILLS,
} from "../geometry";
import {
  createDishColliders,
  DISH_OMEGA,
  type DishPace,
  type DishSegment,
  drawDishInput,
  simulateBoard,
  simulateDish,
} from "../simulate";

const quantile = (values: readonly number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))];

describe("nail board", () => {
  it("leaves room for the ball between every pair of obstacles", () => {
    const gap = (x: number, y: number, ox: number, oy: number, r: number, or: number) =>
      Math.hypot(x - ox, y - oy) - r - or;
    NAILS.forEach((nail, i) => {
      for (const other of NAILS.slice(i + 1)) {
        expect(gap(nail.x, nail.y, other.x, other.y, nail.radius, other.radius)).toBeGreaterThan(
          BALL_RADIUS * 2 + 0.002
        );
      }
      for (const w of WINDMILLS) {
        expect(gap(nail.x, nail.y, w.x, w.y, nail.radius, WINDMILL.radius)).toBeGreaterThan(BALL_RADIUS * 2);
      }
      for (const [x, y] of [...OUTER_WALL, ...INNER_WALL]) {
        expect(Math.hypot(nail.x - x, nail.y - y) - nail.radius).toBeGreaterThan(BALL_RADIUS * 2);
      }
      expect(gap(nail.x, nail.y, BUMPER.x, BUMPER.y, nail.radius, BUMPER.radius)).toBeGreaterThan(BALL_RADIUS * 2);
    });
  });

  it.each([0, 0.5, 1])("always clears the rail and leaves through the exit at power %s", power => {
    const rng = createSeededRng(7 + power * 10);
    const durations: number[] = [];
    for (let i = 0; i < 120; i++) {
      const board = simulateBoard(power, rng);
      expect(board).not.toBeNull();
      if (!board) continue;
      const { samples, sampleCount, duration } = board.trajectory;
      durations.push(duration);
      let entered = false;
      for (let k = 0; k < sampleCount; k++) {
        const x = samples[k * 8];
        const y = samples[k * 8 + 1];
        const r = Math.hypot(x, y);
        if (y > -0.09) expect(r).toBeLessThan(FIELD_RADIUS - BALL_RADIUS + 1e-3);
        // いったん盤面に出たら、打ち出しレールには戻らない
        if (r < RAIL_RADIUS - BALL_RADIUS * 1.5) entered = true;
        if (entered && y > -0.09 && x < -0.13) expect(r).toBeLessThan(RAIL_RADIUS);
      }
      expect(entered).toBe(true);
    }
    expect(Math.min(...durations)).toBeGreaterThan(0.8);
    expect(quantile(durations, 0.5)).toBeGreaterThan(1.9);
    expect(Math.max(...durations)).toBeLessThan(8);
  });

  it("sends a stronger shot further along the rail", () => {
    const rng = createSeededRng(12);
    // レールを離れて最初に落ちてくる x（釘の最上段の高さ）
    const landing = (power: number) => {
      const xs = Array.from({ length: 40 }, () => {
        const board = simulateBoard(power, rng);
        if (!board) return NaN;
        const { samples, sampleCount } = board.trajectory;
        let k = 0;
        while (k < sampleCount && samples[k * 8 + 1] < 0.1) k++;
        while (k < sampleCount && samples[k * 8 + 1] > 0.08) k++;
        return samples[k * 8];
      });
      return quantile(xs, 0.5);
    };
    expect(landing(1)).toBeGreaterThan(landing(0) + 0.05);
  });
});

describe("dish", () => {
  const run = (holes: number, pace: DishPace, count: number, seed: number) => {
    const rng = createSeededRng(seed);
    return Array.from({ length: count }, () => simulateDish(drawDishInput(holes, 0.42, pace, rng)));
  };

  it("has no resting place other than the holes", () => {
    // 面の低いほうへ少しずつ進むと、どこから始めても穴に着く（穴の間のくぼみで止まらない）
    const rng = createSeededRng(21);
    for (const holes of [4, 5, 6, 7, 8]) {
      const { dish } = createDishColliders(holes, new RotorFrame({ angle: 0, omega: 0 }));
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
    for (const segment of run(8, "final", 60, 31)) {
      expect(segment).not.toBeNull();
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
    const { dish } = createDishColliders(5, new RotorFrame({ angle: 0, omega: 0 }));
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
    { pace: "final" as const, holes: 6, median: [5, 11] },
    { pace: "quick" as const, holes: 6, median: [2, 7.5] },
  ])(
    "keeps the $pace pace within its time budget",
    ({ pace, holes, median }) => {
      const segments = run(holes, pace, 90, 33);
      // 時間切れはまれ（起きても、丸ごと捨てて打ち直すだけ）
      expect(segments.filter(s => s === null).length).toBeLessThanOrEqual(1);
      const settled = segments.filter((s): s is DishSegment => s !== null);
      const times = settled.map(s => s.captureTime);
      expect(quantile(times, 0.5)).toBeGreaterThan(median[0]);
      expect(quantile(times, 0.5)).toBeLessThan(median[1]);
      // 縁をかすめて落ちない場面が、平均 1 回以上ある（この台の見せ場）
      const grazes = settled.reduce((sum, s) => sum + s.encounters.length - 1, 0) / settled.length;
      expect(grazes).toBeGreaterThan(1.5);
    },
    20_000
  );
});
