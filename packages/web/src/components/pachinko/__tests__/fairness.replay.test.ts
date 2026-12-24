import { describe, expect, it } from "vitest";
import { REPLAY } from "../layout";
import { chiLimit, chiSquare, playMany } from "./fairnessHelpers";

// 「もう一球」の葉がある配置の公平さ（考え方は fairness.test.ts の冒頭を参照）。有意水準 0.1%。
// もう一球では必ず釘の盤面から打ち直す。2 段目だけをやり直すと、もう一球と同じ組にいる選択肢が有利になる。
// 6 組にまとめた検定は、1 つの組だけが約 2 倍当たりやすい偏りを 90% の確率で見つける。

describe("statistics (two dishes with replay leaves)", () => {
  it("is uniform and always restarts from the nail board", () => {
    // 43 択は 6×8 = 48 葉のうち 5 葉がもう一球
    const firstHoles = Array.from({ length: 6 }, () => 0);
    const secondHoles = Array.from({ length: 8 }, () => 0);
    let replays = 0;
    let finished = 0;
    const { wins } = playMany({
      options: 43,
      runs: 400,
      power: "mixed",
      quick: true,
      seed: 82,
      onRun: (run, layout) => {
        run.balls.forEach((ball, i) => {
          // どの球も、釘の盤面と両方の段を通っている
          expect(ball.board.trajectory.sampleCount).toBeGreaterThan(100);
          expect(ball.dishes.map(dish => dish.holes)).toEqual(layout.stages);
          expect(ball.leaf).toBe(ball.dishes[0].slot * 8 + ball.dishes[1].slot);
          const last = i === run.balls.length - 1;
          expect(layout.leaves[ball.leaf] === REPLAY).toBe(!last);
          expect(ball.option).toBe(last ? run.winner : null);
          firstHoles[ball.dishes[0].slot]++;
          secondHoles[ball.dishes[1].slot]++;
          if (last) finished++;
          else replays++;
        });
      },
    });
    expect(chiSquare(firstHoles)).toBeLessThan(chiLimit(5));
    expect(chiSquare(secondHoles)).toBeLessThan(chiLimit(7));
    expect(finished).toBe(400);
    // 5/48 = 10.4%。400 回で ±4σ
    expect(replays / (replays + finished)).toBeGreaterThan(0.045);
    expect(replays / (replays + finished)).toBeLessThan(0.165);
    // 43 択では 1 つあたり約 9 回しか当たらないので、先頭から 7 択ずつ 6 組にまとめても検定する
    expect(chiSquare(wins)).toBeLessThan(chiLimit(42));
    const pooled = Array.from({ length: 6 }, (_, k) => wins.slice(k * 7, k * 7 + 7).reduce((a, b) => a + b, 0));
    expect(chiSquare(pooled)).toBeLessThan(chiLimit(5));
  }, 60_000);
});
