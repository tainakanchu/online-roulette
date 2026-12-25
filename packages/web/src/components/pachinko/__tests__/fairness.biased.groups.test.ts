import { describeBiased } from "./fairnessHelpers";

// 口ごとに組が分かれる人数
describeBiased([
  { options: 6, runs: 100, seed: 34 },
  { options: 8, runs: 120, seed: 35 },
]);
