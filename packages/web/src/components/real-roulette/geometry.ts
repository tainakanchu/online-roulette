// 盤の形。当たり判定（simulate.ts）と見た目（RealRouletteScene.ts）は、どちらもここの寸法から作る。
// 単位は m。高さは仕切りのてっぺん（= 数字の帯の内側の縁）を 0 とする。
import {
  type Collider,
  createDeflectorRing,
  type Material,
  type Point2,
  RadialFrets,
  RevolutionSurface,
  type RotorFrame,
  type Spindle,
  Spindles,
} from "../../physics/ball";
import type { BallKind } from "../ball-game/tuning";

const TAU = Math.PI * 2;

/** 本物の球（直径 19mm）。ポケットが細い盤では小さくする */
const FULL_BALL_RADIUS = 0.0095;

export const POCKET_INNER = 0.142;
export const POCKET_OUTER = 0.19;
/** 名前を書く帯（回転盤の外周）。外へ向かって高くなる */
export const RING_OUTER = 0.284;
const RING_OUTER_Y = 0.021;
/** 固定された側の内縁。回転盤の縁より少し高くして、球が継ぎ目に乗って止まらないようにする */
const STATOR_INNER = RING_OUTER + 0.0005;
const STATOR_INNER_Y = RING_OUTER_Y + 0.0015;
const SLOPE_ANGLE = (20 * Math.PI) / 180;
const SLOPE_OUTER = 0.345;
/** 球が周回する溝の丸み */
const TRACK_RADIUS = 0.019;
const TRACK_END_ANGLE = (118 * Math.PI) / 180;
const TRACK_SEGMENTS = 48;
/** 台の外周 */
export const RIM_OUTER = 0.42;

export const FRET_HALF_THICKNESS = 0.0008;
export const DEFLECTOR_COUNT = 8;

const slopeAt = (r: number) => STATOR_INNER_Y + (r - STATOR_INNER) * Math.tan(SLOPE_ANGLE);
/** 数字の帯の高さ */
export const ringHeight = (r: number) => ((r - POCKET_OUTER) / (RING_OUTER - POCKET_OUTER)) * RING_OUTER_Y;

const trackCenter: Point2 = [
  SLOPE_OUTER - TRACK_RADIUS * Math.sin(SLOPE_ANGLE),
  slopeAt(SLOPE_OUTER) + TRACK_RADIUS * Math.cos(SLOPE_ANGLE),
];
const trackPoint = (angle: number, radius = TRACK_RADIUS): Point2 => [
  trackCenter[0] + radius * Math.sin(angle),
  trackCenter[1] - radius * Math.cos(angle),
];

export interface WheelGeometry {
  pockets: number;
  /** ポケット 1 つ分の角度 */
  pitch: number;
  ballRadius: number;
  /** 仕切りのてっぺんからポケットの底（外側の一番低い所）まで */
  pocketDepth: number;
  /** 固定された側の [r, y]（内 → 外） */
  statorProfile: readonly Point2[];
  /** 回転盤の [r, y]（内 → 外）。中央の飾り・斜面・ポケット・数字の帯 */
  rotorProfile: readonly Point2[];
  /** rotorProfile のうちポケットの底にあたる区間 */
  pocketFloor: readonly [inner: Point2, outer: Point2];
  deflectors: readonly Spindle[];
}

export const createWheelGeometry = (pockets: number): WheelGeometry => {
  const pitch = TAU / pockets;
  const gap = pitch * POCKET_INNER - FRET_HALF_THICKNESS * 2;
  const ballRadius = Math.min(FULL_BALL_RADIUS, gap * 0.46);
  // 浅いポケット。深くすると仕切りの側面に 1 度当たっただけで止まり、跳ね回らない
  const pocketDepth = ballRadius * 0.7;
  // 底は外へ向かって少し下げる。止まった球が名前のすぐ隣に寄る
  const pocketFloor = [
    [POCKET_INNER + 0.001, -pocketDepth + 0.002],
    [POCKET_OUTER - 0.001, -pocketDepth],
  ] as const;
  return {
    pockets,
    pitch,
    ballRadius,
    pocketDepth,
    pocketFloor,
    statorProfile: [
      [STATOR_INNER, STATOR_INNER_Y - 0.012],
      [STATOR_INNER, STATOR_INNER_Y],
      ...Array.from({ length: TRACK_SEGMENTS + 1 }, (_, i) =>
        trackPoint(SLOPE_ANGLE + ((TRACK_END_ANGLE - SLOPE_ANGLE) * i) / TRACK_SEGMENTS)
      ),
    ],
    rotorProfile: [
      [0.03, 0.16],
      [0.034, 0.06],
      [0.05, 0.047],
      [POCKET_INNER - 0.002, 0.003],
      [POCKET_INNER, 0],
      ...pocketFloor,
      [POCKET_OUTER, 0],
      [RING_OUTER, RING_OUTER_Y],
      [RING_OUTER, RING_OUTER_Y - 0.012],
    ],
    deflectors: createDeflectorRing({
      count: DEFLECTOR_COUNT,
      at: [0.316, slopeAt(0.316)],
      slope: Math.tan(SLOPE_ANGLE),
      halfLength: 0.021,
      halfWidth: 0.0075,
      height: 0.0055,
    }),
  };
};

/** 溝の外側の壁に、壁の向き angle（90° = 垂直）で触れている球の中心 */
export const trackBallPosition = (ballRadius: number, angle: number): Point2 =>
  trackPoint(angle, TRACK_RADIUS - ballRadius);

type WheelSurface = "wood" | "deflector" | "rotor" | "fret";

/** 球の種類ごとの、盤の各部に当たったときの性質。どのポケット・どの仕切りにも同じ値がかかる */
const WHEEL_MATERIALS: Record<BallKind, Record<WheelSurface, Material>> = {
  steel: {
    wood: { restitution: 0.5, friction: 0.18, rolling: 0.012, spin: 0.002 },
    deflector: { restitution: 0.62, friction: 0.15, rolling: 0.002, spin: 0.002 },
    rotor: { restitution: 0.8, friction: 0.1, rolling: 0.02, spin: 0.003 },
    fret: { restitution: 0.9, friction: 0.12, rolling: 0.002, spin: 0.002 },
  },
  // 盤で高く弾み、滑りやすくて勢いを失わないので、いくつもの仕切りを越える。
  // 仕切りの反発だけは鉄球より弱くする。強いと、蹴り出された球が台の外へ飛び出す
  super: {
    wood: { restitution: 0.5, friction: 0.18, rolling: 0.012, spin: 0.002 },
    deflector: { restitution: 0.7, friction: 0.15, rolling: 0.002, spin: 0.002 },
    rotor: { restitution: 0.95, friction: 0.01, rolling: 0.02, spin: 0.003 },
    fret: { restitution: 0.75, friction: 0.005, rolling: 0.002, spin: 0.002 },
  },
  heavy: {
    wood: { restitution: 0.25, friction: 0.18, rolling: 0.012, spin: 0.002 },
    deflector: { restitution: 0.3, friction: 0.15, rolling: 0.002, spin: 0.002 },
    rotor: { restitution: 0.4, friction: 0.1, rolling: 0.02, spin: 0.003 },
    fret: { restitution: 0.45, friction: 0.12, rolling: 0.002, spin: 0.002 },
  },
};

export interface WheelColliders {
  colliders: Collider[];
  /** 球がどのポケットの上にいるかを調べる */
  frets: RadialFrets;
}

export const createWheelColliders = (geometry: WheelGeometry, frame: RotorFrame, ball: BallKind): WheelColliders => {
  const material = WHEEL_MATERIALS[ball];
  const { ballRadius, pockets } = geometry;
  const frets = new RadialFrets({
    material: material.fret,
    frame,
    count: pockets,
    inner: [POCKET_INNER, -FRET_HALF_THICKNESS],
    outer: [POCKET_OUTER, -FRET_HALF_THICKNESS],
    halfThickness: FRET_HALF_THICKNESS,
  });
  return {
    frets,
    colliders: [
      new RevolutionSurface({ surface: "track", material: material.wood, ballRadius, profile: geometry.statorProfile }),
      new Spindles({ material: material.deflector, items: geometry.deflectors }),
      new RevolutionSurface({
        surface: "rotor",
        material: material.rotor,
        ballRadius,
        frame,
        profile: geometry.rotorProfile,
      }),
      frets,
    ],
  };
};
