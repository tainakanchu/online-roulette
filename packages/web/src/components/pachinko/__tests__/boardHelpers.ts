import { createSeededRng } from "../../../physics/rng";
import type { BallKind } from "../../ball-game/tuning";
import { simulateVolley } from "../board";
import type { NailLayout } from "../geometry";

/** 同じ釘と強さで runs 回打って、入った口ごとに数える */
export const pocketsAt = (nails: NailLayout, power: number, seed: number, runs = 60, ball: BallKind = "steel") => {
  const rng = createSeededRng(seed);
  const counts = [0, 0, 0];
  for (let i = 0; i < runs; i++) {
    const volley = simulateVolley({ nails, power, ball, rng });
    if (volley) counts[volley.entry.pocket]++;
  }
  return counts;
};

/** 2 つの分布がどれだけ違うか（カイ二乗。同じ台なら chiLimit(2) をまず超えない） */
export const difference = (a: readonly number[], b: readonly number[]) =>
  a.reduce((total, count, i) => total + (count + b[i] > 0 ? (count - b[i]) ** 2 / (count + b[i]) : 0), 0);
