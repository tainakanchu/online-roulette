import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { Rng } from "../../../physics/types";
import type { BallKind } from "../../ball-game/tuning";
import { leanNails, NAIL_RADIUS, type NailLayout, NAILS, POCKETS } from "../geometry";
import { createTable } from "../layout";
import { type PachinkoRun, simulatePachinko } from "../simulate";

/** 一様なら 0 に近い。自由度は counts.length - 1 */
export const chiSquare = (counts: readonly number[]): number => {
  const expected = counts.reduce((sum, count) => sum + count, 0) / counts.length;
  return counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
};

/** 上側 0.1% 点（Wilson–Hilferty の近似）。公平でも 1000 回に 1 回はこれを超える */
export const chiLimit = (degrees: number): number => {
  const a = 2 / (9 * degrees);
  return degrees * (1 - a + 3.0902 * Math.sqrt(a)) ** 3;
};

/**
 * 左の口だけが甘い釘に、ほかの 2 つの口をふさぐ屋根形の釘を足し、いちばん弱く打つ。ほぼ必ず左の口に入る。
 * 本物の釘はここまで傾かない。公平さが釘に頼っていないことを、起こりうるより悪い条件で確かめる
 */
export const BIASED_NAILS: NailLayout = [
  ...leanNails(createSeededRng(1), [1, -1, -1]).filter((_, i) => !NAILS[i].aim || NAILS[i].aim.pocket === 0),
  ...POCKETS.slice(1).flatMap(({ x, y }) =>
    [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(k => ({
      x: x + k * 0.003,
      y: y + 0.0135 - Math.abs(k) * 0.003,
      radius: NAIL_RADIUS,
    }))
  ),
];
export const BIASED_POWER = 0;

export interface Tally {
  /** 選択肢ごとの当たりの数 */
  wins: number[];
  /** 席ごとの当たりの数。席順を引かなければ、これがそのまま選択肢の当たりになる */
  positions: number[];
  pockets: number[];
  discarded: number;
}

/** 本番と同じ関数で runs 回遊んで数える */
export const playMany = ({
  options,
  runs,
  nails,
  power,
  quick = true,
  ball = "steel",
  seed,
  onRun,
}: {
  options: number;
  runs: number;
  /** shuffled は毎回傾け直す */
  nails: NailLayout | "shuffled";
  /** 打ち出しの強さ。mixed は毎回 0〜1 の一様乱数 */
  power: number | "mixed";
  quick?: boolean;
  ball?: BallKind;
  seed: number;
  onRun?: (run: PachinkoRun) => void;
}): Tally => {
  const rng: Rng = createSeededRng(seed);
  const table = createTable(options);
  const zeros = (length: number) => Array.from({ length }, () => 0);
  const tally: Tally = { wins: zeros(options), positions: zeros(options), pockets: zeros(3), discarded: 0 };
  for (let i = 0; i < runs; i++) {
    const run = simulatePachinko({
      table,
      nails: nails === "shuffled" ? leanNails(rng) : nails,
      power: power === "mixed" ? rng() : power,
      quick,
      ball,
      rng,
    });
    tally.wins[run.winner]++;
    tally.positions[run.position]++;
    tally.pockets[run.volley.entry.pocket]++;
    tally.discarded += run.discarded;
    onRun?.(run);
  }
  return tally;
};

/**
 * ひどく偏った釘と強さに固定して通しで遊び、それでも当たる選択肢が一様かを見る（考え方は fairness.test.ts の冒頭を参照）。
 * 有意水準 0.1% のカイ二乗検定。乱数は固定なので、合否が実行のたびに変わることはない。
 *
 * 同じ試行を「席」で数えたものは、席順をいつも同じにした台の結果にあたる。
 * これが同じ検定で必ず落ちることが、検定に偏りを見つける力があることの証拠になる。
 */
export const describeBiased = (
  cases: readonly { options: number; runs: number; seed: number }[],
  ball: BallKind = "steel"
) =>
  describe(`statistics (fixed biased nails and power, ${ball} ball)`, () => {
    it.each(cases)(
      "is uniform for $options options although the seats are not",
      ({ options, runs, seed }) => {
        const { wins, positions, pockets, discarded } = playMany({
          options,
          runs,
          nails: BIASED_NAILS,
          power: BIASED_POWER,
          ball,
          seed,
          onRun: ({ table, volley, dishes }) =>
            expect(dishes.map(dish => dish.holes)).toEqual(table.pockets[volley.entry.pocket].stages),
        });
        expect(pockets[0] / runs).toBeGreaterThan(0.95);
        expect(chiSquare(wins)).toBeLessThan(chiLimit(options - 1));
        expect(chiSquare(positions)).toBeGreaterThan(chiLimit(options - 1));
        expect(discarded / runs).toBeLessThan(0.01);
      },
      60_000
    );
  });
