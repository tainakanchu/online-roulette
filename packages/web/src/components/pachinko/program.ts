import { SAMPLE_STRIDE } from "../../physics/types";
import { createPlayback, type Playback, type SlowZone } from "../ball-game/director";
import type { DishSegment, HoleEncounter, PachinkoRun } from "./simulate";

// 計算済みの 1 ゲームを、どの順に見せ、いつ何を鳴らすか。three にも DOM にも依存しない。
//
// 球の動きは計算どおりの速さで見せる。途中だけ遅くすると、球の重さや重力が変わったように見えてしまう。
// スローは、本番とは別に決着を見直すリプレイでだけ使う。

/** 時短モードの早送り */
const QUICK_BOARD_RATE = 1.15;
const QUICK_DISH_RATE = 1.3;
const PIPE_SECONDS = 1.05;
const QUICK_PIPE_SECONDS = 0.6;
/** 縁からこれだけ沈んだのに出てきたら、惜しい場面として音を鳴らす */
export const NEAR_MISS_DEPTH = 0.0009;
/** スロー 1 回の長さの上限（見ている時間、秒） */
const MAX_SLOW_SECONDS = 3;
/** 穴に差しかかる、どれだけ前からスローに入るか */
const SLOW_LEAD = 0.16;
/** 残りがこの周回を切ったら、カメラを寄せて音を高める */
export const REACH_TURNS = 1.25;
const MIN_REACH_LEAD = 0.9;
/** 穴に落ちてから、名前を大きく出すまでの間 */
const REVEAL_DELAY = 0.75;

export interface Clip {
  kind: "board" | "pipe" | "dish";
  /** run.balls の番号 */
  ball: number;
  /** 何段目のクルーンか。pipe はこれから入る段、board では 0 */
  stage: number;
  /** 再生開始からの実時間（秒） */
  start: number;
  duration: number;
  /** pipe にはない */
  playback: Playback | null;
  rate: number;
}

export type Cue = { time: number } & (
  | { type: "launch"; ball: number }
  | { type: "stage"; stage: number; final: boolean }
  /** 縁に沈んだのに出てきた */
  | { type: "nearMiss"; stage: number; slot: number }
  | { type: "reach" }
  | { type: "capture"; ball: number; stage: number; slot: number; final: boolean }
  /** もう一球の穴だった */
  | { type: "again" }
  | { type: "win"; option: number }
);

export interface Program {
  clips: readonly Clip[];
  cues: readonly Cue[];
  duration: number;
}

const slowZone = ({ enter, exit }: HoleEncounter, scale: number): SlowZone => {
  const from = Math.max(0, enter - SLOW_LEAD);
  return {
    from,
    to: exit + 0.04,
    scale: Math.min(0.75, Math.max(scale, (exit - from) / MAX_SLOW_SECONDS)),
    ramp: 0.12,
  };
};

/** 落ちるまでに皿の上を回る残りが REACH_TURNS を切る時刻。間が取れないほど早く落ちたら null */
export const reachTime = ({ trajectory, captureTime }: DishSegment): number | null => {
  const { samples, sampleDt } = trajectory;
  const angleAt = (i: number) => {
    const o = i * SAMPLE_STRIDE;
    return Math.atan2(samples[o + 2], samples[o]) - samples[o + 7];
  };
  let index = Math.min(trajectory.sampleCount - 1, Math.round(captureTime / sampleDt));
  let turned = 0;
  let previous = angleAt(index);
  while (index > 0 && Math.abs(turned) < REACH_TURNS * Math.PI * 2) {
    index--;
    const angle = angleAt(index);
    const step = angle - previous;
    turned += step - Math.round(step / (Math.PI * 2)) * Math.PI * 2;
    previous = angle;
  }
  const time = Math.min(index * sampleDt, captureTime - MIN_REACH_LEAD);
  return time > 0.7 ? time : null;
};

export const buildProgram = (run: PachinkoRun, quick: boolean): Program => {
  const clips: Clip[] = [];
  const cues: Cue[] = [];
  let now = 0;
  const add = (clip: Omit<Clip, "start">) => {
    clips.push({ ...clip, start: now });
    now += clip.duration;
  };

  run.balls.forEach((ball, index) => {
    cues.push({ time: now, type: "launch", ball: index });
    const boardRate = quick ? QUICK_BOARD_RATE : 1;
    const board = createPlayback(ball.board.trajectory.duration);
    add({
      kind: "board",
      ball: index,
      stage: 0,
      duration: board.wallDuration / boardRate,
      playback: board,
      rate: boardRate,
    });

    ball.dishes.forEach((dish, stage) => {
      const final = stage === ball.dishes.length - 1;
      add({
        kind: "pipe",
        ball: index,
        stage,
        duration: quick ? QUICK_PIPE_SECONDS : PIPE_SECONDS,
        playback: null,
        rate: 1,
      });
      const start = now;
      cues.push({ time: start, type: "stage", stage, final });

      const rate = quick ? QUICK_DISH_RATE : 1;
      const playback = createPlayback(dish.trajectory.duration);
      const at = (simTime: number) => start + playback.wallTimeAt(simTime) / rate;

      for (const { slot, exit, depth, captured } of dish.encounters) {
        if (!captured && depth >= NEAR_MISS_DEPTH) cues.push({ time: at(exit), type: "nearMiss", stage, slot });
      }
      const reach = final ? reachTime(dish) : null;
      if (reach !== null) cues.push({ time: at(reach), type: "reach" });
      const captureAt = at(dish.captureTime);
      cues.push({ time: captureAt, type: "capture", ball: index, stage, slot: dish.slot, final });
      if (final) {
        const time = captureAt + (quick ? REVEAL_DELAY / 2 : REVEAL_DELAY);
        cues.push(ball.option === null ? { time, type: "again" } : { time, type: "win", option: ball.option });
      }
      // 次の段へ進むときは、受け皿で落ち着くのを待たずに底が抜ける
      const end = final ? playback.wallDuration / rate + (ball.option === null ? 0.7 : 0) : captureAt - start + 0.45;
      add({ kind: "dish", ball: index, stage, duration: end, playback, rate });
    });
  });
  // 安定な並べ替えなので、同時刻なら積んだ順のまま
  cues.sort((a, b) => a.time - b.time);
  return { clips, cues, duration: now };
};

/** 実時間 → 再生中の場面（終わりを過ぎたら最後の場面） */
export const clipAt = (program: Program, wall: number): Clip => {
  const { clips } = program;
  let index = clips.length - 1;
  while (index > 0 && clips[index].start > wall) index--;
  return clips[index];
};

/** 場面の中のシミュレーション時刻。pipe では 0〜1 の進み具合 */
export const clipTime = (clip: Clip, wall: number): number => {
  const local = Math.min(clip.duration, Math.max(0, wall - clip.start));
  return clip.playback ? clip.playback.simTimeAt(local * clip.rate) : local / clip.duration;
};

/** 決着の場面だけをもう一度見せるための再生計画 */
export const buildReplay = (dish: DishSegment): { from: number; playback: Playback; rate: number } => {
  const captured = dish.encounters[dish.encounters.length - 1];
  const playback = createPlayback(dish.trajectory.duration, [slowZone(captured, 0.14)]);
  return { from: Math.max(0, captured.enter - 2.4), playback, rate: 0.8 };
};
