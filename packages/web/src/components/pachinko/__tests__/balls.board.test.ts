import { beforeAll, describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { BallKind } from "../../ball-game/tuning";
import { type BoardVolley, SAMPLE_DT, simulateVolley } from "../board";
import { BALL_RADIUS, FIELD_RADIUS, leanNails, POCKET, POCKETS, SHUTTER } from "../geometry";

// 弾み方の違う球でも、盤面がこわれないこと。釘の意味は balls.nails.test.ts、鋼の球は board.test.ts で見る。

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const RUNS = 100;
const volleysOf = (ball: BallKind): BoardVolley[] => {
  const rng = createSeededRng(12);
  return Array.from({ length: RUNS }, () => simulateVolley({ nails: leanNails(rng), power: rng(), ball, rng })).filter(
    volley => volley !== null
  );
};

describe("balls on the board", () => {
  let volleys: Record<BallKind, BoardVolley[]>;
  beforeAll(() => {
    volleys = { steel: volleysOf("steel"), super: volleysOf("super"), heavy: volleysOf("heavy") };
  }, 60_000);

  it.each(["super", "heavy"] as const)("never loses or jams the %s ball", ball => {
    // 100 回では 1 回の失敗も 1% になる
    expect(volleys[ball]).toHaveLength(RUNS);
    for (const { balls, entry } of volleys[ball]) {
      balls.forEach(({ trajectory: { samples, sampleCount }, gateTime, fireTime, entered }, i) => {
        expect(gateTime).not.toBeNull();
        expect(entered).toBe(i === entry.ball);
        for (let k = 0; k < sampleCount; k++) {
          const [x, y] = [samples[k * 8], samples[k * 8 + 1]];
          if (y > -0.09 && Math.hypot(x, y) > FIELD_RADIUS - BALL_RADIUS + 1e-3) expect.fail("left the board");
          if (fireTime + k * SAMPLE_DT < entry.time + SHUTTER.seconds + 0.05) continue;
          const inside = POCKETS.some(p => Math.abs(x - p.x) < 0.006 && y < p.y + 0.004 && y > p.y - POCKET.depth);
          if (inside) expect.fail("went through a closed shutter");
        }
      });
    }
  });

  it("bounces the super ball more and the heavy ball less than steel", () => {
    const impacts = (ball: BallKind) =>
      median(volleys[ball].flatMap(v => v.balls.map(b => b.trajectory.events.filter(e => e.type === "impact").length)));
    const fall = (ball: BallKind) => median(volleys[ball].flatMap(v => v.balls.map(b => b.exitTime - b.fireTime)));
    expect(impacts("super")).toBeGreaterThan(impacts("steel") * 1.3);
    expect(impacts("heavy")).toBeLessThan(impacts("steel") * 0.8);
    expect(fall("super")).toBeGreaterThan(fall("steel") * 1.2);
    expect(fall("heavy")).toBeLessThan(fall("steel") * 0.95);
  });
});
