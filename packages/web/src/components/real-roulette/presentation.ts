// 計算済みのスピンから、いつ何を鳴らすかを決める。演出はすべて軌跡の中で実際に起きた出来事に付ける。
// 本番の球は計算どおりの速さで見せる（途中だけ遅くすると、物理がおかしく見える）。スローはリプレイだけ。
import type { GravityKind } from "../ball-game/tuning";
import type { SpinResult } from "./simulate";

export type SpinCueKind =
  /** 初めてポケットに入る直前 */
  | "reach"
  /** ポケットからこぼれて、別のポケットへ向かった */
  | "spill"
  /** 一度こぼれた球が、またポケットに入る直前 */
  | "hot"
  /** 確定した */
  | "capture";

export interface SpinCue {
  kind: SpinCueKind;
  time: number;
  /** 関係するポケット */
  slot: number;
}

export interface SpinPlan {
  cues: SpinCue[];
  /** リプレイを始める時刻 */
  replayFrom: number;
  /** リプレイでここまではスロー。後は、当選のポケットの中で跳ね続けているだけなので等速に戻す */
  slowUntil: number;
}

/** これより短い出入りは、目には跳ねただけに見えるので数えない（秒） */
const VISIBLE_STAY = 0.04;
/** 入る前に音を出し始める長さ（秒） */
const CUE_LEAD = 0.34;
/** リプレイを、回転盤に触れる何秒前から始めるかと、長くても確定の何秒前からにするか。重力が軽いほどゆっくり落ちる */
const REPLAY_WINDOW: Record<GravityKind, { lead: number; longest: number }> = {
  mars: { lead: 1.1, longest: 5 },
  earth: { lead: 0.7, longest: 4 },
  jupiter: { lead: 0.45, longest: 4 },
};

/** 当選のポケットに入る前を、少なくともこれだけは見せる（秒） */
const ENTRY_LEAD = 0.5;
/** 当選のポケットに入ってから、スローを続ける長さ（秒） */
const ENTRY_SLOW = 1.5;

interface Stay {
  slot: number;
  from: number;
  to: number;
}

/**
 * 球がポケットにいた区間。仕切りより高く跳ねても同じポケットに戻ったなら、こぼれてはいないので 1 つにまとめる。
 * 最後の区間が当選。
 */
const collectStays = ({ trajectory, captureTime, slot }: Omit<SpinResult, "attempts">): Stay[] => {
  const stays: Stay[] = [];
  let enteredAt = captureTime;
  for (const event of trajectory.events) {
    if (event.type === "impact") continue;
    if (event.type === "enter") {
      enteredAt = event.time;
      continue;
    }
    if (event.type === "leave" && event.time - enteredAt < VISIBLE_STAY) continue;
    const last = stays[stays.length - 1];
    if (last?.slot === event.slot) {
      last.to = event.time;
    } else {
      stays.push({ slot: event.slot, from: enteredAt, to: event.time });
    }
  }
  return stays.length > 0 ? stays : [{ slot, from: captureTime, to: captureTime }];
};

export const planSpin = (spin: Omit<SpinResult, "attempts">): SpinPlan => {
  const { captureTime, dropTime, rotorTime, gravity } = spin;
  const { lead, longest } = REPLAY_WINDOW[gravity];
  const cues: SpinCue[] = [];
  const stays = collectStays(spin);
  stays.forEach(({ slot, from, to }, i) => {
    const time = Math.max(i === 0 ? dropTime : stays[i - 1].to, from - CUE_LEAD);
    if (i < 2) cues.push({ kind: i === 0 ? "reach" : "hot", time, slot });
    cues.push({ kind: i === stays.length - 1 ? "capture" : "spill", time: to, slot });
  });

  const entry = stays[stays.length - 1].from;
  return {
    cues,
    replayFrom: Math.max(0, Math.min(entry - ENTRY_LEAD, Math.max(rotorTime - lead, captureTime - longest))),
    slowUntil: entry + ENTRY_SLOW,
  };
};
