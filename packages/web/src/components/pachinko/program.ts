import { SAMPLE_STRIDE } from "../../physics/types";
import { createPlayback, type Playback, type SlowZone } from "../ball-game/director";
import type { DishSegment, HoleEncounter, PachinkoRun } from "./simulate";

// 計算済みの 1 ゲームを、どの順に・どの速さで見せ、いつ何を煽るか。three にも DOM にも依存しない。
//
// 煽りはすべて軌跡にある事実から作る。「惜しい」は本当に縁へ沈んでから出てきた球、「激アツ」は本当に縁へ沈み始めた球、
// 「リーチ」は本当に残りの周回がわずかな球にだけ出す。落ちるときも逃げるときも同じ扱いにして、
// 演出の見た目の違いから結果が読めないようにする（ただし激アツの回数には上限があるので、上限まで外れた後の 1 回は必ず落ちる）。

/** 釘の盤面を見せる速さ。実機と同じ速さの球は小さな画面では目で追えない */
const BOARD_RATE = 0.62;
const QUICK_BOARD_RATE = 1.15;
const QUICK_DISH_RATE = 1.3;
const PIPE_SECONDS = 1.05;
const QUICK_PIPE_SECONDS = 0.6;
/** 縁からこれだけ沈んだら「惜しい」 */
export const NEAR_MISS_DEPTH = 0.0009;
/** 1 段でスローにする、落ちなかった場面の上限（多すぎると間延びする）。0 にすると、激アツ = 当たりとばれる */
const MAX_FALSE_ALARMS = 2;
const QUICK_FALSE_ALARMS = 2;
/** 決着ではない 1 段目では控えめに。それでも 0 にはしない（スロー = 落ちる、とばれる） */
const FIRST_DISH_FALSE_ALARMS = 1;
const SLOW_SCALE = 0.2;
/** スロー 1 回の長さの上限（見ている時間、秒） */
const MAX_SLOW_SECONDS = 3;
/** 穴に差しかかる、どれだけ前からスローに入るか */
const SLOW_LEAD = 0.16;
/** 残りがこの周回を切ったらリーチ */
export const REACH_TURNS = 1.25;
const MIN_REACH_LEAD = 0.9;
/** リーチと「惜しい」を読めるよう、次の煽りまで空ける時間（見ている時間、秒） */
const REACH_HOLD = 0.8;
const NEAR_MISS_HOLD = 0.5;
/** 激アツと重なるリーチは前へずらす。これより早めるくらいなら出さない（残りの周回が増えて、うそになる） */
const MAX_REACH_SHIFT = 2.5;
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
  /** 縁に沈み始める直前。落ちるかどうかはまだ言わない */
  | { type: "hot"; slot: number }
  | { type: "hotEnd" }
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

/** スローで見せる場面。落ちた場面は必ず、落ちなかった場面は深く沈んだものから選ぶ */
export const suspenseMoments = (
  encounters: readonly HoleEncounter[],
  falseAlarmLimit = MAX_FALSE_ALARMS
): readonly HoleEncounter[] => {
  const falseAlarms = encounters
    .filter(e => !e.captured && e.depth >= NEAR_MISS_DEPTH)
    .sort((a, b) => b.depth - a.depth)
    .slice(0, falseAlarmLimit);
  return encounters.filter(e => e.captured || falseAlarms.includes(e));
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

/** リーチを、激アツや「惜しい」と重ならない時刻へ前倒しする。空きがなければ null。moments は時刻順 */
const placeReach = (reach: number, moments: readonly { from: number; to: number }[], earliest: number) => {
  let time = reach;
  for (const { from, to } of [...moments].reverse()) {
    if (time < to + NEAR_MISS_HOLD && time + REACH_HOLD > from) time = from - REACH_HOLD;
  }
  return time >= earliest && reach - time <= MAX_REACH_SHIFT ? time : null;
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
    const boardRate = quick ? QUICK_BOARD_RATE : BOARD_RATE;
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

      const falseAlarms = !final ? FIRST_DISH_FALSE_ALARMS : quick ? QUICK_FALSE_ALARMS : MAX_FALSE_ALARMS;
      const suspense = suspenseMoments(dish.encounters, falseAlarms);
      const scale = final ? (quick ? 0.4 : SLOW_SCALE) : 0.5;
      const rate = quick ? QUICK_DISH_RATE : 1;
      const playback = createPlayback(
        dish.trajectory.duration,
        suspense.map(moment => slowZone(moment, scale))
      );
      const at = (simTime: number) => start + playback.wallTimeAt(simTime) / rate;

      const shown: { from: number; to: number }[] = [];
      let missedAt = -Infinity;
      for (const { slot, enter, exit, depth, captured } of dish.encounters) {
        if (final && suspense.some(moment => moment.enter === enter)) {
          // 前の穴の「惜しい」を読む間は待つ。それでも、縁に差しかかる前には必ず出す
          const from = Math.min(at(enter), Math.max(at(Math.max(0, enter - SLOW_LEAD)), missedAt + NEAR_MISS_HOLD));
          shown.push({ from, to: at(exit) });
          cues.push({ time: from, type: "hot", slot });
          // 「惜しい」より先に終わらせる（同時刻なら積んだ順に出るので、逆だと消してしまう）
          cues.push({ time: at(exit), type: "hotEnd" });
        }
        if (!captured && depth >= NEAR_MISS_DEPTH) {
          missedAt = at(exit);
          shown.push({ from: missedAt, to: missedAt });
          cues.push({ time: missedAt, type: "nearMiss", stage, slot });
        }
      }
      const reachAt = final ? reachTime(dish) : null;
      const reach = reachAt === null ? null : placeReach(at(reachAt), shown, start + REACH_HOLD);
      if (reach !== null) cues.push({ time: reach, type: "reach" });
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
  // 安定な並べ替えなので、同時刻なら積んだ順（激アツの終わり → 落下）のまま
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
