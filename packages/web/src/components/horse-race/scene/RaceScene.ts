import { easeBetween, planCelebration, rideTogether, type Celebration } from "../../../utils/raceCelebration";
import { FieldTurn, fieldDirectionInView, type FieldDirection } from "../broadcastLayout";
import * as THREE from "three";
import { SunLight } from "three/examples/jsm/lights/SunLight.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { runningStyleFor, winnerTime, type RaceSimulation } from "@tainakanchu/roulette-core";
import { resolveRaceContacts, initRacePhysics, type RunningLine } from "../../../utils/racePhysics";
import { RaceField } from "../../../utils/raceField";
import { racePathFor, raceSurfaceAt, NAKAYAMA_DIRT, type CoursePath, TURF_HALF_WIDTH, DIRT_HALF_WIDTH } from "../../../utils/trackPath";
import type { TrackGoing, TrackSurface } from "../../../utils/raceCourse";
import {
  createEnvironment,
  FINISH_X,
  placeOnTrack,
  placeTrackside,
  VISION_BASE,
  TRACK_HALF_WIDTH,
  WORLD_PER_METER,
  type Environment,
} from "./environment";
import { HORSE_NOSE_REACH, HorseModel, type HorseSpec } from "./horseModel";
import { CourseExtras, loadCourseExtraModels } from "./courseExtras";
import { loadPigeonModel, Pigeons } from "./pigeons";
import { ClothFlags } from "./clothFlag";
import { SoftBodyWorld } from "./softBodyPhysics";
import { createDaylightProbe, loadPhotographicDaylight } from "./daylight";
import { HoofKickback } from "./hoofKickback";
import { TicketShower } from "./ticketShower";
import { CourseWind } from "./wind";
import { FINISH_RUNNER_LAYER, PHOTO_WIDTH, PhotoFinish } from "./photoFinish";
import type { RaceWind } from "../../../utils/raceWind";
import { CourseProps, loadCoursePropModels, PATROL_TOWER_X } from "./courseProps";
import { acquireNoise3D, releaseNoise3D } from "./noise3d";
import { CinemaGradePass, CinematicBlurPass, DepthFogPass, LayerOverlayPass, LensFlarePass } from "./postprocess";
import { createRustyMetalMaterial } from "./rust";
import { CLEAR_SKY, OVERCAST_SKY, overcastAmount } from "./surfaceCommon";
import { loadGateModel, releaseGateDetail, StartingGate, type GateModel } from "./startingGate";
import { createSignTexture } from "./textures";
import type { VisionInfo } from "./turfVision";
import type { NewsSegment } from "../../../utils/raceNews";
import { CameraOperator, type OperatorFrame } from "../../../utils/cameraOperator";
import { cutAt, frameBroadcast, planBroadcast, type BroadcastCut, type RaceShot } from "../../../utils/raceCamera";
import {
  liveRaceStep,
  MAX_POST_FINISH_SECONDS,
  replayStartTime,
} from "../../../utils/raceTiming";
import type { NewsStudio } from "./newsStudio";
import type { NewsWallInfo } from "./newsScreens";
import { loadPaddockModels, Paddock, PADDOCK_CENTER, type PaddockBoardLabels, type PaddockEntry } from "./paddock";
import {
  formatRaceClock,
  formatRaceTime,
  marginLabel,
  winningTimeSeconds,
} from "../../../utils/raceResult";

export type { VisionInfo } from "./turfVision";

export interface RaceTick {
  /** 現在の位置順（馬 index） */
  order: number[];
  /** 先頭の進捗 0..1 */
  leaderFraction: number;
  /** 先頭からゴールまでの残り距離（m） */
  remainingMeters: number;
  elapsedSeconds: number;
  speedKph: number;
  runners: Array<{ meters: number; laneFraction: number; silkAtlas: HTMLCanvasElement }>;
  fullLapsRemaining: number;
  /** 先頭2頭の鼻先の距離（メートル） */
  gapTop2: number;
}

export interface RaceCallbacks {
  onTick?: (tick: RaceTick) => void;
  onDirectionChange?: (direction: FieldDirection) => void;
  onWinnerCross?: (winningSeconds: number) => void;
  onComplete?: () => void;
}

export interface NewsCallbacks {
  /** カット（segments の index）が切り替わった */
  onSegment?: (index: number) => void;
  /** ニュースが終わった（読み込めなかったときもすぐ呼ぶ） */
  onEnd?: () => void;
}

/** レース後のニュースに使う、確定した結果 */
export interface RaceSummary {
  /** 着順（馬 index） */
  order: number[];
  /** 1・2 着の着差（馬身） */
  marginLengths: number;
  /** 着差の表示（order[i] と order[i + 1] の間） */
  margins: string[];
  /** 写真判定になったか */
  photo: boolean;
  /** 勝ち時計の表示 */
  finalTime: string;
}

export type { NewsWallInfo } from "./newsScreens";
export type { PaddockBoardLabels, PaddockEntry } from "./paddock";

/** パドックで今カメラが映している馬（テロップ用）。入ってきたところなら entering */
export interface PaddockFocus {
  number: number;
  entering: boolean;
}

type Shot =
  | "idle"
  | "paddockWide"
  | "paddockFollow"
  | "paddockEntry"
  | "gate"
  | RaceShot
  | "board";

interface ShotStyle {
  /** 画角（度）。望遠ほど小さく、遠近が詰まって迫力が出る */
  fov: number;
  /** カメラの傾き（ラジアン。ダッチアングル） */
  roll: number;
  /** 手持ちカメラの揺れの大きさ（ワールド単位） */
  shake: number;
  /** カメラが狙いを追う速さ（バネの固有角振動数。大きいほどきびきび追う） */
  follow: number;
  /** バネの減衰比（省略 = 1 の臨界減衰で行き過ぎない）。1 より小さいと人が振るように少し行き過ぎて戻る */
  damping?: number;
}

/** パドックのカメラマンが振っている間に足す手ぶれ（ワールド単位） */
const PADDOCK_PAN_SHAKE = 0.008;
const tripodStyle: ShotStyle = { fov: 24, roll: 0, shake: 0, follow: 8 };

const SHOT_STYLES: Record<Shot, ShotStyle> = {
  idle: { fov: 34, roll: 0, shake: 0, follow: 1.4 },
  // パドック中継: 全景はスタンド側の段々の上から、1 頭ずつの寄りは周回路の外から望遠で並走する
  paddockWide: { fov: 44, roll: 0, shake: 0, follow: 1.2 },
  // パドックの寄りは段々の上のカメラマンが手持ちで振る（次の馬へ振ると少し行き過ぎて戻す）
  paddockFollow: { fov: 22, roll: 0, shake: 0.002, follow: 3.6, damping: 0.98 },
  paddockEntry: { fov: 30, roll: 0, shake: 0.002, follow: 3.2, damping: 0.98 },
  gate: tripodStyle,
  start: tripodStyle,
  main: tripodStyle,
  firstTurn: tripodStyle,
  standPass: tripodStyle,
  backstretch: tripodStyle,
  backstretchClose: tripodStyle,
  thirdTurn: tripodStyle,
  fourthTurn: tripodStyle,
  home: tripodStyle,
  finish: tripodStyle,
  winner: tripodStyle,
  pullUp: tripodStyle,
  board: { fov: 42, roll: 0, shake: 0, follow: 1.4 },
};

/** 勝ち馬のゴールから確定までの最短の時間（実時間） */
const POST_FINISH_SECONDS = 4.2;
/** 最後の馬がゴールしてから確定するまでの間 */
const CONFIRM_AFTER_LAST_SECONDS = 1.2;
/** 上位 5 頭がゴールしてから着順掲示板に切り替えるまでの間 */
const RESULT_BOARD_DELAY_SECONDS = 1.5;
/** 写真判定にする 1・2 着の差（馬身） */
const PHOTO_MARGIN_LENGTHS = 0.25;
/**
 * 1 馬身のワールド単位（馬のモデルの鼻先から尾まで）。コースも馬も実寸（1m = 1 単位）なので、実際の 1 馬身（約 2.4m）と同じ
 */
const HORSE_LENGTH_UNITS = 2.4;
const FINISH_HOLD_SECONDS = 1.3;
/** 確定してから、電光掲示板を映し続ける時間 */
const BOARD_HOLD_AFTER_CONFIRM_SECONDS = 3;
/** 写真判定: 決勝写真をターフビジョンに映しておく秒数（この間は確定しない） */
const PHOTO_HOLD_SECONDS = 4.5;
/** 決勝写真で、馬 1 頭の長さを何ピクセルにするか（写真の幅 1024 で 9 馬身ほど写る） */
const PHOTO_PIXELS_PER_LENGTH = 110;
/** 決勝写真の左端から、勝ち馬の鼻先までのピクセル */
const PHOTO_WINNER_PIXEL = 300;
/** ターフビジョンの画面の中心（environment.ts の配置と合わせる） */
const BOARD_CENTER = new THREE.Vector3(VISION_BASE.x, 12, VISION_BASE.z);
/** 先頭が発馬機からこれだけ離れたら、発馬機を片付ける（m） */
const GATE_CLEAR_DISTANCE = 250;
/** 午後の斜光。馬体の筋肉と芝の起伏に影が出るようスタンド側から照らす。 */
const SUN_DIRECTION = new THREE.Vector3(-0.64, 0.49, -0.58).normalize();

/**
 * 馬名のラベルを置くレイヤー。シーン本体（レイヤー 0）とは別に、ポストプロセスの後から重ねて描く。
 * ターフビジョンの中継映像のカメラもレイヤー 0 しか映さないので、映像にラベルは出ない
 */
const LABEL_LAYER = 1;

/** 馬場状態ごとの水分（シェーダーの濡れ具合） */
const GOING_WETNESS: Record<TrackGoing, number> = { firm: 0, good: 0.35, yielding: 0.7, soft: 1 };

// ----- メインのシーン -----
export class RaceScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly courseEquipment = new THREE.Group();
  private daylight = createDaylightProbe(SUN_DIRECTION);
  private readonly camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 3000);
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly fog: DepthFogPass;
  private readonly blur: CinematicBlurPass;
  /** 馬群の位置（モーションブラーで、馬群が 1 フレームに進んだ分を求める） */
  private readonly previousFieldCenter = new THREE.Vector3();
  private readonly fieldCenter = new THREE.Vector3();
  private readonly fieldMin = new THREE.Vector3();
  private readonly fieldMax = new THREE.Vector3();
  private readonly fieldDelta = new THREE.Vector3();
  private readonly flare: LensFlarePass;
  private readonly sun: SunLight;
  private readonly hemisphere = new THREE.HemisphereLight("#cfe6ff", "#4c6b2c", 0.9);
  private readonly environment: Environment;
  private readonly dust = new HoofKickback(SUN_DIRECTION);
  private lastFrameAt = performance.now();
  private readonly resizeObserver: ResizeObserver;
  private resultPanel: HTMLElement | null = null;
  private readonly lookAt = new THREE.Vector3(0, 1.5, 0);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  /** カメラの位置と注視点をバネで追うときの速さ（動き出しと止まりをなめらかにする） */
  private readonly cameraVelocity = new THREE.Vector3();
  private readonly lookVelocity = new THREE.Vector3();
  /** 今の画角と傾き（カットの撮り方へなめらかに寄せる） */
  private cameraRoll = 0;
  /** 映画風の画づくりの強さ（レース中は強く、レース前は弱く） */
  private cinemaAmount = 0;
  private readonly shakeOffset = new THREE.Vector3();
  /** バネで動かすカメラの位置（手持ちの揺れを足す前）。揺れをバネの計算に持ち込まないよう、カメラの位置とは別に持つ */
  private readonly cameraBase = new THREE.Vector3(14, 4, 9);
  /** 前のフレームの狙い（狙いが動く速さを求め、バネが動く被写体に遅れずに付いていけるようにする） */
  private readonly prevDesiredPos = new THREE.Vector3();
  private readonly prevDesiredLook = new THREE.Vector3();
  private readonly desiredPosVelocity = new THREE.Vector3();
  private readonly desiredLookVelocity = new THREE.Vector3();
  private readonly cinema: CinemaGradePass;
  private rafId = 0;
  private time = 0;

  private horses: HorseModel[] = [];
  private lanes: number[] = [];
  private gate: StartingGate | null = null;
  /** Blender で作ったゲートのモジュール（読み込めるまでは簡易なゲート） */
  private gateModel: GateModel | null = null;
  private laneWidth = 1.7;
  private disposed = false;
  /** Blender で作ったコースの標識・備品（読み込めるまでは手続き生成の簡易な標識） */
  private courseProps: CourseProps | null = null;
  /** コース全般の備品・車両・植栽・係員（course-extras.glb） */
  private courseExtras: CourseExtras | null = null;
  /** 走路に降りている鳩の群れ（馬群が近づくと飛び立つ） */
  private pigeons: Pigeons | null = null;
  /** 決勝写真（写真判定のカメラ） */
  private readonly photoFinish = new PhotoFinish();
  private lastProgramFeedTime = -Infinity;
  private readonly finishWarmTarget = new THREE.WebGLRenderTarget(32, 18, { type: THREE.HalfFloatType });
  private readonly finishStillTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
  /** 写真判定の画面に切り替えた時刻と、確定してよくなる時刻（接戦でなければ Infinity と 0） */
  private photoShownAt = Infinity;
  private photoUntil = 0;
  /** 会場の風（旗・尻尾・芝と木の揺れ） */
  private readonly wind: CourseWind;
  private readonly tickets: TicketShower;
  private upset = false;
  /** 旗の布を動かす物理エンジン */
  private softWorld: SoftBodyWorld | null = null;
  private readonly localWind = new THREE.Vector3();
  private raceWindStart = 0;
  private get windTime() {
    return this.running || this.replay ? this.raceWindStart + this.raceT * this.secondsPerUnit : this.time;
  }
  private readonly windAt = (p: THREE.Vector3Like) => this.wind.sample(p, this.windTime, this.localWind);
  private clothFlags: ClothFlags | null = null;
  private courseMarks = new THREE.Group();
  private courseDisposables: Array<{ dispose: () => void }> = [];
  private distanceMeters = 1600;
  private path = racePathFor("turf", 1600);
  private get halfWidth() {
    return this.surface === "turf" ? TURF_HALF_WIDTH : DIRT_HALF_WIDTH;
  }
  /** スタート地点の x 座標（距離が長いほど手前） */
  private startX = FINISH_X - 1600 * WORLD_PER_METER;

  // レース状態
  private race: RaceSimulation | null = null;
  /** レース内部の時刻（単位時間） */
  private raceT = 0;
  private racingLine: RunningLine | null = null;
  /** 実時間 1 秒あたりに進めるレース内部時刻 */
  private raceRate = 1;
  /** 前回の生中継フレームの時刻（performance.now のミリ秒） */
  private lastLiveFrameAt = 0;
  private running = false;
  private prevWorldX: number[] = [];
  /**
   * 馬のコース上の位置（s と横位置）。レースの判定・カメラはこの座標で行い、描くときに周回コースの形へ写す
   * （prevWorldX もこの s で持つ。名前は直線コースだったころのもの）
   */
  private trackX: number[] = [];
  private trackZ: number[] = [];
  private readonly trackPoint = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  private speeds: number[] = [];
  private winnerCrossed = false;
  private postFinishTime = 0;
  private celebration: Celebration | null = null;
  private readonly clasp = new THREE.Vector3();
  private readonly otherShoulder = new THREE.Vector3();
  private completed = false;
  /** 勝ち馬がゴール線を越えた瞬間のフレーム（結果画像用） */
  private finishPhoto: HTMLCanvasElement | null = null;
  private finishPhotoPending = false;
  private finishStillState: "empty" | "captured" | "reading" | "readError" | "ready" = "empty";
  private finishStillGeneration = 0;
  private callbacks: RaceCallbacks = {};
  private frameListener: ((canvas: HTMLCanvasElement) => void) | null = null;
  private shot: Shot = "idle";
  private showNames = false;
  private broadcastFov = 30;
  private broadcastPlan: ReturnType<typeof planBroadcast> | null = null;
  private shotTime = 0;
  private lastTickAt = 0;
  fieldTurn = new FieldTurn();
  broadcastLeaderMeters = 0;
  private readonly screenAnchor = new THREE.Vector3();
  private readonly screenHeading = new THREE.Vector3();
  private excitement = 0;
  // 着順（ゴールした順）と、ターフビジョンに出す時計
  private surface: TrackSurface = "turf";
  private going: TrackGoing = "firm";
  private visionInfo: VisionInfo | null = null;
  /** レース内部時刻 1 単位あたりの実際らしい秒数（走破時計の換算） */
  private secondsPerUnit = 1;
  private winnerSeconds = 0;
  private finishOrder: number[] = [];
  /** 馬ごとのゴールの時刻（レース内部時刻。ゴール前は NaN） */
  private crossTimes: number[] = [];
  private lastCrossAt = 0;
  private resultBoardAt = Infinity;
  /** 電光掲示板のカメラから勝ち馬のカメラに戻す時刻 */
  private boardShotUntil = Infinity;
  // 中継映像のカメラ
  private videoCut: BroadcastCut | null = null;
  /** レース後のニュース（スタジオは最初に要ったときに読み込む） */
  private studio: NewsStudio | null = null;
  private studioLoading: Promise<NewsStudio | null> | null = null;
  private news: { segments: NewsSegment[]; index: number; time: number; startedAt: number | null; callbacks: NewsCallbacks } | null = null;
  /** パドック（読み込めるまでは null で、レース前はゲートの前の画のまま） */
  private paddock: Paddock | null = null;
  /** レース前（出走を押すまで）は、馬をパドックで周回させる */
  private inPaddock = true;
  /** パドック中継で 1 頭ずつ映していく順番 */
  private paddockFollowIndex = 0;
  /** パドック中継で映している馬 */
  private paddockFocus: HorseModel | null = null;
  private paddockListener: ((focus: PaddockFocus | null) => void) | null = null;
  private paddockEntries: { entries: PaddockEntry[]; labels: PaddockBoardLabels } | null = null;
  /** 騎乗合図の後、騎手が馬に乗る時刻 */
  private mountAt = Infinity;
  /** 騎乗合図から出走までの間（パドック中継のカットを切り替えない） */
  private mounting = false;
  /** パドックの寄りと入場のカットのカメラマン（フレーミング・ズーム・ピントを手で合わせる） */
  private readonly paddockOperator = new CameraOperator();
  /** カットで入ったら、カメラマンは最初から合わせた所から始める */
  private paddockOperatorSnap = true;
  /** カメラマンが追っている馬の 1 フレーム前の位置と、歩く速さ */
  private readonly paddockSubjectPrev = new THREE.Vector3();
  private readonly paddockSubjectVelocity = new THREE.Vector3();
  /** 振っている最中か（0: 狙いに収まっている / 1: 大きく外れている）。手ぶれ・ぶれの強さに使う */
  private paddockPanAmount = 0;
  /** パドック中継の今のカットの長さ（秒）。毎回少しずつ変える */
  private paddockCutLength = 6;
  private lastPaddockFocus = "";
  private readonly paddockTmp = new THREE.Vector3();
  /** ニュースの VTR（ゴール前のリプレイ）。savedT はリプレイ前のレース内部時刻（終わったら戻す） */
  private replay: { savedT: number; from: number } | null = null;
  private readonly videoLook = new THREE.Vector3();
  private readonly videoDesiredLook = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly frustumMatrix = new THREE.Matrix4();
  private frameCount = 0;

  static async load() {
    await initRacePhysics();
    return RaceScene;
  }

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    const smallScreen = Math.min(window.innerWidth, window.innerHeight) < 600;
    // ポストプロセスがあるので解像度は控えめにして、その分 MSAA で輪郭をきれいにする
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, smallScreen ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = "race-stage-canvas";
    container.appendChild(this.renderer.domElement);

    const sunDir = SUN_DIRECTION;
    this.scene.environment = this.daylight;
    this.scene.environmentIntensity = 0.38;
    this.scene.add(this.hemisphere);
    // 太陽が低いぶん地面への入射が浅くなるので少し強め、色は夕方寄り
    this.sun = new SunLight("#ffe6c4", 3);
    this.sun.position.copy(sunDir);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    // 対岸の住宅まで含める。手前の馬には独立したカスケードの解像度を使う。
    this.sun.shadow.camera.far = 1000;
    // 写真判定では馬だけが写るが、スタンドの屋根も馬に影を落とす。
    this.sun.shadow.camera.layers.enable(FINISH_RUNNER_LAYER);
    // 遠景を含むと影の1画素が広くなるため、脚の輪郭が潰れない幅に絞る。
    this.sun.shadow.radius = 0.35;
    this.sun.shadow.bias = -0.000025;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun);

    // 地面・スタンド・木・馬などのシェーダーが共有する 3D ノイズテクスチャ。マテリアルを作る前に用意する
    acquireNoise3D();
    // 芝の葉は本数が多いので、小さい画面（≒スマホ）では減らす
    this.environment = createEnvironment(sunDir, {
      // 葉を生やす範囲を広げた分だけ増やし、近くの密度は保つ
      grassBlades: smallScreen ? 80000 : 210000,
      detailedTrees: !smallScreen,
    });
    this.scene.add(this.environment.group, this.courseEquipment);
    void loadPhotographicDaylight().then(probe => {
      if (this.disposed) {
        probe.dispose();
        return;
      }
      this.scene.environment = probe;
      this.environment.setSkyMap(probe);
      this.daylight.dispose();
      this.daylight = probe;
    }).catch(error => console.warn("Could not load the outdoor light probe", error));
    this.wind = new CourseWind(this.environment.uniforms);
    this.tickets = new TicketShower(this.environment.ticketThrowers);
    this.courseEquipment.add(this.tickets.mesh);
    this.courseEquipment.add(this.courseMarks);
    this.courseEquipment.add(this.dust.points);

    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      // 深度フォグとレンズフレアの遮蔽判定で使う（MSAA の深度も解決される）
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const programFeed = new Pass();
    programFeed.needsSwap = false;
    programFeed.render = (renderer, _write, read) => {
      if (this.shot !== "finish" || !this.environment.vision.showsVideo || this.time - this.lastProgramFeedTime < 1 / 25) return;
      this.environment.vision.copyBroadcast(renderer, read);
      this.lastProgramFeedTime = this.time;
    };
    this.composer.addPass(programFeed);
    // 霧はブルームより前にかけて、霞んだ遠景が光りすぎないようにする
    this.fog = new DepthFogPass(this.camera, {
      color: CLEAR_SKY.horizon,
      sunColor: "#ffd9a6",
      sunDirection: sunDir,
      density: 0.00043,
      heightFalloff: 0.03,
      start: 50,
      skyHaze: 0.10,
    });
    this.composer.addPass(this.fog);
    const fog = this.fog;
    // ぶれとぼけは霧をかけた後、ブルームの前（ぼけた明るい所がブルームで自然ににじむように）
    this.blur = new CinematicBlurPass(this.camera, () => fog.sceneDepth, smallScreen ? 10 : 16);
    this.composer.addPass(this.blur);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.12, 0.38, 1.02);
    this.composer.addPass(this.bloom);
    // フレアはレンズで起きる現象なので、霧やブルームの後から足す
    this.flare = new LensFlarePass(this.camera, {
      sunDirection: sunDir,
      tint: "#ffe2b8",
      intensity: 0.27,
      depth: () => fog.sceneDepth,
    });
    this.composer.addPass(this.flare);
    // 色調とレンズの周辺減光。馬名ラベルは後から描く
    this.cinema = new CinemaGradePass();
    this.composer.addPass(this.cinema);
    // 馬名のラベル（レイヤー 1）は霧・ぶれ・ぼけ・ブルームの後から重ねて、くっきり読めるようにする
    this.composer.addPass(new LayerOverlayPass(this.scene, this.camera, LABEL_LAYER));
    this.composer.addPass(new OutputPass());

    loadGateModel()
      .then((model) => {
        if (this.disposed) return;
        this.gateModel = model;
        this.rebuildGate(true);
      })
      .catch((error) => console.warn("Failed to load starting gate model", error));
    loadCoursePropModels()
      .then((models) => {
        if (this.disposed) return;
        this.courseProps = new CourseProps(models, SUN_DIRECTION);
        this.courseProps.setClothFlags(this.clothFlags);
        this.buildCourseMarks();
      })
      .catch((error) => console.warn("Failed to load course props", error));
    const extrasReady = loadCourseExtraModels()
      .then((models) => {
        if (this.disposed) return null;
        this.courseExtras = new CourseExtras(models, this.environment.uniforms, SUN_DIRECTION);
        this.courseExtras.setClothFlags(this.clothFlags);
        this.courseExtras.layout(this.startX, this.path);
        this.courseEquipment.add(this.courseExtras.group);
        return this.courseExtras;
      })
      .catch((error) => {
        console.warn("Failed to load course extras", error);
        return null;
      });
    // パドックの植え込みはコースの生垣と同じ葉の質感を使うので、備品を読み込んでから組み立てる
    Promise.all([loadPaddockModels(), extrasReady])
      .then(([models, extras]) => {
        if (this.disposed) return;
        this.paddock = new Paddock(models, this.environment.uniforms, extras?.foliage ?? null, this.windAt);
        this.scene.add(this.paddock.group);
        if (this.paddockEntries) this.paddock.setEntries(this.paddockEntries.entries, this.paddockEntries.labels);
        // A fast start may already have taken the mounted field to the gate.
        // Register inactive walkers without moving or dismounting those horses.
        this.paddock.setActive(this.inPaddock);
        this.paddock.sync(this.horses, { animateEntry: false, replaced: new Map(), onLeft: (horse) => this.removeHorse(horse) });
        if (this.inPaddock) this.enterPaddock(false);
        else this.showPaddockEnvironment(false);
      })
      .catch((error) => console.warn("Failed to load paddock", error));
    loadPigeonModel()
      .then((model) => {
        if (this.disposed) return;
        this.pigeons = new Pigeons(model);
        this.pigeons.reset(this.startX, this.path);
        this.courseEquipment.add(this.pigeons.group);
      })
      .catch((error) => console.warn("Failed to load pigeons", error));
    SoftBodyWorld.create(9.81)
      .then((world) => {
        if (this.disposed) {
          world.dispose();
          return;
        }
        this.softWorld = world;
        this.clothFlags = new ClothFlags(world, this.wind);
        this.courseEquipment.add(this.clothFlags.group);
        this.courseProps?.setClothFlags(this.clothFlags);
        this.courseExtras?.setClothFlags(this.clothFlags);
        // 旗を物理の布で組み直す
        this.buildCourseMarks();
      })
      .catch((error) => console.warn("Failed to load physics engine", error));

    this.camera.position.copy(this.cameraBase);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.lastFrameAt = performance.now();
    this.loop();
  }

  // ----- 公開 API -----

  /** 出走馬とコース（距離）をセットする。ゲートに収まった状態に戻る */
  /**
   * 出走馬とコース（距離）をセットする。レース前の状態（パドック）に戻る。
   * 馬は名前で見分けて使い回し、新しい参加者の馬はパドックの入口から入ってきて、いなくなった参加者の馬は出ていく。
   * 馬番や色が変わった馬（前の参加者が抜けて番号が繰り上がった馬など）は作り直すが、パドックの位置は引き継ぐ
   */
  setField(specs: HorseSpec[], distanceMeters: number) {
    const wasInPaddock = this.inPaddock && this.paddock?.isActive === true;
    this.stopRace();
    this.distanceMeters = distanceMeters;
    this.path = racePathFor(this.surface, distanceMeters);
    this.broadcastPlan = null;
    this.startX = FINISH_X - distanceMeters * WORLD_PER_METER;
    const pool = new Map<string, HorseModel[]>();
    for (const horse of this.horses) pool.set(horse.spec.name, [...(pool.get(horse.spec.name) ?? []), horse]);
    const replaced = new Map<HorseModel, HorseModel>();
    const next = specs.map((spec) => {
      const old = pool.get(spec.name)?.shift();
      const isSame = old && old.spec.number === spec.number && old.spec.color === spec.color && old.spec.seed === spec.seed && old.spec.login === spec.login;
      if (old && isSame) return old;
      const horse = new HorseModel(spec, THREE, this.windAt);
      this.scene.add(horse.root);
      if (old) replaced.set(horse, old);
      return horse;
    });
    const removed = [...pool.values()].flat();
    // 入場の演出は、もともといた馬に新しい参加者の馬が加わるときだけ。
    // 最初に開いたときや、全員が入れ替わったときは、入場させずに最初から周回させる（全員がそろって入ってこない）
    const isAddingToField = next.some((horse) => this.horses.includes(horse)) || replaced.size > 0;
    this.horses = next;
    this.updateHorseLabels();
    this.setLanes(specs.length);
    this.placeAtGate();
    if (this.paddock) {
      // パドックで周回中に増えた馬だけ、入口から入ってくる
      this.paddock.sync(next, {
        animateEntry: wasInPaddock && isAddingToField,
        replaced,
        onLeft: (horse) => this.removeHorse(horse),
      });
    }
    for (const old of replaced.values()) this.removeHorse(old);
    // パドックが無いとき・レースの後は、いなくなった馬はすぐ片付ける（パドックでは出ていき終えてから）
    if (!this.paddock || !wasInPaddock) removed.forEach((horse) => this.removeHorse(horse));
    this.buildCourse();
    this.enterPaddock(!wasInPaddock);
  }

  /** パドックに戻る（レース前の状態）。出走を押すまで、馬は騎手を乗せずに周回する */
  showPaddock() {
    this.stopRace();
    this.placeAtGate();
    this.gate?.close();
    this.enterPaddock(true);
  }

  /** レース前（パドック）の状態か。パドックを読み込めていなければ false（ゲートの前で待つ） */
  isInPaddock() {
    return this.inPaddock && this.paddock?.isActive === true;
  }

  /** 騎乗合図（止まーれー）。馬が止まり、少しして騎手が乗る */
  callToMount() {
    this.paddock?.stopAll();
    this.mountAt = this.time + 0.9;
    this.mounting = true;
    this.notifyPaddockFocus(null);
    this.setShot("paddockWide");
  }

  /** パドックの掲示板に出す出走馬の情報 */
  setPaddockEntries(entries: PaddockEntry[], labels: PaddockBoardLabels) {
    this.paddockEntries = { entries, labels };
    this.paddock?.setEntries(entries, labels);
  }

  /** パドック中継で映している馬が変わったら呼ぶ（テロップ用） */
  setPaddockListener(listener: ((focus: PaddockFocus | null) => void) | null) {
    this.paddockListener = listener;
  }

  /** 芝・ダートと馬場状態。見た目（路面・土煙・霞）だけを変える */
  setCourse(surface: TrackSurface, going: TrackGoing) {
    const reroute = this.surface !== surface;
    this.surface = surface;
    this.going = going;
    if (reroute) {
      this.path = racePathFor(surface, this.distanceMeters);
      this.broadcastPlan = null;
      this.setLanes(this.horses.length);
      if (!this.paddock?.isActive) this.placeAtGate();
      this.buildCourse();
    }
    const wetness = GOING_WETNESS[going];
    this.environment.setCourse(surface, wetness);
    this.dust.setStyle(surface, wetness);
    // 天気は馬場状態に合わせる。渋るほど雲が厚く、日差しが弱く、空からの光が増え、湿った空気で霞む
    const lerp = THREE.MathUtils.lerp;
    const overcast = overcastAmount(wetness);
    this.sun.intensity = lerp(3, 0.85, overcast);
    this.hemisphere.intensity = lerp(0.82, 1.22, overcast);
    this.scene.environmentIntensity = lerp(0.38, 0.23, overcast);
    this.fog.setDensityScale(1 + wetness * 0.6);
    this.fog.setColors(
      new THREE.Color(CLEAR_SKY.horizon).lerp(new THREE.Color(OVERCAST_SKY.horizon), overcast),
      new THREE.Color("#ffd9a6").lerp(new THREE.Color("#c4c7cb"), overcast)
    );
    this.flare.setIntensityScale(lerp(1, 0.08, overcast));
  }

  /** 会場の風（向きと強さ）。旗のなびき方・尻尾の流れ・芝と木の揺れが変わる */
  setWind(wind: RaceWind) {
    this.wind.set(wind);
  }

  /** ターフビジョンに出すレースの情報（着順や時計はシーンがレースの進み具合から決める） */
  setVision(info: VisionInfo) {
    this.visionInfo = info;
    this.environment.vision.setInfo(info);
  }

  /** カウントダウン用のカメラへ。全馬の枠入りが終わったので、ゲートの前面の枠入り確認ランプを点ける */
  showGate() {
    this.setShot("gate");
    this.gate?.setLamp(true);
  }

  /** Build the running lines and allocate the finish camera while the horses are in the stalls. */
  prepareRace(draw: RaceSimulation) {
    this.sizeFinishStillTarget();
    this.winnerSeconds = winningTimeSeconds(this.distanceMeters, this.surface, this.going, Math.random() * 2 - 1);
    this.secondsPerUnit = this.winnerSeconds / Math.max(0.1, winnerTime(draw));
    this.raceRate = 1 / this.secondsPerUnit;
    const plan = new RaceField(draw, this.horses.map(h => runningStyleFor(h.spec.name)),
      this.distanceMeters, this.winnerSeconds, this.lanes, this.halfWidth);
    const { race, field } = resolveRaceContacts(plan, draw, this.distanceMeters, this.secondsPerUnit, this.lanes, this.halfWidth);
    this.racingLine = field;
    this.celebration = planCelebration(race, field, this.secondsPerUnit, this.halfWidth);
    this.winnerSeconds = winnerTime(race) * this.secondsPerUnit;
    // 決勝写真: 勝ち馬はレース内部時刻 winnerTime でゴールするので、その少し前から撮る
    const unitsPerTime = (FINISH_X - this.startX) / Math.max(0.1, winnerTime(race));
    const timePerPixel = HORSE_LENGTH_UNITS / unitsPerTime / PHOTO_PIXELS_PER_LENGTH;
    const finish = this.path.pointAt(FINISH_X);
    this.warmFinishBroadcast();
    // Allow a small tolerance for sub-frame interpolation of the two measured crossing times.
    const second = race.order[1];
    const limitSeconds = (PHOTO_MARGIN_LENGTHS + 0.08) * HORSE_LENGTH_UNITS / unitsPerTime * this.secondsPerUnit;
    const needsSensor = second !== undefined &&
      this.racingLine.distanceAt(second, this.winnerSeconds + limitSeconds) >= this.distanceMeters;
    if (needsSensor) {
      for (const horse of this.horses) horse.root.traverse(object => {
        if (object instanceof THREE.Mesh) object.layers.enable(FINISH_RUNNER_LAYER);
      });
      this.scene.traverse(object => { if (object instanceof THREE.Light) object.layers.enable(FINISH_RUNNER_LAYER); });
    }
    const hidden = [this.courseMarks, this.courseExtras?.group].filter(object => object !== undefined);
    const gateRunner = this.horses[race.winner];
    this.photoFinish.start(this.renderer, this.scene, needsSensor && gateRunner ? {
      gateRunner: gateRunner.root.position,
      finishX: finish.x,
      finishZ: finish.z,
      groundY: finish.y,
      // 平行投影なので、カメラと走路の距離は写り方に関係しない。スタンドの中に入らないよう、外ラチのすぐ外に置く
      railOffset: this.halfWidth + 1.7,
      timePerPixel,
      startTime: winnerTime(race) - PHOTO_WINNER_PIXEL * timePerPixel,
      speed: unitsPerTime,
      exposure: this.raceRate / 30,
    } : null, hidden);
    return race;
  }

  /** Compile and upload the final straight's scenery and its depth materials during the gate setup. */
  private warmFinishBroadcast() {
    const camera = this.camera.clone();
    const plan = this.getBroadcastPlan();
    const prev = this.renderer.getRenderTarget();
    for (const station of [plan.cuts[plan.cuts.length - 1], plan.winner]) {
      const at = this.path.pointAt(FINISH_X + (station === plan.winner ? 25 : -18));
      camera.position.copy(station.position);
      camera.fov = 32;
      camera.updateProjectionMatrix();
      camera.lookAt(at.x, at.y + 1.5, at.z);
      this.renderer.setRenderTarget(this.finishWarmTarget);
      this.renderer.render(this.scene, camera);
    }
    this.environment.vision.copyBroadcast(this.renderer, this.finishWarmTarget);
    this.renderer.setRenderTarget(prev);
  }

  startRace(race: RaceSimulation, callbacks: RaceCallbacks, upset: boolean) {
    if (!this.racingLine) race = this.prepareRace(race);
    this.upset = upset;
    this.race = race;
    this.raceT = 0;
    this.raceWindStart = this.time;
    this.running = true;
    this.winnerCrossed = false;
    this.postFinishTime = 0;
    this.completed = false;
    this.resetFinishStill();
    this.callbacks = callbacks;
    this.fieldTurn = new FieldTurn();
    this.broadcastLeaderMeters = 0;
    this.resetFinishState();
    this.lastLiveFrameAt = performance.now();
    this.gate?.open();
    this.setShot("start");
  }

  /** 出走の前に、全馬をゲートに収める（パドックから騎手を乗せて移る） */
  resetToGate() {
    this.stopRace();
    this.inPaddock = false;
    this.paddock?.setActive(false);
    this.showPaddockEnvironment(false);
    this.dust.reset();
    this.mountAt = Infinity;
    this.mounting = false;
    for (const horse of this.horses) horse.setJockeyVisible(true);
    this.notifyPaddockFocus(null);
    this.placeAtGate();
    this.gate?.close();
    this.setShot("idle", true, true);
  }

  /** ゴールの瞬間のフレーム。レース前なら現在のフレームを返す */
  getFinishPhoto(): HTMLCanvasElement {
    if (this.finishPhoto) return this.finishPhoto;
    if (this.finishStillState !== "empty") {
      const { width, height } = this.finishStillTarget;
      const pixels = new Uint8Array(width * height * 4);
      this.renderer.readRenderTargetPixels(this.finishStillTarget, 0, 0, width, height, pixels);
      return this.storeFinishStill(pixels, width, height);
    }
    this.composer.render();
    return this.snapshot();
  }

  setHorseLabelsVisible(visible: boolean) {
    this.showNames = visible;
    this.updateHorseLabels();
  }

  private updateHorseLabels() {
    // パドックには独自のテロップがある。勝ち馬アップでは勝者だけに馬名を添える。
    const labels = this.showNames && this.shot !== "board" && !this.isPaddockShot(this.shot);
    this.horses.forEach((horse, i) => {
      horse.label.visible = labels && (this.shot !== "winner" || i === this.race?.winner);
    });
  }

  /** 描画直後のキャンバスを毎フレーム受け取る（録画用） */
  setFrameListener(listener: ((canvas: HTMLCanvasElement) => void) | null) {
    this.frameListener = listener;
  }

  setResultPanel(panel: HTMLElement | null) {
    this.resultPanel = panel;
  }

  /**
   * レースの位置（スタートで startX、ゴールで FINISH_X）から、馬の中心（root）の x を求める。
   * JRA の着順は鼻先（鼻端）が決勝線に達した順なので、レースの位置を鼻先の位置として描く。
   * ゲートでは今までどおり中心が startX（鼻先は前扉の所）、ゴールの瞬間は鼻先がちょうど決勝線に来るよう、
   * 鼻先の動く範囲を startX + 鼻先の長さ 〜 FINISH_X に合わせる（コースが 1600m で 1% 足らず縮むだけ）。
   * Why not: 判定の線を鼻先の分だけ手前にずらすと、最後の数 m で差した馬の勝ち負けがレースの計算（中心で判定）と食い違う
   */
  private rootXAt(raceX: number, horse: number) {
    const distance = raceX - this.startX;
    const travelled = this.racingLine?.runningDistance(horse, distance) ?? distance;
    return this.startX + travelled * (1 - HORSE_NOSE_REACH / (FINISH_X - this.startX));
  }

  /** 馬をシーンから外して片付ける */
  private removeHorse(horse: HorseModel) {
    this.scene.remove(horse.root);
    horse.dispose();
  }

  /**
   * レース前の状態（パドック）にする
   * @param reset 馬をパドックの列に並べ直す（ゲートやゴールの先から戻すとき）
   */
  private enterPaddock(reset: boolean) {
    this.inPaddock = true;
    this.mountAt = Infinity;
    this.mounting = false;
    if (!this.paddock) {
      this.setShot("idle", true, true);
      return;
    }
    for (const horse of this.horses) horse.setJockeyVisible(false);
    if (reset || !this.paddock.isActive) this.paddock.setActive(true);
    this.showPaddockEnvironment(true);
    if (!this.isPaddockShot(this.shot)) this.setShot("paddockWide", true, true);
  }

  private showPaddockEnvironment(active: boolean) {
    this.courseEquipment.visible = !active;
    // 南を向くパドックのカメラでは逆光のにじみが掲示板まで広がる。
    this.bloom.strength = active ? 0.025 : 0.12;
    this.environment.setPaddockView(active, this.paddock !== null);
  }

  private isPaddockShot(shot: Shot) {
    return shot === "paddockWide" || shot === "paddockFollow" || shot === "paddockEntry";
  }

  private notifyPaddockFocus(focus: PaddockFocus | null) {
    const key = focus ? `${focus.number}:${focus.entering}` : "";
    if (key === this.lastPaddockFocus) return;
    this.lastPaddockFocus = key;
    this.paddockListener?.(focus);
  }

  /**
   * パドック中継のカット割り。全景 → 馬番の順に 1 頭ずつ寄る → 全景…。
   * 新しい馬が入口から入ってきたら、その馬を迎えるカットに切り替え、列に加わったらそのまま寄りで映す
   */
  private updatePaddockCuts() {
    const paddock = this.paddock;
    if (!paddock || !this.isInPaddock() || this.mounting || !this.isPaddockShot(this.shot)) return;
    const entering = paddock.enteringHorse;
    if (entering) {
      if (this.shot !== "paddockEntry" || this.paddockFocus !== entering) {
        this.paddockFocus = entering;
        this.setShot("paddockEntry", true, true);
        this.notifyPaddockFocus({ number: entering.spec.number, entering: true });
      }
      return;
    }
    const focus = this.paddockFocus;
    const isFocusGone = this.shot !== "paddockWide" && (!focus || !this.horses.includes(focus));
    if (this.shot === "paddockEntry" && focus && !isFocusGone) {
      this.setShot("paddockFollow");
      this.notifyPaddockFocus({ number: focus.spec.number, entering: false });
      return;
    }
    if (!isFocusGone && this.shotTime < this.paddockCutLength) return;
    const sorted = [...this.horses].sort((a, b) => a.spec.number - b.spec.number);
    if (sorted.length === 0) return;
    if (this.shot === "paddockWide") {
      this.paddockFollowIndex = 0;
    } else {
      this.paddockFollowIndex += 1;
      if (this.paddockFollowIndex >= sorted.length || isFocusGone) {
        this.paddockFocus = null;
        this.setShot("paddockWide", true, true);
        this.notifyPaddockFocus(null);
        return;
      }
    }
    // 寄りから次の馬へは、同じカメラのまま手で振って移す（パドックの中継カメラは台数が少ない）。全景からはカットで寄る
    const isPanning = this.shot === "paddockFollow";
    this.paddockFocus = sorted[this.paddockFollowIndex];
    this.setShot("paddockFollow", !isPanning, true);
    if (isPanning) this.paddockOperator.retarget();
    this.notifyPaddockFocus({ number: this.paddockFocus.spec.number, entering: false });
  }

  /** 確定した結果（ニュースの原稿と結果の表に使う）。確定前は null */
  getRaceSummary(): RaceSummary | null {
    const race = this.race;
    const [first, second] = this.finishOrder;
    if (!race || !this.completed || first === undefined) return null;
    const unitsPerTime = (FINISH_X - this.startX) / Math.max(0.1, winnerTime(race));
    const lengthsBetween = (ahead: number, behind: number) =>
      ((this.crossTimes[behind] - this.crossTimes[ahead]) * unitsPerTime) / HORSE_LENGTH_UNITS;
    const labels = this.visionInfo?.labels;
    const marginLengths = second === undefined ? 0 : lengthsBetween(first, second);
    return {
      order: [...this.finishOrder],
      marginLengths,
      margins: this.finishOrder
        .slice(1)
        .map((horse, k) => (labels ? marginLabel(lengthsBetween(this.finishOrder[k], horse), labels) : "")),
      photo: this.photoShownAt < Infinity || marginLengths < PHOTO_MARGIN_LENGTHS,
      finalTime: formatRaceTime(this.winnerSeconds),
    };
  }

  /** ニュースのスタジオを先に読み込んでおく（レースが始まったら呼ぶ。2 回目以降は同じものを返す） */
  prepareNews(): Promise<NewsStudio | null> {
    if (!this.studioLoading) {
      this.studioLoading = import("./newsStudio")
        .then(async ({ NewsStudio, loadNewsModels }) => {
          const models = await loadNewsModels();
          if (this.disposed) return null;
          const studio = new NewsStudio(this.renderer, models);
          studio.setSize(Math.max(1, this.container.clientWidth), Math.max(1, this.container.clientHeight));
          this.studio = studio;
          return studio;
        })
        .catch((error) => {
          console.warn("Failed to load news studio", error);
          // 次のレースでもう一度読み込めるようにする
          this.studioLoading = null;
          return null;
        });
    }
    return this.studioLoading;
  }

  /**
   * レース後のニュースを始める。スタジオに切り替え、segments の順にカットを進め、VTR のカットではゴール前をリプレイする
   */
  startNews(segments: NewsSegment[], info: NewsWallInfo, callbacks: NewsCallbacks) {
    this.stopNews();
    const news = { segments, index: -1, time: 0, startedAt: null, callbacks };
    this.news = news;
    void this.prepareNews().then((studio) => {
      // 読み込んでいる間に止められた / 別のニュースが始まった
      if (this.news !== news) return;
      if (!studio || segments.length === 0) {
        this.stopNews();
        callbacks.onEnd?.();
        return;
      }
      studio.setInfo(info);
      this.enterNewsSegment(0);
    });
  }

  /** ニュースを途中でやめて競馬場に戻る（onEnd は呼ばない） */
  stopNews() {
    if (!this.news) return;
    this.news = null;
    this.stopReplay();
    if (this.race) this.setShot(this.completed ? "pullUp" : "winner", true, true);
  }

  /** preserveDrawingBuffer なしでも読めるよう、描画直後に 2D キャンバスへ写す */
  private snapshot(): HTMLCanvasElement {
    const source = this.renderer.domElement;
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext("2d")?.drawImage(source, 0, 0);
    return canvas;
  }

  private sizeFinishStillTarget() {
    const { width, height } = this.renderer.domElement;
    this.finishStillTarget.setSize(width, height);
    this.renderer.initRenderTarget(this.finishStillTarget);
  }

  private resetFinishStill() {
    this.finishStillGeneration++;
    this.finishPhoto = null;
    this.finishPhotoPending = false;
    this.finishStillState = "empty";
  }

  /** OutputPass has already encoded the screen's sRGB bytes. Keep them on the GPU during the live finish. */
  private captureFinishStill() {
    this.renderer.copyFramebufferToTexture(this.finishStillTarget.texture);
    this.finishStillState = "captured";
  }

  private developFinishStill() {
    this.finishStillState = "reading";
    const generation = this.finishStillGeneration;
    const { width, height } = this.finishStillTarget;
    const pixels = new Uint8Array(width * height * 4);
    void this.renderer.readRenderTargetPixelsAsync(this.finishStillTarget, 0, 0, width, height, pixels).then(() => {
      if (!this.disposed && generation === this.finishStillGeneration && !this.finishPhoto) {
        this.storeFinishStill(pixels, width, height);
      }
    }).catch(() => {
      // The result screen can still read the original GPU frame on demand.
      if (!this.disposed && generation === this.finishStillGeneration && !this.finishPhoto) this.finishStillState = "readError";
    });
  }

  private storeFinishStill(pixels: Uint8Array, width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(width, height);
    const stride = width * 4;
    for (let y = 0; y < height; y++) {
      const from = (height - 1 - y) * stride;
      image.data.set(pixels.subarray(from, from + stride), y * stride);
    }
    ctx.putImageData(image, 0, 0);
    this.finishStillState = "ready";
    this.finishPhoto = canvas;
    return canvas;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    for (const horse of this.horses) horse.dispose();
    this.gate?.dispose();
    releaseGateDetail();
    this.courseDisposables.forEach((d) => d.dispose());
    this.environment.dispose();
    this.sun.dispose();
    this.daylight.dispose();
    this.dust.dispose();
    this.tickets.dispose();
    this.fog.dispose();
    this.blur.dispose();
    this.flare.dispose();
    this.cinema.dispose();
    this.courseProps?.dispose();
    this.courseExtras?.dispose();
    this.pigeons?.dispose();
    // 物理のボディを消してから物理エンジンを片付ける
    this.clothFlags?.dispose();
    this.softWorld?.dispose();
    this.photoFinish.dispose();
    this.finishWarmTarget.dispose();
    this.finishStillTarget.dispose();
    this.studio?.dispose();
    this.paddock?.dispose();
    this.composer.dispose();
    releaseNoise3D();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ----- 内部 -----

  private setLanes(count: number) {
    this.laneWidth = Math.min(1.7, (this.halfWidth * 2 - 3) / Math.max(1, count));
    this.lanes = Array.from({ length: count }, (_, i) => ((count - 1) / 2 - i) * this.laneWidth + 0.5);
  }

  private placeAtGate() {
    this.trackX = this.horses.map(() => this.startX);
    this.trackZ = this.horses.map((_, i) => this.lanes[i]);
    this.horses.forEach((horse, i) => {
      horse.root.position.y = 0;
      placeOnTrack(horse.root, this.startX, this.lanes[i], 0, this.path);
    });
    this.prevWorldX = this.horses.map(() => this.startX);
    this.speeds = this.horses.map(() => 0);
    // ゲートに戻るたびに、鳩の群れを走路に降ろし直す
    this.pigeons?.reset(this.startX, this.path);
    if (this.gate) this.gate.group.visible = true;
  }

  private resetFinishState() {
    this.finishOrder = [];
    this.crossTimes = this.horses.map(() => Number.NaN);
    this.lastCrossAt = 0;
    this.resultBoardAt = Infinity;
    this.boardShotUntil = Infinity;
    this.photoShownAt = Infinity;
    this.photoUntil = 0;
    this.environment.vision.reset();
  }

  private stopRace() {
    this.news = null;
    this.replay = null;
    this.resetFinishState();
    this.running = false;
    this.upset = false;
    this.race = null;
    this.racingLine = null;
    this.celebration = null;
    this.winnerCrossed = false;
    this.completed = false;
    this.resetFinishStill();
    this.excitement = 0;
    this.callbacks = {};
  }

  private buildCourse() {
    this.environment.setRailCourse(this.surface, this.distanceMeters);
    this.rebuildGate();
    this.buildCourseMarks();
  }

  /** ゴール線と標識・備品。距離が変わるとハロン棒の本数と発走委員の台の位置が変わる */
  private buildCourseMarks() {
    const distanceMeters = this.distanceMeters;
    this.courseProps?.releaseInstances();
    this.courseDisposables.forEach((d) => d.dispose());
    this.courseDisposables = [];
    this.courseEquipment.remove(this.courseMarks);
    this.courseMarks = new THREE.Group();
    this.courseEquipment.add(this.courseMarks);
    const track = <T extends { dispose: () => void }>(item: T): T => {
      this.courseDisposables.push(item);
      return item;
    };
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, cast = true) => {
      track(geo);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      this.courseMarks.add(m);
      return m;
    };

    const white = track(new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.5 }));
    const finish = this.path.pointAt(FINISH_X);
    const line = add(new THREE.PlaneGeometry(0.5, this.halfWidth * 2), white, false);
    line.rotation.x = -Math.PI / 2;
    line.position.set(finish.x, finish.y + 0.035, finish.z);
    line.receiveShadow = true;
    // ゲート車・係員・救急車は発走地点に合わせて置き直す
    this.courseExtras?.layout(this.startX, this.path);
    if (this.courseProps) {
      this.placeCourseProps(this.courseProps, distanceMeters);
      return;
    }

    // glb を読み込むまでの簡易な標識。柱と標識の板は屋外で風雨にさらされた塗装（うっすら錆）
    const paintedWhite = track(
      createRustyMetalMaterial({ paint: "#ffffff", rust: 0.12, scale: 2, roughness: 0.45, metalness: 0.1 })
    );
    const red = track(createRustyMetalMaterial({ paint: "#d32f2f", rust: 0.12, scale: 2, roughness: 0.4, metalness: 0.1 }));
    // ゴール板は内ラチ側だけ（スタンド側のカメラから馬越しに見える）
    const pole = add(new THREE.CylinderGeometry(0.1, 0.1, 5, 10), paintedWhite);
    pole.position.set(finish.x, finish.y + 2.5, finish.z + this.halfWidth + 1.2);
    const disc = add(new THREE.CylinderGeometry(0.9, 0.9, 0.08, 32), red);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(finish.x, finish.y + 4.6, finish.z + this.halfWidth + 1.2);
    // ハロン棒（残り距離）。共有ジオメトリ・マテリアルで本数が増えても軽く
    const poleGeo = track(new THREE.CylinderGeometry(0.08, 0.08, 3, 8));
    const signGeo = track(new THREE.PlaneGeometry(2.2, 0.6));
    const step = 200;
    // ハロン棒は 1 周分だけ（周回コースなので、それより長い残り距離の棒は同じ場所になる）
    for (let remain = step; remain < Math.min(distanceMeters, this.path.circumference); remain += step) {
      const x = FINISH_X - remain * WORLD_PER_METER;
      const pole = add(poleGeo, remain % 400 === 0 ? red : paintedWhite);
      pole.position.y = 1.5;
      placeTrackside(pole, this.path, x, this.halfWidth + 1.1, 0, 1.1);
      const signTex = track(createSignTexture(String(remain), "#ffffff", "#c62828"));
      const sign = add(
        signGeo,
        track(new THREE.MeshStandardMaterial({ map: signTex, side: THREE.DoubleSide })),
        false
      );
      sign.position.y = 3.2;
      placeTrackside(sign, this.path, x, this.halfWidth + 1.1, 0, 1.1);
    }
  }

  /**
   * Blender で作った標識・備品を置く。glb は +Z が走路側なので、内馬場側（走路の +Z 側）に置くものは半回転させる
   */
  private placeCourseProps(props: CourseProps, distanceMeters: number) {
    // 置き場所はコース上の位置（x = s、z = 横位置）。周回コースの形に沿って、位置と向きを決める
    const place = (object: THREE.Object3D, x: number, z: number, infield: boolean, radius = 1.1, path: CoursePath = this.path) => {
      object.position.y = 0;
      placeTrackside(object, path, x, z, infield ? Math.PI : 0, radius);
      this.courseMarks.add(object);
    };
    // ゴール板は内ラチのすぐ内側、ゴール線の真横（スタンド側のカメラから馬越しに見える）
    place(props.finishPost(), FINISH_X, this.halfWidth + 1.5, true);
    // ハロン棒はゴールから 200m ごと。数字は残り距離を 100m 単位で表す
    for (let remain = 200; remain < Math.min(distanceMeters, this.path.circumference); remain += 200) {
      place(props.furlongPole(remain), FINISH_X - remain * WORLD_PER_METER, this.halfWidth + 1.1, true);
    }
    // 発走委員の台はゲートの少し後ろ、外ラチの外（スタンド側）
    place(props.starterStand(), this.startX - 4, -(this.halfWidth + 2.8), false, 3.2);
    // パトロールタワーと中継カメラ台は内馬場側
    for (const x of PATROL_TOWER_X) {
      place(props.patrolTower(), x, DIRT_HALF_WIDTH + 9, true, 4.5, NAKAYAMA_DIRT);
    }
    for (const x of [FINISH_X - 70, FINISH_X - 160]) {
      place(props.cameraPlatform(), x, DIRT_HALF_WIDTH + 7.5, true, 2.8, NAKAYAMA_DIRT);
    }
  }

  /**
   * 頭数・距離が変わったときと、ゲートのモデルを読み込めたときにゲートを組み直す
   * @param keepState 扉の開き具合を引き継ぐ（出走中に読み込みが終わったとき用）
   */
  private rebuildGate(keepState = false) {
    if (this.lanes.length === 0) return;
    const previous = this.gate;
    this.gate = new StartingGate(this.lanes, this.laneWidth, this.gateModel);
    placeOnTrack(this.gate.group, this.startX, 0, 0, this.path);
    this.courseEquipment.add(this.gate.group);
    if (previous) {
      if (keepState) {
        this.gate.copyStateFrom(previous);
        this.gate.group.visible = previous.group.visible;
      }
      this.courseEquipment.remove(previous.group);
      previous.dispose();
    }
  }

  private resize() {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    if (this.racingLine && !this.winnerCrossed) this.sizeFinishStillTarget();
    this.composer.setSize(width, height);
    this.studio?.setSize(width, height);
    // ブルームは半分の解像度で十分
    this.bloom.resolution.set(width / 2, height / 2);
    this.camera.aspect = width / height;
    this.camera.fov = this.shotFov(this.shot);
    this.camera.updateProjectionMatrix();
  }

  private setShot(shot: Shot, cut = true, force = false) {
    if (this.shot === shot && !force) return;
    if (this.shot === "pullUp" && shot !== "pullUp") this.camera.clearViewOffset();
    this.shot = shot;
    this.shotTime = 0;
    // パドック中継のカットの長さ。寄りは、手で振って次の馬に収まるまで（2 秒ほど）を含める
    if (this.isPaddockShot(shot)) {
      this.paddockCutLength = shot === "paddockWide" ? 5 + Math.random() * 2 : 4.8 + Math.random() * 2.4;
    }
    this.updateHorseLabels();
    if (cut) {
      this.blur.markCut();
      this.paddockOperatorSnap = true;
      this.computeShot(0);
      this.cameraBase.copy(this.desiredPos);
      this.camera.position.copy(this.desiredPos);
      this.lookAt.copy(this.desiredLook);
      // カットでは画角と傾きも一気に切り替え、前のカットの動きの勢いは持ち越さない
      this.cameraVelocity.set(0, 0, 0);
      this.lookVelocity.set(0, 0, 0);
      this.prevDesiredPos.copy(this.desiredPos);
      this.prevDesiredLook.copy(this.desiredLook);
      this.cameraRoll = SHOT_STYLES[shot].roll;
      this.camera.fov = this.shotFov(shot);
      this.camera.updateProjectionMatrix();
    }
  }

  private loop = () => {
    this.rafId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const elapsed = (now - this.lastFrameAt) / 1000;
    this.lastFrameAt = now;
    const dt = Math.min(0.1, elapsed);
    this.time += elapsed;
    this.updateNews();
    this.update(dt);
    // ニュースのスタジオを映している間は、競馬場は動かすだけで描かない（VTR のカットでは競馬場を映す）
    const studio = this.studio;
    const inStudio = studio && this.news && this.news.index >= 0 && !this.replay;
    if (inStudio) {
      studio.update(this.news?.time ?? 0);
      studio.render();
      // 録画はニュースの最後まで続ける（スタジオも同じキャンバスに描いている）
      this.frameListener?.(this.renderer.domElement);
      this.markNewsFrame();
      return;
    }
    // 毛並みの模様を馬の体に貼りつけるため、今フレームの行列を確定させてから馬ごとの逆行列を渡す
    this.scene.updateMatrixWorld();
    for (const horse of this.horses) horse.syncCoatSpace(this.camera, this.container.clientHeight);
    if (this.running && !this.replay) this.photoFinish.capture(this.renderer, this.scene, this.raceT);
    this.composer.render();
    this.renderVisionVideo();
    this.frameListener?.(this.renderer.domElement);
    this.markNewsFrame();
    if (this.finishPhotoPending) {
      this.finishPhotoPending = false;
      this.captureFinishStill();
    } else if (this.finishStillState === "captured" && this.postFinishTime >= FINISH_HOLD_SECONDS) {
      this.developFinishStill();
    }
  };

  /** 馬のレース内部での位置（単位） */
  private horseProgress(i: number, raceTime = this.raceT): number {
    if (!this.race || !this.racingLine) return 0;
    return this.racingLine.distanceAt(i, raceTime * this.secondsPerUnit) / this.distanceMeters * this.race.target;
  }

  private currentOrder(progresses: number[]) {
    return progresses.map((_, i) => i).sort((a, b) => progresses[b] - progresses[a]);
  }

  private placeRunners(progresses: number[], elapsed: number, x: number[], z: number[]) {
    const scale = (FINISH_X - this.startX) / (this.race?.target ?? 1);
    for (let i = 0; i < progresses.length; i++) {
      x[i] = this.rootXAt(this.startX + progresses[i] * scale, i);
      z[i] = this.racingLine?.lateralAt(i, elapsed) ?? this.lanes[i];
    }
    if (this.celebration) rideTogether(this.celebration, elapsed - this.winnerSeconds, x, z);
  }

  /**
   * 馬を動かす。progresses はレース内部の位置（単位）。走路の上の位置・向き・脚の運び・土煙を決める
   * @param dt 馬の動きに使う経過秒数
   * @param realDt 実時間（速さの平滑化に使う）
   */
  private moveHorses(progresses: number[], order: number[], leaderFraction: number, dt: number, realDt: number) {
    const target = this.race?.target ?? 1;
    const courseLength = FINISH_X - this.startX;
    const elapsed = this.raceT * this.secondsPerUnit;
    const after = elapsed - this.winnerSeconds;
    this.placeRunners(progresses, elapsed, this.trackX, this.trackZ);
    this.horses.forEach((horse, i) => {
      const fraction = progresses[i] / target;
      const raw = this.startX + fraction * courseLength;
      const x = this.trackX[i], z = this.trackZ[i];
      const speed = dt > 0 ? (x - this.prevWorldX[i]) / dt : 0;
      this.speeds[i] += (speed - this.speeds[i]) * (1 - Math.exp(-realDt * 12));
      this.prevWorldX[i] = x;
      // コース上の位置を周回コースの形へ写し、走る向きへ向ける
      const p = this.path.pointAt(x, z, this.trackPoint);
      horse.root.position.set(p.x, p.y, p.z);
      // The same tangent is used at 30/60/120 Hz and when seeking into a replay.
      // Differencing this frame against the previous display frame twisted a horse at cuts.
      const lateralSpeed = this.racingLine
        ? (this.racingLine.lateralAt(i, elapsed + 0.05) - this.racingLine.lateralAt(i, elapsed - 0.05)) / 0.1
        : 0;
      const yaw = Math.atan2(lateralSpeed, Math.max(1, speed));
      horse.root.rotation.y = Math.atan2(-p.dirZ, p.dirX) - THREE.MathUtils.clamp(yaw, -0.16, 0.16);

      const rank = order.indexOf(i);
      const effort = leaderFraction > 0.7 ? Math.max(0, 1 - rank / 4) : 0.2;
      // After passing the post the rider eases down to a walk and lets the horse stand.
      const remainingMeters = (1 - fraction) * this.distanceMeters;
      horse.update(Math.min(dt, 0.12), this.speeds[i], raw > FINISH_X ? 0 : effort, raw > FINISH_X ? undefined : elapsed, remainingMeters);
      const kicking = this.speeds[i] > 1.5;
      if (kicking) {
        horse.sampleHoofContacts(p.y, (contact) => {
          this.dust.emit(contact.x, contact.y, contact.z, this.speeds[i], p.dirX, p.dirZ,
            raceSurfaceAt(this.surface, this.path, x), this.windAt(contact));
        });
      }
    });
    if (this.celebration && after > 0) this.poseCelebration(this.celebration, after);
  }

  private poseCelebration(plan: Celebration, t: number) {
    const winner = this.horses[plan.winner].finishRider;
    winner.salute(t);
    const weight = easeBetween(t, plan.meet - 0.68, plan.meet + 0.09)
      * (1 - easeBetween(t, plan.meet + 1.32, plan.meet + 2.02));
    if (weight <= 0) return;
    const partner = this.horses[plan.partner].finishRider;
    const side = plan.side, opposite = side === 1 ? -1 : 1;
    winner.turnToPartner(side, weight);
    partner.turnToPartner(opposite, weight);
    winner.shoulderPosition(side, this.clasp);
    partner.shoulderPosition(opposite, this.otherShoulder);
    this.clasp.lerp(this.otherShoulder, 0.5);
    const p = this.path.pointAt(this.trackX[plan.winner], 0, this.trackPoint);
    this.clasp.x += p.dirX * 0.18;
    this.clasp.z += p.dirZ * 0.18;
    this.clasp.y += 0.035 + 0.046 * Math.sin((t - plan.meet) * 7.4);
    winner.shake(side, this.clasp, weight);
    partner.shake(opposite, this.clasp, weight);
  }

  /** レース内部時刻 t の位置へ馬を飛ばす（リプレイの始まりと終わり）。速さも t の時点の速さにそろえる */
  private jumpHorsesTo(race: RaceSimulation, t: number) {
    const target = race.target;
    const step = 1 / 60;
    const before = t - step * this.raceRate;
    this.raceT = t;
    const progresses = this.horses.map((_, i) => this.horseProgress(i));
    const preceding = this.horses.map((_, i) => this.horseProgress(i, before));
    this.placeRunners(preceding, before * this.secondsPerUnit, this.prevWorldX, this.trackZ);
    this.placeRunners(progresses, t * this.secondsPerUnit, this.trackX, this.trackZ);
    this.horses.forEach((horse, i) => {
      this.speeds[i] = (this.trackX[i] - this.prevWorldX[i]) / step;
      // A replay starts mid-stride even if the live horse was already standing.
      horse.resetSecondaryMotionOnNextPose();
    });
    const order = this.currentOrder(progresses);
    this.moveHorses(progresses, order, Math.min(1, (progresses[order[0]] ?? 0) / target), step, step);
  }

  // ----- レース後のニュース -----

  /** Start the shot clock after its first rendered frame, including first-use shader compilation. */
  private markNewsFrame() {
    if (this.news && this.news.index >= 0 && this.news.startedAt === null) this.news.startedAt = performance.now();
  }

  /** ニュースのカットを時間で進める。最後のカットが終わったら競馬場に戻る */
  private updateNews() {
    const news = this.news;
    if (!news || news.index < 0) return;
    if (news.startedAt === null) return;
    news.time = (performance.now() - news.startedAt) / 1000;
    const segment = news.segments[news.index];
    if (news.time < segment.seconds) return;
    const next = news.index + 1;
    if (next >= news.segments.length) {
      this.stopNews();
      news.callbacks.onEnd?.();
      return;
    }
    this.enterNewsSegment(next);
  }

  private enterNewsSegment(index: number) {
    const news = this.news;
    if (!news) return;
    news.index = index;
    news.startedAt = null;
    news.time = 0;
    const segment = news.segments[index];
    // 番組の残り時間（AD のカンペに書く）
    const remaining = news.segments.slice(index).reduce((sum, s) => sum + s.seconds, 0);
    this.studio?.setSegment(segment, remaining);
    if (segment.shot === "vtr") this.startReplay(segment.seconds);
    else this.stopReplay();
    news.callbacks.onSegment?.(index);
  }

  /** ライブと同じコース・カメラ・時計で、入線前後の区間を再生する。 */
  private startReplay(seconds: number) {
    const race = this.race;
    if (!race) return;
    const from = replayStartTime(winnerTime(race), seconds, this.raceRate);
    this.replay = { savedT: this.raceT, from };
    this.jumpHorsesTo(race, from);
    this.setShot(cutAt(this.getBroadcastPlan().cuts, this.leaderX()).shot, true, true);
  }

  private updateReplay(race: RaceSimulation, realDt: number) {
    if (!this.replay || !this.news) return realDt;
    const next = this.replay.from + this.news.time * this.raceRate;
    const dt = Math.max(0, (next - this.raceT) / this.raceRate);
    this.raceT = next;
    const progresses = this.horses.map((_, i) => this.horseProgress(i));
    const order = this.currentOrder(progresses);
    const leaderFraction = Math.min(1, (progresses[order[0]] ?? 0) / race.target);
    this.moveHorses(progresses, order, leaderFraction, dt, realDt);
    this.setShot(cutAt(this.getBroadcastPlan().cuts, this.leaderX()).shot);
    this.showVisionAt(race, order, false);
    return dt;
  }

  /**
   * ターフビジョンに、レース内部時刻 raceT の時点の中継画面を出す（リプレイ中に、確定した着順が先に映らないように）。
   * ゴールした時刻（crossTimes）はレース中に記録した値を使う
   * @param final 確定の着順掲示板に戻す（リプレイの後）
   */
  private showVisionAt(race: RaceSimulation, order: number[], final: boolean) {
    const labels = this.visionInfo?.labels;
    const unitsPerTime = (FINISH_X - this.startX) / Math.max(0.1, winnerTime(race));
    const lengthsBetween = (ahead: number, behind: number) =>
      ((this.crossTimes[behind] - this.crossTimes[ahead]) * unitsPerTime) / HORSE_LENGTH_UNITS;
    const crossed = final ? [...this.finishOrder] : this.finishOrder.filter((i) => this.crossTimes[i] <= this.raceT);
    const margins = crossed
      .slice(1)
      .map((horse, k) => (labels ? marginLabel(lengthsBetween(crossed[k], horse), labels) : ""));
    const finished = new Set(crossed);
    this.environment.vision.setState({
      mode: final ? "result" : "live",
      placings: crossed,
      margins,
      finalTime: crossed.length > 0 ? formatRaceTime(this.winnerSeconds) : "",
      clock: formatRaceClock(Math.min(this.raceT, winnerTime(race)) * this.secondsPerUnit),
      liveOrder: [...crossed, ...order.filter((i) => !finished.has(i))],
      photo: false,
      confirmed: final && this.completed,
    });
  }

  /** リプレイをやめて、リプレイ前の位置（ゴール後に流している所）へ戻し、ターフビジョンも確定の着順掲示板に戻す */
  private stopReplay() {
    const replay = this.replay;
    if (!replay) return;
    this.replay = null;
    const race = this.race;
    if (!race) return;
    this.jumpHorsesTo(race, replay.savedT);
    this.lastLiveFrameAt = performance.now();
    this.showVisionAt(race, [...this.finishOrder], true);
  }

  private update(realDt: number) {
    const race = this.race;
    let dt = realDt;
    let leadHorse: HorseModel | undefined;

    if (race && this.replay) {
      dt = this.updateReplay(race, realDt);
    } else if (race && this.running) {
      const target = race.target;
      const now = performance.now();
      const wallSeconds = (now - this.lastLiveFrameAt) / 1000;
      const raceSeconds = liveRaceStep(
        wallSeconds,
        this.winnerCrossed && this.shot === "board",
        this.finishOrder.length >= this.horses.length
      );
      this.lastLiveFrameAt = now;
      this.raceT += raceSeconds * this.raceRate;
      // 時計と馬の位置は同じフレームの値で判定する。
      const progresses = this.horses.map((_, i) => this.horseProgress(i));
      const order = this.currentOrder(progresses);
      leadHorse = this.horses[order[0]];
      const leader = progresses[order[0]] ?? 0;
      const second = progresses[order[1]] ?? 0;
      const leaderFraction = Math.min(1, leader / target);
      this.broadcastLeaderMeters = leaderFraction * this.distanceMeters;
      const gapTop2 = (leader - second) * this.distanceMeters / target;
      this.excitement = Math.min(1, Math.max(this.excitement * 0.98, leaderFraction * leaderFraction));

      this.moveHorses(progresses, order, leaderFraction, raceSeconds, realDt);

      // 発馬機はスタートしたら片付ける（周回コースでは、2 周目以降に馬が発馬機の所をもう一度通る）。
      // 実際はトラクターで引いて外へ出すが、馬群が離れて画面に映らなくなってから消す
      if (this.gate?.group.visible && this.leaderX() - this.startX > GATE_CLEAR_DISTANCE) {
        this.gate.group.visible = false;
      }
      this.recordCrossings(race);

      const crossingNow = !this.winnerCrossed && this.raceT >= winnerTime(race);
      if (crossingNow || (!this.winnerCrossed && this.time - this.lastTickAt > 0.2)) {
        this.lastTickAt = this.time;
        this.callbacks.onTick?.({
          order,
          leaderFraction,
          remainingMeters: Math.max(0, Math.round(this.distanceMeters * (1 - leaderFraction))),
          elapsedSeconds: Math.min(this.raceT, winnerTime(race)) * this.secondsPerUnit,
          speedKph: (this.speeds[order[0]] ?? 0) * 3.6,
          runners: progresses.map((value, i) => ({
            meters: value * this.distanceMeters / target,
            laneFraction: (this.halfWidth - this.trackZ[i]) / (2 * this.halfWidth),
            silkAtlas: this.horses[i].silkAtlas,
          })),
          fullLapsRemaining: Math.floor(this.distanceMeters * (1 - leaderFraction) / this.path.circumference),
          gapTop2,
        });
      }

      // ゴール判定（勝ち馬はシミュレーション上のゴール時刻ちょうどにゴール線を越える）
      if (this.winnerCrossed) {
        this.postFinishTime += wallSeconds;
      } else if (crossingNow) {
        this.postFinishTime = (this.raceT - winnerTime(race)) * this.secondsPerUnit;
        this.winnerCrossed = true;
        this.excitement = 1;
        this.callbacks.onWinnerCross?.(this.winnerSeconds);
        this.setShot("finish");
        this.finishPhotoPending = true;
      }
      this.updateVisionState(order, race);
      if (this.winnerCrossed) {
        const saluteDone = this.postFinishTime >= (this.celebration?.end ?? POST_FINISH_SECONDS);
        // 着順掲示板に切り替わったら掲示板を映し、確定してしばらくしたら勝ち馬に戻す
        if (saluteDone && this.time >= this.resultBoardAt && this.boardShotUntil === Infinity) {
          this.boardShotUntil = Number.MAX_VALUE;
          this.setShot("board");
        }
        if (this.shot === "board" && this.time >= this.boardShotUntil) {
          this.setShot("pullUp");
        }
        // 確定は全馬がゴールしてから（後ろの馬がまだ走っているうちに結果を出さない）
        const allFinished = this.finishOrder.length >= this.horses.length;
        // 写真判定の間（決勝写真を映している間）は確定しない
        const settled =
          allFinished && this.time - this.lastCrossAt > CONFIRM_AFTER_LAST_SECONDS && this.time >= this.photoUntil;
        if (
          !this.completed &&
          saluteDone &&
          (settled || this.postFinishTime > MAX_POST_FINISH_SECONDS)
        ) {
          this.completed = true;
          this.boardShotUntil = this.time + BOARD_HOLD_AFTER_CONFIRM_SECONDS;
          this.environment.vision.setState({ confirmed: true, photo: false, mode: "result" });
          this.callbacks.onComplete?.();
        }
      } else {
        this.setShot(cutAt(this.getBroadcastPlan().cuts, this.leaderX()).shot);
      }

      if (this.winnerCrossed && this.postFinishTime >= 0.44 && this.shot === "finish") {
        this.setShot("winner");
      }
    } else {
      // パドックで周回している間は、パドックが馬を歩かせる
      if (!this.paddock?.isActive) this.horses.forEach((horse) => horse.update(dt, 0));
      this.excitement *= 0.98;
    }

    this.paddock?.update(dt, this.time);
    if (this.time >= this.mountAt) {
      this.mountAt = Infinity;
      for (const horse of this.horses) horse.setJockeyVisible(true);
    }
    this.updatePaddockCuts();

    this.stepPhysics(dt);
    this.environment.update(this.time, this.excitement, this.running ? this.leaderX() : this.startX, this.path, this.windTime);
    if (this.courseEquipment.visible) {
      this.gate?.update(dt);
      this.pigeons?.update(dt, this.running ? this.leaderX() : -Infinity);
      this.dust.update(dt);
      const finishSeconds = this.upset && race ? (this.raceT - winnerTime(race)) * this.secondsPerUnit : -100;
      this.environment.crowdFinishSeconds.value = finishSeconds;
      this.tickets.update(finishSeconds, this.wind);
      this.environment.vision.update();
    }
    this.updateCamera(realDt);
    const liveLeader = !this.completed && this.shot !== "board" ? leadHorse : undefined;
    if (liveLeader) this.updateFieldDirection(liveLeader);
    this.updateVideoCamera(realDt);
    this.updateBlur();
    // 中継は自然な色と鮮明な輪郭を保ち、リプレイのみ色調を少し強める。
    const cinemaTarget = 0.06;
    this.cinemaAmount += (cinemaTarget - this.cinemaAmount) * (1 - Math.exp(-realDt * 1.5));
    this.cinema.setAmount(this.cinemaAmount);
  }

  private updateFieldDirection(leader: HorseModel) {
    this.camera.updateMatrixWorld();
    this.screenAnchor.copy(leader.root.position);
    this.screenAnchor.y += 1.5;
    this.screenAnchor.applyMatrix4(this.camera.matrixWorldInverse);
    this.screenHeading.set(1, 0, 0).applyQuaternion(leader.root.quaternion).transformDirection(this.camera.matrixWorldInverse);
    const direction = fieldDirectionInView(this.screenAnchor, this.screenHeading, this.fieldTurn.direction);
    const changed = this.fieldTurn.face(direction, performance.now());
    if (changed) this.callbacks.onDirectionChange?.(direction);
  }

  private stepPhysics(dt: number) {
    if (this.courseEquipment.visible) this.clothFlags?.update(dt, this.windTime);
  }

  /**
   * ぶれとぼけの設定。ピントは注視点に合わせ、寄りのカットほど背景を大きくぼかす。
   * 馬群の範囲と進んだ分を渡して、カメラが追う馬をぶらさないようにする
   */
  private updateBlur() {
    const n = this.horses.length;
    this.fieldMin.setScalar(Infinity);
    this.fieldMax.setScalar(-Infinity);
    this.fieldCenter.set(0, 0, 0);
    for (const horse of this.horses) {
      const p = horse.root.position;
      this.fieldMin.min(p);
      this.fieldMax.max(p);
      this.fieldCenter.add(p);
    }
    this.fieldCenter.divideScalar(Math.max(1, n));
    // 周回中は馬群がZ方向にも動き、坂では高さも変わる。
    this.fieldMin.addScalar(-2.3);
    this.fieldMax.addScalar(2.3);
    this.fieldMax.y += 1.4;
    this.fieldDelta.subVectors(this.fieldCenter, this.previousFieldCenter);
    if (!this.running || this.fieldDelta.lengthSq() > 100) this.fieldDelta.set(0, 0, 0);
    this.previousFieldCenter.copy(this.fieldCenter);
    this.blur.setField(this.fieldMin, this.fieldMax, this.fieldDelta);

    if (this.isOperatedShot(this.shot)) {
      this.updatePaddockFocus();
      return;
    }
    const focusDistance = this.camera.position.distanceTo(this.lookAt);
    const closeUp = this.shot === "winner" || this.shot === "gate" || this.shot === "idle" || this.shot === "board";
    // 画面がかすんで見えないよう、ぶれは速く流れる手前の地面や柵に出る程度、ぼけは寄りのカットの遠景に出る程度に抑える
    this.blur.setSettings({
      shutter: this.running ? 0.055 : 0.12,
      focusDistance,
      focusRange: focusDistance * (closeUp ? 0.45 : 1.2),
      maxCoc: this.shot === "board" ? 0.002 : closeUp ? 0.0035 : 0.001,
    });
  }

  /**
   * パドックの寄りと入場のピント。カメラマンが手で合わせた距離（CameraOperator）に合わせる。
   * 望遠なので被写界深度は浅く、馬の前後の芝や柵は少しぼける
   */
  private updatePaddockFocus() {
    const horse = this.paddockFocus;
    const distance = horse
      ? this.camera.position.distanceTo(horse.root.position)
      : this.camera.position.distanceTo(this.lookAt);
    this.blur.setSettings({
      shutter: 0.06 + 0.10 * this.paddockPanAmount,
      focusDistance: this.paddockOperator.focusDistance,
      focusRange: distance * 0.26,
      maxCoc: 0.0017,
    });
  }

  /** パドックの寄りと入場のカットは、カメラマンが手で操作する */
  private isOperatedShot(shot: Shot) {
    return shot === "paddockFollow" || shot === "paddockEntry";
  }

  /** カットの画角（パドックの寄りと入場は、カメラマンが合わせたズーム） */
  private shotFov(shot: Shot) {
    if (this.isBroadcastShot(shot)) return this.broadcastFov;
    if (this.isOperatedShot(shot)) return this.paddockOperator.fov;
    return this.styleFov(shot);
  }

  /** カメラマンに渡す、今の馬とカメラの様子 */
  private operatorFrame(horse: HorseModel, camera: THREE.Vector3): OperatorFrame {
    const p = horse.root.position;
    // 寄りは馬の体（高さ 2.4・長さ 2.4）が画面の高さの半分ほど、入場は通路ごと少し広めに見える画角
    const halfHeight = this.shot === "paddockEntry" ? 4.6 : 3.4;
    const distance = camera.distanceTo(p);
    return {
      subject: p,
      subjectVelocity: this.paddockSubjectVelocity,
      camera,
      idealFov: THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(halfHeight / distance)), 6, 34),
      aspect: this.camera.aspect,
    };
  }

  /** カメラマンを 1 フレーム進める（追っている馬の歩く速さも測る） */
  private updatePaddockOperator(dt: number) {
    const horse = this.paddockFocus;
    if (!horse) return;
    const p = horse.root.position;
    this.paddockSubjectVelocity.subVectors(p, this.paddockSubjectPrev).divideScalar(Math.max(dt, 1e-3));
    // 次の馬へ振った直後は、前の馬との差を速さとみなさない
    if (this.paddockSubjectVelocity.length() > 6) this.paddockSubjectVelocity.set(0, 0, 0);
    this.paddockSubjectPrev.copy(p);
    this.paddockOperator.update(dt, this.operatorFrame(horse, this.cameraBase));
  }

  /** Use the physics crossing clock even when one display frame spans several finishes. */
  private recordCrossings(race: RaceSimulation) {
    const previousCount = this.finishOrder.length;
    for (let rank = previousCount; rank < race.order.length; rank++) {
      const horse = race.order[rank];
      const crossedAt = race.finishTimes[horse];
      if (crossedAt > this.raceT) break;
      this.crossTimes[horse] = crossedAt;
      this.finishOrder.push(horse);
    }
    if (this.finishOrder.length > previousCount) {
      this.lastCrossAt = this.time;
      const showAfter = Math.min(5, this.horses.length);
      if (previousCount < showAfter && this.finishOrder.length >= showAfter) {
        this.resultBoardAt = Math.max(this.time + RESULT_BOARD_DELAY_SECONDS, this.photoUntil);
      }
    }
  }

  /**
   * 写真判定。1・2 着が接戦なら、2 着の馬が写真に写りきったところでターフビジョンを決勝写真に切り替え、
   * しばらく映してから着順掲示板（確定）へ進む。写真にはゴールした馬の馬番の札と、1 着の鼻先の判定線を重ねる
   */
  private updatePhotoFinish(photo: boolean) {
    const [first, second] = this.finishOrder;
    if (first === undefined) return;
    const vision = this.environment.vision;
    const shown = this.time >= this.photoShownAt;
    if (!shown) {
      if (!photo || second === undefined || this.postFinishTime < (this.celebration?.end ?? FINISH_HOLD_SECONDS)) return;
      // 2 着の馬の体（1 馬身）が写真に写りきるまで待つ
      const secondDone = this.photoFinish.xAt(this.crossTimes[second]) * PHOTO_WIDTH + PHOTO_PIXELS_PER_LENGTH;
      const captured = this.photoFinish.done || this.photoFinish.xAt(this.raceT) * PHOTO_WIDTH >= secondDone;
      if (!captured) return;
      this.photoShownAt = this.time;
      this.photoUntil = this.time + PHOTO_HOLD_SECONDS;
      // 着順掲示板は写真判定の後
      this.resultBoardAt = Math.max(this.resultBoardAt, this.photoUntil);
      this.boardShotUntil = Number.MAX_VALUE;
      this.setShot("board");
    }
    const marks = this.finishOrder
      .map((index) => ({ index, x: this.photoFinish.xAt(this.crossTimes[index]) }))
      .filter((mark) => mark.x >= 0 && mark.x <= 1);
    vision.setPhoto(this.photoFinish.texture, marks, this.photoFinish.xAt(this.crossTimes[first]));
  }

  /** 着順・着差・時計・位置順をターフビジョンに渡す */
  private updateVisionState(order: number[], race: RaceSimulation) {
    const labels = this.visionInfo?.labels;
    // ゴール付近の速さ（ワールド単位 / レース内部時刻）で、ゴールの時刻の差を画面上の距離にする
    const unitsPerTime = (FINISH_X - this.startX) / Math.max(0.1, winnerTime(race));
    const lengthsBetween = (ahead: number, behind: number) =>
      ((this.crossTimes[behind] - this.crossTimes[ahead]) * unitsPerTime) / HORSE_LENGTH_UNITS;
    const margins = this.finishOrder
      .slice(1)
      .map((horse, k) => (labels ? marginLabel(lengthsBetween(this.finishOrder[k], horse), labels) : ""));
    const [first, second] = this.finishOrder;
    const photo = second !== undefined && lengthsBetween(first, second) < PHOTO_MARGIN_LENGTHS;
    this.updatePhotoFinish(photo);
    // ゴールした馬は着順のまま、まだ走っている馬は位置順で後ろに並べる
    const finished = new Set(this.finishOrder);
    const liveOrder = [...this.finishOrder, ...order.filter((i) => !finished.has(i))];
    this.environment.vision.setState({
      mode: this.completed || this.time >= this.resultBoardAt ? "result" : this.time >= this.photoShownAt ? "photo" : "live",
      placings: [...this.finishOrder],
      margins,
      finalTime: this.winnerCrossed ? formatRaceTime(this.winnerSeconds) : "",
      clock: formatRaceClock(Math.min(this.raceT, winnerTime(race)) * this.secondsPerUnit),
      liveOrder,
      photo: photo && !this.completed,
      confirmed: this.completed,
    });
  }

  /** ターフビジョンにもコースの同じ中継局から送る。画角はビジョンの縦横比に合わせる。 */
  private updateVideoCamera(dt: number) {
    const vision = this.environment.vision;
    if (!vision.showsVideo || this.isInPaddock()) return;
    const plan = this.getBroadcastPlan();
    const cut = this.winnerCrossed && !this.replay ? plan.winner : cutAt(plan.cuts, this.leaderX());
    const fov = this.broadcastFrame(cut, vision.camera.aspect, this.videoDesiredLook);
    const blend = this.videoCut === cut ? 1 - Math.exp(-dt * 10) : 1;
    this.videoCut = cut;
    this.videoLook.lerp(this.videoDesiredLook, blend);
    vision.camera.position.copy(cut.position);
    vision.camera.lookAt(this.videoLook);
    vision.camera.fov += (fov - vision.camera.fov) * blend;
    vision.camera.updateProjectionMatrix();
  }

  /** ターフビジョンの中継映像を描く。画面が映っていないときと、1 フレームおきの残りは描かない */
  private renderVisionVideo() {
    const vision = this.environment.vision;
    this.frameCount += 1;
    if (this.shot === "finish" || !this.courseEquipment.visible || this.frameCount % 2 !== 0 || !vision.showsVideo) return;
    this.frustumMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.frustumMatrix);
    if (!vision.isVideoVisible(this.frustum)) return;
    vision.renderVideo(this.renderer, this.scene);
  }

  private leaderX(): number {
    let best = -Infinity;
    for (const x of this.trackX) best = Math.max(best, x);
    return Number.isFinite(best) ? best : this.startX;
  }

  private getBroadcastPlan() {
    this.broadcastPlan ??= planBroadcast(this.path, this.distanceMeters, this.horses.length);
    return this.broadcastPlan;
  }

  private isBroadcastShot(shot: Shot) {
    return !this.isPaddockShot(shot) && shot !== "board";
  }

  private broadcastFrame(cut: BroadcastCut, aspect: number, aim: THREE.Vector3) {
    const sample = this.path.pointAt(this.leaderX(), 0, this.trackPoint);
    return frameBroadcast(cut, this.horses, this.trackX, sample, aspect, this.race?.winner ?? -1, aim);
  }

  private framePullUp(cut: BroadcastCut) {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const panel = this.resultPanel;
    // Fit the entire field into the part of the canvas left clear by the actual
    // results overlay, including wrapped names, a bet result, and fullscreen resizing.
    const bottomPanel = panel && panel.offsetWidth >= width * 0.8 ? panel : null;
    const freeWidth = panel && !bottomPanel ? (panel.offsetLeft - 8) / width : 1;
    const freeHeight = bottomPanel ? (bottomPanel.offsetTop - 6) / height : 1;
    const w = THREE.MathUtils.clamp(freeWidth, 0.12, 1);
    const h = THREE.MathUtils.clamp(freeHeight, 0.12, 1);
    const offsetX = width * (1 - w) / 2, offsetY = height * (1 - h) / 2;
    const view = this.camera.view;
    if (!view?.enabled || view.fullWidth !== width || view.fullHeight !== height
      || view.offsetX !== offsetX || view.offsetY !== offsetY) {
      this.camera.setViewOffset(width, height, offsetX, offsetY, width, height);
    }
    const availableFov = this.broadcastFrame(cut, width * w / (height * h), this.desiredLook);
    const tangent = Math.tan(THREE.MathUtils.degToRad(availableFov) / 2) / h;
    this.broadcastFov = THREE.MathUtils.radToDeg(2 * Math.atan(tangent));
  }

  private computeShot(t: number) {
    if (this.isBroadcastShot(this.shot)) {
      const plan = this.getBroadcastPlan();
      if (this.shot === "pullUp") {
        const station = this.camera.aspect < 0.82 && this.horses.length > 8 ? plan.pullUpWide : plan.pullUp;
        this.desiredPos.copy(station.position);
        this.framePullUp(station);
        return;
      }
      const victory = this.celebration;
      if (this.shot === "winner" && victory && !this.completed) {
        const pair = easeBetween(this.postFinishTime, victory.meet - 2.0, victory.meet - 0.35);
        const w = victory.winner, other = victory.partner;
        const along = THREE.MathUtils.lerp(this.trackX[w], (this.trackX[w] + this.trackX[other]) / 2, pair);
        const lane = THREE.MathUtils.lerp(this.trackZ[w], (this.trackZ[w] + this.trackZ[other]) / 2, pair);
        const aim = this.path.pointAt(along + 0.50, lane, this.trackPoint);
        this.desiredLook.set(aim.x, aim.y + 2.20 - 0.10 * pair, aim.z);
        const lens = this.path.pointAt(along + 11.6, lane - 7.2 + 6.0 * pair, this.trackPoint);
        this.desiredPos.set(lens.x, lens.y + 4.8 - 0.62 * pair, lens.z);
        const halfHeight = Math.max(1.08 + 0.31 * pair, (1.02 + 0.65 * pair) / this.camera.aspect);
        this.broadcastFov = THREE.MathUtils.radToDeg(2 * Math.atan(halfHeight / this.desiredLook.distanceTo(this.desiredPos)));
        return;
      }
      const cut = this.shot === "winner" ? plan.winner
        : this.shot === "finish" ? plan.cuts[plan.cuts.length - 1]
        : cutAt(plan.cuts, this.running || this.replay ? this.leaderX() : this.startX);
      this.desiredPos.copy(cut.position);
      this.broadcastFov = this.broadcastFrame(cut, this.camera.aspect, this.desiredLook);
      if (this.shot === "winner" && this.completed && this.container.clientWidth >= 700) {
        // 右側に着順表が出るので、勝ち馬を画面中央より少し左へ置く。
        const dx = this.desiredLook.x - cut.position.x;
        const dz = this.desiredLook.z - cut.position.z;
        const pan = Math.tan(THREE.MathUtils.degToRad(this.broadcastFov / 2)) * this.camera.aspect * 0.34;
        this.desiredLook.x -= dz * pan;
        this.desiredLook.z += dx * pan;
      }
      return;
    }
    switch (this.shot) {
      case "paddockWide": {
        // 周回路の端から見下ろし、左の観覧段と正面の掲示板を同じ画に収める。
        const c = PADDOCK_CENTER;
        this.desiredPos.set(c.x + 41, 14.8 - Math.min(t, 6) * 0.12, c.z + 17 - Math.sin(t * 0.08));
        this.desiredLook.set(c.x + 1, 1.2, c.z + 1);
        break;
      }
      case "paddockFollow":
      case "paddockEntry": {
        const horse = this.paddockFocus;
        if (!horse) break;
        const p = horse.root.position;
        const c = PADDOCK_CENTER;
        if (this.shot === "paddockFollow") {
          // 手前（走路側）の段々の上の中継カメラから、馬を追って振り、望遠で寄る。
          // カメラマンはほぼ同じ所に立ったまま振る（馬の動きに合わせて少しだけ横へ歩く）
          const radius = this.paddock?.stadium.radius ?? 18;
          this.desiredPos.set(c.x + THREE.MathUtils.clamp(p.x - c.x, -30, 30) * 0.3, 6.5, c.z + radius + 9);
        } else {
          // 入口の通路の横から、入ってくる馬を迎える
          const gate = this.paddock?.entranceGate(this.paddockTmp) ?? this.paddockTmp.copy(c);
          this.desiredPos.set(gate.x + 7, 3.2, gate.z + 10);
        }
        // 向ける所・ズーム・ピントはカメラマンが手で合わせる（カットで入ったときだけ、最初から合わせておく）
        if (this.paddockOperatorSnap) {
          this.paddockOperatorSnap = false;
          this.paddockSubjectPrev.copy(p);
          this.paddockSubjectVelocity.set(0, 0, 0);
          this.paddockOperator.snap(this.operatorFrame(horse, this.desiredPos));
        }
        const aim = this.paddockOperator.aim;
        this.desiredLook.set(aim.x, aim.y, aim.z);
        break;
      }
      case "board": {
        // 電光掲示板の結果を正面から。掲示板（幅 38）が画面の幅に収まる距離を、画角と縦横比から求める。
        // 広い画面では右側に結果パネルが出るので掲示板を左寄りに置き、狭い画面（パネルが下に出る）では中央に置く
        const wide = this.container.clientWidth >= 700;
        // 寄っていくにつれて画面に占める割合が増える（最後に start + 0.08）
        const fill = (wide ? 0.55 : 0.8) + 0.02 * Math.min(t, 4);
        // 画角はこのカットの最終的な画角で求める（切り替わりの途中の画角で求めると、狙いの距離が揺れる）
        const halfTan = Math.tan(THREE.MathUtils.degToRad(this.styleFov("board") / 2));
        const viewWidth = 38 / fill;
        // 正方形に近い画面（全画面など）では、掲示板の幅を収める距離がスタンドの中まで届いてしまう。
        // 客席に入ると手前に観客が重なるので、スタンドの前（エプロン）より後ろへは下がらない（掲示板の端が少し切れてもよい）
        const distance = Math.min(viewWidth / (2 * halfTan * this.camera.aspect), BOARD_CENTER.z + TRACK_HALF_WIDTH + 7);
        // スタンド側から +Z を向くと画面の右は -X。注視点を -X 側にずらすと掲示板が左に寄る（左端から画面幅の 3% あける）
        const shift = wide ? (0.5 - 0.03 - fill / 2) * viewWidth : 0;
        this.desiredPos.set(BOARD_CENTER.x - shift, BOARD_CENTER.y - 2, BOARD_CENTER.z - distance);
        this.desiredLook.set(BOARD_CENTER.x - shift, BOARD_CENTER.y - 0.6, BOARD_CENTER.z);
        break;
      }
    }
  }

  /** カットの画角。縦長の画面では横が狭くなるので広げる */
  private styleFov(shot: Shot) {
    const narrow = this.camera.aspect < 1.2;
    const fov = SHOT_STYLES[shot].fov;
    return narrow ? Math.min(70, fov * 1.35) : fov;
  }

  /**
   * 手持ちカメラの揺れ。いくつかの周期の波を重ねて、規則的に見えないようにする
   * @param amount 揺れの大きさ（ワールド単位）
   */
  private handheld(amount: number, out: THREE.Vector3) {
    const t = this.time;
    return out.set(
      (Math.sin(t * 1.3) + 0.5 * Math.sin(t * 3.7 + 1.1)) * amount,
      (Math.sin(t * 1.7 + 2.3) + 0.4 * Math.sin(t * 4.3)) * amount * 0.7,
      (Math.sin(t * 1.1 + 4.1) + 0.5 * Math.sin(t * 2.9 + 0.3)) * amount
    );
  }

  private updateCamera(dt: number) {
    this.shotTime += dt;
    if (this.isOperatedShot(this.shot)) this.updatePaddockOperator(dt);
    this.computeShot(this.shotTime);
    const style = SHOT_STYLES[this.shot];
    // 狙いが動く速さ（馬群を追うカットでは毎秒 16 単位ほど）。急に飛んだときは速さとみなさない
    const targetVelocity = (current: THREE.Vector3, previous: THREE.Vector3, out: THREE.Vector3) => {
      out.subVectors(current, previous).divideScalar(Math.max(dt, 1e-3));
      if (out.length() > 40) out.set(0, 0, 0);
      previous.copy(current);
      return out;
    };
    targetVelocity(this.desiredPos, this.prevDesiredPos, this.desiredPosVelocity);
    targetVelocity(this.desiredLook, this.prevDesiredLook, this.desiredLookVelocity);
    if (this.isBroadcastShot(this.shot)) {
      this.cameraBase.copy(this.desiredPos);
      const followingWinner = this.shot === "winner" && this.celebration && !this.completed;
      if (followingWinner) this.lookAt.copy(this.desiredLook);
      else this.lookAt.lerp(this.desiredLook, 1 - Math.exp(-dt * 12));
    } else {
      // 臨界減衰のバネで追う（行き過ぎず、動き出しと止まりがなめらか）。
      // 狙いの動く速さも合わせて追うので、一定の速さで走る馬群には遅れずに付いていく（速さを合わせないと 2 × 速さ ÷ ω だけ遅れる）
      const omega = style.follow;
      const zeta = style.damping ?? 1;
      const step = (
        current: THREE.Vector3,
        target: THREE.Vector3,
        velocity: THREE.Vector3,
        targetVel: THREE.Vector3
      ) => {
        const ax = (target.x - current.x) * omega * omega + 2 * zeta * omega * (targetVel.x - velocity.x);
        const ay = (target.y - current.y) * omega * omega + 2 * zeta * omega * (targetVel.y - velocity.y);
        const az = (target.z - current.z) * omega * omega + 2 * zeta * omega * (targetVel.z - velocity.z);
        velocity.x += ax * dt;
        velocity.y += ay * dt;
        velocity.z += az * dt;
        current.addScaledVector(velocity, dt);
      };
      step(this.cameraBase, this.desiredPos, this.cameraVelocity, this.desiredPosVelocity);
      step(this.lookAt, this.desiredLook, this.lookVelocity, this.desiredLookVelocity);
    }
    // パドックのカメラマンが振っている間（向いている所と狙いが離れている間）は、揺れとぶれが大きくなる
    const isOperated = this.isOperatedShot(this.shot);
    this.paddockPanAmount = isOperated ? THREE.MathUtils.clamp(this.lookAt.distanceTo(this.desiredLook) / 10, 0, 1) : 0;
    // 画角と傾きは撮り方へなめらかに寄せる。カメラマンが操作するカットは、ズームを手で動かしているのでそのまま使う
    const fov = this.shotFov(this.shot);
    if (isOperated) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    } else if (Math.abs(this.camera.fov - fov) > 0.01) {
      const response = this.isBroadcastShot(this.shot) ? 8 : 3;
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * response));
      this.camera.updateProjectionMatrix();
    }
    this.cameraRoll += (style.roll - this.cameraRoll) * (1 - Math.exp(-dt * 2));
    // 見えるカメラは、バネで動かした位置に手持ちの揺れを足した所
    const shake = style.shake + PADDOCK_PAN_SHAKE * this.paddockPanAmount;
    this.camera.position.copy(this.cameraBase).add(this.handheld(shake, this.shakeOffset));
    this.camera.lookAt(this.lookAt);
    this.camera.rotateZ(this.cameraRoll);
  }
}
