import type { Material, Pin, Point2 } from "../../physics/ball";

// 台の寸法（m）。当たり判定（simulate.ts）と見た目（scene/）の両方がここだけを参照する。

export const BALL_RADIUS = 0.0055;

// ---------------------------------------------------------------------------
// 釘の盤面: xy 平面。原点は丸い盤面の中心

/**
 * 盤面の重力。実機の球は速すぎて目で追えないので、寝かせた台（傾き約 20°）を転がる速さにする。
 * 質量や跳ね返り方は変えていない
 */
export const BOARD_GRAVITY = 9.81 * Math.sin((20 * Math.PI) / 180);

export const FIELD_RADIUS = 0.17;
/** 打ち出しレールの幅（球の直径 11mm + 遊び） */
const RAIL_GAP = 0.0145;
export const RAIL_RADIUS = FIELD_RADIUS - RAIL_GAP;
/** 内レールと弁の厚みの半分 */
export const RAIL_HALF = 0.0006;
const DEG = Math.PI / 180;
/** 球が飛び出すところ（左下）の角度 */
export const LAUNCH_ANGLE = 222 * DEG;
/** 内レールの切れ目。ここを過ぎた球は盤面に出て、もうレールへは戻らない */
export const RAIL_END_ANGLE = 142 * DEG;
/** 戻り球を防ぐ弁が閉じる角度 */
export const GATE_ANGLE = 130 * DEG;
/** 外レールの右端。返しゴムが球を受け止める */
export const RAIL_STOP_ANGLE = 14 * DEG;
const FUNNEL_ANGLE = 38 * DEG;

export const EXIT_HALF_WIDTH = 0.0105;
/** 出口の高さ。球の中心がここを切ったら盤面は終わり */
export const EXIT_Y = -0.172;
const FUNNEL_BOTTOM = -0.158;

const polar = (radius: number, angle: number): Point2 => [radius * Math.cos(angle), radius * Math.sin(angle)];
const arc = (radius: number, from: number, to: number, steps: number): Point2[] =>
  Array.from({ length: steps + 1 }, (_, i) => polar(radius, from + ((to - from) * i) / steps));

/** 外側の壁: 発射口から天井を回って右側を下り、出口まで。球のある側が左になる向きに並べる */
const exitFillet = (side: 1 | -1): Point2[] => [
  [side * EXIT_HALF_WIDTH * 1.25, FUNNEL_BOTTOM + 0.0012],
  [side * EXIT_HALF_WIDTH, FUNNEL_BOTTOM - 0.002],
  [side * EXIT_HALF_WIDTH, EXIT_Y - 0.02],
];
export const OUTER_WALL: readonly Point2[] = [
  ...exitFillet(1).reverse(),
  ...arc(FIELD_RADIUS, -FUNNEL_ANGLE, LAUNCH_ANGLE + 6 * DEG, 140),
];
/** 内レール（盤面側の壁を兼ねる）から左下の斜面を通って出口まで */
export const INNER_WALL: readonly Point2[] = [
  ...arc(RAIL_RADIUS, RAIL_END_ANGLE, Math.PI + FUNNEL_ANGLE, 50),
  ...exitFillet(-1),
];
export const GATE: readonly Point2[] = [polar(RAIL_RADIUS, RAIL_END_ANGLE), polar(FIELD_RADIUS, GATE_ANGLE)];
/** 返しゴム */
export const BUMPER: Pin = (() => {
  const [x, y] = polar(FIELD_RADIUS - 0.0035, RAIL_STOP_ANGLE);
  return { x, y, radius: 0.0042 };
})();

export interface WindmillSpec {
  x: number;
  y: number;
}
export const WINDMILL = { blades: 4, radius: 0.0145, hubRadius: 0.004, halfThickness: 0.0009 } as const;
export const WINDMILLS: readonly WindmillSpec[] = [
  { x: -0.066, y: 0.022 },
  { x: 0.066, y: 0.022 },
  { x: 0, y: -0.052 },
];

export const NAIL_RADIUS = 0.0013;
const NAIL_PITCH_X = 0.0252;
const NAIL_PITCH_Y = 0.0186;
const NAIL_ROWS = 12;
/** 壁との間がこれより狭いと球が挟まるので、釘を打たない */
const NAIL_CLEARANCE = BALL_RADIUS * 2 + NAIL_RADIUS + 0.0022;

const distanceToChain = (points: readonly Point2[], x: number, y: number) => {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const dx = points[i][0] - ax;
    const dy = points[i][1] - ay;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
};

/** 千鳥に並べ、上の段ほど山なりに反らせた釘 */
export const NAILS: readonly Pin[] = (() => {
  const pins: Pin[] = [];
  for (let row = 0; row < NAIL_ROWS; row++) {
    const base = 0.1 - row * NAIL_PITCH_Y;
    const bend = 1.5 * (1 - row / (NAIL_ROWS - 1));
    for (let col = -8; col <= 8; col++) {
      const x = (col + (row % 2 ? 0.5 : 0)) * NAIL_PITCH_X;
      const y = base - bend * x * x;
      const inside = Math.hypot(x, y) < FIELD_RADIUS && x > -FIELD_RADIUS;
      if (!inside) continue;
      if (Math.min(distanceToChain(OUTER_WALL, x, y), distanceToChain(INNER_WALL, x, y)) < NAIL_CLEARANCE) continue;
      // 左上はレールから出てくる球の通り道
      if (distanceToChain(GATE, x, y) < NAIL_CLEARANCE) continue;
      if (Math.hypot(x - BUMPER.x, y - BUMPER.y) < NAIL_CLEARANCE + BUMPER.radius) continue;
      if (WINDMILLS.some(w => Math.hypot(x - w.x, y - w.y) < WINDMILL.radius + NAIL_CLEARANCE)) continue;
      pins.push({ x, y, radius: NAIL_RADIUS });
    }
  }
  return pins;
})();

// ---------------------------------------------------------------------------
// クルーン（穴のあいた回転皿）: y が上。原点は皿の中心で、穴の縁の高さが y = 0

export interface DishSpec {
  /** 穴の並ぶ円の半径 */
  ringRadius: number;
  holeRadius: number;
  /** 皿の断面の曲がり: y = curve × (r − ringRadius)² */
  curve: number;
  /**
   * 穴と穴の間の盛り上がり。球を穴のほうへ転がす。てっぺんだけは傾きが転がり抵抗に負けるので、
   * ごくまれに球が止まる。そのときは時間切れとして球ごと捨てる（どの穴の間も同じ形なので偏らない）
   */
  rippleHeight: number;
  rippleHalfWidth: number;
  /** 球が転がり込む半径 */
  entryRadius: number;
}

export const DISH: DishSpec = {
  ringRadius: 0.064,
  holeRadius: 0.0065,
  curve: 4.8,
  rippleHeight: 0.0012,
  rippleHalfWidth: 0.034,
  entryRadius: 0.136,
};

/** 球が入る方位（皿の奥側） */
export const DISH_ENTRY_ANGLE = -Math.PI / 2;
export const HUB_RADIUS = 0.027;
/** 曲面の終わり。ここから外は立ち上がった縁 */
export const BOWL_RADIUS = 0.142;
export const RIM_RADIUS = 0.15;
export const RIM_HEIGHT = 0.016;
/** 穴の底（受け皿）の高さ。落ちた球は、てっぺんが縁とほぼ同じ高さに収まるので、上から見てもわかる */
export const CUP_FLOOR_Y = -0.0108;

export const bowlHeight = (r: number, spec: DishSpec = DISH) => spec.curve * (r - spec.ringRadius) ** 2;

/** [r, y] の折れ線。中央の柱 → 皿 → 縁の順 */
export const dishProfile = (spec: DishSpec = DISH): readonly Point2[] => {
  const points: Point2[] = [];
  const hub = bowlHeight(HUB_RADIUS, spec);
  for (let i = 0; i <= 8; i++) {
    // 柱のふもとは丸くつなぐ
    const t = i / 8;
    points.push([HUB_RADIUS - 0.009 * (1 - t), hub + 0.02 * (1 - t) ** 2.4]);
  }
  const steps = 80;
  for (let i = 1; i <= steps; i++) {
    const r = HUB_RADIUS + ((BOWL_RADIUS - HUB_RADIUS) * i) / steps;
    points.push([r, bowlHeight(r, spec)]);
  }
  const edge = bowlHeight(BOWL_RADIUS, spec);
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    points.push([BOWL_RADIUS + (RIM_RADIUS - BOWL_RADIUS) * Math.sin((t * Math.PI) / 2), edge + RIM_HEIGHT * t ** 1.8]);
  }
  return points;
};

// ---------------------------------------------------------------------------
// 素材（同じ部品はどこでも同じ値。穴ごとに変えると公平でなくなる）

export const MATERIALS = {
  nail: { restitution: 0.62, friction: 0.12, rolling: 0, spin: 0 },
  rail: { restitution: 0.4, friction: 0.06, rolling: 0.002, spin: 0 },
  rubber: { restitution: 0.55, friction: 0.4, rolling: 0, spin: 0 },
  windmill: { restitution: 0.45, friction: 0.15, rolling: 0, spin: 0 },
  dish: { restitution: 0.35, friction: 0.22, rolling: 0.008, spin: 0.0002 },
  cup: { restitution: 0.25, friction: 0.35, rolling: 0.03, spin: 0.001 },
} satisfies Record<string, Material>;
