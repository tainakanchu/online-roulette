import { describe, expect, it } from "vitest";
import { BallWorld, type Collider, RotorFrame } from "../../../physics/ball";
import { createSeededRng, randomRange } from "../../../physics/rng";
import type { Rng } from "../../../physics/types";
import { BALL_RADIUS, bowlHeight, DISH, leanNails } from "../geometry";
import { createTable, drawAssignment } from "../layout";
import {
  createDishColliders,
  drawDishInput,
  type PachinkoPhysics,
  simulateDish,
  simulatePachinko,
  simulatePhysics,
} from "../simulate";
import { BIASED_NAILS, BIASED_POWER, chiLimit, chiSquare } from "./fairnessHelpers";

// どの選択肢も同じ確率で当たることの検証（席順・球の動きとの独立・捨て方・皿の対称性）。
// 通しで遊んだ結果の統計は、並列に走らせるため fairness.biased / fairness.shuffled に分けている。
//
// 公平さの柱は「席順」。口と穴が指すのは席で、どの選択肢がどの席に座るかはゲームごとに一様乱数で引く。
// 球の動きは席順を知らず、席順は球の動きを知らない。だから釘と強さでどの席がどれだけ当たりやすくても、
// そこに座っている選択肢はどれも同じ確率で、当たる確率はちょうど 1/N になる。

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

/** 席順に使う乱数（optionCount - 1 個）だけを差し替え、その後は同じ乱数を続ける */
const spliceRng = (assignmentSeed: number, optionCount: number, rest: Rng): Rng => {
  const first = createSeededRng(assignmentSeed);
  let draws = 0;
  return () => (draws++ < optionCount - 1 ? first() : rest());
};

/** 球の動きの全部を、比べられる形に取り出す */
const physicsOf = ({ volley, dishes, leaf, position, discarded }: PachinkoPhysics) => ({
  entry: volley.entry,
  windmills: volley.windmills,
  balls: volley.balls.map(({ trajectory, ...ball }) => ({
    ...ball,
    samples: trajectory.samples,
    events: trajectory.events,
  })),
  dishes: dishes.map(({ slot, captureTime, trajectory }) => ({ slot, captureTime, samples: trajectory.samples })),
  leaf,
  position,
  discarded,
});

describe("assignment", () => {
  it("reaches every order by exactly the same number of draws", () => {
    // 乱数を等間隔の格子に置き換えて全部の組を試すと、24 通りの並びがちょうど 1 回ずつ出る
    const seen = new Map<string, number>();
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 3; b++) {
        for (let c = 0; c < 2; c++) {
          const draws = [(a + 0.5) / 4, (b + 0.5) / 3, (c + 0.5) / 2];
          const key = drawAssignment(4, () => draws.shift() ?? NaN).join();
          seen.set(key, (seen.get(key) ?? 0) + 1);
        }
      }
    }
    expect(seen.size).toBe(24);
    expect(new Set(seen.values())).toEqual(new Set([1]));
  });

  it.each([2, 5, 12, 43])("seats any of %s options anywhere with equal chance", n => {
    const rng = createSeededRng(3 + n);
    const counts = Array.from({ length: n * n }, () => 0);
    for (let i = 0; i < 400 * n; i++) {
      const assignment = drawAssignment(n, rng);
      expect(new Set(assignment).size).toBe(n);
      assignment.forEach((option, position) => counts[position * n + option]++);
    }
    // 行と列の合計が決まっているので、自由度は (n - 1)²
    expect(chiSquare(counts)).toBeLessThan(chiLimit((n - 1) ** 2));
  });

  it("is drawn before and apart from nails, power and mode", () => {
    const table = createTable(7);
    const expected = drawAssignment(7, createSeededRng(5));
    for (const nails of [BIASED_NAILS, leanNails(createSeededRng(6))]) {
      for (const power of [0, 1]) {
        for (const quick of [true, false]) {
          const run = simulatePachinko({ table, nails, power, quick, ball: "steel", rng: createSeededRng(5) });
          expect(run.assignment).toEqual(expected);
          expect(run.winner).toBe(expected[run.position]);
        }
      }
    }
  });
});

describe("equivariance", () => {
  it.each([3, 6, 31])(
    "moves every ball identically whoever sits where, with %s options",
    n => {
      const table = createTable(n);
      const play = (assignmentSeed: number) =>
        simulatePachinko({
          table,
          nails: BIASED_NAILS,
          power: BIASED_POWER,
          quick: true,
          ball: "steel",
          rng: spliceRng(assignmentSeed, n, createSeededRng(91)),
        });
      // 選択肢を知らない計算だけを走らせても、まったく同じ球になる
      const reference = simulatePhysics({
        table,
        nails: BIASED_NAILS,
        power: BIASED_POWER,
        quick: true,
        ball: "steel",
        rng: createSeededRng(91),
      });
      const winners = new Set<number>();
      for (let seed = 0; seed < 8; seed++) {
        const run = play(seed);
        expect(physicsOf(run)).toEqual(physicsOf(reference));
        expect(run.winner).toBe(run.assignment[reference.position]);
        winners.add(run.winner);
      }
      expect(winners.size).toBeGreaterThan(1);
    },
    60_000
  );
});

describe("discarded games", () => {
  it("throws a failed game away as a whole, whoever sits where", () => {
    // 席順の直後の乱数を NaN にして、必ず発散する打ち出しを 2 回混ぜる（1 回で風車 2 つと 1 個目の速さの 3 個を使う）
    const n = 5;
    const table = createTable(n);
    const reference = simulatePhysics({
      table,
      nails: BIASED_NAILS,
      power: 0.5,
      quick: true,
      ball: "steel",
      rng: createSeededRng(71),
    });
    const discards = [0, 1, 2, 3].map(seed => {
      const clean = createSeededRng(71);
      let broken = 0;
      const rng = spliceRng(seed, n, () => (broken++ < 6 ? NaN : clean()));
      const run = simulatePachinko({ table, nails: BIASED_NAILS, power: 0.5, quick: true, ball: "steel", rng });
      // 残ったのは、失敗の影響を受けていない最初からの 1 回と完全に同じ
      expect(physicsOf(run)).toEqual({ ...physicsOf(reference), discarded: run.discarded });
      expect(run.assignment).toEqual(drawAssignment(n, createSeededRng(seed)));
      return run.discarded;
    });
    expect(discards).toEqual([2, 2, 2, 2]);
  }, 60_000);

  it("gives up instead of inventing a winner", () => {
    const input = { table: createTable(3), nails: BIASED_NAILS, power: 0.5, quick: true, ball: "steel" as const };
    expect(() => simulatePachinko({ ...input, rng: () => NaN })).toThrow();
  });

  it("keeps the solver honest about broken states", () => {
    const world = new BallWorld({ radius: BALL_RADIUS, colliders: [] }).setPosition(NaN, 0, 0);
    expect(world.finite).toBe(false);
  });
});

// 同じ口の中でどの穴も等しいことの検証。1/N の公平さには要らないが、「穴の数 = 当たりやすさ」という札の説明を支える。
// 皿を 1 穴ぶん回して始めると、軌跡はまったく同じで、落ちる穴の番号だけが 1 つずれる。
describe("dish", () => {
  it("has identical geometry around every hole", () => {
    const rng = createSeededRng(41);
    for (const holes of HOLES) {
      const { dish, cups } = createDishColliders(holes, new RotorFrame({ angle: 0.37, omega: -1.5 }), "steel");
      for (let probe = 0; probe < 150; probe++) {
        // すり鉢と受け皿の中を重点的に、皿全体から選ぶ
        const near = probe % 3 > 0;
        const span = DISH.funnelRadius;
        const r = near ? DISH.ringRadius + randomRange(rng, -span, span) : randomRange(rng, 0.03, 0.146);
        const y = near ? randomRange(rng, -0.008, 0.008) : bowlHeight(r) + BALL_RADIUS;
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

  it("moves the winning hole by one when the dish starts one hole further round", () => {
    // 皿だけをちょうど 1 穴ぶん回す。皿は同じ形に重なるので球の動きは変わらず、番号だけが 1 つ戻る。
    // 丸め誤差は接触のたびに広がるが、皿の上の数秒では落ちる穴を変えるほどに育たない
    const rng = createSeededRng(42);
    for (const holes of HOLES) {
      for (let i = 0; i < 8; i++) {
        const input = drawDishInput(holes, 0.5, "steel", rng);
        const slots = Array.from({ length: holes }, (_, shift) => {
          const segment = simulateDish({ ...input, phase: input.phase + (shift * TAU) / holes });
          expect(segment).not.toBeNull();
          return segment?.slot ?? NaN;
        });
        slots.forEach((slot, shift) => expect(slot).toBe((slots[0] - shift + holes) % holes));
      }
    }
  }, 60_000);

  it("draws the starting angle on its own, so it cannot depend on the launch", () => {
    // 位相は乱数 1 個だけで決まり、樋から来る速さを変えても変わらない
    for (const entrySpeed of [0, 0.4, 1.2]) {
      expect(drawDishInput(7, entrySpeed, "steel", createSeededRng(43)).phase).toBe(createSeededRng(43)() * TAU);
    }
  });

  it("fails when the dish always starts at the same angle", () => {
    // 皿の向きを固定すると、球が最初に差しかかる穴は入口との位置関係で決まってしまう
    const rng = createSeededRng(62);
    const first = { fixed: [0, 0, 0, 0, 0], random: [0, 0, 0, 0, 0] };
    for (let i = 0; i < 100; i++) {
      const input = drawDishInput(5, 0.5, "steel", rng);
      const fixed = simulateDish({ ...input, phase: 0 });
      const random = simulateDish(input);
      if (fixed) first.fixed[fixed.encounters[0].slot]++;
      if (random) first.random[random.encounters[0].slot]++;
    }
    expect(chiSquare(first.fixed)).toBeGreaterThan(chiLimit(4) * 2);
    expect(chiSquare(first.random)).toBeLessThan(chiLimit(4));
  }, 60_000);
});
