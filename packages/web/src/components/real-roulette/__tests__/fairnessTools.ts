// 公平性のテストで共有する道具。本番の simulate.ts をそのまま動かす。
import { createSeededRng } from "../../../physics/rng";
import { createWheelGeometry } from "../geometry";
import { simulateSpin, type SpinPhysics } from "../simulate";

/** 既定の設定 */
export const STANDARD: SpinPhysics = { ball: "steel", gravity: "earth" };

export const chiSquare = (winners: readonly number[], categories: number) => {
  const expected = winners.length / categories;
  const counts = Array.from({ length: categories }, () => 0);
  for (const winner of winners) {
    counts[winner] += 1;
  }
  return counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
};

/** カイ二乗分布の上側 0.1% 点（Wilson–Hilferty の近似） */
export const criticalValue = (degrees: number) => {
  const v = 2 / (9 * degrees);
  return degrees * (1 - v + 3.0902 * Math.sqrt(v)) ** 3;
};

export type Launch = "min" | "max" | "mixed";

export const runSlots = (
  pockets: number,
  count: number,
  quickMode: boolean,
  launch: Launch,
  seed: number,
  physics = STANDARD
) => {
  const geometry = createWheelGeometry(pockets);
  const rng = createSeededRng(seed);
  const powerRng = createSeededRng(seed ^ 0x5bd1e995);
  let attempts = 0;
  const slots = Array.from({ length: count }, () => {
    const power = launch === "min" ? 0 : launch === "max" ? 1 : powerRng();
    const result = simulateSpin({ geometry, power, quickMode, rng, ...physics });
    attempts += result.attempts;
    return result.slot;
  });
  return { slots, discarded: attempts - count };
};

export const optionNames = (count: number) => Array.from({ length: count }, (_, i) => `option ${i}`);
