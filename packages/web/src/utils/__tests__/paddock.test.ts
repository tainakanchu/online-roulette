import { describe, expect, it, vi } from "vitest";
import {
  aheadDistance,
  canMerge,
  followSpeeds,
  formatWeightChange,
  horseWeight,
  lapLength,
  paddockGap,
  paddockPassages,
  sOnUpperStraight,
  stadiumPoint,
  stepPaddock,
  stepRing,
  type PaddockMotion,
  weightChange,
} from "../paddock";

const shape = { straightHalf: 27, radius: 18 };

describe("パドックの周回路", () => {
  it("1 周は直線 2 本と半円 2 つの長さ", () => {
    expect(lapLength(shape)).toBeCloseTo(108 + 2 * Math.PI * 18);
  });

  it("左回り（上から見て反時計回り）に、+Z 側の直線を +X へ、−Z 側の直線を −X へ進む", () => {
    expect(stadiumPoint(shape, 10)).toMatchObject({ x: 10, z: 18, heading: 0 });
    const far = stadiumPoint(shape, 27 + Math.PI * 18 + 20);
    expect(far.x).toBeCloseTo(7);
    expect(far.z).toBeCloseTo(-18);
    expect(far.heading).toBeCloseTo(Math.PI);
  });

  it("半円の頂点は中心線から半径の所で、向きは直線と直線の間（+X 側の端では −Z へ進む）", () => {
    const end = stadiumPoint(shape, 27 + (Math.PI * 18) / 2);
    expect(end.x).toBeCloseTo(45);
    expect(end.z).toBeCloseTo(0);
    expect(end.heading).toBeCloseTo(Math.PI / 2);
  });

  it("1 周すると元の所に戻り、つなぎ目で途切れない", () => {
    const a = stadiumPoint(shape, 3);
    const b = stadiumPoint(shape, 3 + lapLength(shape));
    expect(b.x).toBeCloseTo(a.x);
    expect(b.z).toBeCloseTo(a.z);
    const before = stadiumPoint(shape, lapLength(shape) - 0.01);
    const after = stadiumPoint(shape, 0.01);
    expect(Math.hypot(before.x - after.x, before.z - after.z)).toBeLessThan(0.05);
  });

  it("内側へずらすと中心に近づく（引き手は馬の左 = 周回の内側を歩く）", () => {
    expect(stadiumPoint(shape, 10, -1.2).z).toBeCloseTo(16.8);
    expect(stadiumPoint(shape, 27 + Math.PI * 18 + 20, -1.2).z).toBeCloseTo(-16.8);
  });

  it("+Z 側の直線の x から、そこの位置 s が求まる", () => {
    expect(stadiumPoint(shape, sOnUpperStraight(shape, 22)).x).toBeCloseTo(22);
    expect(stadiumPoint(shape, sOnUpperStraight(shape, -10)).x).toBeCloseTo(-10);
  });

  it("頭数が少なければ詰めて歩き、多ければ 1 周に均等に並ぶ", () => {
    expect(paddockGap(shape, 3)).toBe(14);
    expect(paddockGap(shape, 18)).toBeCloseTo(lapLength(shape) / 18);
  });
});

describe("馬体重", () => {
  it("420〜540kg 前後の 2kg 刻みで、同じ馬・同じレースなら同じ", () => {
    for (let seed = 1; seed < 200; seed += 7) {
      const weight = horseWeight(seed, 3);
      expect(weight).toBeGreaterThanOrEqual(408);
      expect(weight).toBeLessThanOrEqual(552);
      expect(weight % 2).toBe(0);
      expect(horseWeight(seed, 3)).toBe(weight);
    }
  });

  it("前走からの増減は −12〜+12 の 2kg 刻みで、レースごとに変わる", () => {
    const changes = new Set<number>();
    for (let race = 0; race < 30; race += 1) {
      const change = weightChange(12345, race);
      expect(Math.abs(change)).toBeLessThanOrEqual(12);
      expect(Number.isInteger(change / 2)).toBe(true);
      changes.add(change);
    }
    expect(changes.size).toBeGreaterThan(3);
  });

  it("増減の表示は、増えたら +、減ったら −、変わらなければ 0", () => {
    expect(formatWeightChange(4)).toBe("+4");
    expect(formatWeightChange(-6)).toBe("−6");
    expect(formatWeightChange(0)).toBe("0");
  });
});

describe("パドックの周回（重ならない）", () => {
  const options = { lap: lapLength(shape), gap: 14, minGap: 5, walkSpeed: 2.2 };
  /** settle 秒たってから後の、いちばん近づいた間隔を測る */
  const simulate = (start: number[], seconds: number, settle = 0) => {
    let positions = start;
    let closest = Infinity;
    for (let t = 0; t < seconds; t += 1 / 30) {
      positions = stepRing(positions, followSpeeds(positions, options), 1 / 30, options);
      if (t < settle) continue;
      for (let i = 0; i < positions.length; i += 1) {
        for (let j = 0; j < positions.length; j += 1) {
          if (i !== j) closest = Math.min(closest, aheadDistance(positions[i], positions[j], options.lap));
        }
      }
    }
    return { positions, closest };
  };

  it("詰まって並んだ馬も、前の馬に近づきすぎずに歩き、最後は間隔がそろう", () => {
    const { positions, closest } = simulate([0, 6, 12, 18, 24], 60);
    expect(closest).toBeGreaterThanOrEqual(options.minGap - 1e-6);
    const sorted = [...positions].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i += 1) expect(sorted[i] - sorted[i - 1]).toBeCloseTo(options.gap, 0);
  });

  it("近すぎる所から歩き出しても、前の馬が先に進んで間隔が開き、その後は追い越さず重ならない", () => {
    const start = [3, 50, 52, 120, 180, 181];
    const { positions, closest } = simulate(start, 40, 5);
    expect(closest).toBeGreaterThanOrEqual(options.minGap - 1e-6);
    const order = (values: number[]) =>
      values
        .map((_, i) => i)
        .sort((a, b) => aheadDistance(0, values[a], options.lap) - aheadDistance(0, values[b], options.lap));
    // 1 周の起点をまたいでも、円の上の並び（巡回順）は変わらない
    const before = order(start);
    const after = order(positions);
    const shift = after.indexOf(before[0]);
    expect([...after.slice(shift), ...after.slice(0, shift)]).toEqual(before);
  });

  it("入口の前後に馬がいるときは入らず、空いたら入る", () => {
    const lap = options.lap;
    expect(canMerge([20, 100], 22, lap, 10, 5)).toBe(false);
    expect(canMerge([15, 100], 22, lap, 10, 5)).toBe(false);
    expect(canMerge([40, 100], 22, lap, 10, 5)).toBe(true);
  });
});

describe("パドックの入退場", () => {
  const route = paddockPassages(shape, 22);
  const wait = route.entryLength(4.5);
  const options = { lap: lapLength(shape), gap: 14, minGap: 5, walkSpeed: 1.52 };
  const walker = (state: PaddockMotion["state"], s: number, lane = 0): PaddockMotion => ({
    state,
    s,
    lane,
    speed: 0,
    onLeft: null,
  });

  it("入口と出口のレールを避け、通路でも円弧でも移動方向を向いて等速で進む", () => {
    const entry = route.entryLength(27),
      exit = route.exitLength(21);
    expect(route.entrance(entry)).toMatchObject({ x: 22, z: 45 });
    expect(route.exit(exit)).toMatchObject({ x: -66, z: 0 });
    for (const entering of [true, false]) {
      const sample = (s: number) => {
        if (entering && s <= 0) return route.entrance(-s);
        if (!entering && s >= 0) return route.exit(s);
        return stadiumPoint(shape, (entering ? route.entryS : route.exitS) + s);
      };
      for (let s = entering ? -entry : -2; s < (entering ? 2 : exit); s += 0.08) {
        const p = sample(s),
          q = sample(s + 0.01);
        expect((q.x - p.x) / 0.01).toBeCloseTo(Math.cos(p.heading), 2);
        expect((q.z - p.z) / 0.01).toBeCloseTo(-Math.sin(p.heading), 2);
        if (p.z >= 21) expect(Math.abs(p.x - 22)).toBeLessThan(1);
        if (p.x < -47.7) expect(Math.abs(p.z)).toBeLessThan(1);
      }
    }
  });

  it("待機列から順に合流し、列の後ろから馬が近づいても後退しない", () => {
    const gate = walker("stopped", 22);
    const queue = [walker("entering", 0, wait + 1), walker("entering", 0, wait + 6)];
    const field = [gate, ...queue, walker("circling", 12)];
    for (let frame = 0; frame < 1200; frame++) {
      const before = queue.map(w => w.lane);
      stepPaddock(field, route, wait, 1 / 30, options);
      if (frame === 50) {
        expect(queue.map(w => w.lane)).toEqual([wait, wait + 5]);
        gate.state = "circling";
      }
      queue.forEach((w, i) => expect(w.lane).toBeLessThanOrEqual(before[i]));
      if (queue[0].state === "entering") expect(queue[1].lane - queue[0].lane).toBeGreaterThanOrEqual(4.9999);
      if (queue[1].state !== "entering") expect(queue[0].s - queue[1].s).toBeGreaterThanOrEqual(4.9999);
    }
    expect(queue.map(w => w.state)).toEqual(["circling", "circling"]);
  });

  it("合流中の馬が足を止めたら、次の馬はその後ろで待つ", () => {
    // 1 頭目が合流してすぐ、前に止まった馬につかえる位置
    const gate = walker("stopped", route.entryS - wait + 5.2);
    const queue = [walker("entering", 0, wait), walker("entering", 0, wait + 5)];
    const field = [gate, ...queue];
    for (let frame = 0; frame < 300; frame++) {
      stepPaddock(field, route, wait, 1 / 30, options);
      expect(queue[1].lane - queue[0].lane).toBeGreaterThanOrEqual(4.9999);
    }
    expect(queue.map(w => w.state)).toEqual(["joining", "entering"]);
    gate.state = "circling";
    for (let frame = 0; frame < 1200; frame++) stepPaddock(field, route, wait, 1 / 30, options);
    expect(queue.map(w => w.state)).toEqual(["circling", "circling"]);
  });

  it("入場中の退場要求では周回路経由で進み、分岐を越えた距離だけ出口に進む", () => {
    const w = walker("entering", 0, wait);
    w.onLeft = vi.fn();
    stepPaddock([w], route, wait, 1 / 60, options);
    expect(w.state).toBe("joining");
    for (let i = 0; i < 300; i++) stepPaddock([w], route, wait, 1 / 60, options);
    expect(w.state).toBe("circling");
    w.s = route.exitS - 0.01;
    stepPaddock([w], route, wait, 1 / 60, options);
    expect(w.state).toBe("exiting");
    expect(w.lane).toBeCloseTo(1.52 / 60 - 0.01, 8);
    stepPaddock([w], route, wait, 1 / 60, options);
    expect(w.lane).toBeCloseTo((2 * 1.52) / 60 - 0.01, 8);
  });
});
