// 計算済みのスピンから、いつ何を鳴らすかを決める。演出はすべて軌跡の中で実際に起きた出来事に付ける。
// 本番の球は計算どおりの速さで見せる（途中だけ遅くすると、物理がおかしく見える）。スローはリプレイだけ。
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
}

/** これより短い出入りは、目には跳ねただけに見えるので数えない（秒） */
const VISIBLE_STAY = 0.04;
/** 入る前に音を出し始める長さ（秒） */
const CUE_LEAD = 0.34;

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
  const { captureTime, dropTime, rotorTime } = spin;
  const cues: SpinCue[] = [];
  const stays = collectStays(spin);
  stays.forEach(({ slot, from, to }, i) => {
    const time = Math.max(i === 0 ? dropTime : stays[i - 1].to, from - CUE_LEAD);
    if (i < 2) cues.push({ kind: i === 0 ? "reach" : "hot", time, slot });
    cues.push({ kind: i === stays.length - 1 ? "capture" : "spill", time: to, slot });
  });

  return {
    cues,
    replayFrom: Math.max(0, rotorTime - 0.7, captureTime - 4),
  };
};
