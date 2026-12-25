import { describeBiased } from "./fairnessHelpers";

// 3 人とも残り、穴の数だけで差が付く。席の偏りが小さいので、見つけられるだけの回数を遊ぶ
describeBiased([{ options: 3, runs: 220, seed: 32 }]);
