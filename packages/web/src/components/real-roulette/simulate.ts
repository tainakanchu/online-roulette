// 1 回のスピンを最後まで計算する。当選はここで球が止まったポケットだけで決まる。
import { BallWorld, RotorFrame } from "../../physics/ball";
import { randomAngle, randomRange } from "../../physics/rng";
import { TrajectoryRecorder } from "../../physics/trajectory";
import type { Rng, Trajectory } from "../../physics/types";
import { type BallKind, GRAVITY, type GravityKind } from "../ball-game/tuning";
import {
  createWheelColliders,
  POCKET_INNER,
  POCKET_OUTER,
  RIM_OUTER,
  trackBallPosition,
  type WheelGeometry,
} from "./geometry";

const TAU = Math.PI * 2;
const SAMPLE_DT = 1 / 240;
/** これまでに決着しなければ、その回は丸ごと捨てて乱数から引き直す。落ちる速さに合わせ、重力の平方根に反比例させる */
const TIME_LIMIT: Record<GravityKind, number> = { mars: 42, earth: 26, jupiter: 16 };
/** 盤から見てこの速さ（m/s）を下回ったまま REST_SAMPLES 続けば、球は止まったとみなす */
const REST_SPEED = 0.01;
const REST_SAMPLES = 36;
/** 確定してから、球がポケットの底に落ち着くまで記録を続ける上限 */
const REST_LIMIT = 2.5;
const MAX_ATTEMPTS = 20;

/** 投げる速さ（m/s）。[弱, 強] */
const LAUNCH_SPEED = { normal: [2.3, 3.4], quick: [1.5, 1.75] } as const;
/** 同じ強さでも投げるたびに変わる割合 */
const LAUNCH_JITTER = 0.05;

/** 遊ぶ人が選ぶ物理の設定。盤全体に同じようにかかり、初期条件の引き方は変えない */
export interface SpinPhysics {
  ball: BallKind;
  gravity: GravityKind;
}

export interface SpinInput extends SpinPhysics {
  geometry: WheelGeometry;
  /** 打ち出しの強さ 0〜1 */
  power: number;
  quickMode: boolean;
  rng: Rng;
}

/** 1 回のスピンの初期条件。ここから先は乱数を使わない */
export interface SpinStart {
  /** 盤の初期位相。[0, 2π) の一様乱数で、他のどの値とも独立（公平性の根拠） */
  rotorAngle: number;
  rotorOmega: number;
  ballAngle: number;
  ballSpeed: number;
}

/** どの設定で計算した回かも持つ（後から設定を変えても、見せている回とリプレイは変わらない） */
export interface SpinResult extends SpinPhysics {
  trajectory: Trajectory;
  /** 球が止まったポケット（盤に固定した番号） */
  slot: number;
  /** もう出られないと決まった時刻 */
  captureTime: number;
  /** 溝を離れて斜面を下り始めた時刻 */
  dropTime: number;
  /** 初めて回転盤に触れた時刻 */
  rotorTime: number;
  /** 引き直しを含めた試行回数（普通は 1） */
  attempts: number;
}

/** 初期条件を引く。位相は最初に単独で引く */
export const drawSpinStart = ({ power, quickMode, rng }: Pick<SpinInput, "power" | "quickMode" | "rng">): SpinStart => {
  const rotorAngle = randomAngle(rng);
  const [weak, strong] = quickMode ? LAUNCH_SPEED.quick : LAUNCH_SPEED.normal;
  const speed = weak + (strong - weak) * Math.min(1, Math.max(0, power));
  return {
    rotorAngle,
    // 球と逆向き
    rotorOmega: -randomRange(rng, 3.6, 4.2),
    ballAngle: randomRange(rng, -0.2, 0.2),
    ballSpeed: speed * randomRange(rng, 1 - LAUNCH_JITTER, 1 + LAUNCH_JITTER),
  };
};

/** 初期条件から決着まで計算する。時間内に決着しない・計算が壊れたときは null */
export const runSpin = (
  geometry: WheelGeometry,
  start: SpinStart,
  { ball, gravity }: SpinPhysics
): Omit<SpinResult, "attempts"> | null => {
  const { ballRadius: radius } = geometry;
  const g = GRAVITY[gravity];
  const frame = new RotorFrame({ angle: start.rotorAngle, omega: start.rotorOmega, omegaEnd: 0, decay: 0.05 });
  const { colliders, frets } = createWheelColliders(geometry, frame, ball);
  const world = new BallWorld({
    radius,
    gravity: g,
    drag: 0.03,
    colliders,
    maxStep: 1 / 3000,
    maxTravel: radius * 0.14,
  });
  const [r0, y0] = trackBallPosition(radius, Math.PI * 0.44);
  const cos = Math.cos(start.ballAngle);
  const sin = Math.sin(start.ballAngle);
  world
    .setPosition(r0 * cos, y0, r0 * sin)
    .setVelocity(-start.ballSpeed * sin, 0, start.ballSpeed * cos)
    // 垂直に近い壁を転がる向きの自転
    .setSpin(0, start.ballSpeed / radius, 0);

  const recorder = new TrajectoryRecorder({ sampleDt: SAMPLE_DT, expectedDuration: 18 });
  recorder.push(world, frame.angle);
  // 底に置いた高さと仕切りに乗った高さの間を 0〜1 として、0.7 まで沈んだら「入りかけ」、
  // 仕切りを越えられる高さ（1 強）まで上がるか、隣へ移ったら「こぼれた」とみなす
  const restY = radius - geometry.pocketDepth;
  const enterY = restY + (radius - restY) * 0.7;
  const leaveY = restY + (radius - restY) * 1.05;
  let slot = -1;
  let still = 0;
  let captureTime = -1;
  let dropTime = -1;
  let rotorTime = Infinity;
  for (let step = 1; ; step++) {
    world.advance(step * SAMPLE_DT - world.time);
    if (!world.finite) {
      return null;
    }
    recorder.push(world, frame.angle);
    const { time, x, y, z } = world;
    const r = Math.hypot(x, z);
    // 弾みすぎて台の外へ飛び出した。もう戻らないので、時間切れを待たずに捨てる
    if (r > RIM_OUTER) {
      return null;
    }
    if (dropTime < 0 && r < r0 - 0.03) {
      dropTime = time;
    }
    if (rotorTime === Infinity && (world.touching("rotor") || world.touching("fret"))) {
      rotorTime = time;
    }

    // 盤と一緒に回る座標での速さ
    const { omega } = frame;
    const ux = world.vx + omega * z;
    const uz = world.vz - omega * x;
    const relative = ux * ux + world.vy * world.vy + uz * uz;
    if (captureTime >= 0) {
      still = relative < REST_SPEED * REST_SPEED ? still + 1 : 0;
      if (still >= REST_SAMPLES || time - captureTime > REST_LIMIT) {
        return {
          ball,
          gravity,
          trajectory: recorder.finish(world.events),
          slot,
          captureTime,
          dropTime,
          rotorTime: Math.min(
            rotorTime,
            ...world.events.flatMap(e =>
              e.type === "impact" && e.surface !== "track" && e.surface !== "deflector" ? [e.time] : []
            )
          ),
        };
      }
      continue;
    }
    if (time > TIME_LIMIT[gravity]) {
      return null;
    }

    const inside = r > POCKET_INNER && r < POCKET_OUTER && y < (slot < 0 ? enterY : leaveY);
    const over = inside ? frets.slotAt(x, z) : -1;
    if (over !== slot) {
      if (slot >= 0) {
        world.events.push({ type: "leave", time, slot });
      }
      if (over >= 0) {
        world.events.push({ type: "enter", time, slot: over });
      }
      slot = over;
    }
    if (slot >= 0) {
      // 仕切りを越えるには、中心がてっぺん + 半径まで上がる必要がある。
      // 盤から見た力学的エネルギー（遠心力の分を含む）がそれに届かなければ、もう出られない
      const wx = world.wx;
      const wy = world.wy + omega;
      const wz = world.wz;
      const energy =
        0.5 * relative + 0.2 * radius * radius * (wx * wx + wy * wy + wz * wz) + g * y - 0.5 * omega * omega * r * r;
      const barrier = g * radius - 0.5 * omega * omega * POCKET_OUTER * POCKET_OUTER;
      if (energy < barrier - g * radius * 0.03) {
        captureTime = time;
        world.events.push({ type: "capture", time, slot });
      }
    }
  }
};

/** 決着するまで試す。失敗した回は、どのポケットの近くにいたかを見ずに捨て、すべての乱数を引き直す */
export const simulateSpin = ({ geometry, ...input }: SpinInput): SpinResult => {
  for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts++) {
    const result = runSpin(geometry, drawSpinStart(input), input);
    if (result) {
      return { ...result, attempts };
    }
  }
  throw new Error("spin did not settle");
};

/** 時刻 t に球の真下にあるポケット（盤に固定した番号） */
export const pocketUnder = (x: number, z: number, rotorAngle: number, pockets: number): number => {
  const turns = (Math.atan2(z, x) - rotorAngle) / TAU;
  return Math.floor((turns - Math.floor(turns)) * pockets) % pockets;
};
