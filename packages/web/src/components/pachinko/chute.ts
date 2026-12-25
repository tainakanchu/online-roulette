import { randomRange } from "../../physics/rng";
import { type Rng, SAMPLE_STRIDE, type Trajectory } from "../../physics/types";
import { SAMPLE_DT } from "./board";
import { BALL_RADIUS, boardPoint, DISH_CENTERS, dishEntry, type Point3, POCKETS } from "./geometry";

// 入賞口から皿へ、1 段目の皿から 2 段目へ、球を運ぶ透明な樋（とい）。
//
// 球は入った瞬間の位置と速度のまま樋に乗り、重力で転がり、樋の終わりの速さで皿に乗る。
// かかる時間は道のりと速さから決まる。つなぎ目で待たせたり、球を消したりしない。

/** 皿に入る勢い。弱いほど周回が減って早く決まる（皿の形や摩擦は変えない） */
export type DishPace = "final" | "first" | "quick";
/**
 * 樋の終わりに敷いたゴムの抵抗（1/m）。速いほど強く効くので、どの口から来ても同じくらいの速さで皿に着く。
 * 向きも穴も選ばないので、公平さには関わらない
 */
const DRAG: Record<DishPace, number> = { final: 6.5, first: 9.5, quick: 15 };
/** ゴムを敷く長さ（m）と、その手前の抵抗 */
const RUBBER_LENGTH = 0.14;
const TUBE_DRAG = 3.5;
/** 球ごとの転がり方のばらつき */
const DRAG_JITTER = 0.15;
/** すべらずに転がる球の加速は、すべり落ちるときの 5/7 になる */
const ROLLING_GRAVITY = (9.81 * 5) / 7;
/** 道を折れ線にする刻み（m） */
const PATH_STEP = 0.001;

export interface BallState {
  position: Point3;
  velocity: Point3;
  /** 姿勢のクォータニオン */
  spin?: readonly [x: number, y: number, z: number, w: number];
}

/** 樋を転がる球。台の座標 */
export interface ChuteSegment {
  trajectory: Trajectory;
  endSpeed: number;
}

const add = (a: Point3, b: Point3, scale = 1): Point3 => [
  a[0] + b[0] * scale,
  a[1] + b[1] * scale,
  a[2] + b[2] * scale,
];
const length = ([x, y, z]: Point3) => Math.hypot(x, y, z);
const normalize = (v: Point3): Point3 => add([0, 0, 0], v, 1 / (length(v) || 1));

/** 皿の手前。1 段目と 2 段目で同じ形にし、回る名札の上を越えて縁の切り欠きから入る。皿の座標 */
const RUN_IN: readonly Point3[] = [
  [-0.068, 0.073, -0.205],
  [-0.025, 0.0485, -0.157],
];
const runIn = (stage: number): Point3[] => RUN_IN.map(point => add(point, DISH_CENTERS[stage]));

/** 口から出た球は、札をよけて左下へ集まる。盤面の座標 */
const TRUNK: readonly Point3[] = [
  [-0.039, -0.121, 0.023],
  [-0.064, -0.144, 0.023],
];
const COLLECTOR: Point3 = [-0.088, -0.167, 0.024];
const POCKET_ROUTES: readonly (readonly Point3[])[] = [
  [
    [-0.0755, -0.0775, 0.007],
    [-0.094, -0.0925, 0.021],
    [-0.116, -0.116, 0.023],
    [-0.112, -0.144, 0.023],
  ],
  [[-0.002, -0.0995, 0.0095], [-0.017, -0.1105, 0.022], ...TRUNK],
  [[0.073, -0.0775, 0.007], [0.056, -0.0915, 0.021], [0.032, -0.1005, 0.023], [0, -0.1072, 0.023], ...TRUNK],
];

/** 入賞口の下から皿の手前までの通り道。台の座標 */
export const pocketRoute = (pocket: number): Point3[] => [
  ...[...POCKET_ROUTES[pocket], COLLECTOR].map(boardPoint),
  ...runIn(0),
];

/** 1 段目の皿の底を抜けた球が、台の前面の窓を通って 2 段目へ向かう */
export const DROP_PORT: Point3 = add([-0.105, 0.088, -0.262], DISH_CENTERS[1]);
export const dropRoute = (from: Point3): Point3[] => {
  const below: Point3 = [from[0], from[1] - 0.022, from[2]];
  const half = add(add([0, 0, 0], below, 0.5), DROP_PORT, 0.5);
  return [below, half, DROP_PORT, ...runIn(1)];
};

/** 通り道を、なめらかな曲線にして細かく刻む。最初と最後の向きは指定できる */
export const smoothPath = (points: readonly Point3[], start: Point3 | null, end: Point3 | null): Point3[] => {
  const last = points.length - 1;
  const chord = (i: number) => length(add(points[i + 1], points[i], -1));
  // 前後の点との距離で重みを付けた傾き。間隔がまちまちでも輪を描かない
  const tangents = points.map((point, i): Point3 => {
    if (i === 0) return start ? normalize(start) : normalize(add(points[1], point, -1));
    if (i === last) return end ? normalize(end) : normalize(add(point, points[last - 1], -1));
    const before = chord(i - 1);
    const after = chord(i);
    const slopeBefore = add([0, 0, 0], add(point, points[i - 1], -1), 1 / before);
    const slopeAfter = add([0, 0, 0], add(points[i + 1], point, -1), 1 / after);
    return normalize(add(add([0, 0, 0], slopeBefore, after), slopeAfter, before));
  });
  const path: Point3[] = [points[0]];
  for (let i = 0; i < last; i++) {
    const size = chord(i);
    const steps = Math.max(2, Math.ceil(size / PATH_STEP));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const s = 1 - t;
      let point = add([0, 0, 0], points[i], s * s * (1 + 2 * t));
      point = add(point, tangents[i], size * t * s * s);
      point = add(point, points[i + 1], t * t * (3 - 2 * t));
      path.push(add(point, tangents[i + 1], -size * t * t * s));
    }
  }
  return path;
};

const roll = (path: readonly Point3[], from: BallState, drag: number): ChuteSegment => {
  // 折れ線の頂点ごとの時刻と速さ
  const times = [0];
  let left = path.slice(1).reduce((sum, point, i) => sum + length(add(point, path[i], -1)), 0);
  let speed = length(from.velocity);
  for (let i = 1; i < path.length; i++) {
    const step = length(add(path[i], path[i - 1], -1));
    const resistance = left < RUBBER_LENGTH ? drag : Math.min(drag, TUBE_DRAG);
    const gain = 2 * (ROLLING_GRAVITY * (path[i - 1][1] - path[i][1]) - step * resistance * speed * speed);
    left -= step;
    const next = Math.sqrt(Math.max(1e-6, speed * speed + gain));
    times.push(times[i - 1] + (2 * step) / (speed + next));
    speed = next;
  }
  const duration = times[times.length - 1];
  const steps = Math.max(1, Math.ceil(duration / SAMPLE_DT));
  const samples = new Float32Array((steps + 1) * SAMPLE_STRIDE);
  let [qx, qy, qz, qw] = from.spin ?? [0, 0, 0, 1];
  let previous = path[0];
  let index = 0;
  for (let k = 0; k <= steps; k++) {
    const time = (duration * k) / steps;
    while (index < path.length - 2 && times[index + 1] < time) index++;
    const part = Math.min(1, Math.max(0, (time - times[index]) / (times[index + 1] - times[index])));
    const point = add(path[index], add(path[index + 1], path[index], -1), part);
    // 進んだぶんだけ、進む向きと直角の水平な軸のまわりに転がす（小さい回転なので 1 次で足りる）
    const ax = (point[2] - previous[2]) / BALL_RADIUS / 2;
    const az = -(point[0] - previous[0]) / BALL_RADIUS / 2;
    [qx, qy, qz, qw] = [qx + ax * qw - az * qy, qy + az * qx - ax * qz, qz + az * qw + ax * qy, qw - ax * qx - az * qz];
    const inv = 1 / Math.hypot(qx, qy, qz, qw);
    [qx, qy, qz, qw] = [qx * inv, qy * inv, qz * inv, qw * inv];
    samples.set([...point, qx, qy, qz, qw, 0], k * SAMPLE_STRIDE);
    previous = point;
  }
  return {
    trajectory: { sampleDt: duration / steps, samples, sampleCount: steps + 1, duration, events: [] },
    endSpeed: speed,
  };
};

const rollInto = (stage: number, route: readonly Point3[], from: BallState, pace: DishPace, rng: Rng) => {
  const { position, direction } = dishEntry();
  const path = smoothPath([from.position, ...route, add(position, DISH_CENTERS[stage])], from.velocity, direction);
  return roll(path, from, DRAG[pace] * (1 + randomRange(rng, -DRAG_JITTER, DRAG_JITTER)));
};

/** 入賞した瞬間の球（台の座標）から、1 段目の皿まで */
export const rollFromPocket = (pocket: number, from: BallState, pace: DishPace, rng: Rng): ChuteSegment =>
  rollInto(0, pocketRoute(pocket), from, pace, rng);

/** 1 段目の穴に落ちた瞬間の球（台の座標）から、2 段目の皿まで */
export const rollFromDish = (from: BallState, pace: DishPace, rng: Rng): ChuteSegment =>
  rollInto(1, dropRoute(from.position), from, pace, rng);

/** 口の真ん中へまっすぐ入った球の通り道。樋の形に使う */
export const pocketPath = (pocket: number): Point3[] => {
  const [first, ...rest] = pocketRoute(pocket);
  const { position, direction } = dishEntry();
  const above = boardPoint([POCKETS[pocket].x, POCKETS[pocket].y - 0.012, 0]);
  return smoothPath([above, first, ...rest, add(position, DISH_CENTERS[0])], null, direction);
};
