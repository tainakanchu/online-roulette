import type { Rng } from "../../physics/types";

// 穴と選択肢の対応。どの選択肢も必ず同じ数の「葉」（最後に落ちる穴の組み合わせ）を持つ。

export const MAX_PACHINKO_OPTIONS = 64;
const MIN_HOLES = 4;
const MAX_HOLES = 8;

/** leaves に入る、選択肢ではない印。もう一球（最初から打ち直し） */
export const REPLAY = -1;

export interface PachinkoLayout {
  optionCount: number;
  /** 各段のクルーンの穴の数。1 段か 2 段 */
  stages: readonly number[];
  /** 葉ごとの選択肢の番号か REPLAY。2 段なら leaf = 1 段目の穴 × stages[1] + 2 段目の穴 */
  leaves: readonly number[];
  /** 選択肢 1 つあたりの葉の数 */
  copies: number;
}

/** 穴の数だけを決める（割り当ては createLayout） */
export const chooseStages = (optionCount: number): readonly number[] => {
  if (optionCount <= MAX_HOLES) {
    // 1 個だと 8 穴すべてが同じ名前でうるさいので、少し減らす
    if (optionCount === 1) return [6];
    return [Math.floor(MAX_HOLES / optionCount) * optionCount];
  }
  let best: readonly [number, number] = [MAX_HOLES, MAX_HOLES];
  let bestCost = Infinity;
  for (let first = MIN_HOLES; first <= MAX_HOLES; first++) {
    for (let second = MIN_HOLES; second <= MAX_HOLES; second++) {
      const total = first * second;
      if (total < optionCount) continue;
      // もう一球の割合 → 葉の少なさ → 2 つの段の穴の数の近さ → 最後の段に名前が多いほう、の順に選ぶ
      const cost =
        ((total % optionCount) / total) * 1e6 + total * 10 + Math.abs(first - second) + (first > second ? 0.5 : 0);
      if (cost < bestCost) [best, bestCost] = [[first, second], cost];
    }
  }
  return best;
};

export const createLayout = (optionCount: number, rng: Rng): PachinkoLayout => {
  if (!Number.isInteger(optionCount) || optionCount < 1 || optionCount > MAX_PACHINKO_OPTIONS) {
    throw new RangeError(`option count must be 1-${MAX_PACHINKO_OPTIONS}`);
  }
  const stages = chooseStages(optionCount);
  const total = stages.reduce((product, holes) => product * holes, 1);
  const copies = Math.floor(total / optionCount);
  const leaves = Array.from({ length: total }, (_, i) => (i < copies * optionCount ? i % optionCount : REPLAY));
  // 1 段のときは同じ名前が等間隔に並ぶよう、順番のまま置く。
  // 2 段のときは、組ごとの顔ぶれが毎回変わるように混ぜる（どう混ぜても葉の数は変わらない）
  if (stages.length > 1) {
    for (let i = total - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [leaves[i], leaves[j]] = [leaves[j], leaves[i]];
    }
  }
  return { optionCount, stages, leaves, copies };
};

/** 1 段目の穴 group に入ったあと、2 段目の穴に並ぶ選択肢（REPLAY を含む） */
export const groupLeaves = (layout: PachinkoLayout, group: number): readonly number[] => {
  const holes = layout.stages[1] ?? 1;
  return layout.leaves.slice(group * holes, (group + 1) * holes);
};
