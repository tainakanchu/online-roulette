import { describeBiased } from "./fairnessHelpers";

// スーパーボールでの公平さ。クルーンが 1 段の人数
describeBiased(
  [
    { options: 6, runs: 80, seed: 101 },
    { options: 20, runs: 100, seed: 102 },
  ],
  "super"
);
