import { describeBiased } from "./fairnessHelpers";

// 重い球での公平さ。クルーンを 2 段通る人数
describeBiased([{ options: 27, runs: 135, seed: 113 }], "heavy");
