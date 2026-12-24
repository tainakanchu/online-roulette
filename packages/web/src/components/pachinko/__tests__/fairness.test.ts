import { describe, expect, it } from "vitest";
import { BallWorld, type Collider, RotorFrame } from "../../../physics/ball";
import { createSeededRng, randomRange } from "../../../physics/rng";
import { BALL_RADIUS, DISH } from "../geometry";
import { createLayout, MAX_PACHINKO_OPTIONS, type PachinkoLayout, REPLAY } from "../layout";
import { createDishColliders, drawDishInput, simulateDish, simulatePachinko } from "../simulate";
import { chiLimit, chiSquare, playMany } from "./fairnessHelpers";

// どの選択肢も同じ確率で当たることの検証（構造・対称性・検出力・捨て方）。
// 通しで遊んだ結果の統計は、並列に走らせるため fairness.oneDish / twoStage / replay に分けている。
//
// 公平さの柱は「対称性」。皿を 1 穴ぶん回して始めると、軌跡はまったく同じで、落ちる穴の番号だけが 1 つずれる。
// つまり打ち出しや釘がどうであれ、皿の最初の向きが一様なら、どの穴も厳密に同じ確率になる。
// 統計の検定は、その前提（向きが一様で独立、葉の数が同じ、捨て方に偏りがない）が通しで守られているかを見る。

const TAU = Math.PI * 2;
const HOLES = [4, 5, 6, 7, 8];

/** 球の中心を (r, θ) に置いたときの接触を、半径方向・上・周方向の成分に直して並べる */
const contactsAt = (colliders: readonly Collider[], r: number, y: number, theta: number): number[] => {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const found: number[][] = [];
  for (const collider of colliders) {
    collider.query(r * c, y, r * s, BALL_RADIUS * 1.2, {
      add: (dist, nx, ny, nz, vx, vy, vz) =>
        found.push([dist, nx * c + nz * s, ny, nz * c - nx * s, vx * c + vz * s, vy, vz * c - vx * s]),
      attach: () => {},
      label: () => {},
    });
  }
  return found.flat();
};

describe("structure", () => {
  it("gives every option the same number of leaves for every supported count", () => {
    for (let n = 1; n <= MAX_PACHINKO_OPTIONS; n++) {
      const { leaves, copies } = createLayout(n, createSeededRng(n));
      const counts = Array.from({ length: n }, (_, option) => leaves.filter(leaf => leaf === option).length);
      expect(new Set(counts)).toEqual(new Set([copies]));
      expect(copies).toBeGreaterThanOrEqual(1);
      // 残りはすべて「もう一球」で、誰の得にもならない
      expect(leaves.filter(leaf => leaf === REPLAY)).toHaveLength(leaves.length - copies * n);
    }
  });

  it("has identical geometry around every hole", () => {
    const rng = createSeededRng(41);
    for (const holes of HOLES) {
      const { dish, cups } = createDishColliders(holes, new RotorFrame({ angle: 0.37, omega: -1.5 }));
      for (let probe = 0; probe < 150; probe++) {
        // 穴の列のまわりと受け皿の中を重点的に、皿全体から選ぶ
        const near = probe % 3 > 0;
        const r = near ? DISH.ringRadius + randomRange(rng, -0.012, 0.012) : randomRange(rng, 0.03, 0.146);
        const y = near ? randomRange(rng, -0.008, 0.008) : DISH.curve * (r - DISH.ringRadius) ** 2 + BALL_RADIUS;
        const theta = randomRange(rng, 0, TAU);
        const reference = contactsAt([dish, cups], r, y, theta);
        for (let hole = 1; hole < holes; hole++) {
          const other = contactsAt([dish, cups], r, y, theta + (hole * TAU) / holes);
          expect(other).toHaveLength(reference.length);
          other.forEach((value, i) => expect(Math.abs(value - reference[i])).toBeLessThan(1e-9));
        }
      }
    }
  });
});

describe("symmetry", () => {
  it("moves the winning hole by one when the dish starts one hole further round", () => {
    // 皿だけをちょうど 1 穴ぶん回す。皿は同じ形に重なるので球の動きは変わらず、番号だけが 1 つ戻る。
    // 丸め誤差は接触のたびに広がるが、皿の上の数秒では落ちる穴を変えるほどに育たない
    const rng = createSeededRng(42);
    for (const holes of HOLES) {
      for (let i = 0; i < 8; i++) {
        const input = drawDishInput(holes, 0.42, "quick", rng);
        const slots = Array.from({ length: holes }, (_, shift) => {
          const segment = simulateDish({ ...input, phase: input.phase + (shift * TAU) / holes });
          expect(segment).not.toBeNull();
          return segment?.slot ?? NaN;
        });
        slots.forEach((slot, shift) => expect(slot).toBe((slots[0] - shift + holes) % holes));
      }
    }
  }, 30_000);

  it("draws the starting angle first, so it cannot depend on the launch", () => {
    // 位相は乱数 1 個だけで決まり、盤面を抜けた速さや勢いを変えても変わらない
    for (const exitSpeed of [0, 0.4, 1.2]) {
      for (const pace of ["first", "final", "quick"] as const) {
        const rng = createSeededRng(43);
        expect(drawDishInput(7, exitSpeed, pace, rng).phase).toBe(createSeededRng(43)() * TAU);
      }
    }
  });
});

describe("sensitivity", () => {
  // 統計の検定が本当に偏りを見つけられることを、わざと偏らせた台で確かめる（回数と基準は本番の検定と同じ）
  it("fails for a dish where one option owns an extra hole", () => {
    const biased: PachinkoLayout = { optionCount: 4, stages: [5], leaves: [0, 1, 2, 3, 0], copies: 1 };
    const { wins } = playMany({ options: 4, runs: 300, power: "mixed", quick: true, seed: 61, layout: biased });
    expect(chiSquare(wins)).toBeGreaterThan(chiLimit(3));
  }, 30_000);

  it("fails when the dish always starts at the same angle", () => {
    // 皿の向きを固定すると、球が最初に差しかかる穴は入口との位置関係で決まってしまう
    const rng = createSeededRng(62);
    const first = { fixed: [0, 0, 0, 0, 0], random: [0, 0, 0, 0, 0] };
    for (let i = 0; i < 100; i++) {
      const input = drawDishInput(5, 0.42, "quick", rng);
      const fixed = simulateDish({ ...input, phase: 0 });
      const random = simulateDish(input);
      if (fixed) first.fixed[fixed.encounters[0].slot]++;
      if (random) first.random[random.encounters[0].slot]++;
    }
    expect(chiSquare(first.fixed)).toBeGreaterThan(chiLimit(4) * 2);
    expect(chiSquare(first.random)).toBeLessThan(chiLimit(4));
  }, 30_000);
});

describe("discarded balls", () => {
  it("throws a failed ball away as a whole and plays a fresh one", () => {
    // 発射の途中で乱数を NaN にして、必ず発散する球を混ぜる
    const layout = createLayout(5, createSeededRng(1));
    let draws = 0;
    const clean = createSeededRng(71);
    const run = simulatePachinko({
      layout,
      power: 0.5,
      quick: true,
      rng: () => (draws++ < 4 ? NaN : clean()),
    });
    expect(run.discarded).toBeGreaterThan(0);
    // 残った球は、失敗の影響を受けていない最初からの 1 球と完全に同じ
    const again = createSeededRng(71);
    const reference = simulatePachinko({ layout, power: 0.5, quick: true, rng: again });
    expect(run.balls).toHaveLength(reference.balls.length);
    expect(run.winner).toBe(reference.winner);
    expect(run.balls[0].dishes[0].captureTime).toBe(reference.balls[0].dishes[0].captureTime);
  });

  it("gives up instead of inventing a winner", () => {
    const layout = createLayout(3, createSeededRng(1));
    expect(() => simulatePachinko({ layout, power: 0.5, quick: true, rng: () => NaN })).toThrow();
  });

  it("keeps the solver honest about broken states", () => {
    const world = new BallWorld({ radius: BALL_RADIUS, colliders: [] }).setPosition(NaN, 0, 0);
    expect(world.finite).toBe(false);
  });
});
