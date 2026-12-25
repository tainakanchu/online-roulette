import type { Material, Pin, Point2 } from "../../physics/ball";
import { randomAngle, randomRange } from "../../physics/rng";
import type { Rng } from "../../physics/types";
import type { BallKind } from "../ball-game/tuning";

export type Point3 = readonly [x: number, y: number, z: number];

// 台の寸法（m）。当たり判定（simulate.ts）と見た目（scene/）の両方がここだけを参照する。

export const BALL_RADIUS = 0.0055;
const DEG = Math.PI / 180;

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
/** 球が飛び出すところ（左下）の角度 */
export const LAUNCH_ANGLE = 222 * DEG;
/** 内レールの切れ目。ここを過ぎた球は盤面に出て、もうレールへは戻らない */
export const RAIL_END_ANGLE = 142 * DEG;
/** 戻り球を防ぐ弁が閉じる角度 */
export const GATE_ANGLE = 130 * DEG;
/** 外レールの右端。返しゴムが球を受け止める */
export const RAIL_STOP_ANGLE = 14 * DEG;
const FUNNEL_ANGLE = 38 * DEG;

/** アウト口。2 個並んで落ちても詰まらない幅にする */
export const EXIT_HALF_WIDTH = 0.0145;
/** 球の中心がここを切ったら、その球は盤面から消える */
export const EXIT_Y = -0.172;
const FUNNEL_BOTTOM = -0.158;

const polar = (radius: number, angle: number): Point2 => [radius * Math.cos(angle), radius * Math.sin(angle)];
/** 発射される球の中心 */
export const LAUNCH_POINT = polar((FIELD_RADIUS + RAIL_RADIUS) / 2, LAUNCH_ANGLE);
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

/** 入賞口の口の縁の中心。左・中央・右の順 */
export const POCKETS: readonly { x: number; y: number }[] = [
  { x: -0.074, y: -0.055 },
  { x: 0, y: -0.08 },
  { x: 0.074, y: -0.055 },
];
/** 入賞口の器。3 つとも同じ形 */
export const POCKET = {
  /** 口の中心から縁（厚みの中心）まで。1 個分の幅なので、続けて来た球は口の上で止まる */
  halfWidth: 0.0085,
  depth: 0.021,
  /** 器の厚みの半分 */
  wallHalf: 0.001,
  /** 球の中心が縁からこれだけ沈んだら入賞。このとき同じ口に来た次の球は、まだ口の上にいる */
  entryDepth: 0.0052,
} as const;
/** 器の断面（上が開いた形）。口の中心を原点とする */
const CUP: readonly Point2[] = [
  [-POCKET.halfWidth, 0],
  [-POCKET.halfWidth, -POCKET.depth * 0.6],
  [0, -POCKET.depth],
  [POCKET.halfWidth, -POCKET.depth * 0.6],
  [POCKET.halfWidth, 0],
];
/** 入賞口ごとの器の折れ線（盤面の座標） */
export const POCKET_CUPS: readonly (readonly Point2[])[] = POCKETS.map(pocket =>
  CUP.map(([x, y]): Point2 => [pocket.x + x, pocket.y + y])
);

/** 1 個入ると、器の中からせり上がって口をふさぐ山形のふた。後から来た球は左右へ転がり落ちる */
export const SHUTTER = {
  peak: 0.0035,
  /** 入賞した口のふたが動き始める深さ。すぐ後ろに続く球より先に口へ届くよう、浅くする */
  travel: 0.004,
  /** ほかの口のふたが動き始める深さ。口に落ちかけている球の下から押し戻せるよう、深くする */
  liftTravel: 0.0145,
  seconds: 0.07,
} as const;
/** 閉じきったときのふたの形。口の中心を原点とする */
export const SHUTTER_ROOF: readonly Point2[] = [
  [-POCKET.halfWidth, 0],
  [0.0004, SHUTTER.peak],
  [POCKET.halfWidth, 0],
];
/** 入賞から elapsed 秒後の、閉じきった位置からの深さ（0 以上）。entered はその口に入賞したか */
export const shutterDepth = (elapsed: number, entered: boolean): number =>
  (entered ? SHUTTER.travel : SHUTTER.liftTravel) * (1 - Math.min(1, Math.max(0, elapsed / SHUTTER.seconds)));

export interface WindmillSpec {
  x: number;
  y: number;
}
export const WINDMILL = { blades: 4, radius: 0.0145, hubRadius: 0.004, halfThickness: 0.0009 } as const;
export const WINDMILLS: readonly WindmillSpec[] = [
  { x: -0.066, y: 0.022 },
  { x: 0.066, y: 0.022 },
];

export const NAIL_RADIUS = 0.0013;
/** 釘の根元（背板の表面）の z。球の中心は z = 0 を通り、実機と同じく背板から少し浮いて落ちる */
export const NAIL_BASE_Z = -(BALL_RADIUS + 0.004);
/** 球の高さで釘がずれる量の上限。傾きにして約 15° */
export const NAIL_LEAN = 0.0025;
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

/** 入賞口のすぐ上の 2 本（命釘）。間を抜けた球が口へ落ちる */
const GUIDE = { halfGap: 0.0096, height: 0.0165 } as const;
/**
 * 入賞口の両側の、すき間なく打った釘の列（寄せ釘）。球を口のほうへ転がす。
 * 下の端と命釘との間は 1 個分より広く、寄せ方が足りない球はここからこぼれる。
 * 座標は口の中心から片側への距離と、口の縁からの高さ
 */
const WING = { bottomX: 0.0245, bottomY: 0.03, topX: 0.037, topY: 0.042, pitch: 0.006 } as const;

interface Nail extends Pin {
  /** 入賞口ごとの癖に従う釘だけが持つ */
  aim?: {
    pocket: number;
    /** 甘い口で、根元から球の高さまでに x がどれだけ動くか */
    shift: number;
  };
}

const AIMED_NAILS: readonly Nail[] = POCKETS.flatMap(({ x, y }, pocket) =>
  [-1, 1].flatMap((side): Nail[] => {
    const steps = Math.round(Math.hypot(WING.topX - WING.bottomX, WING.topY - WING.bottomY) / WING.pitch);
    return [
      // 甘い口ほど、命釘は開き、寄せ釘の下の端は命釘に近づく
      {
        x: x + side * GUIDE.halfGap,
        y: y + GUIDE.height,
        radius: NAIL_RADIUS,
        aim: { pocket, shift: side * NAIL_LEAN },
      },
      ...Array.from({ length: steps + 1 }, (_, i): Nail => {
        const t = i / steps;
        return {
          x: x + side * (WING.bottomX + (WING.topX - WING.bottomX) * t),
          y: y + WING.bottomY + (WING.topY - WING.bottomY) * t,
          radius: NAIL_RADIUS,
          aim: { pocket, shift: -side * NAIL_LEAN * (1 - t) },
        };
      }),
    ];
  })
);

/** 釘の根元。口のまわりの釘のほかは千鳥に並べ、上の段ほど山なりに反らせる */
export const NAILS: readonly Nail[] = (() => {
  const nails: Nail[] = [...AIMED_NAILS];
  for (let row = 0; row < NAIL_ROWS; row++) {
    const base = 0.1 - row * NAIL_PITCH_Y;
    const bend = 1.1 * (1 - row / (NAIL_ROWS - 1));
    for (let col = -8; col <= 8; col++) {
      const x = (col + (row % 2 ? 0.5 : 0)) * NAIL_PITCH_X;
      const y = base - bend * x * x;
      if (Math.hypot(x, y) >= FIELD_RADIUS) continue;
      if (Math.min(distanceToChain(OUTER_WALL, x, y), distanceToChain(INNER_WALL, x, y)) < NAIL_CLEARANCE) continue;
      // 左上はレールから出てくる球の通り道
      if (distanceToChain(GATE, x, y) < NAIL_CLEARANCE) continue;
      if (Math.hypot(x - BUMPER.x, y - BUMPER.y) < NAIL_CLEARANCE + BUMPER.radius) continue;
      if (WINDMILLS.some(w => Math.hypot(x - w.x, y - w.y) < WINDMILL.radius + NAIL_CLEARANCE)) continue;
      if (POCKET_CUPS.some(cup => distanceToChain(cup, x, y) < NAIL_CLEARANCE + POCKET.wallHalf)) continue;
      if (AIMED_NAILS.some(n => Math.hypot(x - n.x, y - n.y) < NAIL_CLEARANCE + NAIL_RADIUS + NAIL_LEAN)) continue;
      nails.push({ x, y, radius: NAIL_RADIUS });
    }
  }
  return nails;
})();

/** 釘の傾き具合。NAILS と同じ並びで、それぞれの球の高さ（z = 0）での位置。一度作ったら書き換えない */
export type NailLayout = readonly Pin[];

/** 入賞口ごとの癖。-1（渋い）〜 1（甘い） */
export type NailBias = readonly number[];

/**
 * 3 つの口に「渋い・中くらい・甘い」を割り振る。どの口が甘いかは等しい確率で入れ替わるので、
 * どのレイアウトにもはっきりした癖が付き、しかも全部の口が渋くて入らない台はできない。
 */
const drawBias = (rng: Rng): NailBias => {
  const ranks = POCKETS.map((_, i) => i - 1);
  for (let i = ranks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
  }
  return ranks.map(rank => rank * 0.7 + randomRange(rng, -0.3, 0.3));
};

/**
 * 釘を傾ける。根元は動かさない。口のまわりは bias に従い、ほかの釘はばらばらの向きへ傾く。
 * 球の中心はいつも z = 0 を通るので、当たり判定はこの位置に立てた円柱で足りる
 */
export const leanNails = (rng: Rng, bias: NailBias = drawBias(rng)): NailLayout =>
  NAILS.map(({ x, y, radius, aim }) => {
    if (aim) return { x: x + bias[aim.pocket] * aim.shift, y: y + randomRange(rng, -0.0005, 0.0005), radius };
    const angle = randomAngle(rng);
    const lean = NAIL_LEAN * Math.sqrt(rng());
    return { x: x + lean * Math.cos(angle), y: y + lean * Math.sin(angle), radius };
  });

// ---------------------------------------------------------------------------
// クルーン（穴のあいた回転皿）: y が上。原点は皿の中心で、穴の縁の高さが y = 0

export interface DishSpec {
  /** 穴の並ぶ円の半径 */
  ringRadius: number;
  holeRadius: number;
  /** 穴のまわりのすり鉢の外周。落ちきれない球はここで縁を回るか、外へ飛び出す */
  funnelRadius: number;
  /** 穴の縁での、すり鉢の深さ */
  funnelDepth: number;
  /** 断面の形。1 に近いほど縁の手前が平らで、速い球が向かいの縁にぶつからず通り抜ける */
  funnelFlatness: number;
  /** 皿の断面で一番低い半径。穴の列より外にずらすと、谷を転がる球が穴の正面ではなく脇から入り、縁を回りやすい */
  valleyRadius: number;
  /** 皿の断面の曲がり: y = curve × (r − valleyRadius)² */
  curve: number;
  /**
   * valleyRadius の上の、穴と穴の間の盛り上がり。球を穴のほうへ転がす。てっぺんだけは傾きが転がり抵抗に負けるので、
   * ごくまれに球が止まる。そのときは時間切れとして球ごと捨てる（どの穴の間も同じ形なので偏らない）
   */
  rippleHeight: number;
  rippleHalfWidth: number;
  /** 球が転がり込む半径 */
  entryRadius: number;
}

export const DISH: DishSpec = {
  ringRadius: 0.064,
  holeRadius: 0.0058,
  funnelRadius: 0.022,
  funnelDepth: 0.0037,
  funnelFlatness: 0.5,
  valleyRadius: 0.074,
  curve: 4.6,
  rippleHeight: 0.0012,
  rippleHalfWidth: 0.034,
  entryRadius: 0.136,
};

/** 球が入る方位（皿の奥側） */
export const DISH_ENTRY_ANGLE = -Math.PI / 2;
/** 入る向きの、接線から外へのずれ（ラジアン）。内側へ向けて入れると、楕円を描いて穴の列を何度も横切る */
export const DISH_ENTRY_TILT = -0.7;
export const HUB_RADIUS = 0.027;
/** 曲面の終わり。ここから外は立ち上がった縁 */
export const BOWL_RADIUS = 0.142;
export const RIM_RADIUS = 0.15;
export const RIM_HEIGHT = 0.016;
export const bowlHeight = (r: number, spec: DishSpec = DISH) => spec.curve * (r - spec.valleyRadius) ** 2;
/** 穴の縁の高さ（内側と外側の平均） */
export const lipHeight = (spec: DishSpec = DISH) => bowlHeight(spec.ringRadius, spec) - spec.funnelDepth;
/** 穴の底（受け皿）の高さ。落ちた球は、てっぺんが縁とほぼ同じ高さに収まるので、上から見てもわかる */
export const cupFloor = (spec: DishSpec = DISH) => lipHeight(spec) - 0.0108;
export const CUP_FLOOR_Y = cupFloor();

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

/** 球が皿へ乗る位置（皿の座標）と、そのときの進む向き。向きは皿の傾きに沿わせる */
export const dishEntry = (spec: DishSpec = DISH): { position: Point3; direction: Point3 } => {
  const c = Math.cos(DISH_ENTRY_ANGLE);
  const s = Math.sin(DISH_ENTRY_ANGLE);
  const outward = Math.sin(DISH_ENTRY_TILT);
  const along = Math.cos(DISH_ENTRY_TILT);
  const slope = 2 * spec.curve * (spec.entryRadius - spec.valleyRadius);
  const size = Math.hypot(1, slope * outward);
  return {
    position: [spec.entryRadius * c, bowlHeight(spec.entryRadius, spec) + BALL_RADIUS * 1.15, spec.entryRadius * s],
    direction: [(outward * c - along * s) / size, (slope * outward) / size, (outward * s + along * c) / size],
  };
};

// ---------------------------------------------------------------------------
// 台の組み立て（台の座標: y が上、z が手前）

/** 盤面は少し後ろへ寝かせ、手前の皿と一緒に見下ろせるようにする */
export const BOARD_TILT = 20 * DEG;
export const BOARD_CENTER: Point3 = [0, 0.302, 0];
/** 段ごとの皿の中心 */
export const DISH_CENTERS: readonly Point3[] = [
  [0, 0.05, 0.335],
  [0, -0.17, 0.86],
];
/** 盤面の座標の向き → 台の座標の向き */
export const boardDirection = ([x, y, z]: Point3): Point3 => [
  x,
  y * Math.cos(BOARD_TILT) + z * Math.sin(BOARD_TILT),
  z * Math.cos(BOARD_TILT) - y * Math.sin(BOARD_TILT),
];
/** 盤面の座標 → 台の座標 */
export const boardPoint = (point: Point3): Point3 => {
  const [x, y, z] = boardDirection(point);
  return [x + BOARD_CENTER[0], y + BOARD_CENTER[1], z + BOARD_CENTER[2]];
};

// ---------------------------------------------------------------------------
// 素材（同じ部品はどこでも同じ値。穴ごとに変えると公平でなくなる）

type Part = "nail" | "rail" | "rubber" | "ball" | "windmill" | "dish" | "cup";

const STEEL: Readonly<Record<Part, Material>> = {
  nail: { restitution: 0.62, friction: 0.12, rolling: 0, spin: 0 },
  rail: { restitution: 0.4, friction: 0.06, rolling: 0.002, spin: 0 },
  rubber: { restitution: 0.55, friction: 0.4, rolling: 0, spin: 0 },
  /** 球どうし */
  ball: { restitution: 0.7, friction: 0.08, rolling: 0, spin: 0 },
  windmill: { restitution: 0.45, friction: 0.15, rolling: 0, spin: 0 },
  dish: { restitution: 0.75, friction: 0.3, rolling: 0.011, spin: 0.0002 },
  cup: { restitution: 0.25, friction: 0.35, rolling: 0.03, spin: 0.001 },
};

/** 鋼の球の素材から、弾み方だけを差し替える。跳ね返るたびに勢いが増えないよう、どれも 1 より小さくする */
const withRestitution = (
  values: Readonly<Record<Part, number>>,
  { dishRolling = STEEL.dish.rolling } = {}
): Readonly<Record<Part, Material>> => ({
  nail: { ...STEEL.nail, restitution: values.nail },
  rail: { ...STEEL.rail, restitution: values.rail },
  rubber: { ...STEEL.rubber, restitution: values.rubber },
  ball: { ...STEEL.ball, restitution: values.ball },
  windmill: { ...STEEL.windmill, restitution: values.windmill },
  dish: { ...STEEL.dish, restitution: values.dish, rolling: dishRolling },
  cup: { ...STEEL.cup, restitution: values.cup },
});

/** 球の種類ごとの、台の各部との当たり方。球の大きさと台の形はどの種類でも同じ */
export const MATERIALS: Readonly<Record<BallKind, Readonly<Record<Part, Material>>>> = {
  steel: STEEL,
  super: withRestitution({ nail: 0.85, rail: 0.65, rubber: 0.8, ball: 0.88, windmill: 0.7, dish: 0.95, cup: 0.45 }),
  heavy: withRestitution(
    { nail: 0.2, rail: 0.1, rubber: 0.2, ball: 0.2, windmill: 0.15, dish: 0.15, cup: 0.1 },
    // これより重くすると、穴と穴の間の盛り上がりに止まる球が増える
    { dishRolling: 0.013 }
  ),
};
