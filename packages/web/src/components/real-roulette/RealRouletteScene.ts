// ガチルーレットの 3D シーン。物理の計算はせず、simulate.ts の軌跡を再生するだけ。
// 盤の形は geometry.ts の寸法から作るので、当たり判定と見た目がずれない。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Point2 } from "../../physics/ball";
import { createPose, poseAt } from "../../physics/trajectory";
import type { ImpactEvent } from "../../physics/types";
import { createEventCursor, createPlayback, type EventCursor, type Playback } from "../ball-game/director";
import type { BallGameSound } from "../ball-game/sound";
import {
  type BallFinish,
  type BallMesh,
  CameraRig,
  CoinShower,
  createBall,
  createLabelAtlas,
  createLabelMaterial,
  disposeObject3D,
  distanceToFit,
  loadLabelFont,
  prefersReducedMotion,
  setBallFinish,
  SparkField,
  Stage,
} from "../ball-game/stageKit";
import type { BallKind } from "../ball-game/tuning";
import {
  createWheelGeometry,
  FRET_HALF_THICKNESS,
  POCKET_INNER,
  POCKET_OUTER,
  RIM_OUTER,
  RING_OUTER,
  ringHeight,
  type WheelGeometry,
} from "./geometry";
import { pocketColor, type WheelLayout } from "./layout";
import type { SpinCue, SpinPlan } from "./presentation";
import { pocketUnder, type SpinResult } from "./simulate";

const TAU = Math.PI * 2;
const BACKGROUND = "#0b0714";
const GOLD = "#e8b04a";
const FOV = 32;
/** 待機中に盤がゆっくり回る速さ（rad/s） */
const IDLE_OMEGA = -0.35;
/** 待機中の角度から計算上の初期位相へ、違和感なくつなぐ時間（秒） */
const ALIGN_SECONDS = 1.8;
/** 球受けから溝へ飛び出す時間（秒） */
const HOP_SECONDS = 0.28;
/** 発射から回転盤に触れるまでに、少なくともかける時間（秒）。重力が強いとすぐ落ちるので、足りない分は球受けで待つ */
const MIN_APPROACH_SECONDS = 0.9;
/** 確定してから盤が惰性で止まるまでの時定数（秒） */
const COAST_SECONDS = 1.1;
/** 球の下のポケット名を書き換える間隔（秒）。速すぎると読めない */
const POCKET_NOTICE_SECONDS = 0.085;
const REPLAY_RATE = 0.45;

const POCKET_COLORS = { red: "#b80f1f", black: "#141318", green: "#0b7d43" } as const;

/** 標準の球は、本物のルーレットと同じ白い球で見せる */
const BALL_FINISHES: Record<BallKind, BallFinish> = { steel: "ivory", super: "super", heavy: "heavy" };

const BULBS = 48;
const BULB_RING = RIM_OUTER - 0.0135;
const RIM_TOP = 0.079;
/** 球受け（待機中の球の置き場）。手前右の縁 */
const CUP = { angle: Math.PI * 0.32, r: 0.383 };

export interface SceneListener {
  /** 球の真下のポケットが変わった（-1 = 表示なし） */
  onPocket(slot: number): void;
  onCue(cue: SpinCue, isReplay: boolean): void;
  onSlowMotion(active: boolean): void;
  /** 確定の余韻が終わり、結果を見せるとき */
  onSettled(isReplay: boolean): void;
  /** 描画が止まり、戻らなかった。シーンを作り直すこと */
  onContextGone(): void;
}

interface Playing {
  spin: SpinResult;
  playback: Playback;
  wall: number;
  time: number;
  impacts: EventCursor<ImpactEvent>;
  cues: EventCursor<SpinCue>;
  isReplay: boolean;
  /** 台は 90° 回しても同じ形なので、盤と球をまとめてこの角度だけ回して見せられる */
  turn: number;
  /** 待機中の角度との差（再生の初めに 0 へ近づける） */
  alignFrom: number;
  alignSpeed: number;
  alignSeconds: number;
  /** 軌跡が始まる前に球受けで待つ長さ（秒）。その間の time は負 */
  wait: number;
  /** 球がもうポケットから出られない */
  settled: boolean;
  /** 確定してから結果を見せるまでの残り（秒）。球が落ち着くのを黙って見せる */
  revealIn: number;
  revealed: boolean;
  /** 軌跡が終わった後に惰性で回った角度と、その速さ */
  coast: number;
  coastOmega: number;
  lastPocketAt: number;
  /** 発射直後と、溝を離れるときの速さ（m/s）。失速の具合を測る目盛り */
  launchSpeed: number;
  dropSpeed: number;
}

type Shot = "idle" | "orbit" | "drop" | "chase" | "winner";

/** 発射直後に低い位置から見せる長さ（秒）と、周回に占める割合の上限 */
const LOW_SHOT_SECONDS = 2.4;
const LOW_SHOT_SHARE = 0.4;

const speedPoses = [createPose(), createPose()] as const;
/** 軌跡のその時刻での、球の水平方向の速さ（m/s） */
const ballSpeedAt = ({ trajectory }: SpinResult, time: number) => {
  const [a, b] = speedPoses;
  const from = Math.min(Math.max(0, time - 0.02), trajectory.duration - 0.04);
  poseAt(trajectory, from, a);
  poseAt(trajectory, from + 0.04, b);
  return Math.hypot(b.x - a.x, b.z - a.z) / 0.04;
};

const makeWoodTexture = (base: string, dark: string, light: string, repeat: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 1024, 256);
  // 継ぎ目が出ないよう、整数周期の波で木目を描く
  for (let i = 0; i < 190; i++) {
    const y = Math.random() * 256;
    const wave = 1 + Math.floor(Math.random() * 3);
    const phase = Math.random() * TAU;
    const sway = 2 + Math.random() * 7;
    ctx.strokeStyle = Math.random() < 0.68 ? dark : light;
    ctx.globalAlpha = 0.05 + Math.random() * 0.2;
    ctx.lineWidth = 0.6 + Math.random() * 2.6;
    ctx.beginPath();
    for (let x = 0; x <= 1024; x += 16) {
      ctx.lineTo(x, y + Math.sin((x / 1024) * TAU * wave + phase) * sway);
    }
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat, 1);
  texture.anisotropy = 4;
  return texture;
};

const lacquer = (map: THREE.Texture) =>
  new THREE.MeshPhysicalMaterial({ map, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.12 });

/** 内 → 外の順の [r, y] を回した面。表（上側）が外を向くように、逆順にして渡す */
const lathe = (profile: readonly Point2[], segments: number) =>
  new THREE.LatheGeometry(
    [...profile].reverse().map(([r, y]) => new THREE.Vector2(r, y)),
    segments
  );

/** 円筒座標の格子 (角度 × 折れ線) から扇形の面を作る。角のある所で陰影がなめらかにつながらないよう、面ごとに分ける */
const sector = (from: number, to: number, a: Point2, b: Point2, steps: number, color?: THREE.Color) => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nr = -(b[1] - a[1]) / length;
  const ny = (b[0] - a[0]) / length;
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    for (const [j, [r, y]] of [a, b].entries()) {
      positions.push(r * c, y, r * s);
      normals.push(nr * c, ny, nr * s);
      uvs.push(i / steps, j);
    }
    if (i < steps) {
      const k = i * 2;
      index.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  if (color) {
    const colors = Array.from({ length: positions.length / 3 }, () => [color.r, color.g, color.b]).flat();
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  }
  geometry.setIndex(index);
  return geometry;
};

const merge = (geometries: THREE.BufferGeometry[]) => {
  const merged = mergeGeometries(geometries);
  geometries.forEach(geometry => geometry.dispose());
  return merged;
};

const damp = (value: number, goal: number, rate: number, delta: number) =>
  goal + (value - goal) * Math.exp(-rate * delta);

/** goal を、value に一番近い同じ向きの角度に直す */
const nearAngle = (goal: number, value: number) => goal - Math.round((goal - value) / TAU) * TAU;

export class RealRouletteScene {
  private readonly stage: Stage;
  private readonly rig: CameraRig;
  private readonly reducedMotion = prefersReducedMotion();
  /** 盤と球。台に対して 90° 刻みで回せる */
  private readonly play = new THREE.Group();
  private rotor: THREE.Group | null = null;
  private ball: BallMesh | null = null;
  /** 今見せている球と、次に投げる球。結果とリプレイを見せている間は違うことがある */
  private shownBall: BallKind = "steel";
  private nextBall: BallKind = "steel";
  private geometry: WheelGeometry | null = null;
  private highlight: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
  private readonly bulbs: THREE.InstancedMesh;
  private readonly sparks = new SparkField(220, 1.6);
  private readonly coins = new CoinShower(70, { radius: 0.011, gravity: 2.2, floorY: 0.012, life: 3.4 });
  private readonly segments: number;
  private playing: Playing | null = null;
  private idleAngle = Math.random() * TAU;
  private readonly pose = createPose();
  private readonly ballQuaternion = new THREE.Quaternion();
  private readonly turnQuaternion = new THREE.Quaternion();
  private readonly ballWorld = new THREE.Vector3();
  private readonly previousBall = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private charge = 0;
  private clock = 0;
  private slot = -1;
  private slow = false;
  private glow = 0;
  // カメラ（注視点・向き・見下ろす角度・写す幅を、それぞれなめらかに追う）
  private readonly look = { x: 0, y: 0, z: 0.012, psi: Math.PI / 2, elevation: 1.1, width: 0.82 };
  private readonly rate = { value: 2 };

  static async create(container: HTMLElement, listener: SceneListener) {
    await loadLabelFont();
    return new RealRouletteScene(container, listener);
  }

  private constructor(
    container: HTMLElement,
    private readonly listener: SceneListener,
    private sound: BallGameSound | null = null
  ) {
    this.stage = new Stage(container, {
      background: BACKGROUND,
      shadowRadius: 0.46,
      environmentIntensity: 0.62,
      keyIntensity: 2.5,
      keyDirection: { x: -0.42, y: 1, z: 0.3 },
      accents: ["#ffbf66", "#ff4d79", "#ffd9a0"],
      className: "real-roulette-canvas",
      onContextGone: () => this.listener.onContextGone(),
    });
    this.segments = this.stage.compact ? 96 : 144;
    this.stage.camera.fov = FOV;
    this.rig = new CameraRig(this.stage.camera, this.reducedMotion);
    const { scene } = this.stage;
    scene.add(this.play, this.sparks.object, this.coins.object);
    this.buildTable();
    this.buildStator();
    this.bulbs = this.buildBulbs();
    this.stage.start(this.update);
  }

  setSound(sound: BallGameSound | null) {
    this.sound = sound;
  }

  /** 盤を作り直す。再生中だったものは捨てる */
  setLayout(layout: WheelLayout | null) {
    this.playing = null;
    this.quiet();
    this.setSlot(-1);
    this.setSlow(false);
    if (this.rotor) disposeObject3D(this.rotor);
    if (this.ball) disposeObject3D(this.ball);
    this.play.rotation.y = 0;
    const geometry = createWheelGeometry(layout?.pockets ?? 37);
    this.geometry = geometry;
    this.rotor = this.buildRotor(geometry, layout);
    this.ball = createBall(geometry.ballRadius, BALL_FINISHES[this.nextBall], this.stage.compact ? 28 : 40);
    this.shownBall = this.nextBall;
    this.play.add(this.rotor, this.ball);
    this.parkBall();
  }

  /** 次に投げる球を選ぶ。結果を見せている間は、その回の球のままにしておく */
  setBall(kind: BallKind) {
    this.nextBall = kind;
    if (!this.playing) this.showBall(kind);
  }

  private showBall(kind: BallKind) {
    if (kind === this.shownBall) return;
    this.shownBall = kind;
    if (this.ball) setBallFinish(this.ball, BALL_FINISHES[kind]);
  }

  /** 長押し中の力 0〜1。0 より大きい間、球は球受けで待つ */
  setCharge(power: number) {
    if (power > 0 && this.charge === 0) {
      this.leavePlaying();
      this.coins.clear();
    }
    this.charge = power;
  }

  start(spin: SpinResult, plan: SpinPlan, revealDelay: number) {
    this.charge = 0;
    this.leavePlaying();
    this.showBall(spin.ball);
    const wait = Math.max(0, MIN_APPROACH_SECONDS - spin.rotorTime);
    const seconds = Math.min(ALIGN_SECONDS, (wait + spin.rotorTime) * 0.8);
    const start = poseAt(spin.trajectory, 0, this.pose).rotorAngle;
    const next = poseAt(spin.trajectory, 0.05, createPose()).rotorAngle;
    // 角度のずれを、速さの差だけで自然に埋まる量に一番近くなるように、90° 刻みで選ぶ。
    // 台は 90° 回しても同じ形なので、見せる向きが変わるだけで、計算した動きは変わらない
    const omega = (next - start) / 0.05;
    const speed = IDLE_OMEGA - omega;
    const natural = (-speed * seconds) / 3;
    const quarter = Math.PI / 2;
    const raw = this.idleAngle - (start - omega * wait) - natural;
    const turn = Math.round(raw / quarter) * quarter;
    this.begin(spin, createPlayback(spin.trajectory.duration), plan, {
      from: 0,
      isReplay: false,
      turn,
      alignFrom: raw - turn + natural,
      alignSpeed: speed,
      alignSeconds: seconds,
      wait,
      revealIn: revealDelay,
    });
    this.sparks.burst({ position: this.cupPosition(0.01), count: 26, speed: 0.7, size: 0.012, life: 0.45 });
  }

  /** 決着の数秒をスローでもう一度見せる */
  replay(plan: SpinPlan) {
    const current = this.playing;
    if (!current) return;
    this.coins.clear();
    const { duration } = current.spin.trajectory;
    const slow = { from: 0, to: plan.slowUntil, scale: REPLAY_RATE, ramp: 0.4 };
    this.begin(current.spin, createPlayback(duration, [slow]), plan, {
      from: plan.replayFrom,
      isReplay: true,
      turn: current.turn,
      alignFrom: 0,
      alignSpeed: 0,
      alignSeconds: 1,
      wait: 0,
      revealIn: 0,
    });
    this.cutCamera();
  }

  capture() {
    return this.stage.capture();
  }

  dispose() {
    this.playing = null;
    this.stage.dispose();
  }

  // ----- 再生 -----

  private begin(
    spin: SpinResult,
    playback: Playback,
    plan: SpinPlan,
    {
      from,
      ...rest
    }: Pick<Playing, "isReplay" | "turn" | "alignFrom" | "alignSpeed" | "alignSeconds" | "wait" | "revealIn"> & {
      from: number;
    }
  ) {
    const impacts = createEventCursor(spin.trajectory.events.filter(e => e.type === "impact"));
    const cues = createEventCursor(plan.cues);
    impacts.reset(from);
    cues.reset(from);
    this.playing = {
      spin,
      playback,
      impacts,
      cues,
      wall: playback.wallTimeAt(from) - rest.wait,
      time: from - rest.wait,
      settled: false,
      revealed: false,
      coast: 0,
      coastOmega: 0,
      lastPocketAt: -1,
      launchSpeed: ballSpeedAt(spin, 0),
      dropSpeed: ballSpeedAt(spin, spin.dropTime),
      ...rest,
    };
    this.glow = 0;
    this.setSlot(-1);
    this.play.rotation.y = -rest.turn;
    this.applyPose(this.playing);
    this.previousBall.copy(this.ballWorld);
  }

  /** 前の回の盤の角度を引き継いで待機に戻る */
  private leavePlaying() {
    if (this.playing) this.idleAngle = this.playing.turn + this.pose.rotorAngle;
    this.playing = null;
    this.quiet();
    this.play.rotation.y = 0;
    this.setSlot(-1);
    this.setSlow(false);
    this.showBall(this.nextBall);
    this.parkBall();
  }

  /** 鳴り続ける音（転がり・鼓動）を止める。再生していない間は毎フレームの更新が来ないので、ここで消しておく */
  private quiet() {
    this.sound?.setRolling(0, 0);
    this.sound?.setTension(0);
    this.sound?.setTimeScale(1);
  }

  private readonly update = (delta: number) => {
    this.clock += delta;
    if (this.playing) this.advance(this.playing, delta);
    else this.idle(delta);
    this.updateHighlight(delta);
    this.updateBulbs();
    this.sparks.update(delta);
    this.coins.update(delta, this.stage.camera.position);
    this.updateCamera(delta);
  };

  private idle(delta: number) {
    this.idleAngle += IDLE_OMEGA * (this.reducedMotion ? 0.3 : 1) * delta;
    this.pose.rotorAngle = this.idleAngle;
    if (this.rotor) this.rotor.rotation.y = -this.idleAngle;
    if (this.ball && this.charge > 0 && !this.reducedMotion) {
      // 力をためるほど、球受けの中で球が震える
      const tremble = this.charge * 0.0009;
      this.ball.position.copy(this.cupPosition());
      this.ball.position.x += Math.sin(this.clock * 71) * tremble;
      this.ball.position.z += Math.sin(this.clock * 83) * tremble;
    }
  }

  private advance(playing: Playing, delta: number) {
    const { spin, playback } = playing;
    const { trajectory } = spin;
    playing.wall += delta;
    playing.time = playing.wall < 0 ? playing.wall : playback.simTimeAt(playing.wall);
    if (playing.time >= trajectory.duration) {
      if (playing.coastOmega === 0) {
        const { duration, sampleDt } = trajectory;
        const a = poseAt(trajectory, duration - sampleDt * 4, this.pose).rotorAngle;
        const b = poseAt(trajectory, duration, this.pose).rotorAngle;
        playing.coastOmega = ((b - a) / (sampleDt * 4)) * playback.scaleAt(duration);
      }
      const fade = Math.exp(-delta / COAST_SECONDS);
      playing.coast += playing.coastOmega * COAST_SECONDS * (1 - fade);
      playing.coastOmega *= fade;
    }
    this.previousBall.copy(this.ballWorld);
    this.applyPose(playing);
    this.playEvents(playing);
    this.playRolling(playing, delta);

    this.setSlow(!playing.settled && playback.scaleAt(playing.time) < 0.9);
    if (!playing.settled) {
      const slot = this.pocketNow();
      const onRotor = playing.time >= spin.rotorTime;
      if (slot !== this.slot && (onRotor || playing.wall - playing.lastPocketAt > POCKET_NOTICE_SECONDS)) {
        playing.lastPocketAt = playing.wall;
        this.setSlot(slot);
      }
    } else if (!playing.revealed) {
      playing.revealIn -= delta;
      if (playing.revealIn <= 0) this.reveal(playing);
    }
  }

  private pocketNow() {
    const { x, z, rotorAngle } = this.pose;
    return pocketUnder(x, z, rotorAngle, this.geometry?.pockets ?? 1);
  }

  /** 軌跡の姿勢を、つなぎの補正（盤の角度・球受けからの飛び出し・惰性）を加えて反映する */
  private applyPose(playing: Playing) {
    if (!this.rotor || !this.ball) return;
    const { pose, ball } = this;
    const { trajectory } = playing.spin;
    poseAt(trajectory, Math.max(0, playing.time), pose);
    if (playing.time < 0) {
      // まだ軌跡が始まっていない。盤だけを、始まりの速さで回しておく
      const { rotorAngle } = pose;
      pose.rotorAngle += ((poseAt(trajectory, 0.05, speedPoses[0]).rotorAngle - rotorAngle) / 0.05) * playing.time;
    }
    const s = Math.min(1, (playing.time + playing.wait) / playing.alignSeconds);
    const rest = 1 - s;
    const align =
      playing.alignFrom * rest * rest * (1 + 2 * s) + playing.alignSpeed * playing.alignSeconds * s * rest * rest;
    ball.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
    if (playing.coast !== 0) {
      const c = Math.cos(playing.coast);
      const n = Math.sin(playing.coast);
      const { x, z } = pose;
      pose.x = x * c - z * n;
      pose.z = x * n + z * c;
      pose.rotorAngle += playing.coast;
      ball.quaternion.premultiply(this.turnQuaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -playing.coast));
    }
    ball.position.set(pose.x, pose.y, pose.z);
    // 待った回は、軌跡が始まる瞬間に溝へ着くように飛び出す
    const landing = playing.wait > 0 ? 0 : HOP_SECONDS;
    if (!playing.isReplay && playing.time < landing) {
      const t = Math.max(0, 1 + (playing.time - landing) / HOP_SECONDS);
      const cup = this.cupPosition().applyAxisAngle(THREE.Object3D.DEFAULT_UP, playing.turn);
      ball.position.lerpVectors(cup, ball.position, t * t * (3 - 2 * t));
      ball.position.y += Math.sin(t * Math.PI) * 0.03;
    }
    pose.rotorAngle += align;
    this.rotor.rotation.y = -pose.rotorAngle;
    this.ballWorld.copy(ball.position).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -playing.turn);
  }

  private playEvents(playing: Playing) {
    const { sound, ballWorld } = this;
    const pan = THREE.MathUtils.clamp(ballWorld.x * 2.2, -1, 1);
    for (const { surface, speed } of playing.impacts.advance(playing.time)) {
      sound?.impact(surface, speed, { pan, ball: this.shownBall });
      if (speed > 0.45 && surface !== "track") {
        const strength = Math.min(1, speed / 1.4);
        this.sparks.burst({
          position: ballWorld,
          count: Math.round(4 + strength * 14),
          speed: 0.25 + strength * 0.5,
          size: 0.007,
          life: 0.35,
          color: surface === "deflector" ? "#cfe4ff" : "#ffd27a",
        });
        this.rig.shake(strength * 0.22);
      }
    }
    for (const cue of playing.cues.advance(playing.time)) {
      this.listener.onCue(cue, playing.isReplay);
      if (cue.kind === "capture") this.settle(playing, cue.slot);
    }
  }

  private settle(playing: Playing, slot: number) {
    playing.settled = true;
    this.setSlot(slot);
    this.setSlow(false);
  }

  private reveal(playing: Playing) {
    playing.revealed = true;
    if (!playing.isReplay) {
      this.rig.shake(0.8);
      const position = { x: this.ballWorld.x, y: this.ballWorld.y + 0.02, z: this.ballWorld.z };
      this.sparks.burst({ position, count: 90, speed: 0.9, size: 0.013, life: 0.9 });
      if (!this.reducedMotion) {
        this.coins.burst({ position: { x: 0, y: 0.17, z: 0 }, count: 70, speed: 1.05, spread: 0.55 });
      }
    }
    this.listener.onSettled(playing.isReplay);
  }

  private playRolling(playing: Playing, delta: number) {
    const { sound } = this;
    if (!sound) return;
    const scale = playing.playback.scaleAt(playing.time);
    sound.setTimeScale(scale);
    if (playing.settled || delta <= 0) {
      sound.setRolling(0, 0);
      sound.setTension(0);
      return;
    }
    const speed = this.previousBall.distanceTo(this.ballWorld) / delta / scale;
    const { rotorTime, dropTime } = playing.spin;
    const onRotor = playing.time > rotorTime;
    sound.setRolling(Math.min(1, speed / 3.6) * (onRotor ? 0.3 : 1), Math.min(1, speed / 4.2));
    // 失速するにつれて高め、落ち始めたらさらに上げる
    const progress = (playing.time - dropTime) / Math.max(0.1, rotorTime - dropTime);
    const orbiting = 0.42 * this.fatigue(playing) ** 2;
    sound.setTension(onRotor ? 0.75 : progress <= 0 ? orbiting : 0.42 + 0.2 * Math.min(1, progress));
  }

  /** 周回する球がどれだけ勢いを失ったか。0 = 発射直後、1 = 溝を離れる速さ */
  private fatigue({ spin, time, launchSpeed, dropSpeed }: Playing) {
    const speed = ballSpeedAt(spin, Math.min(time, spin.dropTime));
    return THREE.MathUtils.clamp((launchSpeed - speed) / Math.max(0.1, launchSpeed - dropSpeed), 0, 1);
  }

  private setSlot(slot: number) {
    if (slot === this.slot) return;
    this.slot = slot;
    this.listener.onPocket(slot);
  }

  private setSlow(slow: boolean) {
    if (slow === this.slow) return;
    this.slow = slow;
    this.listener.onSlowMotion(slow);
  }

  // ----- カメラ -----

  private get shot(): Shot {
    const { playing } = this;
    if (!playing) return "idle";
    if (playing.settled) return "winner";
    if (playing.time >= playing.spin.rotorTime - 0.12) return "chase";
    return playing.time >= playing.spin.dropTime ? "drop" : "orbit";
  }

  private updateCamera(delta: number, cut = false) {
    const { look, ballWorld, stage, reducedMotion, playing } = this;
    const shot = this.shot;
    const y = 0;
    let [x, z] = [0, 0.012];
    let { psi } = look;
    const front = nearAngle(Math.PI / 2, psi);
    let elevation = 1.1;
    let width = 0.82;
    let rate = 2;
    if (shot === "idle") {
      psi = front;
      width = 0.82 - this.charge * 0.05;
      rate = this.charge > 0 ? 3 : 1.6;
    } else if (shot === "orbit" && playing) {
      psi = front;
      elevation = 1.14;
      width = 0.77;
      const low = Math.min(LOW_SHOT_SECONDS, playing.spin.dropTime * LOW_SHOT_SHARE);
      if (reducedMotion) {
        // 真上に近いまま動かさない
      } else if (playing.time < low) {
        // 球が目の前を駆け抜けていく低い位置から
        psi = front + 0.5 * (playing.time / low);
        elevation = 0.98;
        width = 0.71;
        z = 0.03;
      } else {
        // 見下ろす位置へ上がり、失速するにつれてじわじわ寄る
        const tired = this.fatigue(playing);
        psi = front - 0.35 * tired;
        elevation = 1.16 - 0.16 * tired;
        width = 0.79 - 0.09 * tired;
        x = ballWorld.x * 0.12 * tired;
        z += ballWorld.z * 0.12 * tired;
        rate = 1.8;
      }
    } else if (shot === "drop") {
      psi = front;
      elevation = 1.08;
      width = 0.62;
      rate = 2.6;
      x = ballWorld.x * 0.2;
      z = ballWorld.z * 0.2;
    } else if (playing) {
      const chase = shot === "chase";
      const ballAngle = Math.atan2(ballWorld.z, ballWorld.x);
      // 盤と一緒に回る。バネの遅れの分だけ先を狙う
      rate = chase ? 3.4 : 6;
      const omega = playing.settled && playing.time >= playing.spin.trajectory.duration ? playing.coastOmega : 0;
      const ahead = ballAngle + omega / rate;
      const r = chase ? 0.17 : 0.2;
      x = Math.cos(ahead) * r;
      z = Math.sin(ahead) * r;
      // 名前（内から外へ読む）が横書きに見える向きから写す
      psi = reducedMotion && chase ? front : nearAngle(ahead + Math.PI / 2, psi);
      elevation = chase ? 1.02 : 0.98;
      width = chase ? 0.36 : 0.235;
      // 当選の名前が上に重なるので、球を画面の中央より少し下に置く
      const lower = chase ? 0.024 : 0.03;
      x -= Math.cos(psi) * lower;
      z -= Math.sin(psi) * lower;
      if (reducedMotion) {
        rate = 1.5;
        width = chase ? 0.62 : 0.3;
        if (chase) [x, z] = [0, 0.012];
      }
    }
    if (cut) rate = Infinity;
    // 狙いが急に変わっても動き出しがなめらかになるよう、追う速さもなめらかに変える
    this.rate.value = cut ? rate : damp(this.rate.value, rate, 3, delta);
    const speed = cut ? Infinity : this.rate.value;
    const follow = (value: number, goal: number) => (cut ? goal : damp(value, goal, speed, delta));
    look.x = follow(look.x, x);
    look.y = follow(look.y, y);
    look.z = follow(look.z, z);
    look.psi = follow(look.psi, psi);
    look.elevation = follow(look.elevation, elevation);
    look.width = follow(look.width, width);
    if (cut) this.rate.value = 3;

    const distance = distanceToFit(stage.camera, look.width, look.width * 0.86, FOV);
    const flat = Math.cos(look.elevation) * distance;
    const view = {
      target: look,
      position: {
        x: look.x + Math.cos(look.psi) * flat,
        y: look.y + Math.sin(look.elevation) * distance,
        z: look.z + Math.sin(look.psi) * flat,
      },
      fov: FOV,
    };
    this.rig.cutTo(view);
    this.rig.update(delta);
  }

  private cutCamera() {
    this.updateCamera(0, true);
  }

  // ----- 光るもの -----

  private updateHighlight(delta: number) {
    const { highlight, playing, geometry } = this;
    if (!highlight || !geometry) return;
    const active = playing !== null && this.slot >= 0 && playing.time >= playing.spin.rotorTime;
    const goal = !active ? 0 : playing.settled ? 1 : 0.42;
    this.glow = damp(this.glow, goal, 14, delta);
    const pulse = playing?.revealed && !this.reducedMotion ? 0.72 + 0.28 * Math.cos(this.clock * TAU * 1.3) : 1;
    highlight.visible = this.glow > 0.01 && this.slot >= 0;
    highlight.material.opacity = this.glow * pulse * 0.8;
    if (this.slot >= 0) highlight.rotation.y = -this.slot * geometry.pitch;
  }

  /** 縁の電飾。待機中は流れ、周回中は球を追い、結果を見せるときに全体が光る */
  private updateBulbs() {
    const { playing, clock, color, bulbs, reducedMotion } = this;
    const ballAngle = Math.atan2(this.ballWorld.z, this.ballWorld.x);
    for (let i = 0; i < BULBS; i++) {
      let level: number;
      if (playing?.revealed) {
        level = reducedMotion ? 1 : 0.55 + 0.45 * Math.sin(clock * TAU * 1.5 + (i % 2) * Math.PI);
      } else if (playing) {
        const away = Math.abs(nearAngle((i / BULBS) * TAU - ballAngle, 0));
        level = 0.12 + 0.88 * Math.max(0, 1 - away / 0.5);
      } else if (this.charge > 0) {
        level = i / BULBS < this.charge ? 1 : 0.1;
      } else {
        level = reducedMotion ? 0.5 : 0.12 + 0.88 * Math.max(0, Math.sin(clock * 1.6 - (i / BULBS) * TAU * 3)) ** 3;
      }
      color.set(i % 2 ? "#ffb52e" : "#ff5a4a").multiplyScalar(0.12 + level * 1.7);
      bulbs.setColorAt(i, color);
    }
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
  }

  // ----- 形 -----

  private cupPosition(lift = 0) {
    const radius = this.geometry?.ballRadius ?? 0.0095;
    return new THREE.Vector3(Math.cos(CUP.angle) * CUP.r, RIM_TOP + radius * 0.8 + lift, Math.sin(CUP.angle) * CUP.r);
  }

  private parkBall() {
    if (!this.ball) return;
    this.ball.position.copy(this.cupPosition());
    this.ball.quaternion.copy(this.ballQuaternion.identity());
    this.ballWorld.copy(this.ball.position);
  }

  private buildTable() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas is unavailable");
    ctx.fillStyle = "#0d5a3a";
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? "rgba(0,0,0,.1)" : "rgba(160,255,200,.05)";
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 1);
    }
    // 端は背景に溶かす
    const fade = ctx.createRadialGradient(256, 256, 60, 256, 256, 256);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(0.5, "rgba(0,0,0,.85)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 512, 512);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 2.2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 1, envMapIntensity: 0.4 })
    );
    felt.position.y = -0.03;
    felt.receiveShadow = true;
    this.stage.scene.add(felt);
  }

  private buildStator() {
    const { scene } = this.stage;
    const { segments } = this;
    const { statorProfile, deflectors } = createWheelGeometry(37);
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, castShadow = false) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.castShadow = castShadow;
      scene.add(mesh);
      return mesh;
    };
    const bowlWood = lacquer(makeWoodTexture("#9a4f22", "#3d1606", "#e0944e", 9));
    const rimWood = lacquer(makeWoodTexture("#4a1710", "#170403", "#8a3a22", 6));
    const brass = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.24 });
    // 球が転がる面は、当たり判定と同じ折れ線から作る
    add(lathe(statorProfile, segments), bowlWood);
    const lip = statorProfile[statorProfile.length - 1];
    const rounded = Array.from({ length: 13 }, (_, i): Point2 => {
      const a = (i / 12) * Math.PI * 0.5;
      return [RIM_OUTER - 0.012 + Math.sin(a) * 0.012, RIM_TOP - 0.012 + Math.cos(a) * 0.012];
    });
    add(
      lathe([[lip[0] + 0.0045, RIM_TOP], ...rounded, [RIM_OUTER + 0.008, 0.01], [RIM_OUTER + 0.014, -0.032]], segments),
      rimWood,
      true
    );
    const band = (profile: readonly Point2[]) => lathe(profile, segments);
    const slopeMid = deflectors[1].center;
    const slopeR = Math.hypot(slopeMid.x, slopeMid.z);
    const slopeAt = (r: number, lift: number): Point2 => {
      const [a, b] = [statorProfile[1], statorProfile[2]];
      return [r, a[1] + ((r - a[0]) * (b[1] - a[1])) / (b[0] - a[0]) + lift];
    };
    add(
      merge([
        // 溝の口の金の縁
        band([
          lip,
          [lip[0] + 0.0004, lip[1] + 0.005],
          [lip[0] + 0.0022, RIM_TOP + 0.0012],
          [lip[0] + 0.006, RIM_TOP + 0.0004],
        ]),
        band([
          [RIM_OUTER - 0.0245, RIM_TOP + 0.0003],
          [RIM_OUTER - 0.0225, RIM_TOP + 0.0003],
        ]),
        // 斜面の象嵌
        band([slopeAt(slopeR - 0.0268, 0.00015), slopeAt(slopeR - 0.0256, 0.00015)]),
        band([slopeAt(slopeR + 0.0262, 0.00015), slopeAt(slopeR + 0.0274, 0.00015)]),
      ]),
      brass
    );

    const chrome = new THREE.MeshStandardMaterial({ color: "#f3e2bd", metalness: 1, roughness: 0.16 });
    add(
      merge(
        deflectors.map(({ center, axis, halfLength, halfWidth }) => {
          // 円弧を弦のまわりに回した形。当たり判定と同じ式
          const arc = (halfLength ** 2 + halfWidth ** 2) / (2 * halfWidth);
          const depth = arc - halfWidth;
          const points = Array.from({ length: 17 }, (_, i) => {
            const u = -halfLength + (halfLength * 2 * i) / 16;
            return new THREE.Vector2(Math.max(0, Math.sqrt(arc * arc - u * u) - depth), u);
          });
          const direction = new THREE.Vector3().copy(axis).normalize();
          return new THREE.LatheGeometry(points, 24).applyMatrix4(
            new THREE.Matrix4().compose(
              new THREE.Vector3().copy(center),
              new THREE.Quaternion().setFromUnitVectors(THREE.Object3D.DEFAULT_UP, direction),
              new THREE.Vector3(1, 1, 1)
            )
          );
        })
      ),
      chrome,
      true
    );

    const cup = add(new THREE.TorusGeometry(0.0088, 0.0024, 12, 36).rotateX(Math.PI / 2), brass, true);
    cup.position.set(Math.cos(CUP.angle) * CUP.r, RIM_TOP + 0.0014, Math.sin(CUP.angle) * CUP.r);
  }

  private buildBulbs() {
    const bulbs = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.0062, 14, 10),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      BULBS
    );
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < BULBS; i++) {
      const angle = (i / BULBS) * TAU;
      matrix.makeTranslation(Math.cos(angle) * BULB_RING, RIM_TOP + 0.001, Math.sin(angle) * BULB_RING);
      bulbs.setMatrixAt(i, matrix);
      bulbs.setColorAt(i, this.color.set("#332211"));
    }
    this.stage.scene.add(bulbs);
    return bulbs;
  }

  private buildRotor(geometry: WheelGeometry, layout: WheelLayout | null) {
    const { pockets, pitch, pocketFloor, rotorProfile } = geometry;
    const rotor = new THREE.Group();
    const add = <M extends THREE.Material>(shape: THREE.BufferGeometry, material: M, castShadow = false) => {
      const mesh = new THREE.Mesh(shape, material);
      mesh.receiveShadow = true;
      mesh.castShadow = castShadow;
      rotor.add(mesh);
      return mesh;
    };
    const brass = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.22 });
    const steps = Math.max(2, Math.ceil(this.segments / pockets));
    const [floorIn, floorOut] = pocketFloor;
    const lipIn: Point2 = [POCKET_INNER, 0];
    const lipOut: Point2 = [POCKET_OUTER, 0];
    const ringOut: Point2 = [RING_OUTER, ringHeight(RING_OUTER)];

    // 塗り分け: 数字の帯・ポケットの底・前後の壁
    const paint = Array.from({ length: pockets }, (_, i) => {
      const from = i * pitch;
      const color = new THREE.Color(POCKET_COLORS[pocketColor(i, pockets)]);
      const deep = color.clone().multiplyScalar(0.62);
      return [
        sector(from, from + pitch, lipOut, ringOut, steps, color),
        sector(from, from + pitch, floorIn, floorOut, steps, deep),
        sector(from, from + pitch, floorOut, lipOut, steps, deep),
        sector(from, from + pitch, lipIn, floorIn, steps, deep),
      ];
    }).flat();
    add(
      merge(paint),
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        // 艶を強くすると、照明が映り込んだ所の名前が白く飛ぶ
        roughness: 0.68,
        specularIntensity: 0.35,
        clearcoat: 0.12,
        clearcoatRoughness: 0.45,
        side: THREE.DoubleSide,
      })
    );

    // 帯の区切り線と縁取り
    const lineHalf = 0.00055;
    const lift = 0.00012;
    const raised = (r: number): Point2 => [r, ringHeight(r) + lift];
    add(
      merge([
        ...Array.from({ length: pockets }, (_, i) =>
          sector(
            i * pitch - lineHalf / 0.237,
            i * pitch + lineHalf / 0.237,
            raised(POCKET_OUTER),
            raised(RING_OUTER - 0.0002),
            1
          )
        ),
        sector(0, TAU, raised(POCKET_OUTER), raised(POCKET_OUTER + 0.0016), this.segments),
        sector(0, TAU, raised(RING_OUTER - 0.0022), raised(RING_OUTER - 0.0002), this.segments),
      ]),
      brass
    );

    // 仕切り: 板 + 丸い上端（てっぺんの高さが 0）
    const fretLength = POCKET_OUTER - POCKET_INNER;
    const fretMiddle = (POCKET_OUTER + POCKET_INNER) / 2;
    const fretDepth = geometry.pocketDepth + 0.001;
    const fret = merge([
      new THREE.BoxGeometry(fretLength, fretDepth, FRET_HALF_THICKNESS * 2).translate(
        fretMiddle,
        -FRET_HALF_THICKNESS - fretDepth / 2,
        0
      ),
      new THREE.CapsuleGeometry(FRET_HALF_THICKNESS, fretLength, 4, 10)
        .rotateZ(Math.PI / 2)
        .translate(fretMiddle, -FRET_HALF_THICKNESS, 0),
    ]);
    const frets = new THREE.InstancedMesh(fret, brass, pockets);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < pockets; i++) frets.setMatrixAt(i, matrix.makeRotationY(-i * pitch));
    frets.castShadow = frets.receiveShadow = true;
    rotor.add(frets);

    // 中央の斜面: 当たり判定の折れ線のうち、ポケットより内側
    const cone = rotorProfile.slice(1, 5);
    const woods = [new THREE.Color("#7a3012"), new THREE.Color("#c9803c")];
    const blades = 24;
    add(
      merge(
        Array.from({ length: blades }, (_, i) =>
          cone
            .slice(0, -1)
            .map((point, k) =>
              sector((i / blades) * TAU, ((i + 1) / blades) * TAU, point, cone[k + 1], 6, woods[i % 2])
            )
        ).flat()
      ),
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.4,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
        side: THREE.DoubleSide,
      })
    );
    this.buildTurret(rotor, brass);

    if (layout) this.addLabels(rotor, layout, pitch);

    const highlightMaterial = new THREE.MeshBasicMaterial({
      color: "#ffd45e",
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const edge = 0.0016;
    const rim = edge / 0.237;
    const above = ([r, y]: Point2): Point2 => [r, y + 0.0004];
    this.highlight = new THREE.Mesh(
      merge([
        sector(0, pitch, above(floorIn), above(floorOut), steps),
        // 名前の帯は塗りつぶさずに囲む（重ねて光らせると白い文字が読めなくなる）
        sector(0, rim, above(lipOut), above(ringOut), 1),
        sector(pitch - rim, pitch, above(lipOut), above(ringOut), 1),
        sector(0, pitch, above(lipOut), above([POCKET_OUTER + edge, ringHeight(POCKET_OUTER + edge)]), steps),
        sector(0, pitch, above([RING_OUTER - edge, ringHeight(RING_OUTER - edge)]), above(ringOut), steps),
      ]),
      highlightMaterial
    );
    this.highlight.visible = false;
    rotor.add(this.highlight);
    return rotor;
  }

  private buildTurret(rotor: THREE.Group, brass: THREE.Material) {
    const points = [
      [0.0365, 0.056],
      [0.036, 0.062],
      [0.026, 0.066],
      [0.016, 0.074],
      [0.0135, 0.088],
      [0.019, 0.096],
      [0.019, 0.106],
      [0.0125, 0.113],
      [0.0105, 0.128],
      [0.0155, 0.137],
      [0.0165, 0.145],
      [0.0125, 0.154],
      [0.0055, 0.159],
      [0, 0.16],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    // 下から上へ並べると面が内を向くので、曲線にしてから逆順にする
    const curve = new THREE.SplineCurve(points).getPoints(60).map(p => new THREE.Vector2(Math.max(0, p.x), p.y));
    const arm = merge([
      new THREE.CylinderGeometry(0.0034, 0.0044, 0.058, 14).rotateZ(-Math.PI / 2).translate(0.043, 0.101, 0),
      new THREE.SphereGeometry(0.0088, 20, 14).translate(0.076, 0.101, 0),
    ]);
    const parts = [
      new THREE.LatheGeometry(curve, 40),
      ...Array.from({ length: 4 }, (_, i) => arm.clone().rotateY((i * Math.PI) / 2)),
    ];
    arm.dispose();
    const turret = new THREE.Mesh(merge(parts), brass);
    turret.castShadow = turret.receiveShadow = true;
    rotor.add(turret);
  }

  /** 名前を、帯の斜面に沿って内から外へ貼る */
  private addLabels(rotor: THREE.Group, layout: WheelLayout, pitch: number) {
    const inner = POCKET_OUTER + 0.005;
    const outer = RING_OUTER - 0.005;
    const length = outer - inner;
    const height = Math.min(inner * pitch * 0.94, length * 0.44);
    const cellWidth = this.stage.compact ? 288 : 384;
    const atlas = createLabelAtlas(layout.options, {
      cellWidth,
      cellHeight: Math.round((cellWidth * height) / length),
      style: { weight: 700, maxLines: 2, minFontRatio: 0.3 },
    });
    const planes = layout.pocketOptions.map((option, pocket) => {
      const plane = new THREE.PlaneGeometry(length, height, 1, 4);
      const [u0, v0, u1, v1] = atlas.uvRect(option);
      const position = plane.getAttribute("position");
      const uv = plane.getAttribute("uv");
      for (let i = 0; i < position.count; i++) {
        const r = (inner + outer) / 2 + position.getX(i);
        // +θ 側から見て正立するように、文字の上を -θ へ向ける
        const angle = (pocket + 0.5) * pitch - position.getY(i) / r;
        position.setXYZ(i, r * Math.cos(angle), ringHeight(r) + 0.0003, r * Math.sin(angle));
        uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
      }
      return plane;
    });
    const labels = new THREE.Mesh(merge(planes), createLabelMaterial(atlas.texture));
    labels.renderOrder = 1;
    rotor.add(labels);
  }
}
