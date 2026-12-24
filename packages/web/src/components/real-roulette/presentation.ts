// 計算済みのスピンから、いつ何を見せるかを決める。演出はすべて軌跡の中で実際に起きた出来事に付ける。
import type { SlowZone } from "../ball-game/director";
import type { SpinResult } from "./simulate";

export type SpinCueKind =
  /** もうすぐ溝を離れるほど遅くなった */
  | "stall"
  /** 溝を離れて落ち始めた */
  | "drop"
  /** 初めてポケットに入る直前 */
  | "reach"
  /** 浮いたが、同じポケットに戻った */
  | "hop"
  /** ポケットからこぼれて、別のポケットへ向かった */
  | "spill"
  /** 一度こぼれた球が、またポケットに入る直前 */
  | "hot"
  /** 確定した */
  | "capture";

export interface SpinCue {
  kind: SpinCueKind;
  time: number;
  /** 関係するポケット（stall と drop では -1） */
  slot: number;
}

export interface SpinPlan {
  cues: SpinCue[];
  slowZones: SlowZone[];
  /** リプレイを始める時刻 */
  replayFrom: number;
}

/** これより短い出入りは、目には跳ねただけに見えるので数えない（秒） */
const VISIBLE_STAY = 0.04;
/** 入りかけの前後もスローにする長さ（秒） */
const SLOW_LEAD = 0.14;
const SLOW_TAIL = 0.12;
const SLOW_RAMP = 0.2;
/** 入ってからゆっくり転がるだけの間までスローにすると間延びする */
const SLOW_MAX_STAY = 0.55;
const SLOW_SCALE = { normal: 0.24, quick: 0.5 } as const;
/** 失速を告げてから落ちるまで（秒） */
const STALL_LEAD = 1.5;
/** 周回がこれより短いときは、失速を告げる間がない */
const MIN_ORBIT_BEFORE_STALL = 1.5;

interface Stay {
  slot: number;
  from: number;
  to: number;
  /** 同じポケットの上で浮いた時刻 */
  hops: number[];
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
      last.hops.push(last.to);
      last.to = event.time;
    } else {
      stays.push({ slot: event.slot, from: enteredAt, to: event.time, hops: [] });
    }
  }
  return stays.length > 0 ? stays : [{ slot, from: captureTime, to: captureTime, hops: [] }];
};

export const planSpin = (spin: Omit<SpinResult, "attempts">, quickMode: boolean): SpinPlan => {
  const { captureTime, dropTime, rotorTime } = spin;
  const cues: SpinCue[] = [];
  if (dropTime - STALL_LEAD >= MIN_ORBIT_BEFORE_STALL) {
    cues.push({ kind: "stall", time: dropTime - STALL_LEAD, slot: -1 });
  }
  cues.push({ kind: "drop", time: dropTime, slot: -1 });
  const stays = collectStays(spin);
  stays.forEach(({ slot, from, to, hops }, i) => {
    // 煽るのは入る前。スローに入ると同時に出し、読み終わるころに球が入る
    const time = Math.max(i === 0 ? dropTime : stays[i - 1].to, from - SLOW_LEAD - SLOW_RAMP);
    if (i < 2) cues.push({ kind: i === 0 ? "reach" : "hot", time, slot });
    if (hops.length > 0) cues.push({ kind: "hop", time: hops[0], slot });
    cues.push({ kind: i === stays.length - 1 ? "capture" : "spill", time: to, slot });
  });

  // こぼれる回も止まる回も同じ遅さにする。変えると、スローの具合で結果が先にわかってしまう
  const scale = quickMode ? SLOW_SCALE.quick : SLOW_SCALE.normal;
  const slowZones = stays.map(({ from, to }) => ({
    from: from - SLOW_LEAD,
    to: Math.min(to, from + SLOW_MAX_STAY) + SLOW_TAIL,
    scale,
    ramp: SLOW_RAMP,
  }));
  return {
    cues,
    slowZones,
    replayFrom: Math.max(0, rotorTime - 0.7, captureTime - 4),
  };
};
