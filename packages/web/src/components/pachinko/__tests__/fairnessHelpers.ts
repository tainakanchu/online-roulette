import { createSeededRng, randomRange } from "../../../physics/rng";
import type { Rng } from "../../../physics/types";
import { createLayout, type PachinkoLayout } from "../layout";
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

export interface Tally {
  wins: number[];
  balls: number;
  discarded: number;
}

/** 本番と同じ関数で runs 回遊び、選択肢ごとの当たりを数える */
export const playMany = ({
  options,
  runs,
  power,
  quick = false,
  seed,
  layout,
  onRun,
}: {
  options: number;
  runs: number;
  /** 打ち出しの強さ。mixed は毎回 0〜1 の一様乱数 */
  power: number | "mixed";
  quick?: boolean;
  seed: number;
  /** 省略すると、本番と同じく createLayout で毎回組み直す */
  layout?: PachinkoLayout;
  onRun?: (run: PachinkoRun, layout: PachinkoLayout) => void;
}): Tally => {
  const rng: Rng = createSeededRng(seed);
  const tally: Tally = { wins: Array.from({ length: options }, () => 0), balls: 0, discarded: 0 };
  for (let i = 0; i < runs; i++) {
    const current = layout ?? createLayout(options, rng);
    const run = simulatePachinko({
      layout: current,
      power: power === "mixed" ? randomRange(rng, 0, 1) : power,
      quick,
      rng,
    });
    tally.wins[run.winner]++;
    tally.balls += run.balls.length;
    tally.discarded += run.discarded;
    onRun?.(run, current);
  }
  return tally;
};
