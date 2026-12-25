import { BallWorld, HoledDish, RevolutionSurface, RotorFrame } from "../../physics/ball";
import { randomAngle } from "../../physics/rng";
import { TrajectoryRecorder } from "../../physics/trajectory";
import { type Rng, SAMPLE_STRIDE, type SimEvent, type Trajectory } from "../../physics/types";
import type { BallKind } from "../ball-game/tuning";
import { type BoardVolley, SAMPLE_DT, simulateVolley } from "./board";
import { type BallState, type ChuteSegment, type DishPace, rollFromDish, rollFromPocket } from "./chute";
import {
  BALL_RADIUS,
  BOARD_TILT,
  boardDirection,
  boardPoint,
  cupFloor,
  DISH,
  DISH_CENTERS,
  dishEntry,
  type DishSpec,
  dishProfile,
  lipHeight,
  MATERIALS,
  type NailLayout,
  type Point3,
} from "./geometry";
import { type Assignment, drawAssignment, type PachinkoTable } from "./layout";

// 発射から当たりまでを先に全部計算する。当選は「どの口に入り、最後にどの穴へ落ちたか」だけで決まる。
//
// 公平さの根拠: 口と穴が指すのは選択肢ではなく「席」で、席順はゲームごとに一様乱数で引く（layout.ts）。
// 釘と強さで口がどれだけ偏っても、当たる席に誰が座っているかは等しい確率になる。
// そのために、物理の計算（simulatePhysics）には席順を渡さない。止まらない・発散した計算を捨てる判断も、
// この中だけで済ませる。
//
// 皿そのものも、穴の数だけの回転対称で、最初の向きを一様乱数で引く。だから同じ口の中では、どの穴も等しい。

/** 皿の上はゆるい曲面を転がるだけなので、既定（1/4000 秒）より粗くてよい */
const DISH_STEP = 1 / 2400;
const DISH_TIME_LIMIT = 20;
/** 穴に落ちてからも記録を続ける時間。名前を出すまでの間（program.ts）も、皿を回し続けて見せる */
export const CAPTURE_TAIL = 2;
/** すり鉢の外周のこの割合まで入ったら、穴に差しかかったとみなす（外周ぎりぎりでの出入りを数えない） */
const ENCOUNTER_ENTER = 0.9;
/** 1 ゲームで計算し直す回数の上限。正常なら届かない */
const MAX_ATTEMPTS = 60;

/** 球が穴のまわりのすり鉢に入ってから、出るか落ちるまで */
export interface HoleEncounter {
  slot: number;
  enter: number;
  /** 離れた時刻。落ちたなら確定した時刻 */
  exit: number;
  /** 皿の一番低い高さに置いた球から、どれだけ沈んだかの最大（m）。穴の縁でおよそ funnelDepth */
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

// ---------------------------------------------------------------------------
// クルーン

export interface DishInput {
  holes: number;
  /** 皿の最初の向き。公平さのため、必ず一様乱数で、他の値とは独立に決める */
  phase: number;
  omega: number;
  /** 樋の終わりでの速さ */
  entrySpeed: number;
  ball: BallKind;
}

/** 皿の当たり判定。どの穴も同じ形・同じ素材 */
export const createDishColliders = (holes: number, frame: RotorFrame, ball: BallKind, spec: DishSpec = DISH) => {
  const materials = MATERIALS[ball];
  const dish = new HoledDish({
    surface: "dish",
    material: materials.dish,
    ballRadius: BALL_RADIUS,
    profile: dishProfile(spec),
    frame,
    holes: { count: holes, ringRadius: spec.ringRadius, radius: spec.holeRadius, depth: 0.03 },
    ripple: { height: spec.rippleHeight, ringRadius: spec.valleyRadius, halfWidth: spec.rippleHalfWidth },
    countersink: { radius: spec.funnelRadius, depth: spec.funnelDepth, flatness: spec.funnelFlatness },
  });
  const cups = new RevolutionSurface({
    surface: "dish",
    material: materials.cup,
    ballRadius: BALL_RADIUS,
    profile: [
      [spec.ringRadius - spec.holeRadius * 1.5, cupFloor(spec)],
      [spec.ringRadius + spec.holeRadius * 1.5, cupFloor(spec)],
    ],
    oriented: true,
    frame,
  });
  return { dish, cups };
};

/** 入口から穴に落ちるまで。時間内に落ちなければ null */
export const simulateDish = (
  { holes, phase, omega, entrySpeed, ball }: DishInput,
  spec: DishSpec = DISH
): DishSegment | null => {
  const frame = new RotorFrame({ angle: phase, omega });
  const { dish, cups } = createDishColliders(holes, frame, ball, spec);
  const { position, direction } = dishEntry(spec);
  const [vx, vy, vz] = direction.map(part => part * entrySpeed);
  const world = new BallWorld({ radius: BALL_RADIUS, colliders: [dish, cups], maxStep: DISH_STEP })
    .setPosition(...position)
    // 皿はこの逆の向きに回す
    .setVelocity(vx, vy, vz)
    .setSpin(vz / BALL_RADIUS, 0, -vx / BALL_RADIUS);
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
    if (current && distance > spec.funnelRadius) {
      current.exit = time;
      slotEvents.push({ type: "leave", time, slot: current.slot });
      current = null;
    }
    if (!current && distance < spec.funnelRadius * ENCOUNTER_ENTER) {
      // nearestHole は 0 番を -0 で返すことがある
      const slot = dish.nearestHole(world.x, world.z) || 0;
      current = { slot, enter: time, exit: time, depth: 0, captured: false };
      encounters.push(current);
      slotEvents.push({ type: "enter", time, slot: current.slot });
    }
    if (!current) continue;
    current.depth = Math.max(current.depth, BALL_RADIUS - world.y);
    // 中心が縁より半径の半分も下がれば、壁は横にしか押さないので出られない
    if (world.y < lipHeight(spec) - 0.5 * BALL_RADIUS) {
      const { slot } = current;
      current.exit = time;
      current.captured = true;
      slotEvents.push({ type: "capture", time, slot });
      while (world.time < time + CAPTURE_TAIL) {
        world.advance(SAMPLE_DT);
        recorder.push(world, frame.angle);
      }
      if (!world.finite || world.y > lipHeight(spec) || (dish.nearestHole(world.x, world.z) || 0) !== slot) return null;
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

/** 皿へ入る条件。位相は、入る勢いとも他の何とも無関係に引く */
export const drawDishInput = (holes: number, entrySpeed: number, ball: BallKind, rng: Rng): DishInput => ({
  holes,
  phase: randomAngle(rng),
  omega: DISH_OMEGA,
  entrySpeed,
  ball,
});

/** 記録の最後（または index 番目）での、球の位置と速度 */
const stateAt = ({ samples, sampleCount, sampleDt }: Trajectory, index = sampleCount - 1) => {
  const o = index * SAMPLE_STRIDE;
  const at = (offset: number): Point3 => [samples[offset], samples[offset + 1], samples[offset + 2]];
  const position = at(o);
  const before = at(o - SAMPLE_STRIDE);
  const velocity: Point3 = [
    (position[0] - before[0]) / sampleDt,
    (position[1] - before[1]) / sampleDt,
    (position[2] - before[2]) / sampleDt,
  ];
  return { position, velocity, spin: [samples[o + 3], samples[o + 4], samples[o + 5], samples[o + 6]] as const };
};

/** 入賞した瞬間の球（台の座標） */
const pocketState = ({ balls, entry }: BoardVolley): BallState => {
  const { position, velocity, spin } = stateAt(balls[entry.ball].trajectory);
  // 盤面を寝かせた回転（x 軸まわり）を、球の姿勢にも掛ける
  const c = Math.cos(-BOARD_TILT / 2);
  const s = Math.sin(-BOARD_TILT / 2);
  const [x, y, z, w] = spin;
  return {
    position: boardPoint(position),
    velocity: boardDirection(velocity),
    spin: [c * x + s * w, c * y - s * z, c * z + s * y, c * w - s * x],
  };
};

/** 1 段目の穴に落ちた瞬間の球（台の座標） */
const dropState = ({ trajectory, captureTime }: DishSegment): BallState => {
  const { position, ...rest } = stateAt(trajectory, Math.round(captureTime / trajectory.sampleDt));
  const [x, y, z] = DISH_CENTERS[0];
  return { ...rest, position: [position[0] + x, position[1] + y, position[2] + z] };
};

// ---------------------------------------------------------------------------
// 1 ゲーム

export interface PhysicsInput {
  table: PachinkoTable;
  nails: NailLayout;
  /** 打ち出しの強さ 0〜1 */
  power: number;
  quick: boolean;
  /** 球の種類。変わるのは弾み方だけで、どの釘・口・穴にも同じ値で当たる */
  ball: BallKind;
  rng: Rng;
}

/** 打ち出しから穴に落ちるまでの、球の動きのすべて。選択肢のことは何も知らない */
export interface PachinkoPhysics {
  volley: BoardVolley;
  /** 入賞した 1 個が通った皿 */
  dishes: readonly DishSegment[];
  /** それぞれの皿へ入るまでの樋 */
  chutes: readonly ChuteSegment[];
  /** 落ちた葉。table.pockets[volley.entry.pocket].leaves の添字 */
  leaf: number;
  /** 当たった席 */
  position: number;
  /** 丸ごと捨ててやり直した回数 */
  discarded: number;
}

export interface PachinkoRun extends PachinkoPhysics {
  table: PachinkoTable;
  /** このゲームで使った球 */
  ball: BallKind;
  assignment: Assignment;
  /** 当たった選択肢 */
  winner: number;
}

/** どこかで止まらなければ null */
const attempt = ({
  table,
  nails,
  power,
  quick,
  ball,
  rng,
}: PhysicsInput): Omit<PachinkoPhysics, "discarded"> | null => {
  const volley = simulateVolley({ nails, power, ball, rng });
  if (!volley) return null;
  const { stages, leaves } = table.pockets[volley.entry.pocket];
  const dishes: DishSegment[] = [];
  const chutes: ChuteSegment[] = [];
  let leaf = 0;
  for (const [stage, holes] of stages.entries()) {
    const pace: DishPace = quick ? "quick" : stage === stages.length - 1 ? "final" : "first";
    const chute =
      stage === 0
        ? rollFromPocket(volley.entry.pocket, pocketState(volley), pace, rng)
        : rollFromDish(dropState(dishes[stage - 1]), pace, rng);
    const dish = simulateDish(drawDishInput(holes, chute.endSpeed, ball, rng));
    if (!dish) return null;
    chutes.push(chute);
    dishes.push(dish);
    leaf = leaf * holes + dish.slot;
  }
  return { volley, chutes, dishes, leaf, position: leaves[leaf] };
};

export const simulatePhysics = (input: PhysicsInput): PachinkoPhysics => {
  for (let discarded = 0; discarded < MAX_ATTEMPTS; discarded++) {
    const result = attempt(input);
    if (result) return { ...result, discarded };
  }
  throw new Error("pachinko simulation did not settle");
};

/** 1 ゲーム。席順は球の動きより先に、球の動きとは無関係に引く */
export const simulatePachinko = (input: PhysicsInput): PachinkoRun => {
  const { table, ball, rng } = input;
  const assignment = drawAssignment(table.optionCount, rng);
  const physics = simulatePhysics(input);
  return { ...physics, table, ball, assignment, winner: assignment[physics.position] };
};
