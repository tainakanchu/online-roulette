import * as THREE from "three";
import { channelAt, createPose, poseAt } from "../../../physics/trajectory";
import type { ImpactEvent, SimEvent } from "../../../physics/types";
import { createEventCursor, type EventCursor } from "../../ball-game/director";
import type { BallGameSound } from "../../ball-game/sound";
import {
  type BallMesh,
  type CameraView,
  CameraRig,
  CoinShower,
  createBall,
  disposeObject3D,
  distanceToFit,
  drawLabel,
  loadLabelFont,
  prefersReducedMotion,
  setBallFinish,
  SparkField,
  Stage,
} from "../../ball-game/stageKit";
import type { BallKind } from "../../ball-game/tuning";
import { type BoardImpact, boardImpacts } from "../board";
import { dropRoute, DROP_PORT, smoothPath } from "../chute";
import {
  BALL_RADIUS,
  BOARD_CENTER as BOARD_AT,
  BOARD_TILT,
  DISH,
  DISH_CENTERS as DISHES_AT,
  dishEntry,
  LAUNCH_POINT,
  lipHeight,
  type NailLayout,
  type Point3,
  POCKETS,
} from "../geometry";
import { boardTimeAt, buildReplay, type Clip, clipAt, clipTime, type Cue, type Program } from "../program";
import { DISH_OMEGA, type DishSegment, type PachinkoRun } from "../simulate";
import { type BoardView, createBoard, createPatternTexture } from "./boardMesh";
import { createChute, createChuteMaterials, createPocketChutes, trimAtDish } from "./chuteMesh";
import { type DishSlot, DishView, RIM_TOP, RING_OUTER } from "./dishMesh";
import { BallTrail, LedString } from "./glow";
import { type PocketCard, PocketSigns } from "./signs";

// パチンコ台の 3D 表示。計算済みの軌跡（PachinkoRun）と進行表（Program）を再生するだけで、当選には関わらない。

const TAU = Math.PI * 2;
const BOARD_CENTER = new THREE.Vector3(...BOARD_AT);
/** 段ごとの皿の中心 */
const DISH_CENTERS = DISHES_AT.map(center => new THREE.Vector3(...center));
const DECK_HALF_WIDTH = 0.275;
const FRONT = Math.PI / 2;
/** 釘を動かすのにかける時間（秒） */
const NAIL_SECONDS = 0.95;
/** 穴の縁に当たる音と火花の、最短の間隔（秒） */
const RIM_GAP = 0.085;
const BALL_GLOW: Record<BallKind, number> = { steel: 0.22, super: 0.1, heavy: 0.1 };
/** 球の通った跡。明るくすると光が球に重なって、色や暗さが分からなくなる */
const TRAILS: Record<BallKind, { color: string; strength: number }> = {
  steel: { color: "#ffd98a", strength: 1 },
  super: { color: "#c4ff2e", strength: 0.5 },
  heavy: { color: "#8fa6d8", strength: 0.08 },
};

/** hold: 穴に落ちてから名前を出すまでの、静かな間 */
type Mood = "idle" | "play" | "reach" | "hot" | "hold" | "win";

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
  /** 盤面の全部の球の衝突（盤面の時計） */
  boardImpacts: EventCursor<BoardImpact>;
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

/** 釘を動かしている途中 */
interface NailMove {
  from: NailLayout;
  to: NailLayout;
  elapsed: number;
}

/** 暗い盤面で沈まないよう、球を少しだけ自分で光らせる */
const lightBall = ({ material }: BallMesh, kind: BallKind) => {
  if (kind !== "super") material.emissive.set("#c9d6f5");
  material.emissiveIntensity = BALL_GLOW[kind];
};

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
  private readonly ball: BallMesh;
  /** 今見せている球と、次に打つ球。結果とリプレイを見せている間は違うことがある */
  private shownBall: BallKind = "steel";
  private nextBall: BallKind = "steel";
  /** 盤面の球。入賞した球も、ほかの球と見分けがつかないようにここで描く */
  private readonly boardBalls: BallMesh[] = [];
  /** 発射位置で待っている、次に打つ球。結果を見せている間に選び直されることがあるので、素材を分けておく */
  private readonly waitingBall: BallMesh;
  private readonly trail = new BallTrail();
  private readonly sparks = new SparkField(320, 0.9);
  private readonly coins: CoinShower;
  private readonly signs: PocketSigns;
  private readonly deckLeds: LedString[] = [];
  private readonly second = new THREE.Group();
  /** 1 段目の台。球が 2 段目へ落ちる間だけ、皿と一緒に透かす */
  private readonly firstDeck: THREE.Material[] = [];
  private dishes: DishView[] = [];
  /** 次に見せる皿。名前を描くのは重いので先に作っておき、決まった瞬間に入れ替えるだけにする */
  private readonly prepared: (DishView | undefined)[] = [];
  private readonly chuteMaterials = createChuteMaterials();
  /** 落ちた穴から 2 段目への樋。落ちる場所が毎回違うので、そのたびに作る */
  private dropChute: THREE.Group | null = null;
  /** 1 段目を透かす度合い */
  private clear = 0;
  private nails: NailLayout | null = null;
  private nailMove: NailMove | null = null;
  /** 結果を見せ終わって、カメラを盤面へ戻した */
  private backToBoard = false;
  /** 打ち出しをためている間だけ盤面を見せている。やめたら元の場所へ戻る */
  private peeking = false;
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
  private winColor = new THREE.Color("#ffd23f");
  private time = 0;
  private moodTime = 0;
  private near: number | null = null;
  private rolling = 0;
  private lastRim = -Infinity;
  private charge = 0;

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
    this.signs = new PocketSigns(this.reducedMotion);
    this.boardGroup.position.copy(BOARD_CENTER);
    this.boardGroup.rotation.x = -BOARD_TILT;
    this.boardGroup.add(this.board.object, this.signs.object);
    this.board.setGate(false);
    this.board.setShutters(null, 0);
    scene.add(this.boardGroup);

    this.ball = createBall(BALL_RADIUS, "steel", 32);
    lightBall(this.ball, "steel");
    this.ball.visible = false;
    this.waitingBall = createBall(BALL_RADIUS, "steel", 32);
    lightBall(this.waitingBall, "steel");
    this.waitingBall.position.set(...LAUNCH_POINT, 0);
    this.boardGroup.add(this.waitingBall);
    this.coins = new CoinShower(compact ? 70 : 110, { radius: 0.009, gravity: 1.5, life: 3.4 });
    scene.add(this.ball, this.trail.points.object, this.sparks.object, this.coins.object);

    this.buildCabinet();
    scene.add(createPocketChutes(this.chuteMaterials));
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
      roughness: 0.5,
      metalness: 0.2,
      // 盤面を正面から見ると、台の角に照明の四角が白く映り込む。つやは残して弱める
      clearcoat: 0.35,
      clearcoatRoughness: 0.45,
      envMapIntensity: 0.5,
    });
    const gold = new THREE.MeshStandardMaterial({ color: "#f7c65a", metalness: 1, roughness: 0.24 });
    DISH_CENTERS.forEach((center, i) => {
      const parent = i === 0 ? scene : this.second;
      const body = lacquer.clone();
      const facing = new THREE.MeshStandardMaterial({
        map: createPatternTexture("#5a0a3a", "#94124c", 0.11),
        roughness: 0.55,
        envMapIntensity: 0.6,
      });
      if (i === 0) this.firstDeck.push(body, facing);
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
      const deck = new THREE.Mesh(geometry, body);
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
        facing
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
    // 1 段目の台の前面から、2 段目へ球の出てくる口
    const port = new THREE.Mesh(new THREE.TorusGeometry(BALL_RADIUS * 1.75, 0.0018, 12, 36), gold);
    port.position.set(...DROP_PORT);
    this.second.add(port);
    this.second.visible = false;
    scene.add(this.second);
  }

  /** 穴の並びと名前を入れ替える。段ごとの slots（まだ決まっていない所は仮の札） */
  setDishes(stages: readonly (readonly DishSlot[])[]) {
    this.stop();
    this.second.visible = stages.length > 1;
    for (const material of this.firstDeck) {
      if (material.transparent === this.second.visible) continue;
      material.transparent = this.second.visible;
      material.needsUpdate = true;
    }
    this.dishes.splice(0).forEach(dish => dish.dispose());
    this.dishes = stages.map((slots, stage) => this.createDish(stage, slots, stages.length > 1));
    this.reset();
  }

  private createDish(stage: number, slots: readonly DishSlot[], twoStages: boolean) {
    const dish = new DishView(slots.length, this.stage.compact, twoStages && stage === 0);
    dish.setAngle(this.dishes[stage]?.angle ?? Math.random() * TAU);
    dish.object.position.copy(DISH_CENTERS[stage]);
    dish.setSlots(slots);
    this.stage.scene.add(dish.object);
    return dish;
  }

  /** 札の決まった皿を、見えないところで組んでおく。showDish で入れ替わる */
  prepareDish(stage: number, slots: readonly DishSlot[]) {
    this.prepared[stage]?.dispose();
    const dish = this.createDish(stage, slots, this.dishes.length > 1);
    dish.update(0);
    for (const texture of dish.textures) this.stage.renderer.initTexture(texture);
    dish.object.visible = false;
    this.prepared[stage] = dish;
  }

  /** 組んでおいた皿に、向きを変えずに入れ替える */
  showDish(stage: number) {
    const next = this.prepared[stage];
    if (!next) return;
    this.prepared[stage] = undefined;
    next.setAngle(this.dishes[stage].angle);
    next.object.visible = true;
    this.dishes[stage].dispose();
    this.dishes[stage] = next;
  }

  /** 待っている間の仮の札に戻す */
  setDishSlots(stage: number, slots: readonly DishSlot[]) {
    if (this.dishes[stage]?.holes === slots.length) return this.dishes[stage].setSlots(slots);
    const next = this.createDish(stage, slots, this.dishes.length > 1);
    this.dishes[stage].dispose();
    this.dishes[stage] = next;
  }

  /** animate: 盤面へ寄って、釘が動くところを見せる */
  setNails(nails: NailLayout, animate = false) {
    if (animate && this.nails) {
      this.showBoard();
      this.nailMove = { from: this.nails, to: nails, elapsed: 0 };
      this.sound.cue("nails");
    } else {
      this.nailMove = null;
      this.board.setNails(nails);
    }
    this.nails = nails;
  }

  /** 口の札を裏返す */
  revealSigns(cards: readonly PocketCard[], more: (count: number) => string) {
    this.signs.reveal(cards, more);
    this.sound.cue("flip");
  }

  /** 結果を見終わって次を打つとき、釘と「?」に戻った札が見えるようにカメラを戻す */
  showBoard() {
    if (this.playing || this.replaying || this.backToBoard) return;
    this.backToBoard = true;
    this.signs.close();
    this.board.lightPocket(null);
    this.board.setShutters(null, 0);
  }

  /** 次に打つ球を選ぶ。結果を見せている間は、その回の球のままにしておく */
  setBall(kind: BallKind) {
    if (kind !== this.nextBall) {
      this.nextBall = kind;
      setBallFinish(this.waitingBall, kind);
      lightBall(this.waitingBall, kind);
    }
    if (!this.playing && !this.replaying && !this.resting) this.showBall(kind);
  }

  private showBall(kind: BallKind) {
    if (kind === this.shownBall) return;
    this.shownBall = kind;
    setBallFinish(this.ball, kind);
    lightBall(this.ball, kind);
    this.trail.setColor(TRAILS[kind].color);
    for (const ball of this.boardBalls) ball.material = this.ball.material;
  }

  /** 打ち出しのため具合 0〜1 */
  setCharge(charge: number) {
    this.charge = charge;
    if (charge > 0) {
      if (this.backToBoard) return;
      this.showBoard();
      this.peeking = this.backToBoard;
    } else if (this.peeking) {
      this.peeking = false;
      this.backToBoard = false;
    }
  }

  // ----- 進行 -----

  play(run: PachinkoRun, program: Program, handlers: PachinkoSceneHandlers) {
    this.reset();
    this.showBall(run.ball);
    // 球は動き終わった釘に当たる。まだ動いている途中なら、当たる前に済ませる
    if (this.nailMove) {
      this.board.setNails(this.nailMove.to);
      this.nailMove = null;
    }
    this.playing = {
      run,
      program,
      handlers,
      wall: 0,
      clip: null,
      cues: createEventCursor(program.cues),
      impacts: createEventCursor<SimEvent>([]),
      boardImpacts: createEventCursor(boardImpacts(run.volley)),
    };
    const [chute] = run.chutes.slice(1);
    if (chute) {
      const { samples } = chute.trajectory;
      const from: Point3 = [samples[0], samples[1] - 0.012, samples[2]];
      const { position, direction } = dishEntry();
      const end = new THREE.Vector3(...position).add(DISH_CENTERS[1]);
      const path = smoothPath([from, ...dropRoute(from), [end.x, end.y, end.z]], [0, -1, 0], direction);
      this.dropChute = createChute(trimAtDish(path, 1), this.chuteMaterials);
      this.dropChute.visible = false;
      this.stage.scene.add(this.dropChute);
    }
    this.setMood("play");
  }

  /** 決着の場面をもう一度見せる */
  replay(dish: DishSegment, stage: number, onDone: () => void) {
    this.clearEffects();
    this.backToBoard = false;
    this.peeking = false;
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
    this.backToBoard = false;
    this.peeking = false;
    this.clear = 0;
    this.applyClear();
    if (this.dropChute) disposeObject3D(this.dropChute);
    this.dropChute = null;
    this.prepared.splice(0).forEach(dish => dish?.dispose());
    this.signs.close();
    this.board.lightPocket(null);
    this.dishes.forEach(dish => dish.openHole(null));
    this.ball.visible = false;
    for (const ball of this.boardBalls) ball.visible = false;
    this.showBall(this.nextBall);
    this.board.setShutters(null, 0);
    this.near = null;
    this.charge = 0;
    this.dishes.forEach(dish => dish.highlight(null));
    this.board.setGate(false);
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
    this.prepared.splice(0).forEach(dish => dish?.dispose());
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
    // 結果を見せている間は出さず、次を打つために盤面へ戻ったら出す
    this.waitingBall.visible = !this.playing && !this.replaying && (!this.resting || this.backToBoard);

    for (const dish of this.dishes) dish.update(delta);
    this.signs.update(delta);
    this.updateNails(delta);
    if (this.ball.visible) {
      const moving = this.ballPosition.distanceTo(this.lastBall) < 0.05;
      if (!moving) this.trail.clear();
      this.trail.push(this.ballPosition, delta, this.resting ? 0 : TRAILS[this.shownBall].strength);
      this.lastBall.copy(this.ballPosition);
    }
    this.sparks.update(delta);
    this.coins.update(delta, this.stage.camera.position);
    this.updateLights();
    this.updateCamera();
    this.rig.update(delta);
  }

  private updateNails(delta: number) {
    const move = this.nailMove;
    if (!move) return;
    move.elapsed += delta;
    const progress = Math.min(1, move.elapsed / NAIL_SECONDS);
    this.board.setNails(move.to, move.from, progress);
    if (progress === 1) this.nailMove = null;
  }

  private applyClear() {
    this.dishes[0]?.setClear(this.clear);
    for (const material of this.firstDeck) material.opacity = 1 - 0.86 * this.clear;
  }

  /** 1 段目の穴から 2 段目へ落ちていく間だけ、台を透かして球を見せ続ける */
  private updateClear(clip: Clip, delta: number) {
    const goal = clip.kind === "chute" && clip.stage === 1 ? 1 : 0;
    if (this.clear === goal) return;
    const step = delta / (goal ? 0.09 : 0.35);
    this.clear = goal ? Math.min(1, this.clear + step) : Math.max(0, this.clear - step);
    this.applyClear();
  }

  private updatePlaying(playing: Playing, delta: number) {
    const { run, program, handlers } = playing;
    playing.wall += delta;
    const clip = clipAt(program, playing.wall);
    if (clip !== playing.clip) this.enterClip(playing, clip);
    const time = clipTime(clip, playing.wall);
    this.alignDishes(playing, clip, delta);

    this.updateBoard(playing);
    this.updateClear(clip, delta);
    if (clip.kind === "board") {
      this.ball.visible = false;
    } else if (clip.kind === "chute") {
      const { trajectory } = run.chutes[clip.stage];
      poseAt(trajectory, time, this.pose);
      this.placeBall();
      this.sound.setRolling(0.45, 0.7);
    } else {
      const { trajectory } = run.dishes[clip.stage];
      poseAt(trajectory, time, this.pose);
      this.dishes[clip.stage].setAngle(this.pose.rotorAngle);
      this.placeDishBall(clip.stage);
      const scale = clip.playback.scaleAt(time) * clip.rate;
      this.updateRolling(run.dishes[clip.stage], time, scale);
      this.playImpacts(playing.impacts, time, scale);
      this.updateNear(clip.stage, handlers);
    }
    this.sound.setTension(this.mood === "reach" ? Math.min(1, 0.5 + this.moodTime * 0.2) : 0);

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

  /** 盤面の球と風車。入賞の後も、残りの球が落ちきるまで動かす */
  private updateBoard({ run, program, wall, boardImpacts: impacts }: Playing) {
    const { volley } = run;
    const time = boardTimeAt(program, run, wall);
    volley.windmills.forEach((channel, i) => {
      this.board.windmills[i].rotation.z = channelAt(channel, volley.sampleDt, time);
    });
    const live = volley.balls.filter(({ fireTime, exitTime }) => fireTime <= time && time < exitTime);
    while (this.boardBalls.length < live.length) {
      const mesh = this.ball.clone();
      this.boardBalls.push(mesh);
      this.stage.scene.add(mesh);
    }
    this.boardBalls.forEach((mesh, i) => {
      mesh.visible = i < live.length;
      if (!mesh.visible) return;
      const { trajectory, fireTime } = live[i];
      poseAt(trajectory, time - fireTime, this.pose);
      this.boardGroup.localToWorld(mesh.position.set(this.pose.x, this.pose.y, this.pose.z));
      mesh.quaternion.set(this.pose.qx, this.pose.qy, this.pose.qz, this.pose.qw);
      mesh.quaternion.premultiply(this.boardGroup.quaternion);
    });
    this.board.setGate(live.every(({ gateTime }) => gateTime !== null && gateTime <= time));
    this.board.setShutters(time >= volley.shutterTime ? time - volley.shutterTime : null, volley.entry.pocket);
    for (const event of impacts.advance(time)) {
      const { trajectory, fireTime } = volley.balls[event.ball];
      poseAt(trajectory, event.time - fireTime, this.pose);
      this.boardGroup.localToWorld(this.point.set(this.pose.x, this.pose.y, this.pose.z));
      this.playImpact(event, this.point);
    }
  }

  private enterClip(playing: Playing, clip: Clip) {
    const { run, program } = playing;
    playing.clip = clip;
    this.sound.setRolling(0, 0);
    this.sound.setTimeScale(1);
    if (clip.kind === "board") {
      this.trail.clear();
      this.setMood("play");
      // 皿は、本番の角度に間に合うよう、少し速く回しながら合わせる
      run.dishes.forEach((dish, stage) => {
        const next = program.clips.find(c => c.kind === "dish" && c.stage === stage);
        if (!next) return;
        const target = this.phaseOf(dish) - dish.omega * (next.start - clip.start);
        this.alignment[stage] = {
          from: clip.start,
          to: next.start,
          extra: mod(this.dishes[stage].angle - target, TAU),
        };
      });
    } else if (clip.kind === "dish") {
      playing.impacts = createEventCursor(run.dishes[clip.stage].trajectory.events);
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
    playing.run.dishes.forEach((segment, stage) => {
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

  /** this.pose の所に球を置く。center は、pose が皿の座標のときの皿の中心 */
  private placeBall(center?: THREE.Vector3) {
    const { pose } = this;
    this.ballPosition.set(pose.x, pose.y, pose.z);
    if (center) this.ballPosition.add(center);
    this.ball.position.copy(this.ballPosition);
    this.ball.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
    this.ball.visible = true;
  }

  private placeDishBall(stage: number) {
    this.placeBall(DISH_CENTERS[stage]);
  }

  private updateRolling(dish: DishSegment, time: number, scale: number) {
    const { x, z } = this.pose;
    const y = this.pose.y;
    poseAt(dish.trajectory, time - 1 / 60, this.pose);
    const speed = Math.hypot(x - this.pose.x, z - this.pose.z) * 60;
    poseAt(dish.trajectory, time, this.pose);
    const target = y > lipHeight() && time > 0.05 ? Math.min(1, speed / 0.6) : 0;
    this.rolling += (target - this.rolling) * 0.3;
    this.sound.setRolling(this.rolling * 0.8, Math.min(1, speed / 0.7));
    this.sound.setTimeScale(Math.min(1, scale));
  }

  private playImpacts(cursor: EventCursor<SimEvent>, time: number, scale: number) {
    this.sound.setTimeScale(Math.min(1, scale));
    for (const event of cursor.advance(time)) {
      if (event.type === "impact") this.playImpact(event, this.ballPosition);
    }
  }

  private playImpact({ surface, speed }: ImpactEvent, position: THREE.Vector3) {
    if (surface === "rim") {
      // 縁を回る間は細かく当たり続けるので、間引いて 1 回ずつ聞こえるようにする
      if (this.time - this.lastRim < RIM_GAP) return;
      this.lastRim = this.time;
    }
    this.sound.impact(surface, speed, {
      pan: Math.max(-1, Math.min(1, position.x / 0.25)),
      ball: this.shownBall,
    });
    if (surface === "nail" && speed > 0.35) {
      this.sparks.burst({ position, count: 3, speed: 0.12, color: "#ffe2a0", size: 0.004, life: 0.3 });
    } else if (surface === "windmill" && speed > 0.15) {
      this.sparks.burst({ position, count: 7, speed: 0.2, color: "#7fe9ff", size: 0.005, life: 0.45 });
    } else if (surface === "rim" && speed > 0.18) {
      this.sparks.burst({ position, count: 8, speed: 0.18, color: "#fff0b0", size: 0.005, life: 0.4 });
      this.rig.shake(0.1);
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
      case "signs":
        break;
      case "out":
        // 樋の底に落ちる鈍い音。何個も続くので控えめに
        this.sound.impact("wall", 0.22, { ball: this.shownBall });
        break;
      case "fire":
        this.sound.cue(cue.ball === 0 ? "launch" : "shot");
        if (cue.ball === 0) this.rig.shake(0.1);
        break;
      case "enter": {
        this.sound.cue("enter");
        this.signs.light(cue.pocket);
        this.board.lightPocket(cue.pocket);
        // 口から樋へ抜ける球を隠さないよう、縁の両脇から上へ散らす
        const { x, y } = POCKETS[cue.pocket];
        for (const side of [-1, 1]) {
          this.sparks.burst({
            position: this.boardGroup.localToWorld(this.point.set(x + side * 0.013, y + 0.006, 0.006)),
            count: 13,
            speed: 0.42,
            direction: { x: side * 0.55, y: 1, z: 0 },
            spread: 0.3,
            color: "#ffe08a",
            size: 0.0065,
            life: 0.6,
          });
        }
        break;
      }
      case "stage":
        this.sound.cue("tick");
        break;
      case "nearMiss":
        this.sound.cue("spill", 0.55);
        this.sparks.burst({ position: this.ballPosition, count: 10, speed: 0.2, color: "#9fd4ff", size: 0.005 });
        break;
      case "reach":
        this.sound.cue("reach");
        this.setMood("reach");
        break;
      case "capture":
        this.sound.cue("capture");
        this.sound.setTension(0);
        this.sound.setRolling(0, 0);
        this.setMood(cue.final ? "hold" : "play");
        this.rig.shake(cue.final ? 0.45 : 0.25);
        if (!cue.final) {
          this.dishes[cue.stage].openHole(cue.slot);
          if (this.dropChute) this.dropChute.visible = true;
        }
        this.sparks.burst({
          position: this.ballPosition,
          count: cue.final ? 60 : 30,
          speed: 0.42,
          color: "#ffe08a",
          size: 0.009,
          life: 0.9,
        });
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
        count: 34,
        speed: 0.95,
        color,
        size: 0.011,
        life: 1.5,
      });
    }
  }

  private finishPlaying(run: PachinkoRun) {
    this.playing = null;
    for (const ball of this.boardBalls) ball.visible = false;
    this.rest(run.dishes[run.dishes.length - 1], run.dishes.length - 1);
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
    const pace = { idle: 2.2, play: 5, reach: 8, hot: 12, hold: 4, win: 14 }[mood];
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

  /** 盤面全体。上下に余りがあれば盤面を上へ寄せ、下を名前の一覧（DOM）のために空ける */
  private boardView(): CameraView {
    const size = 0.43;
    const spare = Math.max(0, size / this.stage.camera.aspect - 0.47);
    const y = BOARD_CENTER.y - Math.min(0.055, spare * 0.32);
    return this.view({ x: 0, y, z: BOARD_CENTER.z }, 22, size, size);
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

  /** 球の落ちた穴のそば。名前が出るまで、離れずに見守る */
  private holeView(stage: number): CameraView {
    const center = DISH_CENTERS[stage];
    const target = this.point.copy(this.ballPosition).sub(center).multiplyScalar(0.9).add(center);
    return this.view({ x: target.x, y: center.y, z: target.z - 0.004 }, 52, 0.17, 0.15);
  }

  private updateCamera(): void {
    const { playing, replaying, resting } = this;
    if (playing?.clip) {
      const { clip } = playing;
      if (clip.kind === "board") {
        // どの球が入るかを先に明かさないよう、球は追わずに盤面全体を見せる
        this.rig.moveTo(this.boardView(), 4);
      } else if (this.mood === "reach") {
        // スローにしない代わりに、落ちるまでの最後の 1 周あまりは寄ったまま球を追う
        this.rig.moveTo(this.dishView(clip.stage, 0.66), 3.5);
      } else if (this.mood === "hold") {
        this.rig.moveTo(this.holeView(clip.stage), 5);
      } else {
        this.rig.moveTo(this.dishView(clip.stage, 0), clip.kind === "chute" ? 5 : 3.5);
      }
    } else if (replaying) {
      this.rig.moveTo(this.dishView(replaying.stage, this.mood === "reach" ? 0.45 : 0.9), 4);
    } else if (this.backToBoard) {
      this.rig.moveTo(this.boardView(), 3.5);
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
    this.rig.cutTo(this.backToBoard ? this.boardView() : this.idleView());
  }
}
