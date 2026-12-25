// 計算済みの軌跡をいつ・どの速さで見せるか。
// 先に軌跡が全部わかっているので、衝突の「前」からスローに入れる。three にも DOM にも依存しない。

/** スローにする区間。from〜to（シミュレーション時刻、秒）では scale 倍速になる */
export interface SlowZone {
  from: number;
  to: number;
  /** 再生速度（1 = 等速、0.25 = 4 倍スロー） */
  scale: number;
  /** 区間の前後で等速から scale まで移る長さ（シミュレーション時刻の秒） */
  ramp: number;
}

export interface Playback {
  /** 再生にかかる実時間（秒） */
  readonly wallDuration: number;
  /** 再生開始からの実時間 → シミュレーション時刻。範囲外は両端に丸める */
  simTimeAt(wall: number): number;
  /** シミュレーション時刻 → 再生開始からの実時間（simTimeAt の逆） */
  wallTimeAt(simTime: number): number;
  /** そのシミュレーション時刻での再生速度 */
  scaleAt(simTime: number): number;
}

/** 積分の刻み（シミュレーション時刻の秒）。60fps の 1 フレームより十分細かくする */
const STEP = 1 / 240;
/** これより遅い指定は止まって見えるうえ、実時間が発散するので丸める */
const MIN_SCALE = 0.02;

const smoothstep = (x: number) => x * x * (3 - 2 * x);
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

/** 区間の中での速さ。比で効く量なので対数で補間し、入りと抜けの加減速を同じ感触にする */
const zoneScale = (zone: SlowZone, simTime: number) => {
  const outside = Math.max(zone.from - simTime, simTime - zone.to, 0);
  if (outside === 0) return zone.scale;
  return outside < zone.ramp ? zone.scale ** smoothstep(1 - outside / zone.ramp) : 1;
};

export const createPlayback = (duration: number, slowZones: readonly SlowZone[] = []): Playback => {
  const total = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const zones = slowZones
    .filter(({ from, to, scale }) => from <= to && scale < 1)
    .map(zone => ({ ...zone, scale: Math.max(MIN_SCALE, zone.scale), ramp: Math.max(0, zone.ramp) }));
  const scaleAt = (simTime: number) => zones.reduce((slowest, zone) => Math.min(slowest, zoneScale(zone, simTime)), 1);

  // 刻みごとに「ここまでの実時間」を積み上げる。刻みの間は等速とみなすので、往復しても必ず単調・連続になる
  const steps = Math.max(1, Math.ceil(total / STEP));
  const dt = total / steps;
  const walls = new Float64Array(steps + 1);
  for (let i = 0; i < steps; i++) walls[i + 1] = walls[i] + dt / scaleAt((i + 0.5) * dt);
  const wallDuration = walls[steps];

  return {
    wallDuration,
    scaleAt,
    simTimeAt(wall) {
      if (!(wall > 0)) return 0;
      if (wall >= wallDuration) return total;
      let low = 0;
      let high = steps;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (walls[middle] <= wall) low = middle;
        else high = middle;
      }
      return (low + (wall - walls[low]) / (walls[high] - walls[low])) * dt;
    },
    wallTimeAt(simTime) {
      if (!(simTime > 0)) return 0;
      if (simTime >= total) return wallDuration;
      const position = clamp(simTime / dt, 0, steps);
      const index = Math.min(steps - 1, Math.floor(position));
      return walls[index] + (walls[index + 1] - walls[index]) * (position - index);
    },
  };
};

export interface EventCursor<T extends { time: number }> {
  /** 前回から simTime までに通り過ぎた出来事を時刻順に返す（simTime ちょうどを含む）。同じ出来事は 1 度だけ */
  advance(simTime: number): T[];
  /** リプレイなどで巻き戻す。simTime より前の出来事は通り過ぎたものとして扱う */
  reset(simTime?: number): void;
}

export const createEventCursor = <T extends { time: number }>(events: readonly T[]): EventCursor<T> => {
  const sorted = [...events].sort((a, b) => a.time - b.time);
  let next = 0;
  return {
    advance(simTime) {
      const start = next;
      while (next < sorted.length && sorted[next].time <= simTime) next++;
      return sorted.slice(start, next);
    },
    reset(simTime = 0) {
      next = 0;
      while (next < sorted.length && sorted[next].time < simTime) next++;
    },
  };
};
