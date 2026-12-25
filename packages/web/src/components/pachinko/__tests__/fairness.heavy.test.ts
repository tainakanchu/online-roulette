import { describeBiased } from "./fairnessHelpers";

// 重い球での公平さ。クルーンが 1 段の人数
describeBiased(
  [
    { options: 6, runs: 100, seed: 111 },
    { options: 20, runs: 100, seed: 112 },
  ],
  "heavy"
);
