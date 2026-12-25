import { SAMPLE_STRIDE } from "../../physics/types";
import { createPlayback, type Playback, type SlowZone } from "../ball-game/director";
import { DISH } from "./geometry";
import type { DishSegment, HoleEncounter, PachinkoRun } from "./simulate";

// 計算済みの 1 ゲームを、どの順に見せ、いつ何を鳴らすか。three にも DOM にも依存しない。
//
// 球の動きは計算どおりの速さで見せる。途中だけ遅くすると、球の重さや重力が変わったように見えてしまう。
// スローは、本番とは別に決着を見直すリプレイでだけ使う。

/** 時短モードの早送り */
const QUICK_BOARD_RATE = 1.15;
const QUICK_DISH_RATE = 1.3;
/** 惜しい場面の音の、最短の間隔（秒）。縁で粘る間に何度も鳴らさない */
const NEAR_MISS_GAP = 1.1;
/** すり鉢をほぼ縁の深さまで下りたのに出てきたら、惜しい場面として音を鳴らす */
export const NEAR_MISS_DEPTH = DISH.funnelDepth * 0.9;
/** スロー 1 回の長さの上限（見ている時間、秒） */
const MAX_SLOW_SECONDS = 3;
/** 穴に差しかかる、どれだけ前からスローに入るか */
const SLOW_LEAD = 0.16;
/** 縁を長く回ってから落ちたときは、最後のこの長さだけをスローにする（シミュレーションの秒） */
const SLOW_SPAN = 0.9;
/** 残りがこの周回を切ったら、カメラを寄せて音を高める */
export const REACH_TURNS = 1.25;
const MIN_REACH_LEAD = 0.9;
/** 穴に落ちてから、名前を大きく出すまでの静かな間 */
const REVEAL_DELAY = 1.5;
const QUICK_REVEAL_DELAY = 0.9;
/** 名前を出してから、皿を止めにかかるまで */
const WIN_TAIL = 0.35;
/** 打ち出してから、入賞口の札を開くまで。強さはもう決まっていて、球が口に届くのはこれよりずっと後 */
const SIGN_DELAY = 0.15;

export interface Clip {
  kind: "board" | "chute" | "dish";
  /** 何段目のクルーンか。chute はこれから入る段、board では 0 */
  stage: number;
  /** 再生開始からの実時間（秒） */
  start: number;
  duration: number;
  playback: Playback;
  rate: number;
}

export type Cue = { time: number } &
  /** 入賞口の札を開く */
  (
    | { type: "signs" }
    | { type: "fire"; ball: number }
    /** 入賞しなかった球が、アウト口へ消えた */
    | { type: "out"; ball: number }
    /** 最初の 1 個が入賞した。ここで打ち止め、全部の口のふたが閉じ始める */
    | { type: "enter"; ball: number; pocket: number }
    | { type: "stage"; stage: number; final: boolean }
    /** 縁に沈んだのに出てきた */
    | { type: "nearMiss"; stage: number; slot: number }
    | { type: "reach" }
    | { type: "capture"; stage: number; slot: number; final: boolean }
    | { type: "win"; option: number }
  );

export interface Program {
  /** 入賞した球を追う場面。board は入賞の瞬間に終わる */
  clips: readonly Clip[];
  cues: readonly Cue[];
  duration: number;
  /** 盤面の時計の進む速さ。盤面は board の場面が終わっても、残りの球が落ちきるまで動き続ける */
  boardRate: number;
}

const slowZone = ({ enter, exit }: HoleEncounter, scale: number): SlowZone => {
  const from = Math.max(0, enter - SLOW_LEAD, exit - SLOW_SPAN);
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

export const buildProgram = ({ volley, chutes, dishes, winner }: PachinkoRun, quick: boolean): Program => {
  const clips: Clip[] = [];
  const cues: Cue[] = [];
  let now = 0;
  const add = (clip: Omit<Clip, "start">) => {
    clips.push({ ...clip, start: now });
    now += clip.duration;
  };

  const boardRate = quick ? QUICK_BOARD_RATE : 1;
  const { entry, balls } = volley;
  cues.push({ time: SIGN_DELAY / boardRate, type: "signs" });
  balls.forEach(({ fireTime, exitTime, entered }, ball) => {
    cues.push({ time: fireTime / boardRate, type: "fire", ball });
    if (!entered) cues.push({ time: exitTime / boardRate, type: "out", ball });
  });
  cues.push({ time: entry.time / boardRate, type: "enter", ball: entry.ball, pocket: entry.pocket });
  add({
    kind: "board",
    stage: 0,
    duration: entry.time / boardRate,
    playback: createPlayback(entry.time),
    rate: boardRate,
  });

  dishes.forEach((dish, stage) => {
    const final = stage === dishes.length - 1;
    const rate = quick ? QUICK_DISH_RATE : 1;
    const { duration } = chutes[stage].trajectory;
    add({ kind: "chute", stage, duration: duration / rate, playback: createPlayback(duration), rate });
    const start = now;
    cues.push({ time: start, type: "stage", stage, final });

    const playback = createPlayback(dish.trajectory.duration);
    const at = (simTime: number) => start + playback.wallTimeAt(simTime) / rate;

    let lastMiss = -Infinity;
    for (const { slot, exit, depth, captured } of dish.encounters) {
      if (captured || depth < NEAR_MISS_DEPTH || at(exit) - lastMiss < NEAR_MISS_GAP) continue;
      lastMiss = at(exit);
      cues.push({ time: lastMiss, type: "nearMiss", stage, slot });
    }
    const reach = final ? reachTime(dish) : null;
    if (reach !== null) cues.push({ time: at(reach), type: "reach" });
    const captureAt = at(dish.captureTime);
    cues.push({ time: captureAt, type: "capture", stage, slot: dish.slot, final });
    const winAt = captureAt + (quick ? QUICK_REVEAL_DELAY : REVEAL_DELAY);
    if (final) cues.push({ time: winAt, type: "win", option: winner });
    // 次の段へ進むときは、受け皿に当たる前に底が抜けて、そのまま落ちていく
    const end = final ? winAt + WIN_TAIL : captureAt;
    add({ kind: "dish", stage, duration: end - start, playback, rate });
  });
  // 安定な並べ替えなので、同時刻なら積んだ順のまま
  cues.sort((a, b) => a.time - b.time);
  return { clips, cues, duration: now, boardRate };
};

/** 実時間 → 盤面の時計（BoardVolley の時刻）。最後の球が消えたら止まる */
export const boardTimeAt = ({ boardRate }: Program, { volley }: PachinkoRun, wall: number): number =>
  Math.min(volley.duration, Math.max(0, wall * boardRate));

/** 実時間 → 再生中の場面（終わりを過ぎたら最後の場面） */
export const clipAt = (program: Program, wall: number): Clip => {
  const { clips } = program;
  let index = clips.length - 1;
  while (index > 0 && clips[index].start > wall) index--;
  return clips[index];
};

/** 場面の中のシミュレーション時刻 */
export const clipTime = ({ start, duration, playback, rate }: Clip, wall: number): number =>
  playback.simTimeAt(Math.min(duration, Math.max(0, wall - start)) * rate);

/** 決着の場面だけをもう一度見せるための再生計画 */
export const buildReplay = (dish: DishSegment): { from: number; playback: Playback; rate: number } => {
  const captured = dish.encounters[dish.encounters.length - 1];
  const playback = createPlayback(dish.trajectory.duration, [slowZone(captured, 0.14)]);
  return { from: Math.max(0, captured.enter - 2.4, captured.exit - 3.6), playback, rate: 0.8 };
};
