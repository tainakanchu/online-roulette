import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { Trajectory } from "../../../physics/types";
import { pocketPath } from "../chute";
import { BALL_RADIUS, boardPoint, DISH_CENTERS, leanNails, type Point3, POCKETS, RIM_RADIUS } from "../geometry";
import { createTable } from "../layout";
import { simulatePachinko } from "../simulate";

// 入賞口 → 樋 → 皿（→ 樋 → 皿）で、球が止まらず、消えず、飛ばないこと。

const point = ({ samples }: Trajectory, index: number): Point3 => {
  const o = index * 8;
  return [samples[o], samples[o + 1], samples[o + 2]];
};
const minus = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Point3, b: Point3): Point3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const size = (v: Point3) => Math.hypot(...v);

const runs = [5, 8, 20, 40].flatMap(options =>
  Array.from({ length: options > 24 ? 8 : 10 }, (_, i) => {
    const rng = createSeededRng(options * 100 + i);
    const quick = i % 3 === 0;
    return {
      quick,
      run: simulatePachinko({
        table: createTable(options),
        nails: leanNails(rng),
        power: rng(),
        quick,
        ball: "steel",
        rng,
      }),
    };
  })
);

/** 前の記録の最後（index）と次の記録の頭が、位置も速度もつながっているか */
const expectJoined = (
  before: { trajectory: Trajectory; index: number; place: (p: Point3) => Point3 },
  after: { trajectory: Trajectory; place: (p: Point3) => Point3 }
) => {
  const a1 = before.place(point(before.trajectory, before.index));
  const a0 = before.place(point(before.trajectory, before.index - 1));
  const b0 = after.place(point(after.trajectory, 0));
  const b1 = after.place(point(after.trajectory, 1));
  expect(size(minus(b0, a1))).toBeLessThan(1e-4);
  const incoming = minus(a1, a0).map(v => v / before.trajectory.sampleDt);
  const outgoing = minus(b1, b0).map(v => v / after.trajectory.sampleDt);
  const speed = Math.hypot(...incoming);
  // 遅い球は、1 コマ分の重力（転がりで約 0.03 m/s）だけでも 1 割近く速さが変わる
  expect(Math.abs(Math.hypot(...outgoing) - speed)).toBeLessThan(0.1 * speed + 0.02);
  const cos = outgoing.reduce((sum, v, i) => sum + v * incoming[i], 0) / speed / Math.hypot(...outgoing);
  // 1 コマ（1/240 秒）の間にも重力と曲がりで少し向きが変わる
  expect((Math.acos(Math.min(1, cos)) * 180) / Math.PI).toBeLessThan(15);
};

describe("chute", () => {
  it("joins the pocket and the dishes without a jump or a pause", () => {
    for (const { run } of runs) {
      const { volley, chutes, dishes } = run;
      expect(chutes).toHaveLength(dishes.length);
      chutes.forEach((chute, stage) => {
        const inDish = (n: number) => (p: Point3) => plus(p, DISH_CENTERS[n]);
        const world = (p: Point3) => p;
        const { trajectory: ball } = volley.balls[volley.entry.ball];
        expectJoined(
          stage === 0
            ? { trajectory: ball, index: ball.sampleCount - 1, place: boardPoint }
            : {
                trajectory: dishes[0].trajectory,
                index: Math.round(dishes[0].captureTime / dishes[0].trajectory.sampleDt),
                place: inDish(0),
              },
          { trajectory: chute.trajectory, place: world }
        );
        expectJoined(
          { trajectory: chute.trajectory, index: chute.trajectory.sampleCount - 1, place: world },
          { trajectory: dishes[stage].trajectory, place: inDish(stage) }
        );
      });
    }
  });

  it("keeps the ball rolling all the way, for as long as the fall takes", () => {
    for (const { run, quick } of runs) {
      run.chutes.forEach(({ trajectory, endSpeed }, stage) => {
        const { sampleCount, sampleDt, duration } = trajectory;
        expect(duration).toBeGreaterThan(0.25);
        expect(duration).toBeLessThan(stage === 0 ? 0.85 : 1.15);
        let previous: number | null = null;
        for (let i = 1; i < sampleCount; i++) {
          const speed = size(minus(point(trajectory, i), point(trajectory, i - 1))) / sampleDt;
          expect(speed).toBeGreaterThan(0.17);
          if (previous !== null) expect(Math.abs(speed - previous)).toBeLessThan(0.1 * previous + 0.02);
          previous = speed;
        }
        const last = stage === run.chutes.length - 1;
        const [low, high] = quick ? [0.43, 0.57] : last ? [0.65, 0.84] : [0.55, 0.7];
        expect(endSpeed).toBeGreaterThan(low);
        expect(endSpeed).toBeLessThan(high);
      });
    }
  });

  it("clears the turning name plates and the ring around the dish", () => {
    POCKETS.forEach((_, pocket) => {
      for (const world of pocketPath(pocket)) {
        const [x, y, z] = minus(world, DISH_CENTERS[0]);
        const r = Math.hypot(x, z);
        // 縁の上面は皿の中心から 37 mm。名札は r = 0.2 を中心に奥へ寝ていて、奥の端ほど高い
        if (r > RIM_RADIUS + 0.0045 && r < 0.185) expect(y).toBeGreaterThan(0.0373 + BALL_RADIUS);
        if (Math.abs(z + 0.2) < 0.0156) expect(y).toBeGreaterThan(0.056 - (z + 0.2) * 0.8 + BALL_RADIUS);
      }
    });
  });
});
