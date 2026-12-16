import { cryptoRandom } from "./roulette";

export const drawBattleSequence = (
  optionCount: number,
  drawCount: number,
  random: () => number = cryptoRandom
): number[] => {
  if (optionCount <= 0 || drawCount <= 0) return [];
  const sequence: number[] = new Array(drawCount);
  for (let i = 0; i < drawCount; i += 1) {
    sequence[i] = Math.floor(random() * optionCount);
  }
  return sequence;
};

export const tallyBattle = (
  optionCount: number,
  draws: number[]
): number[] => {
  const counts = new Array<number>(optionCount).fill(0);
  for (const idx of draws) {
    if (idx >= 0 && idx < optionCount) {
      counts[idx] += 1;
    }
  }
  return counts;
};

/**
 * 単独トップの index を返す。最多得票が複数（同数）なら null（サドンデスが必要）。
 */
export const findUniqueTop = (counts: number[]): number | null => {
  let maxVal = -Infinity;
  let topIdx = -1;
  let tieCount = 0;
  for (let i = 0; i < counts.length; i += 1) {
    if (counts[i] > maxVal) {
      maxVal = counts[i];
      topIdx = i;
      tieCount = 1;
    } else if (counts[i] === maxVal) {
      tieCount += 1;
    }
  }
  return tieCount === 1 ? topIdx : null;
};
