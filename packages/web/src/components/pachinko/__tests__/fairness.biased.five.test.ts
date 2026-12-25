import { describeBiased } from "./fairnessHelpers";

// 全員が残る最大の人数。穴の数だけで差が付いて席の偏りが小さいので、見つけられるだけの回数を遊ぶ
describeBiased([{ options: 5, runs: 280, seed: 33 }]);
