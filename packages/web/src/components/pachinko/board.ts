import {
  BallWorld,
  type Collider,
  type ContactSink,
  type Material,
  type Mover,
  PinField,
  type SpinBody,
  WallChain,
  Windmill,
} from "../../physics/ball";
import { BallGroup } from "../../physics/ballGroup";
import { randomAngle, randomRange } from "../../physics/rng";
import { TrajectoryRecorder } from "../../physics/trajectory";
import type { ImpactEvent, Rng, SurfaceKind, Trajectory } from "../../physics/types";
import type { BallKind } from "../ball-game/tuning";
import {
  BALL_RADIUS,
  BOARD_GRAVITY,
  BUMPER,
  EXIT_Y,
  GATE,
  GATE_ANGLE,
  INNER_WALL,
  LAUNCH_ANGLE,
  LAUNCH_POINT,
  MATERIALS,
  type NailLayout,
  OUTER_WALL,
  POCKET,
  POCKET_CUPS,
  POCKETS,
  RAIL_HALF,
  RAIL_RADIUS,
  SHUTTER,
  SHUTTER_ROOF,
  shutterDepth,
  WINDMILL,
  WINDMILLS,
} from "./geometry";

// 釘の盤面。同じ強さで打ち続け、3 つの入賞口のどれかに最初の 1 個が入ったら、打ち止めて全部の口を閉じる。
// 釘と強さは、どの口に入りやすいかを本当に左右する。それでも公平なのは、口と選択肢の対応を
// ゲームごとに一様乱数で引くから（layout.ts）。ここには選択肢のことを何も渡さない。

export const SAMPLE_DT = 1 / 240;
/** 打ち出しの間隔（秒） */
export const FIRE_INTERVAL = 0.6;
/** これだけ打っても入らなければ、打ち出した全部を捨ててやり直す */
export const MAX_VOLLEY_BALLS = 40;
/** 1 個がこれより長く盤面に残ったら、引っかかったとみなす */
const BALL_TIME_LIMIT = 10;

export interface BoardBall {
  /** 打ち出した時刻（盤面の時計、秒） */
  fireTime: number;
  /** 入賞した、またはアウト口へ消えた時刻（盤面の時計） */
  exitTime: number;
  /** 弁を抜けて盤面に出た時刻（盤面の時計）。抜けないまま落ちたら null */
  gateTime: number | null;
  entered: boolean;
  /** 軌跡とイベントの時刻は fireTime を 0 とする */
  trajectory: Trajectory;
}

/** 1 回の打ち出し。盤面の時計は、1 個目を打った瞬間が 0 */
export interface BoardVolley {
  /** 打ち出した順。入賞するのは必ず 1 個だけ */
  balls: readonly BoardBall[];
  entry: {
    /** balls の番号 */
    ball: number;
    /** POCKETS の番号 */
    pocket: number;
    time: number;
    speed: number;
  };
  /** ふたがせり上がり始める時刻。位置は shutterDepth(時刻 − shutterTime, その口に入賞したか) */
  shutterTime: number;
  /** 風車ごとの角度の記録。0 から duration まで sampleDt ごと */
  windmills: readonly Float32Array[];
  sampleDt: number;
  /** 最後の球が消えるまで */
  duration: number;
  nails: NailLayout;
}

/** 内レールの先の弁。押し戻す側にだけ働くので、球ごとに持ち、その球が抜けたら閉じる */
class ReturnGate extends WallChain {
  closed = false;
  override query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    if (this.closed) super.query(x, y, z, reach, sink);
  }
}

/** 前計算が重いものを、球の種類ごとに 1 度だけ作る */
const oncePerBall = <T>(create: (ball: BallKind) => T) => {
  const made = new Map<BallKind, T>();
  return (ball: BallKind): T => {
    const value = made.get(ball) ?? create(ball);
    made.set(ball, value);
    return value;
  };
};

const shutterRoof = oncePerBall(
  ball =>
    new WallChain({
      material: MATERIALS[ball].rail,
      points: SHUTTER_ROOF,
      ballRadius: BALL_RADIUS,
      halfThickness: POCKET.wallHalf,
    })
);

/** 入賞口のふた。せり上がる速さも球に伝える */
class Shutter implements Collider, Mover, ContactSink {
  readonly surface: SurfaceKind = "wall";
  readonly material: Material;
  readonly mover = this;
  private readonly roof: WallChain;
  private closeTime = Infinity;
  private entered = false;
  private offset = 0;
  private speed = 0;
  private sink: ContactSink | null = null;

  constructor(
    private readonly pocket: number,
    ball: BallKind
  ) {
    this.material = MATERIALS[ball].rail;
    this.roof = shutterRoof(ball);
  }

  close(time: number, entered: boolean) {
    this.closeTime = time;
    this.entered = entered;
  }

  advanceTo(time: number): void {
    const elapsed = time - this.closeTime;
    const moving = elapsed >= 0 && elapsed < SHUTTER.seconds;
    this.speed = moving ? shutterDepth(0, this.entered) / SHUTTER.seconds : 0;
    this.offset = -shutterDepth(elapsed, this.entered);
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    if (this.closeTime === Infinity) return;
    this.sink = sink;
    const { x: px, y: py } = POCKETS[this.pocket];
    this.roof.query(x - px, y - py - this.offset, z, reach, this);
  }

  add(dist: number, nx: number, ny: number, nz: number): void {
    this.sink?.add(dist, nx, ny, nz, 0, this.speed, 0, 0, 0, 0);
  }
  attach(body: SpinBody, lx: number, ly: number): void {
    this.sink?.attach(body, lx, ly);
  }
  label(surface: SurfaceKind): void {
    this.sink?.label(surface);
  }
}

/** 状態を持たない壁 */
const staticWalls = oncePerBall((ball): readonly Collider[] => {
  const { rail, rubber } = MATERIALS[ball];
  return [
    new WallChain({ material: rail, points: OUTER_WALL, ballRadius: BALL_RADIUS }),
    new WallChain({ material: rail, points: INNER_WALL, ballRadius: BALL_RADIUS, halfThickness: RAIL_HALF }),
    ...POCKET_CUPS.map(
      points => new WallChain({ material: rail, points, ballRadius: BALL_RADIUS, halfThickness: POCKET.wallHalf })
    ),
    new PinField({ surface: "wall", material: rubber, pins: [BUMPER], ballRadius: BALL_RADIUS }),
  ];
});

/** 釘の探索表は作るのに数 ms かかるので、レイアウトと球の種類ごとに 1 度だけ作る */
const nailFields = oncePerBall(() => new WeakMap<NailLayout, PinField>());
/** 釘を動かした直後や球を替えた直後に呼んでおくと、打ち出しのときに待たせない（呼ばなくても動く） */
export const prepareNails = (nails: NailLayout, ball: BallKind): PinField => {
  const fields = nailFields(ball);
  let field = fields.get(nails);
  if (!field) {
    field = new PinField({ material: MATERIALS[ball].nail, pins: nails, ballRadius: BALL_RADIUS });
    fields.set(nails, field);
  }
  return field;
};

/**
 * 打ち出しの速さ。弱いとレールを越えてすぐ左へ、強いと右の返しゴムの手前へ落ちる。
 * これより幅を広げると、両端の強さでは釘に関係なく片側の口にばかり入る
 */
const SPEED_MIN = 1.38;
const SPEED_RANGE = 0.18;
/** 同じ強さで打っても残る、ばねと球のばらつき */
const SPEED_JITTER = 0.03;
const launchSpeed = (power: number, rng: Rng) =>
  SPEED_MIN + SPEED_RANGE * Math.min(1, Math.max(0, power)) + randomRange(rng, -SPEED_JITTER, SPEED_JITTER);

const inPocket = ({ x, y }: { x: number; y: number }, pocket: { x: number; y: number }) =>
  Math.abs(x - pocket.x) < POCKET.halfWidth && y < pocket.y - POCKET.entryDepth && y > pocket.y - POCKET.depth;

interface LiveBall {
  world: BallWorld;
  gate: ReturnGate;
  recorder: TrajectoryRecorder;
  fireTime: number;
  gateTime: number | null;
}

export interface VolleyInput {
  nails: NailLayout;
  /** 打ち出しの強さ 0〜1 */
  power: number;
  ball: BallKind;
  rng: Rng;
}

/**
 * 1 個が入賞するまで打ち続け、残りの球が落ちきるまでを計算する。
 * 上限まで打っても入らない・引っかかった・発散したときは null（呼び出し側が、丸ごと捨てて打ち直す）
 */
export const simulateVolley = ({ nails, power, ball: kind, rng }: VolleyInput): BoardVolley | null => {
  const materials = MATERIALS[kind];
  const windmills = WINDMILLS.map(
    ({ x, y }) =>
      new Windmill({
        ...WINDMILL,
        center: [x, y],
        material: materials.windmill,
        angle: randomAngle(rng),
        inertia: 5e-7,
        damping: 0.6,
      })
  );
  const shutters = POCKETS.map((_, pocket) => new Shutter(pocket, kind));
  const shared: readonly Collider[] = [prepareNails(nails, kind), ...staticWalls(kind), ...shutters, ...windmills];
  const group = new BallGroup({ ...materials.ball, movers: [...windmills, ...shutters] });
  const angles: number[][] = windmills.map(windmill => [windmill.angle]);

  const live: LiveBall[] = [];
  const balls: BoardBall[] = [];
  const order = new Map<BallWorld, number>();
  let entry: BoardVolley["entry"] | null = null;

  const fire = (fireTime: number) => {
    const gate = new ReturnGate({
      material: materials.rail,
      points: GATE,
      ballRadius: BALL_RADIUS,
      halfThickness: RAIL_HALF,
    });
    const speed = launchSpeed(power, rng);
    const world = new BallWorld({
      radius: BALL_RADIUS,
      gravity: BOARD_GRAVITY,
      colliders: [...shared, gate],
      sharedMovers: true,
      maxStep: 1 / 2400,
    })
      .setPosition(...LAUNCH_POINT, 0)
      .setVelocity(speed * Math.sin(LAUNCH_ANGLE), -speed * Math.cos(LAUNCH_ANGLE), 0);
    const recorder = new TrajectoryRecorder({ sampleDt: SAMPLE_DT, expectedDuration: 4 });
    recorder.push(world, 0);
    group.add(world);
    order.set(world, order.size);
    live.push({ world, gate, recorder, fireTime, gateTime: null });
  };

  const finish = ({ world, recorder, fireTime, gateTime }: LiveBall, exitTime: number, entered: boolean) => {
    group.remove(world);
    balls[order.get(world) ?? 0] = {
      fireTime,
      exitTime,
      gateTime,
      entered,
      trajectory: recorder.finish(world.events.map(event => ({ ...event, time: event.time - fireTime }))),
    };
  };

  const fireEvery = Math.round(FIRE_INTERVAL / SAMPLE_DT);
  for (let tick = 0; ; tick++) {
    const now = tick * SAMPLE_DT;
    if (!entry && tick % fireEvery === 0) {
      if (order.size === MAX_VOLLEY_BALLS) return null;
      fire(now);
    }
    group.advance(SAMPLE_DT);
    const time = now + SAMPLE_DT;
    windmills.forEach((windmill, i) => angles[i].push(windmill.angle));
    if (windmills.some(({ angle }) => !Number.isFinite(angle))) return null;
    for (let i = live.length - 1; i >= 0; i--) {
      const ball = live[i];
      const { world, gate, recorder } = ball;
      if (!world.finite || time - ball.fireTime > BALL_TIME_LIMIT) return null;
      recorder.push(world, 0);
      if (!gate.closed && world.x > (RAIL_RADIUS + 2 * BALL_RADIUS) * Math.cos(GATE_ANGLE) + BALL_RADIUS * 1.5) {
        gate.closed = true;
        ball.gateTime = time;
      }
      const pocket: number = entry ? -1 : POCKETS.findIndex(p => inPocket(world, p));
      if (pocket >= 0) {
        entry = { ball: order.get(world) ?? 0, pocket, time, speed: world.speed };
        shutters.forEach((shutter, i) => shutter.close(time, i === pocket));
      } else if (world.y >= EXIT_Y) {
        continue;
      }
      finish(ball, time, pocket >= 0);
      live.splice(i, 1);
    }
    if (entry && live.length === 0) {
      return {
        balls,
        entry,
        shutterTime: entry.time,
        windmills: angles.map(channel => Float32Array.from(channel)),
        sampleDt: SAMPLE_DT,
        duration: time,
        nails,
      };
    }
  }
};

export type BoardImpact = ImpactEvent & { ball: number };

/** 全部の球の衝突を、盤面の時計で時刻順に並べる（音と火花用） */
export const boardImpacts = ({ balls }: BoardVolley): BoardImpact[] =>
  balls
    .flatMap(({ fireTime, trajectory }, ball) =>
      trajectory.events.flatMap(event =>
        event.type === "impact" ? [{ ...event, time: event.time + fireTime, ball }] : []
      )
    )
    .sort((a, b) => a.time - b.time);
