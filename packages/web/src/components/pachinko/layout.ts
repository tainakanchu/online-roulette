import type { Rng } from "../../physics/types";
import { POCKETS } from "./geometry";

// 入賞口・穴と選択肢の対応。2 段階に分けて決める。
//   1. 表（createTable）: どの口のどの穴が何番の「席」か。選択肢の数だけで決まり、毎回同じ
//   2. 席順（drawAssignment）: どの選択肢がどの席に座るか。打ち出すたびに一様乱数で引き直す
// 釘や強さで口がどれだけ偏っても、当たる席に座っている選択肢はどれも同じ確率なので、公平になる。

export const MAX_PACHINKO_OPTIONS = 64;
const MAX_HOLES = 8;

export interface PocketTable {
  /** この口に入ると残る席 */
  positions: readonly number[];
  /** 全員が残る少人数のときに、穴を約 2 倍持つ席。偏りのない口と、席を口ごとに分けるときは空 */
  favoured: readonly number[];
  /** 各段のクルーンの穴の数。1 段か 2 段（段の数は 3 つの口で同じ） */
  stages: readonly number[];
  /** 葉（最後に落ちる穴の組み合わせ）ごとの席。2 段なら leaf = 1 段目の穴 × stages[1] + 2 段目の穴 */
  leaves: readonly number[];
}

export interface PachinkoTable {
  optionCount: number;
  /** POCKETS と同じ並び */
  pockets: readonly PocketTable[];
}

/** 席の番号 → 選択肢の番号 */
export type Assignment = readonly number[];

/**
 * 1〜5 択の表。口ごとに分けると一人だけの組ができてクルーンの意味がなくなるので、全員を残し、穴の数で差を付ける。
 * 同じ席の穴はなるべく離して並べる
 */
const SMALL_TABLES: readonly (readonly { favoured: readonly number[]; leaves: readonly number[] }[])[] = [
  POCKETS.map(() => ({ favoured: [], leaves: [0, 0, 0, 0, 0, 0] })),
  [
    { favoured: [0], leaves: [0, 0, 1, 0, 0, 1] },
    { favoured: [], leaves: [0, 1, 0, 1, 0, 1] },
    { favoured: [1], leaves: [1, 1, 0, 1, 1, 0] },
  ],
  [
    { favoured: [0], leaves: [0, 1, 0, 2, 0, 1, 0, 2] },
    { favoured: [1], leaves: [1, 2, 1, 0, 1, 2, 1, 0] },
    { favoured: [2], leaves: [2, 0, 2, 1, 2, 0, 2, 1] },
  ],
  [
    { favoured: [0, 1], leaves: [0, 1, 2, 0, 1, 3] },
    { favoured: [1, 2], leaves: [1, 2, 3, 1, 2, 0] },
    { favoured: [2, 3], leaves: [2, 3, 0, 2, 3, 1] },
  ],
  [
    { favoured: [0, 1], leaves: [0, 1, 2, 0, 3, 1, 4] },
    { favoured: [2, 3], leaves: [2, 3, 4, 2, 0, 3, 1] },
    { favoured: [4, 0], leaves: [4, 0, 1, 4, 2, 0, 3] },
  ],
];

/** 穴を順に配ったとき、いちばん多い席といちばん少ない席の差の割合 */
const unevenness = (total: number, size: number) => (total % size === 0 ? 0 : 1 / Math.floor(total / size));

/** 2 段のクルーンの穴の数。組の大きさは口によって 1 違うことがあるので、どの組にも穴を均等に近く配れる組み合わせを選ぶ */
const chooseTwoStages = (sizes: readonly number[]): readonly number[] => {
  let best: readonly [number, number] = [MAX_HOLES, MAX_HOLES];
  let bestCost = Infinity;
  for (let first = 4; first <= MAX_HOLES; first++) {
    for (let second = 4; second <= MAX_HOLES; second++) {
      const total = first * second;
      if (total < Math.max(...sizes)) continue;
      const uneven = sizes.reduce((sum, size) => sum + unevenness(total, size), 0);
      // 偏りの少なさ → 穴の少なさ → 2 つの段の穴の数の近さ → 最後の段に名前が多いほう、の順に選ぶ
      const cost = uneven * 1e6 + total * 10 + Math.abs(first - second) + (first > second ? 0.5 : 0);
      if (cost < bestCost) [best, bestCost] = [[first, second], cost];
    }
  }
  return best;
};

/** 組の人数の倍数で、5〜8 穴 */
const chooseOneStage = (size: number, sizes: readonly number[]) => {
  const fits = (holes: number) => sizes.every(other => holes % other === 0);
  // どの口でも同じ穴の数にできるなら、そうする（皿を取り替えずに済む）
  for (let holes = MAX_HOLES; holes >= 5; holes--) if (fits(holes)) return holes;
  return Math.floor(MAX_HOLES / size) * size;
};

/** 口と穴の表。選択肢の数だけで決まる */
export const createTable = (optionCount: number): PachinkoTable => {
  if (!Number.isInteger(optionCount) || optionCount < 1 || optionCount > MAX_PACHINKO_OPTIONS) {
    throw new RangeError(`option count must be 1-${MAX_PACHINKO_OPTIONS}`);
  }
  const small = SMALL_TABLES[optionCount - 1];
  if (small) {
    const positions = Array.from({ length: optionCount }, (_, i) => i);
    return {
      optionCount,
      pockets: small.map(({ favoured, leaves }) => ({ positions, favoured, leaves, stages: [leaves.length] })),
    };
  }
  const base = Math.floor(optionCount / POCKETS.length);
  const rest = optionCount % POCKETS.length;
  // 余り 1 は中央へ、余り 2 は左右へ
  const sizes = [rest === 2 ? 1 : 0, rest === 1 ? 1 : 0, rest === 2 ? 1 : 0].map(extra => base + extra);
  const twoStages = Math.max(...sizes) > MAX_HOLES ? chooseTwoStages(sizes) : null;
  let next = 0;
  return {
    optionCount,
    pockets: sizes.map(size => {
      const positions = Array.from({ length: size }, () => next++);
      const stages = twoStages ?? [chooseOneStage(size, sizes)];
      const total = stages.reduce((product, holes) => product * holes, 1);
      return {
        positions,
        favoured: [],
        stages,
        leaves: Array.from({ length: total }, (_, leaf) => positions[leaf % size]),
      };
    }),
  };
};

/** 席順を引く。どの並び（optionCount! 通り）も同じ確率。打ち出しが確定してから呼び、結果が出るまで画面以外にも残さない */
export const drawAssignment = (optionCount: number, rng: Rng): Assignment => {
  const options = Array.from({ length: optionCount }, (_, i) => i);
  for (let i = optionCount - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return options;
};

/** その口に入ったときの、葉ごとの選択肢 */
export const pocketLeaves = (table: PachinkoTable, assignment: Assignment, pocket: number): readonly number[] =>
  table.pockets[pocket].leaves.map(position => assignment[position]);

/** 1 段目の穴 group に落ちたあと、2 段目の穴に並ぶもの */
export const groupLeaves = <T>(leaves: readonly T[], stages: readonly number[], group: number): readonly T[] => {
  const holes = stages[1] ?? 1;
  return leaves.slice(group * holes, (group + 1) * holes);
};

export interface PocketSign {
  /** 札に出す選択肢。空なら、どの選択肢も同じ数の穴を持つ */
  options: readonly number[];
  /** true: 全員が残り、この選択肢だけ穴が約 2 倍 / false: この選択肢だけが残る */
  boosted: boolean;
}

/** 口の上の札。打ち出す前に見せてはいけない */
export const pocketSigns = (table: PachinkoTable, assignment: Assignment): readonly PocketSign[] =>
  table.pockets.map(({ positions, favoured }) => {
    const boosted = table.optionCount <= SMALL_TABLES.length;
    return { options: (boosted ? favoured : positions).map(position => assignment[position]), boosted };
  });
