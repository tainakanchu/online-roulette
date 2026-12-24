import type { Rng } from "./types";

/** 再現できる乱数（テスト・調整用）。本番の抽選では core の cryptoRandom を渡す */
export const createSeededRng = (seed: number): Rng => {
  let state = seed >>> 0;
  // mulberry32
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** [min, max) の一様乱数 */
export const randomRange = (rng: Rng, min: number, max: number): number => min + (max - min) * rng();

/** [0, 2π) の一様乱数。盤の初期位相はこれだけで決め、他の乱数から独立させる（公平性の根拠） */
export const randomAngle = (rng: Rng): number => rng() * Math.PI * 2;
