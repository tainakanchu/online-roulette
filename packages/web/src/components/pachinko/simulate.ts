import {
  BallWorld,
  type Collider,
  type ContactSink,
  HoledDish,
  PinField,
  RevolutionSurface,
  RotorFrame,
  WallChain,
  Windmill,
} from "../../physics/ball";
import { randomAngle, randomRange } from "../../physics/rng";
import { TrajectoryRecorder } from "../../physics/trajectory";
import type { Rng, SimEvent, Trajectory } from "../../physics/types";
import {
  BALL_RADIUS,
  BOARD_GRAVITY,
  BUMPER,
  CUP_FLOOR_Y,
  DISH,
  DISH_ENTRY_ANGLE,
  type DishSpec,
  dishProfile,
  EXIT_Y,
  FIELD_RADIUS,
  GATE,
  GATE_ANGLE,
  INNER_WALL,
  LAUNCH_ANGLE,
  MATERIALS,
  NAILS,
  OUTER_WALL,
  RAIL_HALF,
  RAIL_RADIUS,
  WINDMILL,
  WINDMILLS,
} from "./geometry";
import { type PachinkoLayout, REPLAY } from "./layout";

// 発射から当たりまでを先に全部計算する。当選を決めるのは「最後にどの穴へ落ちたか」だけ。
//
// 公平さの根拠: 皿は穴の数だけの回転対称で、最初の向き（位相）は [0, 2π) の一様乱数を他から独立に引く。
// だから釘・打ち出しの強さ・入る位置がどう偏っていても、どの穴に落ちる確率も等しい。
// 止まらない・発散した球は、どの穴の近くにいたかを見ずに、その球を丸ごと捨てて打ち直す。

const SAMPLE_DT = 1 / 240;
/** 皿の上はゆるい曲面を転がるだけなので、既定（1/4000 秒）より粗くてよい */
const DISH_STEP = 1 / 2400;
const BOARD_TIME_LIMIT = 14;
const DISH_TIME_LIMIT = 20;
/** 穴に落ちてから、受け皿の中で落ち着くまで記録を続ける時間 */
const CAPTURE_TAIL = 1.1;
/** 1 ゲームで計算し直す回数の上限。正常なら届かない */
const MAX_ATTEMPTS = 400;

export interface BoardSegment {
  trajectory: Trajectory;
  /** 風車ごとの角度の記録（trajectory と同じ間隔） */
  windmills: readonly Float32Array[];
  /** 盤面を抜けたときの速さ */
  exitSpeed: number;
}

/** 球が穴の上に差しかかってから、離れるか落ちるまで */
export interface HoleEncounter {
  slot: number;
  enter: number;
  /** 離れた時刻。落ちたなら確定した時刻 */
  exit: number;
  /** 縁より沈んだ深さの最大（m）。球の半径を超えると、もう出られない */
  depth: number;
  captured: boolean;
}

export interface DishSegment {
  holes: number;
  trajectory: Trajectory;
  encounters: readonly HoleEncounter[];
  captureTime: number;
  slot: number;
  /** 皿の角速度（rad/s、一定） */
  omega: number;
}

/** 打ち出した 1 球。穴に落ちるまで（もう一球なら option は null） */
export interface PachinkoBall {
  board: BoardSegment;
  dishes: readonly DishSegment[];
  leaf: number;
  option: number | null;
}

export interface PachinkoRun {
  /** 最後の 1 球が当たり。それより前はすべて「もう一球」 */
  balls: readonly PachinkoBall[];
  winner: number;
  /** 止まらずに捨てた球の数 */
  discarded: number;
}

// ---------------------------------------------------------------------------
// 釘の盤面

/** 内レールの先の弁。球が盤面に出たら閉じる */
class ReturnGate extends WallChain {
  closed = false;
  override query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    if (this.closed) super.query(x, y, z, reach, sink);
  }
}

/** 状態を持たない壁と釘。前計算が重いので 1 度だけ作る */
let boardColliders: readonly Collider[] | null = null;
const staticBoard = (): readonly Collider[] =>
  (boardColliders ??= [
    new PinField({ material: MATERIALS.nail, pins: NAILS, ballRadius: BALL_RADIUS }),
    new WallChain({ material: MATERIALS.rail, points: OUTER_WALL, ballRadius: BALL_RADIUS }),
    new WallChain({ material: MATERIALS.rail, points: INNER_WALL, ballRadius: BALL_RADIUS, halfThickness: RAIL_HALF }),
    new PinField({ surface: "wall", material: MATERIALS.rubber, pins: [BUMPER], ballRadius: BALL_RADIUS }),
  ]);

/** 打ち出しの速さ。弱くても必ずレールを越え、強いと右の返しゴムまで届く */
const launchSpeed = (power: number, rng: Rng) =>
  1.42 + 0.7 * Math.min(1, Math.max(0, power)) + randomRange(rng, -0.05, 0.05);

/** 抜けられなければ null */
export const simulateBoard = (power: number, rng: Rng): BoardSegment | null => {
  const windmills = WINDMILLS.map(
    ({ x, y }) =>
      new Windmill({
        ...WINDMILL,
        center: [x, y],
        material: MATERIALS.windmill,
        angle: randomAngle(rng),
        inertia: 5e-7,
        damping: 0.6,
      })
  );
  const gate = new ReturnGate({
    material: MATERIALS.rail,
    points: GATE,
    ballRadius: BALL_RADIUS,
    halfThickness: RAIL_HALF,
  });
  const middle = (FIELD_RADIUS + RAIL_RADIUS) / 2;
  const speed = launchSpeed(power, rng);
  const world = new BallWorld({
    radius: BALL_RADIUS,
    gravity: BOARD_GRAVITY,
    colliders: [...staticBoard(), gate, ...windmills],
  })
    .setPosition(middle * Math.cos(LAUNCH_ANGLE), middle * Math.sin(LAUNCH_ANGLE), 0)
    .setVelocity(speed * Math.sin(LAUNCH_ANGLE), -speed * Math.cos(LAUNCH_ANGLE), 0);
  const recorder = new TrajectoryRecorder({
    sampleDt: SAMPLE_DT,
    expectedDuration: 8,
    channels: windmills.length,
  });
  const record = () => {
    recorder.push(world, 0);
    windmills.forEach((windmill, i) => recorder.setChannel(i, windmill.angle));
  };
  record();
  while (world.time < BOARD_TIME_LIMIT) {
    world.advance(SAMPLE_DT);
    record();
    if (!world.finite) return null;
    if (!gate.closed && world.x > (RAIL_RADIUS + 2 * BALL_RADIUS) * Math.cos(GATE_ANGLE) + BALL_RADIUS * 1.5) {
      gate.closed = true;
    }
    if (world.y < EXIT_Y) {
      return {
        trajectory: recorder.finish(world.events),
        windmills: windmills.map((_, i) => recorder.channel(i)),
        exitSpeed: world.speed,
      };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------
// クルーン

export interface DishInput {
  holes: number;
  /** 皿の最初の向き。公平さのため、必ず一様乱数で、他の値とは独立に決める */
  phase: number;
  omega: number;
  entrySpeed: number;
  /** 進む向きの、接線から外へのずれ（ラジアン） */
  entryTilt: number;
  /** 入る方位 */
  entryAngle: number;
}

/** 皿の当たり判定。どの穴も同じ形・同じ素材 */
export const createDishColliders = (holes: number, frame: RotorFrame, spec: DishSpec = DISH) => {
  const dish = new HoledDish({
    surface: "dish",
    material: MATERIALS.dish,
    ballRadius: BALL_RADIUS,
    profile: dishProfile(spec),
    frame,
    holes: { count: holes, ringRadius: spec.ringRadius, radius: spec.holeRadius, depth: 0.03 },
    ripple: { height: spec.rippleHeight, ringRadius: spec.ringRadius, halfWidth: spec.rippleHalfWidth },
  });
  const cups = new RevolutionSurface({
    surface: "dish",
    material: MATERIALS.cup,
    ballRadius: BALL_RADIUS,
    profile: [
      [spec.ringRadius - spec.holeRadius * 1.5, CUP_FLOOR_Y],
      [spec.ringRadius + spec.holeRadius * 1.5, CUP_FLOOR_Y],
    ],
    oriented: true,
    frame,
  });
  return { dish, cups };
};

/** 入口から穴に落ちるまで。時間内に落ちなければ null */
export const simulateDish = (
  { holes, phase, omega, entrySpeed, entryTilt, entryAngle }: DishInput,
  spec: DishSpec = DISH
): DishSegment | null => {
  const frame = new RotorFrame({ angle: phase, omega });
  const { dish, cups } = createDishColliders(holes, frame, spec);
  const c = Math.cos(entryAngle);
  const s = Math.sin(entryAngle);
  const outward = entrySpeed * Math.sin(entryTilt);
  const along = entrySpeed * Math.cos(entryTilt);
  const world = new BallWorld({ radius: BALL_RADIUS, colliders: [dish, cups], maxStep: DISH_STEP })
    .setPosition(spec.entryRadius * c, dish.heightAt(spec.entryRadius, 0) + BALL_RADIUS * 1.15, spec.entryRadius * s)
    // θ の増える向き。皿はこの逆に回す
    .setVelocity(outward * c - along * s, 0, outward * s + along * c)
    .setSpin((along * c) / BALL_RADIUS, 0, (along * s) / BALL_RADIUS);
  const recorder = new TrajectoryRecorder({ sampleDt: SAMPLE_DT, expectedDuration: 14 });
  const encounters: HoleEncounter[] = [];
  const slotEvents: SimEvent[] = [];
  let current: HoleEncounter | null = null;
  recorder.push(world, frame.angle);
  while (world.time < DISH_TIME_LIMIT) {
    world.advance(SAMPLE_DT);
    recorder.push(world, frame.angle);
    if (!world.finite) return null;
    const { time } = world;
    const distance = dish.distanceToHole(world.x, world.z);
    if (current && distance > spec.holeRadius) {
      current.exit = time;
      slotEvents.push({ type: "leave", time, slot: current.slot });
      current = null;
    }
    if (!current && distance < spec.holeRadius * 0.9) {
      // nearestHole は 0 番を -0 で返すことがある
      const slot = dish.nearestHole(world.x, world.z) || 0;
      current = { slot, enter: time, exit: time, depth: 0, captured: false };
      encounters.push(current);
      slotEvents.push({ type: "enter", time, slot: current.slot });
    }
    if (!current) continue;
    current.depth = Math.max(current.depth, BALL_RADIUS - world.y);
    // 中心が縁より半径の半分も下がれば、壁は横にしか押さないので出られない
    if (world.y < -0.5 * BALL_RADIUS) {
      const { slot } = current;
      current.exit = time;
      current.captured = true;
      slotEvents.push({ type: "capture", time, slot });
      while (world.time < time + CAPTURE_TAIL) {
        world.advance(SAMPLE_DT);
        recorder.push(world, frame.angle);
      }
      if (!world.finite || world.y > 0 || (dish.nearestHole(world.x, world.z) || 0) !== slot) return null;
      return {
        holes,
        trajectory: recorder.finish([...world.events, ...slotEvents]),
        encounters,
        captureTime: time,
        slot,
        omega,
      };
    }
  }
  return null;
};

export const DISH_OMEGA = -1.5;

/** 皿に入る勢い。弱いほど周回が減って早く決まる（皿の形や摩擦は変えない） */
export type DishPace = "final" | "first" | "quick";
const ENTRY_SPEED: Record<DishPace, number> = { final: 0.62, first: 0.5, quick: 0.3 };

/** 皿へ入る条件を引く。位相は最初に、他と独立に引く */
export const drawDishInput = (holes: number, exitSpeed: number, pace: DishPace, rng: Rng): DishInput => {
  const phase = randomAngle(rng);
  return {
    holes,
    phase,
    omega: DISH_OMEGA,
    entrySpeed: ENTRY_SPEED[pace] + 0.1 * Math.min(1, exitSpeed) + randomRange(rng, -0.05, 0.05),
    // 皿の内側へ向けて入れる。楕円を描いて穴の列を何度も横切るので、縁をかすめる場面が増える
    entryTilt: randomRange(rng, -0.8, -0.6),
    entryAngle: DISH_ENTRY_ANGLE,
  };
};

// ---------------------------------------------------------------------------
// 1 ゲーム

export interface PachinkoInput {
  layout: PachinkoLayout;
  /** 打ち出しの強さ 0〜1 */
  power: number;
  quick: boolean;
  rng: Rng;
}

/** 1 球を最後まで計算する。どこかで止まらなければ null（球ごと捨てる） */
const simulateBall = ({ layout, power, quick, rng }: PachinkoInput): PachinkoBall | null => {
  const board = simulateBoard(power, rng);
  if (!board) return null;
  const dishes: DishSegment[] = [];
  let leaf = 0;
  for (const [stage, holes] of layout.stages.entries()) {
    const pace = quick ? "quick" : stage === layout.stages.length - 1 ? "final" : "first";
    const dish = simulateDish(drawDishInput(holes, board.exitSpeed, pace, rng));
    if (!dish) return null;
    dishes.push(dish);
    leaf = leaf * holes + dish.slot;
  }
  const option = layout.leaves[leaf];
  return { board, dishes, leaf, option: option === REPLAY ? null : option };
};

export const simulatePachinko = (input: PachinkoInput): PachinkoRun => {
  const balls: PachinkoBall[] = [];
  let discarded = 0;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const ball = simulateBall(input);
    if (!ball) {
      discarded++;
      continue;
    }
    balls.push(ball);
    // もう一球は必ず釘の盤面から。2 段目だけやり直すと、同じ組の選択肢が有利になる
    if (ball.option !== null) return { balls, winner: ball.option, discarded };
  }
  throw new Error("pachinko simulation did not settle");
};
