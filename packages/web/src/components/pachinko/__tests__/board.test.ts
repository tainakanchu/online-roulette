import { beforeAll, describe, expect, it } from "vitest";
import type { Point2 } from "../../../physics/ball";
import { createSeededRng } from "../../../physics/rng";
import { boardImpacts, type BoardVolley, FIRE_INTERVAL, MAX_VOLLEY_BALLS, SAMPLE_DT, simulateVolley } from "../board";
import {
  BALL_RADIUS,
  BUMPER,
  FIELD_RADIUS,
  INNER_WALL,
  leanNails,
  NAIL_BASE_Z,
  NAIL_RADIUS,
  NAILS,
  OUTER_WALL,
  POCKET,
  POCKETS,
  RAIL_RADIUS,
  SHUTTER,
  shutterDepth,
  WINDMILL,
  WINDMILLS,
} from "../geometry";

const quantile = (values: readonly number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))];

describe("nails", () => {
  it("leans every nail by at most about 15 degrees, without moving its foot", () => {
    const nails = leanNails(createSeededRng(1));
    expect(nails).toHaveLength(NAILS.length);
    nails.forEach(({ x, y, radius }, i) => {
      const angle = Math.atan2(Math.hypot(x - NAILS[i].x, y - NAILS[i].y), -NAIL_BASE_Z);
      expect(angle).toBeLessThan((15.5 * Math.PI) / 180);
      expect(radius).toBe(NAIL_RADIUS);
    });
    expect(leanNails(createSeededRng(1))).toEqual(nails);
    expect(leanNails(createSeededRng(2))).not.toEqual(nails);
  });

  it("never leaves a gap where a ball could get stuck", () => {
    const diameter = BALL_RADIUS * 2;
    const extremes = [
      [1, 1, 1],
      [-1, -1, -1],
      [1, -1, 1],
      [-1, 1, -1],
    ];
    const layouts = [
      ...extremes.map((bias, i) => leanNails(createSeededRng(i), bias)),
      ...Array.from({ length: 60 }, (_, i) => leanNails(createSeededRng(100 + i))),
    ];
    /** 寄せ釘は、球が落ちない間隔で並べた 1 本の坂。同じ坂の釘どうしは調べない */
    const slopeOf = (index: number) => {
      const { x, y, aim } = NAILS[index];
      if (!aim || y - POCKETS[aim.pocket].y < 0.02) return null;
      return aim.pocket * 2 + (x < POCKETS[aim.pocket].x ? 0 : 1);
    };
    for (const nails of layouts) {
      const gap = { nail: Infinity, windmill: Infinity, wall: Infinity, lip: Infinity, bumper: Infinity };
      const measure = (kind: keyof typeof gap, a: Point2, b: Point2, radii: number) => {
        gap[kind] = Math.min(gap[kind], Math.hypot(a[0] - b[0], a[1] - b[1]) - radii);
      };
      nails.forEach(({ x, y, radius }, i) => {
        const at: Point2 = [x, y];
        for (let k = i + 1; k < nails.length; k++) {
          if (slopeOf(i) !== null && slopeOf(i) === slopeOf(k)) continue;
          measure("nail", at, [nails[k].x, nails[k].y], radius + nails[k].radius);
        }
        for (const w of WINDMILLS) measure("windmill", at, [w.x, w.y], radius + WINDMILL.radius);
        for (const point of [...OUTER_WALL, ...INNER_WALL]) measure("wall", at, point, radius);
        for (const p of POCKETS) {
          for (const side of [-1, 1]) {
            measure("lip", at, [p.x + side * POCKET.halfWidth, p.y], radius + POCKET.wallHalf);
          }
        }
        measure("bumper", at, [BUMPER.x, BUMPER.y], radius + BUMPER.radius);
      });
      expect(gap.nail).toBeGreaterThan(diameter + 0.0004);
      expect(gap.lip).toBeGreaterThan(diameter + 0.0004);
      expect(gap.windmill).toBeGreaterThan(diameter);
      expect(gap.wall).toBeGreaterThan(diameter);
      expect(gap.bumper).toBeGreaterThan(diameter);
    }
  });
});

describe("volley", () => {
  const ATTEMPTS = 260;
  const volleys: BoardVolley[] = [];
  let discarded = 0;

  // 遊ぶたびに釘と強さが変わるものとして、まとめて打っておく
  beforeAll(() => {
    const rng = createSeededRng(11);
    for (let i = 0; i < ATTEMPTS; i++) {
      const volley = simulateVolley({ nails: leanNails(rng), power: rng(), ball: "steel", rng });
      if (volley) volleys.push(volley);
      else discarded++;
    }
  }, 60_000);

  it("rarely has to be thrown away", () => {
    expect(discarded / ATTEMPTS).toBeLessThan(0.01);
  });

  it("fires at a steady pace until exactly one ball enters a pocket", () => {
    for (const { balls, entry, shutterTime, duration } of volleys) {
      expect(balls.length).toBeLessThanOrEqual(MAX_VOLLEY_BALLS);
      balls.forEach((ball, i) => {
        expect(ball.fireTime).toBeCloseTo(i * FIRE_INTERVAL, 9);
        expect(ball.fireTime).toBeLessThan(entry.time);
        expect(ball.entered).toBe(i === entry.ball);
        expect(ball.trajectory.duration).toBeCloseTo(ball.exitTime - ball.fireTime, 6);
        // 弱く打ってもレールを越える
        expect(ball.gateTime).not.toBeNull();
      });
      expect(balls.length).toBe(Math.floor((entry.time - SAMPLE_DT) / FIRE_INTERVAL + 1e-6) + 1);
      expect(balls[entry.ball].exitTime).toBe(entry.time);
      expect(shutterTime).toBe(entry.time);
      expect(Math.max(...balls.map(ball => ball.exitTime))).toBeCloseTo(duration, 9);
    }
  });

  it("swallows the first ball that reaches a pocket and keeps every later one out", () => {
    for (const { balls, entry } of volleys) {
      balls.forEach(({ trajectory, fireTime }, i) => {
        for (let k = 0; k < trajectory.sampleCount; k++) {
          const x = trajectory.samples[k * 8];
          const y = trajectory.samples[k * 8 + 1];
          const time = fireTime + k * trajectory.sampleDt;
          const inside = POCKETS.findIndex(
            p => Math.abs(x - p.x) < POCKET.halfWidth && y < p.y - POCKET.entryDepth && y > p.y - POCKET.depth
          );
          if (i === entry.ball && k === trajectory.sampleCount - 1) expect(inside).toBe(entry.pocket);
          else expect(inside).toBe(-1);
          // ふたが閉じきった後は、口の縁より下に沈まない
          if (time > entry.time + SHUTTER.seconds + 0.05) {
            const closed = POCKETS.some(p => Math.abs(x - p.x) < 0.006 && y < p.y + 0.004 && y > p.y - POCKET.depth);
            expect(closed).toBe(false);
          }
        }
      });
    }
  });

  it("keeps the balls on the board and apart from each other", () => {
    for (const { balls } of volleys.slice(0, 60)) {
      balls.forEach((ball, i) => {
        const { samples, sampleCount } = ball.trajectory;
        for (let k = 0; k < sampleCount; k++) {
          const [x, y] = [samples[k * 8], samples[k * 8 + 1]];
          if (y > -0.09) expect(Math.hypot(x, y)).toBeLessThan(FIELD_RADIUS - BALL_RADIUS + 1e-3);
          // いったん盤面に出たら、打ち出しレールには戻らない
          const out = ball.gateTime !== null && ball.fireTime + k * SAMPLE_DT > ball.gateTime + 0.1;
          if (out && y > -0.09 && x < -0.13) expect(Math.hypot(x, y)).toBeLessThan(RAIL_RADIUS);
        }
        const next = balls[i + 1];
        if (!next) return;
        const lag = Math.round((next.fireTime - ball.fireTime) / SAMPLE_DT);
        for (let k = lag; k < sampleCount && k - lag < next.trajectory.sampleCount; k++) {
          const o = (k - lag) * 8;
          const distance = Math.hypot(
            samples[k * 8] - next.trajectory.samples[o],
            samples[k * 8 + 1] - next.trajectory.samples[o + 1]
          );
          expect(distance).toBeGreaterThan(BALL_RADIUS * 2 - 3e-4);
        }
      });
    }
  });

  it("records the windmills on the clock of the board", () => {
    for (const { windmills, duration, sampleDt } of volleys) {
      expect(windmills).toHaveLength(WINDMILLS.length);
      for (const channel of windmills) expect((channel.length - 1) * sampleDt).toBeCloseTo(duration, 6);
    }
  });

  it("lists the impacts of all balls in order, including balls that hit each other", () => {
    const impacts = volleys.map(boardImpacts);
    for (const list of impacts) list.forEach((e, i) => expect(e.time).toBeGreaterThanOrEqual(list[i - 1]?.time ?? 0));
    expect(impacts.flat().filter(e => e.surface === "ball").length).toBeGreaterThan(20);
    expect(impacts.flat().filter(e => e.surface === "windmill").length).toBeGreaterThan(20);
  });

  it("needs a few balls, not one and not a whole tray", () => {
    const needed = volleys.map(({ entry }) => entry.ball + 1);
    expect(quantile(needed, 0.5)).toBeGreaterThanOrEqual(2);
    expect(quantile(needed, 0.5)).toBeLessThanOrEqual(4);
    expect(quantile(needed, 0.95)).toBeLessThanOrEqual(12);
    const rate = volleys.length / needed.reduce((a, b) => a + b, 0);
    expect(rate).toBeGreaterThan(0.22);
    expect(rate).toBeLessThan(0.45);
    const times = volleys.map(({ entry }) => entry.time);
    expect(quantile(times, 0.5)).toBeGreaterThan(2);
    expect(quantile(times, 0.5)).toBeLessThan(4);
    // 札を開き始める時刻（program.ts）より、ずっと後
    expect(Math.min(...times)).toBeGreaterThan(0.65);
  });

  it("gives every pocket a real share", () => {
    POCKETS.forEach((_, pocket) => {
      const share = volleys.filter(({ entry }) => entry.pocket === pocket).length / volleys.length;
      expect(share).toBeGreaterThan(0.2);
      expect(share).toBeLessThan(0.5);
    });
  });
});

describe("shutters", () => {
  it("rise from inside the cup to the rim", () => {
    for (const entered of [true, false]) {
      expect(shutterDepth(0, entered)).toBeGreaterThan(0);
      expect(shutterDepth(SHUTTER.seconds, entered)).toBe(0);
      expect(shutterDepth(9, entered)).toBe(0);
    }
  });
});
