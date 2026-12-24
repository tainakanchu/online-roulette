import * as THREE from "three";
import { channelAt, createPose, poseAt } from "../../../physics/trajectory";
import type { SimEvent } from "../../../physics/types";
import { createEventCursor, type EventCursor } from "../../ball-game/director";
import type { BallGameSound } from "../../ball-game/sound";
import {
  type CameraView,
  CameraRig,
  CoinShower,
  createBall,
  disposeObject3D,
  distanceToFit,
  drawLabel,
  loadLabelFont,
  prefersReducedMotion,
  SparkField,
  Stage,
} from "../../ball-game/stageKit";
import { BALL_RADIUS, CUP_FLOOR_Y, DISH, EXIT_Y } from "../geometry";
import { buildReplay, type Clip, clipAt, clipTime, type Cue, type Program } from "../program";
import { DISH_OMEGA, type DishSegment, type PachinkoRun } from "../simulate";
import { type BoardView, createBoard, createPatternTexture } from "./boardMesh";
import { dishEntry, type DishSlot, DishView, RIM_TOP, RING_OUTER } from "./dishMesh";
import { BallTrail, LedString } from "./glow";

// パチンコ台の 3D 表示。計算済みの軌跡（PachinkoRun）と進行表（Program）を再生するだけで、当選には関わらない。

const TAU = Math.PI * 2;
/** 盤面は少し後ろへ寝かせ、手前の皿と一緒に見下ろせるようにする */
const BOARD_TILT = (20 * Math.PI) / 180;
const BOARD_CENTER = new THREE.Vector3(0, 0.302, 0);
/** 段ごとの皿の中心 */
const DISH_CENTERS = [new THREE.Vector3(0, 0.05, 0.335), new THREE.Vector3(0, -0.13, 0.86)];
const DECK_HALF_WIDTH = 0.275;
const FRONT = Math.PI / 2;
/** 球が管から顔を出してから、軌跡の最初の位置に着くまでの距離 */
const PORT_DEPTH = 0.03;
const LINGER_SECONDS = 0.45;

type Mood = "idle" | "play" | "reach" | "hot" | "win";

export interface PachinkoSceneHandlers {
  onCue(cue: Cue): void;
  /** 球のすぐ近くの穴が変わった。遠ければ null */
  onNear(slot: number | null, stage: number): void;
  onDone(): void;
}

interface Playing {
  run: PachinkoRun;
  program: Program;
  handlers: PachinkoSceneHandlers;
  wall: number;
  clip: Clip | null;
  cues: EventCursor<Cue>;
  impacts: EventCursor<SimEvent>;
}

interface Replaying {
  dish: DishSegment;
  stage: number;
  plan: ReturnType<typeof buildReplay>;
  wall: number;
  impacts: EventCursor<SimEvent>;
  onDone: () => void;
}

/** 受け皿に収まった球。皿と一緒に回す */
interface Resting {
  stage: number;
  local: THREE.Vector3;
  /** 止まるまでの向きの計画（当たりのときだけ。落ちた穴を正面へ持ってくる） */
  spin: { from: number; distance: number; seconds: number; elapsed: number } | null;
}

const mod = (value: number, size: number) => ((value % size) + size) % size;

/** 台の後ろ。ホールの照明がぼけて見える暗がり */
const createBackdrop = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const base = ctx.createRadialGradient(256, 210, 20, 256, 260, 460);
  base.addColorStop(0, "#54208f");
  base.addColorStop(0.5, "#241052");
  base.addColorStop(1, "#0b041e");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 640);
  ctx.globalCompositeOperation = "lighter";
  const colors = ["255,176,60", "255,70,150", "110,90,255", "60,190,255"];
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 640;
    const r = 8 + Math.random() * 26;
    const dot = ctx.createRadialGradient(x, y, r * 0.6, x, y, r);
    const color = colors[i % colors.length];
    dot.addColorStop(0, `rgba(${color}, 0.09)`);
    dot.addColorStop(0.8, `rgba(${color}, 0.13)`);
    dot.addColorStop(1, `rgba(${color}, 0)`);
    ctx.fillStyle = dot;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

export class PachinkoScene {
  private readonly stage: Stage;
  private readonly rig: CameraRig;
  private readonly reducedMotion = prefersReducedMotion();
  private readonly board: BoardView;
  private readonly boardGroup = new THREE.Group();
  private readonly ball: THREE.Mesh;
  private readonly trail = new BallTrail();
  private readonly sparks = new SparkField(320, 0.9);
  private readonly coins: CoinShower;
  private readonly deckLeds: LedString[] = [];
  private readonly second = new THREE.Group();
  private dishes: DishView[] = [];
  private readonly pipe: THREE.CatmullRomCurve3;
  private readonly pose = createPose();
  private readonly ballPosition = new THREE.Vector3();
  private readonly lastBall = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private playing: Playing | null = null;
  private replaying: Replaying | null = null;
  private resting: Resting | null = null;
  /** 皿ごとの、本番の角度へ合わせるための余り。段に入るまでに 0 へ減らす */
  private readonly alignment: { from: number; to: number; extra: number }[] = [];
  private mood: Mood = "idle";
  /** 激アツが過ぎたら戻る先 */
  private calmMood: "play" | "reach" = "play";
  private winColor = new THREE.Color("#ffd23f");
  private time = 0;
  private moodTime = 0;
  private near: number | null = null;
  private rolling = 0;
  private charge = 0;
  /** 惜しい場面の直後も、少しの間は球に寄ったままにする */
  private lingerUntil = 0;

  /** onContextGone: 描画が止まり、戻らなかった。シーンを作り直すこと */
  static async create(container: HTMLElement, sound: BallGameSound, onContextGone: () => void): Promise<PachinkoScene> {
    await loadLabelFont();
    return new PachinkoScene(container, sound, onContextGone);
  }

  private constructor(
    container: HTMLElement,
    private sound: BallGameSound,
    onContextGone: () => void
  ) {
    this.stage = new Stage(container, {
      background: "#0d0524",
      accents: ["#ffb347", "#ff3d8b", "#7b5cff", "#35c9ff"],
      environmentIntensity: 0.65,
      shadowRadius: 0.5,
      keyDirection: { x: 0.32, y: 1, z: 0.62 },
      keyIntensity: 1.7,
      onResize: () => this.fitCamera(),
      onContextGone,
    });
    const { scene, camera, compact } = this.stage;
    camera.fov = 30;
    this.rig = new CameraRig(camera, this.reducedMotion);

    this.board = createBoard(compact);
    this.boardGroup.position.copy(BOARD_CENTER);
    this.boardGroup.rotation.x = -BOARD_TILT;
    this.boardGroup.add(this.board.object);
    this.board.setGate(false);
    scene.add(this.boardGroup);

    this.ball = createBall(BALL_RADIUS, "steel", 32);
    this.ball.visible = false;
    this.coins = new CoinShower(compact ? 70 : 110, { radius: 0.009, gravity: 1.5, life: 3.4 });
    scene.add(this.ball, this.trail.points.object, this.sparks.object, this.coins.object);

    this.buildCabinet();
    scene.updateMatrixWorld(true);
    const exit = this.boardGroup.localToWorld(new THREE.Vector3(0, EXIT_Y, 0));
    const { position, direction } = dishEntry();
    const port = position.clone().add(DISH_CENTERS[0]);
    this.pipe = new THREE.CatmullRomCurve3([
      exit,
      this.boardGroup.localToWorld(new THREE.Vector3(0, EXIT_Y - 0.03, 0)),
      port.clone().addScaledVector(direction, -0.07),
      port,
    ]);
    const tube = new THREE.Mesh(
      // 皿の縁の手前（輪の下）で終わらせ、内側には出口の穴だけを見せる
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([...this.pipe.points.slice(0, 3), port.clone().addScaledVector(direction, -0.035)]),
        60,
        BALL_RADIUS * 1.5,
        20
      ),
      new THREE.MeshStandardMaterial({ color: "#e8ecf5", metalness: 1, roughness: 0.16 })
    );
    tube.castShadow = true;
    scene.add(tube);
    scene.background = createBackdrop();
    // 下に補助光を足し、皿の内側が影に沈まないようにする
    const fill = new THREE.PointLight("#ff9ad0", 0.9, 4, 1.6);
    fill.position.set(-0.7, 1.1, 1.7);
    scene.add(fill);

    this.rig.cutTo(this.idleView());
    this.stage.start(delta => this.update(delta));
  }

  // ----- 組み立て -----

  private buildCabinet() {
    const { scene } = this.stage;
    const lacquer = new THREE.MeshPhysicalMaterial({
      color: "#4a0d4a",
      roughness: 0.3,
      metalness: 0.2,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
    });
    const gold = new THREE.MeshStandardMaterial({ color: "#f7c65a", metalness: 1, roughness: 0.24 });
    DISH_CENTERS.forEach((center, i) => {
      const parent = i === 0 ? scene : this.second;
      const top = center.y + RIM_TOP;
      const shape = new THREE.Shape();
      const front = 0.262;
      shape.moveTo(-DECK_HALF_WIDTH, -front);
      shape.lineTo(DECK_HALF_WIDTH, -front);
      shape.lineTo(DECK_HALF_WIDTH, front);
      shape.lineTo(-DECK_HALF_WIDTH, front);
      const hole = new THREE.Path();
      hole.absarc(0, 0, RING_OUTER + 0.001, 0, TAU, true);
      shape.holes.push(hole);
      const depth = i === 0 ? 0.4 : 0.5;
      const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 72 });
      geometry.rotateX(Math.PI / 2);
      const deck = new THREE.Mesh(geometry, lacquer);
      deck.position.set(center.x, top + 0.0015, center.z);
      deck.castShadow = deck.receiveShadow = true;
      parent.add(deck);

      const trim = new THREE.Mesh(new THREE.TorusGeometry(RING_OUTER + 0.002, 0.0026, 10, 120), gold);
      trim.rotation.x = Math.PI / 2;
      trim.position.set(center.x, top + 0.002, center.z);
      parent.add(trim);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(DECK_HALF_WIDTH * 2 + 0.006, 0.006, 0.006), gold);
      edge.position.set(center.x, top, center.z + front);
      parent.add(edge);

      // 台の前面
      const panel = new THREE.Mesh(
        new THREE.ShapeGeometry(
          new THREE.Shape([
            new THREE.Vector2(-DECK_HALF_WIDTH, -depth),
            new THREE.Vector2(DECK_HALF_WIDTH, -depth),
            new THREE.Vector2(DECK_HALF_WIDTH, 0),
            new THREE.Vector2(-DECK_HALF_WIDTH, 0),
          ])
        ),
        new THREE.MeshStandardMaterial({
          map: createPatternTexture("#5a0a3a", "#94124c", 0.11),
          roughness: 0.55,
          envMapIntensity: 0.6,
        })
      );
      panel.position.set(center.x, top, center.z + front + 0.001);
      parent.add(panel);
      const strip = new LedString(
        Array.from(
          { length: 18 },
          (_, k) =>
            new THREE.Vector3(
              center.x + ((k + 0.5) / 18 - 0.5) * DECK_HALF_WIDTH * 2,
              top - 0.02,
              center.z + front + 0.003
            )
        ),
        0.0036
      );
      this.deckLeds.push(strip);
      parent.add(strip.object);

      // 皿を囲む電飾
      const count = 40;
      const leds = new LedString(
        Array.from({ length: count }, (_, k) => {
          const angle = (k / count) * TAU;
          const r = RING_OUTER + 0.0095;
          return new THREE.Vector3(center.x + Math.cos(angle) * r, top + 0.0035, center.z + Math.sin(angle) * r);
        }),
        0.0032
      );
      this.deckLeds.push(leds);
      parent.add(leds.object);
    });
    this.second.visible = false;
    scene.add(this.second);
  }

  /** 穴の並びと名前を入れ替える。段ごとの slots（2 段目は、組が決まるまでの仮の札） */
  setDishes(stages: readonly (readonly DishSlot[])[]) {
    this.stop();
    stages.forEach((slots, i) => {
      if (this.dishes[i]?.holes !== slots.length) {
        const angle = this.dishes[i]?.angle ?? Math.random() * TAU;
        this.dishes[i]?.dispose();
        const dish = new DishView(slots.length, this.stage.compact);
        dish.setAngle(angle);
        dish.object.position.copy(DISH_CENTERS[i]);
        this.stage.scene.add(dish.object);
        this.dishes[i] = dish;
      }
      this.dishes[i].setSlots(slots);
    });
    this.dishes.splice(stages.length).forEach(dish => dish.dispose());
    this.second.visible = stages.length > 1;
    this.reset();
  }

  /** 2 段目の札を差し替える（1 段目で組が決まったとき） */
  setDishSlots(stage: number, slots: readonly DishSlot[]) {
    this.dishes[stage]?.setSlots(slots);
  }

  /** 打ち出しのため具合 0〜1 */
  setCharge(charge: number) {
    this.charge = charge;
  }

  // ----- 進行 -----

  play(run: PachinkoRun, program: Program, handlers: PachinkoSceneHandlers) {
    this.reset();
    this.playing = {
      run,
      program,
      handlers,
      wall: 0,
      clip: null,
      cues: createEventCursor(program.cues),
      impacts: createEventCursor<SimEvent>([]),
    };
    this.setMood("play");
  }

  /** 決着の場面をもう一度見せる */
  replay(dish: DishSegment, stage: number, onDone: () => void) {
    this.clearEffects();
    this.replaying = {
      dish,
      stage,
      plan: buildReplay(dish),
      wall: 0,
      impacts: createEventCursor(dish.trajectory.events),
      onDone,
    };
    this.replaying.wall = this.replaying.plan.playback.wallTimeAt(this.replaying.plan.from);
    this.replaying.impacts.reset(this.replaying.plan.from);
    this.setMood("reach");
    poseAt(dish.trajectory, this.replaying.plan.from, this.pose);
    this.dishes[stage].setAngle(this.pose.rotorAngle);
    this.placeDishBall(stage);
    this.rig.cutTo(this.dishView(stage, 0.45));
  }

  /** 再生を打ち切って待機に戻す */
  stop() {
    this.playing = null;
    this.replaying = null;
    this.reset();
  }

  private reset() {
    this.clearEffects();
    this.playing = null;
    this.replaying = null;
    this.resting = null;
    this.ball.visible = false;
    this.near = null;
    this.charge = 0;
    this.dishes.forEach(dish => dish.highlight(null));
    this.board.setGate(false);
    this.lingerUntil = 0;
    this.calmMood = "play";
    this.setMood("idle");
  }

  private clearEffects() {
    this.trail.clear();
    this.sparks.clear();
    this.coins.clear();
    this.rolling = 0;
    this.sound.setRolling(0, 0);
    this.sound.setTension(0);
    this.sound.setTimeScale(1);
  }

  private setMood(mood: Mood) {
    if (this.mood === mood) return;
    this.mood = mood;
    this.moodTime = 0;
  }

  setWinColor(color: string) {
    this.winColor.set(color);
  }

  setSound(sound: BallGameSound) {
    this.sound = sound;
  }

  /** 今の画面に、当たった名前を大きく重ねた画像 */
  captureResult({ title, name, color }: { title: string; name: string; color: string }): HTMLCanvasElement {
    const canvas = this.stage.capture();
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    const { width, height } = canvas;
    const shade = ctx.createLinearGradient(0, 0, 0, height * 0.42);
    shade.addColorStop(0, "rgba(13, 5, 36, 0.95)");
    shade.addColorStop(0.7, "rgba(13, 5, 36, 0.72)");
    shade.addColorStop(1, "rgba(13, 5, 36, 0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height * 0.42);
    const x = width * 0.06;
    const inner = width - x * 2;
    drawLabel(ctx, title, { x, y: height * 0.035, width: inner, height: height * 0.075 }, { color: "#ffd23f" });
    drawLabel(
      ctx,
      name,
      { x, y: height * 0.12, width: inner, height: height * 0.17 },
      { color: "#ffffff", outline: color, maxLines: 2, weight: 800 }
    );
    return canvas;
  }

  dispose() {
    this.playing = null;
    this.replaying = null;
    this.dishes.forEach(dish => dish.dispose());
    this.dishes = [];
    disposeObject3D(this.boardGroup);
    if (this.stage.scene.background instanceof THREE.Texture) this.stage.scene.background.dispose();
    this.stage.dispose();
  }

  // ----- 毎フレーム -----

  private update(delta: number) {
    this.time += delta;
    this.moodTime += delta;
    if (this.playing) this.updatePlaying(this.playing, delta);
    else if (this.replaying) this.updateReplay(this.replaying, delta);
    else this.updateResting(delta);

    for (const dish of this.dishes) dish.update(delta);
    if (this.ball.visible) {
      const moving = this.ballPosition.distanceTo(this.lastBall) < 0.05;
      if (!moving) this.trail.clear();
      this.trail.push(this.ballPosition, delta, this.resting ? 0 : 1);
      this.lastBall.copy(this.ballPosition);
    }
    this.sparks.update(delta);
    this.coins.update(delta, this.stage.camera.position);
    this.updateLights();
    this.updateCamera();
    this.rig.update(delta);
  }

  private updatePlaying(playing: Playing, delta: number) {
    const { run, program, handlers } = playing;
    playing.wall += delta;
    const clip = clipAt(program, playing.wall);
    if (clip !== playing.clip) this.enterClip(playing, clip);
    const time = clipTime(clip, playing.wall);
    this.alignDishes(playing, clip, delta);

    const ball = run.balls[clip.ball];
    if (clip.kind === "board") {
      const { trajectory, windmills } = ball.board;
      poseAt(trajectory, time, this.pose);
      windmills.forEach((channel, i) => {
        this.board.windmills[i].rotation.z = channelAt(channel, trajectory.sampleDt, time);
      });
      this.board.setGate(this.pose.x > -0.1 || this.pose.y < 0);
      this.ballPosition.set(this.pose.x, this.pose.y, this.pose.z);
      this.boardGroup.localToWorld(this.ballPosition);
      this.ball.quaternion.set(this.pose.qx, this.pose.qy, this.pose.qz, this.pose.qw);
      this.ball.quaternion.premultiply(this.boardGroup.quaternion);
      this.ball.position.copy(this.ballPosition);
      // 盤面の再生速度はただの見やすさなので、音の高さは下げない
      this.playImpacts(playing.impacts, time, 1);
    } else if (clip.kind === "pipe") {
      this.updatePipe(playing, clip, time);
    } else {
      const { trajectory } = ball.dishes[clip.stage];
      poseAt(trajectory, time, this.pose);
      this.dishes[clip.stage].setAngle(this.pose.rotorAngle);
      this.placeDishBall(clip.stage);
      const scale = (clip.playback?.scaleAt(time) ?? 1) * clip.rate;
      this.updateRolling(ball.dishes[clip.stage], time, scale);
      this.playImpacts(playing.impacts, time, scale);
      this.updateNear(clip.stage, handlers);
    }
    this.sound.setTension(
      this.mood === "hot" ? 1 : this.mood === "reach" ? Math.min(0.75, 0.35 + this.moodTime * 0.07) : 0
    );

    for (const cue of playing.cues.advance(playing.wall)) {
      this.applyCue(cue);
      handlers.onCue(cue);
      // 通知を受けた側が片付けることがある
      if (this.playing !== playing) return;
    }
    if (playing.wall >= program.duration) {
      this.finishPlaying(run);
      handlers.onDone();
    }
  }

  private enterClip(playing: Playing, clip: Clip) {
    const { run, program } = playing;
    playing.clip = clip;
    this.sound.setRolling(0, 0);
    this.sound.setTimeScale(1);
    const ball = run.balls[clip.ball];
    if (clip.kind === "board") {
      playing.impacts = createEventCursor(ball.board.trajectory.events);
      this.ball.visible = true;
      this.trail.clear();
      this.setMood("play");
      // 皿は、本番の角度に間に合うよう、少し速く回しながら合わせる
      ball.dishes.forEach((dish, stage) => {
        const next = program.clips.find(c => c.ball === clip.ball && c.kind === "dish" && c.stage === stage);
        if (!next) return;
        const target = this.phaseOf(dish) - dish.omega * (next.start - clip.start);
        this.alignment[stage] = {
          from: clip.start,
          to: next.start,
          extra: mod(this.dishes[stage].angle - target, TAU),
        };
      });
    } else if (clip.kind === "dish") {
      playing.impacts = createEventCursor(ball.dishes[clip.stage].trajectory.events);
      this.ball.visible = true;
    }
    this.near = null;
    this.dishes.forEach(dish => dish.highlight(null));
    playing.handlers.onNear(null, clip.stage);
  }

  private phaseOf(dish: DishSegment) {
    return dish.trajectory.samples[7];
  }

  /** 球のいない皿も回し続け、球が入る瞬間に計算どおりの向きになるようにする */
  private alignDishes(playing: Playing, clip: Clip, delta: number) {
    const segments = playing.run.balls[clip.ball].dishes;
    segments.forEach((segment, stage) => {
      const plan = this.alignment[stage];
      if (!plan || (clip.kind === "dish" && clip.stage === stage)) return;
      if (playing.wall >= plan.to) {
        // 球の抜けた皿は、同じ速さで回り続ける
        this.dishes[stage].setAngle(this.dishes[stage].angle + segment.omega * delta);
        return;
      }
      const progress = (playing.wall - plan.from) / (plan.to - plan.from);
      const left = 1 - progress * progress * (3 - 2 * progress);
      this.dishes[stage].setAngle(this.phaseOf(segment) - segment.omega * (plan.to - playing.wall) + plan.extra * left);
    });
  }

  private updatePipe(playing: Playing, clip: Clip, progress: number) {
    const { position, direction } = dishEntry();
    const port = this.point.copy(position).add(DISH_CENTERS[clip.stage]);
    const speed = 0.6;
    const left = clip.duration * (1 - progress) * speed;
    if (left < PORT_DEPTH) {
      // 口から飛び出す直前
      this.ballPosition.copy(port).addScaledVector(direction, -left);
      this.ball.visible = left < 0.013;
    } else if (clip.stage === 0) {
      this.pipe.getPoint(Math.min(1, progress * 1.15), this.ballPosition);
      this.ball.visible = progress < 0.16;
    } else {
      // 1 段目の受け皿の底が抜けて、台の中へ落ちる
      const first = playing.run.balls[clip.ball].dishes[0];
      const o = (first.trajectory.sampleCount - 1) * 8;
      const { samples } = first.trajectory;
      const drop = clip.duration * progress;
      const turned = this.dishes[0].angle - samples[o + 7];
      const c = Math.cos(turned);
      const s = Math.sin(turned);
      this.ballPosition
        .set(
          samples[o] * c - samples[o + 2] * s,
          CUP_FLOOR_Y + BALL_RADIUS - 2.5 * drop * drop,
          samples[o] * s + samples[o + 2] * c
        )
        .add(DISH_CENTERS[0]);
      this.ball.visible = drop < 0.12;
    }
    this.ball.position.copy(this.ballPosition);
  }

  private placeDishBall(stage: number) {
    const { pose } = this;
    this.ballPosition.set(pose.x, pose.y, pose.z).add(DISH_CENTERS[stage]);
    this.ball.position.copy(this.ballPosition);
    this.ball.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
    this.ball.visible = true;
  }

  private updateRolling(dish: DishSegment, time: number, scale: number) {
    const { x, z } = this.pose;
    const y = this.pose.y;
    poseAt(dish.trajectory, time - 1 / 60, this.pose);
    const speed = Math.hypot(x - this.pose.x, z - this.pose.z) * 60;
    poseAt(dish.trajectory, time, this.pose);
    const target = y > 0 && time > 0.05 ? Math.min(1, speed / 0.6) : 0;
    this.rolling += (target - this.rolling) * 0.3;
    this.sound.setRolling(this.rolling * 0.8, Math.min(1, speed / 0.7));
    this.sound.setTimeScale(Math.min(1, scale));
  }

  private playImpacts(cursor: EventCursor<SimEvent>, time: number, scale: number) {
    this.sound.setTimeScale(Math.min(1, scale));
    for (const event of cursor.advance(time)) {
      if (event.type !== "impact") continue;
      this.sound.impact(event.surface, event.speed, { pan: Math.max(-1, Math.min(1, this.ballPosition.x / 0.25)) });
      if (event.surface === "nail" && event.speed > 0.35) {
        this.sparks.burst({
          position: this.ballPosition,
          count: 3,
          speed: 0.12,
          color: "#ffe2a0",
          size: 0.004,
          life: 0.3,
        });
      } else if (event.surface === "windmill" && event.speed > 0.15) {
        this.sparks.burst({
          position: this.ballPosition,
          count: 7,
          speed: 0.2,
          color: "#7fe9ff",
          size: 0.005,
          life: 0.45,
        });
      } else if (event.surface === "rim" && event.speed > 0.1) {
        this.sparks.burst({
          position: this.ballPosition,
          count: 8,
          speed: 0.18,
          color: "#fff0b0",
          size: 0.005,
          life: 0.4,
        });
        this.rig.shake(0.12);
      }
    }
  }

  private updateNear(stage: number, handlers: Pick<PachinkoSceneHandlers, "onNear">) {
    const { x, z, y } = this.pose;
    const r = Math.hypot(x, z);
    const holes = this.dishes[stage].holes;
    const slot =
      Math.abs(r - DISH.ringRadius) < 0.03 || y < 0
        ? mod(Math.round(((Math.atan2(z, x) - this.pose.rotorAngle) * holes) / TAU), holes)
        : null;
    if (slot === this.near) return;
    this.near = slot;
    this.dishes[stage].highlight(slot);
    handlers.onNear(slot, stage);
  }

  private applyCue(cue: Cue) {
    switch (cue.type) {
      case "launch":
        this.sound.cue("launch");
        this.rig.shake(0.18);
        break;
      case "stage":
        this.sound.cue("tick");
        break;
      case "nearMiss":
        this.sound.cue("spill");
        this.sparks.burst({ position: this.ballPosition, count: 14, speed: 0.22, color: "#9fd4ff", size: 0.006 });
        break;
      case "reach":
        this.sound.cue("reach");
        this.calmMood = "reach";
        if (this.mood !== "hot") this.setMood("reach");
        break;
      case "hot":
        this.sound.cue("hot");
        this.setMood("hot");
        break;
      case "hotEnd":
        this.lingerUntil = this.time + LINGER_SECONDS;
        this.setMood(this.calmMood);
        break;
      case "capture":
        this.sound.cue("capture");
        this.sound.setTension(0);
        this.sound.setRolling(0, 0);
        this.calmMood = "play";
        this.setMood("play");
        this.rig.shake(cue.final ? 0.6 : 0.3);
        this.sparks.burst({
          position: this.ballPosition,
          count: cue.final ? 60 : 30,
          speed: 0.42,
          color: "#ffe08a",
          size: 0.009,
          life: 0.9,
        });
        break;
      case "again":
        this.sound.cue("replay");
        break;
      case "win":
        this.sound.cue("jackpot");
        this.celebrate();
        break;
    }
  }

  private celebrate() {
    this.setMood("win");
    this.rig.shake(1);
    const center = DISH_CENTERS[this.dishes.length - 1];
    const count = this.stage.compact ? 34 : 54;
    for (const side of [-1, 1]) {
      this.coins.burst({
        position: { x: center.x + side * 0.24, y: center.y + 0.03, z: center.z - 0.2 },
        count,
        speed: 0.85,
        direction: { x: -side * 0.32, y: 1, z: 0.25 },
        spread: 0.28,
      });
    }
    if (this.reducedMotion) return;
    for (const color of ["#ffd23f", "#ff5fa2", "#6fe3ff"]) {
      this.sparks.burst({
        position: { x: center.x, y: center.y + 0.08, z: center.z },
        count: 60,
        speed: 0.75,
        color,
        size: 0.011,
        life: 1.5,
      });
    }
  }

  private finishPlaying(run: PachinkoRun) {
    const ball = run.balls[run.balls.length - 1];
    this.playing = null;
    this.rest(ball.dishes[ball.dishes.length - 1], ball.dishes.length - 1);
  }

  /** 受け皿の球を皿に固定し、落ちた穴が正面に来るまで回して止める */
  private rest(dish: DishSegment, stage: number) {
    const view = this.dishes[stage];
    poseAt(dish.trajectory, dish.trajectory.duration, this.pose);
    view.setAngle(this.pose.rotorAngle);
    this.placeDishBall(stage);
    const c = Math.cos(this.pose.rotorAngle);
    const s = Math.sin(this.pose.rotorAngle);
    const local = new THREE.Vector3(this.pose.x * c + this.pose.z * s, this.pose.y, this.pose.z * c - this.pose.x * s);
    const slotAngle = this.pose.rotorAngle + (dish.slot * TAU) / dish.holes;
    // 回っている向き（負）のまま、正面まで
    let distance = -mod(slotAngle - FRONT, TAU);
    if (distance > -1) distance -= TAU;
    this.resting = {
      stage,
      local,
      spin: { from: this.pose.rotorAngle, distance, seconds: Math.min(3.4, (1.8 * distance) / DISH_OMEGA), elapsed: 0 },
    };
    view.highlight(dish.slot);
    this.sound.setRolling(0, 0);
    this.sound.setTimeScale(1);
  }

  private updateReplay(replaying: Replaying, delta: number) {
    const { dish, stage, plan } = replaying;
    replaying.wall += delta * plan.rate;
    const time = plan.playback.simTimeAt(replaying.wall);
    poseAt(dish.trajectory, time, this.pose);
    this.dishes[stage].setAngle(this.pose.rotorAngle);
    this.placeDishBall(stage);
    this.updateRolling(dish, time, plan.playback.scaleAt(time) * plan.rate);
    this.playImpacts(replaying.impacts, time, plan.playback.scaleAt(time) * plan.rate);
    this.updateNear(stage, { onNear: () => {} });
    if (this.mood === "reach" && plan.playback.scaleAt(time) < 0.5) this.setMood("hot");
    if (time >= dish.captureTime && this.mood !== "win") {
      this.sound.cue("capture");
      this.setMood("win");
      this.sparks.burst({
        position: this.ballPosition,
        count: 50,
        speed: 0.4,
        color: "#ffe08a",
        size: 0.009,
        life: 0.9,
      });
    }
    if (time >= dish.trajectory.duration) {
      this.replaying = null;
      this.rest(dish, stage);
      replaying.onDone();
    }
  }

  private updateResting(delta: number) {
    const { resting } = this;
    this.dishes.forEach((dish, stage) => {
      if (resting?.stage === stage && resting.spin) {
        const { spin } = resting;
        spin.elapsed = Math.min(spin.seconds, spin.elapsed + delta);
        const u = spin.elapsed / spin.seconds;
        // 今の速さから 0 まで、なめらかに止める（両端の傾きを決めた 3 次式）
        const start = (DISH_OMEGA * spin.seconds) / spin.distance;
        const eased = u * u * (3 - 2 * u) + start * u * (1 - u) ** 2;
        dish.setAngle(spin.from + spin.distance * eased);
      } else {
        dish.setAngle(dish.angle + DISH_OMEGA * 0.55 * delta);
      }
    });
    if (!resting) return;
    const { angle } = this.dishes[resting.stage];
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.ballPosition
      .set(resting.local.x * c - resting.local.z * s, resting.local.y, resting.local.x * s + resting.local.z * c)
      .add(DISH_CENTERS[resting.stage]);
    this.ball.position.copy(this.ballPosition);
  }

  // ----- 電飾 -----

  private updateLights() {
    const strings = [this.board.leds, ...this.deckLeds];
    const { mood, time } = this;
    // 点滅は 3Hz 以下にとどめ、流れる光と色の変化で勢いを出す
    const pace = { idle: 2.2, play: 5, reach: 8, hot: 12, win: 14 }[mood];
    const calm = this.reducedMotion ? 0.25 : 1;
    strings.forEach((leds, index) => {
      for (let i = 0; i < leds.count; i++) {
        const along = i / leds.count;
        const wave = 0.5 + 0.5 * Math.cos((along * 4 - time * pace * calm * 0.12) * TAU);
        let level = 0.25 + 0.75 * wave ** 2;
        if (mood === "win") {
          this.color.setHSL(mod(along * 2 - time * 0.35 * calm, 1), 0.95, 0.58);
          level = 0.55 + 0.45 * wave;
        } else if (mood === "hot") {
          this.color.set(i % 2 ? "#ff2d55" : "#ffb020");
          level = 0.45 + 0.55 * (this.reducedMotion ? 1 : 0.5 + 0.5 * Math.sin(time * TAU * 1.6 + (i % 2) * Math.PI));
        } else if (mood === "reach") {
          this.color.set(i % 3 ? "#ff3d6e" : "#ffd23f");
        } else {
          this.color.setHSL(mod(0.9 + 0.16 * Math.sin((along + index * 0.2) * TAU + time * 0.4), 1), 0.95, 0.6);
          if (i % 2) this.color.set("#ffd23f");
        }
        if (this.charge > 0) level = Math.max(level, along < this.charge ? 1 : 0.1);
        leds.set(i, this.color, level);
      }
    });
  }

  // ----- カメラ -----

  private view(target: THREE.Vector3Like, elevation: number, width: number, height: number, fov = 30): CameraView {
    const distance = distanceToFit(this.stage.camera, width, height, fov);
    const e = (elevation * Math.PI) / 180;
    return {
      target,
      position: { x: target.x, y: target.y + Math.sin(e) * distance, z: target.z + Math.cos(e) * distance },
      fov,
    };
  }

  private idleView(): CameraView {
    return this.view({ x: 0, y: 0.208, z: 0.19 }, 36, 0.58, 0.83);
  }

  /** close: 0 = 皿全体、1 = 球のそば */
  private dishView(stage: number, close: number): CameraView {
    const center = DISH_CENTERS[stage];
    const follow = this.point
      .copy(this.ballPosition)
      .sub(center)
      .multiplyScalar(0.25 + 0.6 * close);
    const size = 0.53 - 0.42 * close;
    return this.view(
      {
        x: center.x + follow.x * close,
        y: center.y + 0.02 * (1 - close),
        z: center.z + 0.015 + (follow.z - 0.028) * close,
      },
      58 - 8 * close,
      size,
      size * 0.86
    );
  }

  private updateCamera(): void {
    const { playing, replaying, resting } = this;
    if (playing?.clip) {
      const { clip } = playing;
      if (clip.kind === "board") {
        // 発射は台全体、盤面では球を追う
        const local = this.boardGroup.worldToLocal(this.point.copy(this.ballPosition));
        const target = this.boardGroup.localToWorld(
          new THREE.Vector3(local.x * 0.55, Math.max(-0.1, Math.min(0.06, local.y * 0.7)), 0)
        );
        this.rig.moveTo(this.view(target, 24, 0.27, 0.27), 3);
      } else if (clip.kind === "pipe") {
        this.rig.moveTo(this.dishView(clip.stage, 0), 4.5);
      } else if (this.mood === "hot" || this.time < this.lingerUntil) {
        this.rig.moveTo(this.dishView(clip.stage, 0.86), 6);
      } else if (this.mood === "reach") {
        this.rig.moveTo(this.dishView(clip.stage, 0.22), 3);
      } else {
        this.rig.moveTo(this.dishView(clip.stage, 0), 3.5);
      }
    } else if (replaying) {
      this.rig.moveTo(this.dishView(replaying.stage, this.mood === "reach" ? 0.45 : 0.9), 4);
    } else if (resting) {
      // 皿が回り終わるころに、正面に止まる穴とその名札へ寄る
      const spin = resting.spin;
      if (spin && spin.elapsed < spin.seconds * 0.6) return this.rig.moveTo(this.dishView(resting.stage, 0), 3);
      const center = DISH_CENTERS[resting.stage];
      this.rig.moveTo(this.view({ x: 0, y: center.y + 0.03, z: center.z + 0.085 }, 54, 0.21, 0.24), 1.8);
    } else {
      this.rig.moveTo(this.idleView(), 2.5);
    }
  }

  private fitCamera() {
    // 最初の 1 回は constructor の途中で呼ばれる
    if (!this.rig || this.playing || this.replaying || this.resting) return;
    this.rig.cutTo(this.idleView());
  }
}
