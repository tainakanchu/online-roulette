import { describeBiased } from "./fairnessHelpers";

// スーパーボールでの公平さ。クルーンを 2 段通る人数
describeBiased([{ options: 27, runs: 135, seed: 103 }], "super");
