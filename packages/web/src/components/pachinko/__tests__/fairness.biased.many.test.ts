import { describeBiased } from "./fairnessHelpers";

// 口ごとに組が分かれ、クルーンは 1 段の人数
describeBiased([
  { options: 12, runs: 120, seed: 41 },
  { options: 20, runs: 150, seed: 42 },
]);
