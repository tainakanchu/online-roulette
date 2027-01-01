import * as THREE from "three";
import { reflectionTrackPlane } from "./courseReflection";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { runningStyleFor, winnerTime, type RaceSimulation } from "@tainakanchu/roulette-core";
import { liveResolution } from "../../../utils/raceResolution";
import { loadQualityMode, QualityController, type QualityMode, type QualitySettings } from "../../../utils/raceQuality";
import { FieldTurn, fieldDirectionInView, type FieldDirection } from "../broadcastLayout";
import { resolveRaceLanes, type RunningLine } from "../../../utils/racePhysics";
import { easeBetween, planCelebration, rideTogether, type Celebration } from "../../../utils/raceCelebration";
import { RaceField } from "../../../utils/raceField";
import { DirtSpray } from "./dirtSpray";
import { compareOpaque } from "./drawOrder";
import { receiveStandShadow, standShadeMargin, SUN_DIRECTION } from "./standCanopy";
import {
  racePathFor,
  runningPathFor,
  raceSurfaceAt,
  dirtMetresRun,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  type CoursePath,
  TURF_HALF_WIDTH,
  DIRT_HALF_WIDTH,
} from "../../../utils/trackPath";
import type { TrackGoing, TrackSurface } from "../../../utils/raceCourse";
import {
  createEnvironment,
  FINISH_X,
  placeOnTrack,
  placeTrackside,
  VISION_BASE,
  WORLD_PER_METER,
  type Environment,
} from "./environment";
import { HORSE_NOSE_REACH, HorseModel, type HorseSpec } from "./horseModel";
import { CourseExtras, loadCourseExtraModels, type CourseExtraModels } from "./courseExtras";
import { pauseLevels, resumeLevels } from "./meshLevelStore";
import { loadPigeonModel, Pigeons } from "./pigeons";
import { ClothFlags } from "./clothFlag";
import { SoftBodyWorld } from "./softBodyPhysics";
import { createDaylightProbe, loadPhotographicDaylight } from "./daylight";
import { HoofKickback } from "./hoofKickback";
import { GroundContact } from "./groundContact";
import { gradeAt } from "./hoofSupport";
import { TicketShower } from "./ticketShower";
import { CourseWind } from "./wind";
import { FINISH_RUNNER_LAYER, PHOTO_VIEW_HEIGHT, PHOTO_WIDTH, PhotoFinish } from "./photoFinish";
import type { RaceWind } from "../../../utils/raceWind";
import { CourseProps, loadCoursePropModels } from "./courseProps";
import { PATROL_TOWER_X } from "./infieldLayout";
import { acquireNoise3D, releaseNoise3D } from "./noise3d";
import { CinemaGradePass, CinematicBlurPass, DepthFogPass, LayerOverlayPass, LensFlarePass } from "./postprocess";
import { createRustyMetalMaterial } from "./rust";
import { placeStallWear } from "./stallWear";
import { CLEAR_SKY, OVERCAST_SKY, overcastAmount } from "./surfaceCommon";
import { loadGateModel, releaseGateDetail, StartingGate, type GateModel } from "./startingGate";
import { furlongLayout, FurlongPoles } from "./furlongPole";
import { BOARD_CAMERA, VISION_CENTER_Y, boardFrame } from "./visionDimensions";
import { GpuTimer, gpuName } from "./gpuTimer";
import type { Saddlecloth } from "./saddlecloth";
import { nextTask } from "./nextTask";
import { ShaderWarmup } from "./shaderWarmup";
import { StepQueue } from "./stepQueue";
import { racePhotosReady } from "./racePhotos";
import { loadHorseSkin, releaseHorseSkin } from "./thoroughbredSkin";
import type { VisionInfo } from "./turfVision";
import { PADDOCK_VOLUMES, volumesReady } from "./volumeStore";
import type { NewsSegment } from "../../../utils/raceNews";
import { CameraOperator, type OperatorFrame } from "../../../utils/cameraOperator";
import { panBroadcast, primeBroadcast, zoomBroadcast } from "./broadcastTracking";
import { cutAt, frameBroadcast, planBroadcast, type BroadcastCut, type RaceShot } from "../../../utils/raceCamera";
import { liveRaceStep, MAX_POST_FINISH_SECONDS, replayStartTime } from "../../../utils/raceTiming";
import { planNewsEnding } from "./newsEnding";
import { fetchModel } from "./models";
import type { NewsStudio, StudioRoom } from "./newsStudio";
import type { NewsWallInfo } from "./newsScreens";
import { loadPaddockModels, Paddock, PADDOCK_CENTER, type PaddockBoardLabels, type PaddockEntry } from "./paddock";
import { isSheltered, RunnerSight } from "./runnerSight";
import { formatRaceClock, formatRaceTime, marginLabel, winningTimeSeconds } from "../../../utils/raceResult";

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
  runnerMeters: number[];
  /** コース中心から内ラチに向かって正。馬番順。 */
  runnerLanes: number[];
  fullLapsRemaining: number;
  /** 先頭2頭の鼻先の距離（メートル） */
  gapTop2: number;
}

export interface RaceCallbacks {
  onDirectionChange?: (direction: FieldDirection) => void;
  onTick?: (tick: RaceTick) => void;
  onBoardChange?: (visible: boolean) => void;
  onWinnerCross?: (winningSeconds: number) => void;
  onComplete?: () => void;
}

export interface NewsCallbacks {
  /** カット（segments の index）が切り替わった */
  onSegment?: (index: number, segment: NewsSegment) => void;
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
  /** 出走馬が変わってから新しい馬がそろうまで、番号は前のものなので、馬名でも見分ける */
  name: string;
  entering: boolean;
}

type Shot = "idle" | "paddockWide" | "paddockFollow" | "paddockEntry" | "gate" | RaceShot | "board";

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
/** スキップボタンがまだない暗転中に、スタジオの到着を待てる時間。 */
const NEWS_WAIT_MS = 3500;
const tripodStyle: ShotStyle = { fov: 24, roll: 0, shake: 0, follow: 8 };

const SHOT_STYLES: Record<Shot, ShotStyle> = {
  idle: { fov: 34, roll: 0, shake: 0, follow: 1.4 },
  // パドック中継: 全景はスタンド側の段々の上から、1 頭ずつの寄りは周回路の外から望遠で並走する
  paddockWide: { fov: 34, roll: 0, shake: 0, follow: 1.2 },
  // パドックの寄りは段々の上のカメラマンが手持ちで振る（次の馬へ振ると少し行き過ぎて戻す）
  paddockFollow: { fov: 22, roll: 0, shake: 0.002, follow: 3.6, damping: 0.98 },
  paddockEntry: { fov: 30, roll: 0, shake: 0.002, follow: 3.2, damping: 0.98 },
  gate: tripodStyle,
  start: tripodStyle,
  breakaway: tripodStyle,
  main: tripodStyle,
  firstTurn: tripodStyle,
  standPass: tripodStyle,
  backstretch: tripodStyle,
  backstretchClose: tripodStyle,
  thirdTurn: tripodStyle,
  fourthTurn: tripodStyle,
  headOn: tripodStyle,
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
// 騎手が並べない場合も、通常の入線では勝ち馬をしばらく追ってから掲示板に移る。
const WINNER_HOLD_SECONDS = 2.35;
/** 確定してから、電光掲示板を映し続ける時間 */
const BOARD_HOLD_AFTER_CONFIRM_SECONDS = 3;
/** 写真判定: 決勝写真をターフビジョンに映しておく秒数（この間は確定しない） */
const PHOTO_HOLD_SECONDS = 4.5;
/** 決勝写真の走行方向にも撮影センサーの縦方向と同じ縮尺を使う。 */
const PHOTO_PIXELS_PER_LENGTH = HORSE_LENGTH_UNITS * PhotoFinish.pixelsPerMeter;
/** 決勝写真の左端から、勝ち馬の鼻先までのピクセル */
const PHOTO_WINNER_PIXEL = 300;
/** 決勝写真を撮り始める何秒前から、映らない馬も省かずに描いておくか */
const PHOTO_LEAD_SECONDS = 0.5;
/** ターフビジョンの画面の中心（environment.ts の配置と合わせる） */
const BOARD_CENTER = new THREE.Vector3(VISION_BASE.x, VISION_CENTER_Y, VISION_BASE.z);
/** 先頭が発馬機からこれだけ離れたら、発馬機を片付ける（m） */
const GATE_CLEAR_DISTANCE = 250;
/** 太陽の向きから、馬群を追うシャドウマップの基底を作る。 */
const SHADOW_RIGHT = new THREE.Vector3(0, 1, 0).cross(SUN_DIRECTION).normalize();
const SHADOW_UP = SUN_DIRECTION.clone().cross(SHADOW_RIGHT);

/**
 * 馬名のラベルを置くレイヤー。シーン本体（レイヤー 0）とは別に、ポストプロセスの後から重ねて描く。
 * ターフビジョンの中継映像のカメラもレイヤー 0 しか映さないので、映像にラベルは出ない
 */
const LABEL_LAYER = 1;

/** 馬の体とパドックが届くのを待つ上限（ms）。過ぎたら、仮の体とコースの画で始める */
const PADDOCK_MS = 20000;
/** その後、空と写真が届くのを待つ上限（ms）。過ぎたら、届いたものだけで始める */
const LATE_ASSETS_MS = 3000;
/** 出走が決まってから騎手が乗るまで、残りの用意に 1 コマあたり使う時間（ms） */
const HURRY_MS = 30;
/** 裏の用意にこれより長くかかったら、フレームの間隔はレースの重さを表さない（ms） */
const NOTICEABLE_MS = 4;

const isSameHorse = (a: HorseSpec, b: HorseSpec) =>
  a.name === b.name && a.number === b.number && a.color === b.color && a.seed === b.seed && a.login === b.login;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 馬場状態ごとの水分（シェーダーの濡れ具合） */
const GOING_WETNESS: Record<TrackGoing, number> = { firm: 0, good: 0.35, yielding: 0.7, soft: 1 };

// ----- メインのシーン -----
export class RaceScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly courseEquipment = new THREE.Group();
  /** 映り込みに使う空。写真が届くまでは無く、待ちきれなければ計算で作った空を使う */
  private daylight: THREE.Texture | null = null;
  private readonly camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.45, 3000);
  private readonly composer: EffectComposer;
  private readonly compact = Math.min(window.innerWidth, window.innerHeight) < 600;
  private readonly raceImage = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: 4,
    depthTexture: new THREE.DepthTexture(1, 1),
  });
  private readonly bloom: UnrealBloomPass;
  private readonly labels: LayerOverlayPass;
  private readonly output: OutputPass;
  private readonly fog: DepthFogPass;
  private readonly blur: CinematicBlurPass;
  /** 馬群の位置（モーションブラーで、馬群が 1 フレームに進んだ分を求める） */
  private readonly flare: LensFlarePass;
  private readonly sun: THREE.DirectionalLight;
  private readonly hemisphere = new THREE.HemisphereLight("#c9e1ff", "#807059", 0.76);
  private readonly environment: Environment;
  private readonly contact = new GroundContact();
  private readonly dust = new HoofKickback(SUN_DIRECTION);
  private lastFrameAt: number | null = null;
  /** 遅い機械でだけ描画を軽くする調整役と、その判断に使う計測 */
  private readonly quality: QualityController;
  private readonly gpuTimer: GpuTimer;
  private loopTime = 0;
  private programCount = 0;
  private sampledShot: Shot = "idle";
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
  // 同じ馬群を別の撮影台から見たときの直前の構図を、カットのときだけ求める。
  private previousField: { root: { position: THREE.Vector3 } }[] = [];
  private previousDistances: number[] = [];
  private fieldInterval = 0;
  private readonly desiredPosVelocity = new THREE.Vector3();
  private readonly desiredLookVelocity = new THREE.Vector3();
  private readonly cinema: CinemaGradePass;
  private rafId = 0;
  private time = 0;

  private horses: HorseModel[] = [];
  private lanes: number[] = [];
  /**
   * 最初の画を出したか。それまでは何も描かず、画面には読み込み中の表示を残す。
   * コースはパドックの裏に隠れているので、描けば待ち時間が延びるだけになる
   */
  private isOnAir = false;
  /** 最初の画を描いたら解決し、組み立てに失敗したら拒否する。その前に片付けたら、どちらにもならない */
  readonly opened: Promise<void>;
  private announce!: { opened: () => void; failed: (error: unknown) => void };
  /** 頼まれた出走馬。1 頭ずつ組み、そろってから入れ替える */
  private readonly field = new StepQueue();
  /** 映っていないものの用意。出走までに済ませる */
  private readonly backstage = new StepQueue();
  /** ニュースのスタジオの用意。出走は待たせず、ニュースまでに済ませる */
  private readonly newsroom = new StepQueue();
  /** 最初の画が待つもの。どちらも失敗を拒否にはせず、届かないまま先へ進ませる */
  private readonly arrivals: Record<"paddock" | "daylight", Promise<void>>;
  private readonly shaders: ShaderWarmup;
  /** 裏の用意が、前のフレームを延ばしたかもしれないか */
  private wasHeldUp = false;
  private gate: StartingGate | null = null;
  /** Blender で作ったゲートのモジュール（読み込めるまでは簡易なゲート） */
  private gateModel: GateModel | null = null;
  private laneWidth = 1.7;
  private disposed = false;
  private isOpening = false;
  private isCourseOrdered = false;
  /** 組み終えて、ほかの馬がそろうのを待っている馬 */
  private readonly stable: HorseModel[] = [];
  private saddlecloth: Saddlecloth | null = null;
  /** Blender で作ったコースの標識・備品（読み込めるまでは手続き生成の簡易な標識） */
  private courseProps: CourseProps | null = null;
  /** コース全般の備品・車両・植栽・係員（course-extras.glb） */
  private courseExtras: CourseExtras | null = null;
  /** 走路に降りている鳩の群れ（馬群が近づくと飛び立つ） */
  private pigeons: Pigeons | null = null;
  /** 決勝写真（写真判定のカメラ） */
  private readonly photoFinish = new PhotoFinish();
  private lastProgramFeedTime = -Infinity;
  private readonly finishWarmTarget = new THREE.WebGLRenderTarget(32, 18, {
    type: THREE.HalfFloatType,
    samples: 4,
    depthTexture: new THREE.DepthTexture(32, 18),
  });
  private readonly finishStillTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
  /** 写真判定の画面に切り替えた時刻と、確定してよくなる時刻（接戦でなければ Infinity と 0） */
  private photoShownAt = Infinity;
  private photoUntil = 0;
  /** 会場の風（旗・尻尾・芝と木の揺れ） */
  private readonly wind: CourseWind;
  private tickets: TicketShower | null = null;
  private upset = false;
  /** 旗の布を動かす物理エンジン。WebAssembly を読み込むまでは頂点シェーダーで旗を揺らす */
  private softWorld: SoftBodyWorld | null = null;
  private readonly horseWind = new THREE.Vector3();
  private raceWindStart = 0;
  private get windTime() {
    return this.running || this.replay ? this.raceWindStart + this.raceT * this.secondsPerUnit : this.time;
  }
  private readonly contactHoof = new THREE.Vector3();
  private clothFlags: ClothFlags | null = null;
  private courseMarks = new THREE.Group();
  private readonly furlongs = new FurlongPoles();
  private courseDisposables: Array<{ dispose: () => void }> = [];
  private distanceMeters = 1600;
  private path = racePathFor("turf", 1600);
  private runningPath = runningPathFor("turf", 1600, this.path);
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
  private raceField: RaceField | null = null;
  private celebration: Celebration | null = null;
  private readonly clasp = new THREE.Vector3();
  private readonly otherShoulder = new THREE.Vector3();
  private spray: DirtSpray | null = null;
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
  private readonly fieldCenter = new THREE.Vector3();
  private readonly trackAhead = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  private speeds: number[] = [];
  private winnerCrossed = false;
  private postFinishTime = 0;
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
  fieldTurn = new FieldTurn();
  broadcastLeaderMeters = 0;
  private readonly screenAnchor = new THREE.Vector3();
  private readonly screenHeading = new THREE.Vector3();
  private lastCrossAt = 0;
  private resultBoardAt = Infinity;
  /** 電光掲示板のカメラから勝ち馬のカメラに戻す時刻 */
  private boardShotUntil = Infinity;
  // 中継映像のカメラ
  private videoCut: BroadcastCut | null = null;
  /** レース後のニュース（スタジオは最初に要ったときに読み込む） */
  private studio: NewsStudio | null = null;
  /** スタジオの天板や床に映り込む部屋 */
  private studioRoom: StudioRoom | null = null;
  private studioLoading: Promise<NewsStudio | null> | null = null;
  private newsTimer?: ReturnType<typeof setTimeout>;
  private news: {
    segments: NewsSegment[];
    ending: ReturnType<typeof planNewsEnding>;
    seconds: number;
    index: number;
    time: number;
    startedAt: number | null;
    callbacks: NewsCallbacks;
  } | null = null;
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
  private paddockStation = 0;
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
  /** このフレームの最後に、ターフビジョンの中継映像を描くか */
  private visionVideoDue = false;
  private readonly sight = new RunnerSight();

  constructor(private readonly container: HTMLElement) {
    // 画面に直接描くのは全画面の加工とニュースの平らな図版だけなので、キャンバス自体に深度はいらない。
    this.renderer = new THREE.WebGLRenderer({ antialias: false, depth: false, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // 1 本ごとにエラーの記録を GPU プロセスに問い合わせるので、開発中だけにする。最初の画だけで 80 本ある
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setOpaqueSort(compareOpaque);
    this.renderer.domElement.className = "race-stage-canvas";
    container.appendChild(this.renderer.domElement);
    this.quality = new QualityController(gpuName(this.renderer), loadQualityMode(), this.authoredQuality());
    this.gpuTimer = new GpuTimer(this.renderer);
    this.shaders = new ShaderWarmup(this.renderer, this.scene, this.camera, this.raceImage);

    const sunDir = SUN_DIRECTION;
    this.scene.environmentIntensity = 0.32;
    this.scene.add(this.hemisphere);
    this.sun = new THREE.DirectionalLight("#fff0d7", 3.35);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -36;
    this.sun.shadow.camera.right = 36;
    this.sun.shadow.camera.top = 36;
    this.sun.shadow.camera.bottom = -36;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 260;
    this.scene.add(this.sun, this.sun.target, this.contact.mesh);

    // 地面・スタンド・木・馬などのシェーダーが共有する 3D ノイズテクスチャ。マテリアルを作る前に用意する
    acquireNoise3D();
    // Worker で作り終えていれば、最初の馬を組み立てるまでに受け取れる
    void loadHorseSkin();
    // 芝の葉は本数が多いので、小さい画面（≒スマホ）では減らす
    this.environment = createEnvironment(sunDir, {
      // 葉を生やす範囲を広げた分だけ増やし、近くの密度は保つ
      grassBlades: this.compact ? 80000 : 210000,
      contact: this.contact,
      detailedTrees: !this.compact,
      backstage: this.backstage,
      shaders: this.shaders,
    });
    this.scene.add(this.environment.group, this.courseEquipment);
    this.wind = new CourseWind(this.environment.uniforms);
    this.courseEquipment.add(this.courseMarks);
    this.courseEquipment.add(this.dust.points);

    // MSAA と深度は立体を描く時だけ必要。全画面の加工は解決済みの色と
    // 元の深度を読み、色だけのバッファ2枚を交互に使う。
    this.composer = new EffectComposer(
      this.renderer,
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
      })
    );
    const scenePass = new Pass();
    scenePass.needsSwap = false;
    scenePass.setSize = (width, height) => this.raceImage.setSize(width, height);
    scenePass.render = renderer => {
      renderer.setRenderTarget(this.raceImage);
      renderer.render(this.scene, this.camera);
      if (
        this.shot !== "finish" ||
        !this.environment.vision.showsVideo ||
        this.time - this.lastProgramFeedTime < 1 / 25
      )
        return;
      this.environment.vision.copyBroadcast(renderer, this.raceImage);
      this.lastProgramFeedTime = this.time;
    };
    this.composer.addPass(scenePass);
    // 霧はブルームより前にかけて、霞んだ遠景が光りすぎないようにする
    this.fog = new DepthFogPass(this.camera, this.raceImage, {
      color: CLEAR_SKY.horizon,
      sunColor: "#ffd9a6",
      sunDirection: sunDir,
      density: 0.00043,
      heightFalloff: 0.03,
      start: 50,
      skyHaze: 0.1,
    });
    this.composer.addPass(this.fog);
    const depth = this.raceImage.depthTexture!;
    // ぶれとぼけは霧をかけた後、ブルームの前（ぼけた明るい所がブルームで自然ににじむように）
    this.blur = new CinematicBlurPass(this.camera, depth, this.compact ? 10 : 16);
    this.composer.addPass(this.blur);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.12, 0.38, 1.02);
    this.composer.addPass(this.bloom);
    // フレアはレンズで起きる現象なので、霧やブルームの後から足す
    this.flare = new LensFlarePass(this.camera, {
      sunDirection: sunDir,
      tint: "#ffe2b8",
      intensity: 0.27,
      depth: () => depth,
    });
    this.composer.addPass(this.flare);
    // 色調とレンズの周辺減光。馬名ラベルは後から描く
    this.cinema = new CinemaGradePass(this.camera, depth);
    this.composer.addPass(this.cinema);
    // 馬名のラベル（レイヤー 1）は霧・ぶれ・ぼけ・ブルームの後から重ねて、くっきり読めるようにする
    this.labels = new LayerOverlayPass(this.scene, this.camera, LABEL_LAYER);
    // 名前だけを描くときも照明の数を保つ。変わるたびに、three.js が次のフレームで全材質のプログラムを引き直す
    for (const light of [this.sun, this.hemisphere]) light.layers.enable(LABEL_LAYER);
    this.output = new OutputPass();
    this.composer.addPass(this.labels);
    this.composer.addPass(this.output);
    this.updateHorseLabels();

    // まずパドックを映す。コースは隠したまま、最初の画に要るものだけを先に取りに行く
    this.showPaddockEnvironment(true);
    this.arrivals = { paddock: this.loadPaddock(), daylight: this.loadDaylight() };
    this.opened = new Promise((opened, failed) => (this.announce = { opened, failed }));

    this.camera.position.copy(this.cameraBase);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  // ----- 読み込み -----

  /**
   * 最初の画まで。要るものがそろったらシェーダーをまとめて頼み、できあがってから描き始める。
   * 頼んでから待つ間と、中継の合間に、隠れているコースを用意する
   */
  private async open() {
    const patience = pause(PADDOCK_MS);
    await this.work(this.environment.buildSurroundings());
    // 馬の体が届く前に組むと、仮の体を作ってから差し替えることになる
    await Promise.race([loadHorseSkin(), patience]);
    await this.workOff(this.field);
    await Promise.race([this.arrivals.paddock, patience]);
    await Promise.race([this.arrivals.daylight.then(racePhotosReady), pause(LATE_ASSETS_MS)]);
    if (this.disposed) return;
    if (!this.daylight) this.setDaylight(createDaylightProbe(SUN_DIRECTION));
    if (this.paddock) this.enterPaddock(false);
    // 待っている間に出走馬が変わったら、新しい馬の分も頼み直す
    do {
      await this.workOff(this.field);
      if (!this.paddock) {
        // パドックを読み込めなければ、ゲートの前で待つコースの画で始める
        this.loadCourse();
        await this.workOff(this.backstage);
        if (this.disposed) return;
        this.showPaddockEnvironment(false);
        this.waitAtGate();
      }
      await this.work(this.shaders.askForPicture(this.composer.passes));
      if (this.disposed) return;
      this.loadCourse();
      while (!this.disposed && !this.shaders.isLinked) {
        // 組むものが無くなったら、間をあけて尋ねる。続けて尋ねても、作る側の手を取るだけになる
        await (this.backstage.isEmpty ? pause(0) : nextTask());
        this.backstage.step();
      }
      await this.work(this.shaders.prepareDraw());
    } while (!this.disposed && !this.field.isEmpty);
    if (this.disposed) return;
    this.isOnAir = true;
    // コースの画を用意している間に、待ちきれなかったパドックが届いた
    if (this.paddock && !this.isPaddockShot(this.shot)) this.enterPaddock(false);
  }

  /** 1 歩ごとに譲りながら進める。途中で片付けられたら、残りは行わない */
  private async work(steps: Iterable<void>) {
    const rest = steps[Symbol.iterator]();
    while (!this.disposed && !rest.next().done) await nextTask();
  }

  private async workOff(queue: StepQueue) {
    while (!this.disposed && !queue.isEmpty) {
      queue.step();
      await nextTask();
    }
  }

  private async loadDaylight() {
    try {
      const probe = await loadPhotographicDaylight(SUN_DIRECTION);
      if (this.disposed) {
        probe.dispose();
        return;
      }
      this.environment.setSkyMap(probe);
      this.setDaylight(probe);
    } catch (error) {
      console.warn("Could not load the outdoor light probe", error);
    }
  }

  /** three.js はどちらの空も同じ大きさの PMREM に直すので、写真が遅れて届いても、シェーダーは作り直しにならない */
  private setDaylight(probe: THREE.Texture) {
    this.scene.environment = probe;
    this.daylight?.dispose();
    this.daylight = probe;
  }

  private async loadPaddock() {
    try {
      const [models] = await Promise.all([loadPaddockModels(), volumesReady(PADDOCK_VOLUMES)]);
      if (this.disposed) return;
      const paddock = new Paddock(models, this.environment.uniforms);
      await this.work(paddock.build(models));
      if (this.disposed) {
        paddock.dispose();
        return;
      }
      this.paddock = paddock;
      receiveStandShadow(this.paddock.group, this.environment.uniforms);
      this.scene.add(this.paddock.group);
      if (this.paddockEntries) this.paddock.setEntries(this.paddockEntries.entries, this.paddockEntries.labels);
      // A fast start may already have taken the mounted field to the gate.
      // Register inactive walkers without moving or dismounting those horses.
      this.paddock.setActive(this.inPaddock);
      this.paddock.sync(this.horses, {
        replaced: new Map(),
        onLeft: horse => this.removeHorse(horse),
      });
      if (!this.isOnAir) return;
      if (this.inPaddock) this.enterPaddock(false);
      else this.showPaddockEnvironment(false);
    } catch (error) {
      console.warn("Failed to load paddock", error);
    }
  }

  /** コースと備品など、パドックには映らないもの。届いたものから、中継の合間に組む。2 回目からは何もしない */
  private loadCourse() {
    if (this.isCourseOrdered) return;
    this.isCourseOrdered = true;
    const receive = <T>(name: string, arrival: Promise<T>, take: (model: T) => void) => {
      arrival
        .then(model => {
          if (!this.disposed) take(model);
        })
        .catch(error => console.warn(`Failed to load ${name}`, error));
    };
    this.environment.loadCourse();
    this.shaders.add(this.dust.points);
    this.backstage.add("tickets", () => {
      this.tickets = new TicketShower(this.environment.ticketThrowers);
      this.courseEquipment.add(this.tickets.mesh);
      this.shaders.add(this.tickets.mesh);
    });
    receive("starting gate model", loadGateModel(), model => {
      this.gateModel = model;
      this.backstage.add("starting gate", () => this.rebuildGate(true));
    });
    receive("course props", loadCoursePropModels(), models => {
      this.backstage.add("course props", () => {
        this.courseProps = new CourseProps(models, SUN_DIRECTION);
        this.courseProps.setClothFlags(this.clothFlags);
        this.requestCourseMarks();
      });
    });
    receive("course extras", loadCourseExtraModels(), models => {
      this.backstage.add("course extras", () => this.buildExtras(models));
    });
    receive("pigeons", loadPigeonModel(), model => {
      this.backstage.add("pigeons", () => {
        this.pigeons = new Pigeons(model);
        this.pigeons.reset(this.startX, this.path);
        this.courseEquipment.add(this.pigeons.group);
        this.shaders.add(this.pigeons.group);
      });
    });
    // 重力は 9.8m/s² を 1m ≒ 1.5 単位に直した値
    const physics = SoftBodyWorld.create(9.8 * 1.5).then(world => {
      // 画面を閉じた後に届いたら、WebAssembly 側のメモリーを返すだけにする
      if (this.disposed) world.dispose();
      return world;
    });
    receive("physics engine", physics, world => {
      this.softWorld = world;
      this.clothFlags = new ClothFlags(world, this.wind);
      this.courseEquipment.add(this.clothFlags.group);
      this.courseProps?.setClothFlags(this.clothFlags);
      this.courseExtras?.setClothFlags(this.clothFlags);
      // 旗を物理の布で組み直す
      this.requestCourseMarks();
    });
  }

  private *buildExtras(models: CourseExtraModels) {
    const extras = new CourseExtras(models, this.environment.uniforms, SUN_DIRECTION);
    this.courseExtras = extras;
    extras.setClothFlags(this.clothFlags);
    yield* extras.build();
    yield;
    extras.layout(this.startX, this.path);
    yield;
    if (this.gate) {
      extras.placeGateCrew(this.gate.group, this.lanes, this.laneWidth, this.halfWidth);
      this.shaders.add(this.gate.group);
    }
    this.courseEquipment.add(extras.group);
    receiveStandShadow(extras.group, this.environment.uniforms);
    this.shaders.add(extras.group);
    this.warmLateScenery();
  }

  // ----- 公開 API -----

  getRacingSilks() {
    return this.horses.map(horse => horse.silkBadge);
  }

  /**
   * 出走馬とコース（距離）をセットする。レース前の状態（パドック）に戻る。
   * パドックを映している間は、新しい馬がそろうまで今の馬が周回を続ける。最初の 1 回で読み込みを始める
   */
  setField(specs: HorseSpec[], distanceMeters: number) {
    this.field.add("field", () => this.gatherField(specs, distanceMeters));
    if (!this.isOpening) {
      this.isOpening = true;
      this.open().catch(this.announce.failed);
    } else if (this.isOnAir && (!this.isInPaddock() || this.mounting)) this.field.finish();
  }

  /** 足りない馬を 1 歩に 1 頭ずつ組み、そろったら入れ替える */
  private *gatherField(specs: HorseSpec[], distanceMeters: number) {
    const known = [...this.horses, ...this.stable];
    for (const spec of specs) {
      if (known.some(horse => isSameHorse(horse.spec, spec))) continue;
      const horse = this.createHorse(spec);
      this.stable.push(horse);
      if (this.isOnAir) this.shaders.ask(horse.root);
      yield;
    }
    this.takeField(specs, distanceMeters);
  }

  private createHorse(spec: HorseSpec) {
    const horse = new HorseModel(spec);
    if (this.saddlecloth) horse.setSaddlecloth(this.saddlecloth);
    receiveStandShadow(horse.root, this.environment.uniforms);
    horse.root.visible = false;
    this.scene.add(horse.root);
    return horse;
  }

  /**
   * 馬は名前で見分けて使い回し、新しい参加者の馬はパドックの入口から入ってきて、いなくなった参加者の馬は出ていく。
   * 馬番や色が変わった馬（前の参加者が抜けて番号が繰り上がった馬など）は作り直すが、パドックの位置は引き継ぐ
   */
  private takeField(specs: HorseSpec[], distanceMeters: number) {
    const wasInPaddock = this.isOnAir && this.isInPaddock();
    this.stopRace();
    this.distanceMeters = distanceMeters;
    this.path = racePathFor(this.surface, distanceMeters);
    this.runningPath = runningPathFor(this.surface, distanceMeters, this.path);
    this.broadcastPlan = null;
    this.startX = FINISH_X - distanceMeters * WORLD_PER_METER;
    const pool = new Map<string, HorseModel[]>();
    for (const horse of this.horses) pool.set(horse.spec.name, [...(pool.get(horse.spec.name) ?? []), horse]);
    const replaced = new Map<HorseModel, HorseModel>();
    const next = specs.map(spec => {
      const old = pool.get(spec.name)?.shift();
      if (old && isSameHorse(old.spec, spec)) return old;
      const waiting = this.stable.findIndex(horse => isSameHorse(horse.spec, spec));
      const horse = waiting < 0 ? this.createHorse(spec) : this.stable.splice(waiting, 1)[0];
      horse.root.visible = true;
      if (old) replaced.set(horse, old);
      return horse;
    });
    const removed = [...pool.values()].flat();
    // 組んでいる間に頼み直されて、出番の無くなった馬
    this.stable.splice(0).forEach(horse => this.removeHorse(horse));
    this.horses = next;
    this.fieldInterval = 0;
    this.previousField = next.map(() => ({ root: { position: new THREE.Vector3() } }));
    this.previousDistances = next.map(() => 0);
    this.updateHorseLabels();
    this.setLanes(specs.length);
    this.placeAtGate();
    if (this.paddock) {
      // まだ映していない間に替わった馬は、出入りを見せずに並べる
      if (!wasInPaddock) this.paddock.setActive(false);
      // いなくなった馬はパドックが片付ける（映っている間は出ていき終えてから、映っていなければすぐ）
      this.paddock.sync(next, {
        replaced,
        onLeft: horse => this.removeHorse(horse),
      });
    } else {
      removed.forEach(horse => this.removeHorse(horse));
    }
    for (const horse of next) this.backstage.add(`rider ${horse.root.uuid}`, () => this.tailorRider(horse));
    for (const old of replaced.values()) this.removeHorse(old);
    this.buildCourse();
    if (this.visionInfo) this.setVision(this.visionInfo);
    this.enterPaddock(!wasInPaddock);
  }

  /** 騎手を仕立てる。騎乗合図までは映らないので、中継の合間に先に済ませておく */
  private *tailorRider(horse: HorseModel) {
    let parts = horse.tailor();
    for (; !parts; parts = horse.tailor()) yield;
    for (const part of parts) {
      receiveStandShadow(part, this.environment.uniforms);
      this.shaders.add(part);
    }
  }

  private showRiders() {
    for (const horse of this.horses) {
      // 仕立てが間に合わなかった騎手はその場で済ませ、シェーダーは描く前にまとめて頼む
      for (const part of horse.mount()) {
        receiveStandShadow(part, this.environment.uniforms);
        this.shaders.ask(part);
      }
      horse.setJockeyVisible(true);
    }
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
    this.field.finish();
    // 馬が止まって騎手が乗るまでに、残りのシェーダーをまとめて作らせておく
    this.shaders.finish();
    this.paddock?.stopAll();
    this.mountAt = this.time + 0.9;
    this.mounting = true;
    this.notifyPaddockFocus(null);
    this.setShot("paddockWide");
  }

  /** パドックの掲示板に出す出走馬の情報 */
  setPaddockEntries(entries: PaddockEntry[], labels: PaddockBoardLabels) {
    this.paddockEntries = { entries, labels };
    if (this.inPaddock) this.applyWeighIn();
    this.paddock?.setEntries(entries, labels);
  }

  // History advances while the finish is still on screen. Hold the
  // racing weight through the replay until the next parade.
  private applyWeighIn() {
    this.horses.forEach((horse, i) => {
      const entry = this.paddockEntries?.entries[i];
      if (entry?.number === horse.spec.number && entry.name === horse.spec.name) horse.setWeight(entry.weight);
    });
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
      this.runningPath = runningPathFor(surface, this.distanceMeters, this.path);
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
    this.updateDaylight();
    this.fog.setDensityScale(1 + wetness * 0.6);
    this.fog.setColors(
      new THREE.Color(CLEAR_SKY.horizon).lerp(new THREE.Color(OVERCAST_SKY.horizon), overcast),
      new THREE.Color("#ffd9a6").lerp(new THREE.Color("#c4c7cb"), overcast)
    );
    this.flare.setIntensityScale(lerp(1, 0.08, overcast));
  }

  private updateDaylight() {
    const paddock = this.isPaddockShot(this.shot);
    const cloudy = overcastAmount(GOING_WETNESS[this.going]);
    this.contact.setOvercast(cloudy);
    const lerp = THREE.MathUtils.lerp;
    // 開けた走路では、曇天でも空全体から反射光が回り込む。
    // On a clear track the sun models the shoulder and casts a distinct
    // shadow. Keep the reflected sky on the coat in the backlit run-out.
    this.sun.intensity = paddock ? lerp(3.35, 0.65, cloudy) : lerp(4.74, 0.95, cloudy);
    this.hemisphere.intensity = paddock ? lerp(0.76, 1.12, cloudy) : lerp(0.74, 1.69, cloudy);
    this.scene.environmentIntensity = paddock ? lerp(0.32, 0.25, cloudy) : lerp(0.37, 0.43, cloudy);
  }

  /** 会場の風（向きと強さ）。旗のなびき方・尻尾の流れ・芝と木の揺れが変わる */
  setWind(wind: RaceWind) {
    this.wind.set(wind);
    this.dust.setWind(wind);
  }

  setSaddlecloth(design: Saddlecloth) {
    this.saddlecloth = design;
    for (const horse of [...this.horses, ...this.stable]) horse.setSaddlecloth(design);
  }

  /** ターフビジョンに出すレースの情報（着順や時計はシーンがレースの進み具合から決める） */
  setVision(info: VisionInfo) {
    this.visionInfo = info;
    this.courseProps?.setFinishBanner(info, this.distanceMeters);
    this.environment.vision.setInfo({ ...info, distanceMeters: this.distanceMeters });
  }

  /** カウントダウン用のカメラへ。全馬の枠入りが終わったので、ゲートの前面の枠入り確認ランプを点ける */
  showGate() {
    this.setShot("gate");
    this.gate?.setLamp(true);
  }

  /** Build the running lines and allocate the finish camera while the horses are in the stalls. */
  prepareRace(race: RaceSimulation, upset = false) {
    this.sizeFinishStillTarget();
    this.winnerSeconds = winningTimeSeconds(this.distanceMeters, this.surface, this.going, Math.random() * 2 - 1);
    this.secondsPerUnit = this.winnerSeconds / Math.max(0.1, winnerTime(race));
    this.raceRate = 1 / this.secondsPerUnit;
    const field = new RaceField(
      race,
      this.horses.map(h => runningStyleFor(h.spec.name)),
      this.distanceMeters,
      this.winnerSeconds,
      this.lanes,
      this.halfWidth
    );
    this.raceField = field;
    this.horses.forEach((horse, i) => {
      horse.gaitSeed = (horse.spec.seed ^ field.gaitSeed(i)) >>> 0;
    });
    let line: RunningLine = field;
    try {
      line = resolveRaceLanes(field, this.distanceMeters, this.winnerSeconds, this.lanes, this.halfWidth);
    } catch (error) {
      console.warn("Failed to resolve race lanes; using planned lines", error);
    }
    this.racingLine = line;
    this.celebration = planCelebration(race, line, field.finishSeconds, this.halfWidth);
    // Locate the last turn for each runner, even if a replay opens past
    // the turn or a long race crosses the straight more than once.
    const exit = (this.surface === "dirt" ? NAKAYAMA_DIRT : NAKAYAMA_INNER).straightStart;
    this.horses.forEach((horse, i) => {
      let low = 0,
        high = this.winnerSeconds + 15;
      for (let j = 0; j < 20; j++) {
        const mid = (low + high) / 2;
        const x = this.rootXAt(this.startX + field.distanceAt(i, mid), i);
        if (x < exit) low = mid;
        else high = mid;
      }
      horse.homeStraight.plan(horse.gaitSeed, field.strideTimeAt(i, high), exit - this.startX);
    });
    this.spray =
      this.surface === "dirt"
        ? new DirtSpray(
            this.horses.length,
            this.winnerSeconds,
            (i, t) => {
              // Compare all runners in a common frame, even when an outside
              // runner has covered fewer metres of sand than its neighbour.
              const x = this.rootXAt(this.startX + field.distanceAt(i, t), i);
              return raceSurfaceAt(this.surface, this.path, x, line.lateralAt(i, t)) === "dirt" ? x - this.startX : 0;
            },
            (i, t) => line.lateralAt(i, t)
          )
        : null;
    // 決勝写真: 勝ち馬はレース内部時刻 winnerTime でゴールするので、その少し前から撮る
    const unitsPerTime = (FINISH_X - this.startX) / Math.max(0.1, winnerTime(race));
    const timePerPixel = HORSE_LENGTH_UNITS / unitsPerTime / PHOTO_PIXELS_PER_LENGTH;
    const finish = this.path.pointAt(FINISH_X);
    this.warmFinishBroadcast(upset);
    // Allow a small tolerance for sub-frame interpolation of the two measured crossing times.
    const second = race.order[1];
    const limitSeconds = (((PHOTO_MARGIN_LENGTHS + 0.08) * HORSE_LENGTH_UNITS) / unitsPerTime) * this.secondsPerUnit;
    const needsSensor =
      second !== undefined &&
      this.racingLine.distanceAt(second, this.winnerSeconds + limitSeconds) >= this.distanceMeters;
    if (needsSensor) {
      for (const horse of this.horses)
        horse.root.traverse(object => {
          if (object instanceof THREE.Mesh) object.layers.enable(FINISH_RUNNER_LAYER);
        });
      this.scene.traverse(object => {
        if (object instanceof THREE.Light) object.layers.enable(FINISH_RUNNER_LAYER);
      });
    }
    const hidden = [this.courseMarks, this.courseExtras?.group].filter(object => object !== undefined);
    const gateRunner = this.horses[race.winner];
    this.photoFinish.start(
      this.renderer,
      this.scene,
      needsSensor && gateRunner
        ? {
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
          }
        : null,
      hidden
    );
  }

  // The course props can arrive after the warm-up. Draw them once out of
  // sight, rather than when the final straight comes into view.
  private warmLateScenery() {
    if (!this.racingLine || !this.courseExtras) return;
    const previous = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.finishWarmTarget);
      this.courseExtras.drawWithFinishScenery(() => this.renderer.render(this.scene, this.camera));
    } finally {
      this.renderer.setRenderTarget(previous);
    }
  }

  /** Compile and upload the final straight's scenery and its depth materials during the gate setup. */
  private warmFinishBroadcast(upset: boolean) {
    const camera = this.camera.clone();
    const plan = this.getBroadcastPlan();
    const prev = this.renderer.getRenderTarget();
    const sunOrigin = this.sun.position.clone();
    const targetOrigin = this.sun.target.position.clone();
    const dir = SUN_DIRECTION;
    // The paper is invisible until the first throw, about a second before
    // the winner crosses. Draw one instance into the offscreen target so
    // its shader and texture are resident before the countdown.
    const slips = this.tickets?.mesh;
    // Prime the airborne debris and wet splash before a turf-to-dirt transition.
    // The instanced pools are empty at the gate, so this leaves no visible marks.
    const hiddenPools = this.dust.points.children.filter(mesh => !mesh.visible);
    try {
      for (const mesh of hiddenPools) mesh.visible = true;
      for (const station of [plan.cuts[plan.cuts.length - 1], plan.winner]) {
        if (slips) {
          slips.visible = upset && station !== plan.winner;
          slips.count = Math.min(1, slips.instanceMatrix.count);
        }
        const at = this.path.pointAt(FINISH_X + (station === plan.winner ? 25 : -18));
        camera.position.copy(station.position);
        camera.fov = 32;
        camera.updateProjectionMatrix();
        camera.lookAt(at.x, at.y + 1.5, at.z);
        this.sun.target.position.set(at.x, at.y + 1.5, at.z);
        this.sun.position.copy(this.sun.target.position).addScaledVector(dir, 120);
        this.renderer.setRenderTarget(this.finishWarmTarget);
        const draw = () => this.renderer.render(this.scene, camera);
        if (this.courseExtras && station !== plan.winner) this.courseExtras.drawWithFinishScenery(draw);
        else draw();
      }
      this.environment.vision.copyBroadcast(this.renderer, this.finishWarmTarget);
      // Three uploads the geometry on first draw. Keep that out of the recording.
      // Drawing a half-made studio would link all the rest of its shaders while
      // the screen is black. The first race defers assembly until the finish.
      if (this.studio?.isReady) {
        this.renderer.setRenderTarget(this.finishWarmTarget);
        this.renderer.render(this.studio.scene, this.studio.camera);
      }
    } finally {
      if (slips) slips.visible = false;
      for (const mesh of hiddenPools) mesh.visible = false;
      this.sun.position.copy(sunOrigin);
      this.sun.target.position.copy(targetOrigin);
      this.renderer.setRenderTarget(prev);
    }
  }

  startRace(race: RaceSimulation, callbacks: RaceCallbacks, upset: boolean) {
    if (!this.racingLine) this.prepareRace(race, upset);
    this.upset = upset;
    this.race = race;
    this.raceT = 0;
    this.running = true;
    this.winnerCrossed = false;
    this.postFinishTime = 0;
    this.completed = false;
    this.resetFinishStill();
    this.callbacks = callbacks;
    this.raceWindStart = this.time;
    this.fieldTurn = new FieldTurn();
    this.broadcastLeaderMeters = 0;
    this.resetFinishState();
    this.lastLiveFrameAt = performance.now();
    this.gate?.open();
    this.setShot("start");
  }

  /** 出走の前に、全馬をゲートに収める（パドックから騎手を乗せて移る） */
  resetToGate() {
    // 開いてすぐに出走を押されると、用意が残っている。暗転している間に済ませる
    this.field.finish();
    this.backstage.finish();
    this.stopRace();
    this.inPaddock = false;
    this.paddock?.setActive(false);
    this.showPaddockEnvironment(false);
    this.dust.reset();
    this.mountAt = Infinity;
    this.mounting = false;
    this.showRiders();
    this.shaders.finish();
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
    // 馬名を重ねないときはシーンの再走査を省き、色調補正と同時に画面に出す。
    this.labels.enabled = this.output.enabled = labels;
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

  /** 画質の選び方。次に開いたときまで残すのは呼ぶ側（saveQualityMode） */
  setQualityMode(mode: QualityMode) {
    this.quality.setMode(mode);
    this.sizeImage();
  }

  /** いまの画質の段と直近の計測（調査とベンチマーク用の写し） */
  get qualityState() {
    return this.quality.snapshot();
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
    this.applyWeighIn();
    this.mountAt = Infinity;
    this.mounting = false;
    if (!this.paddock) {
      if (this.isOnAir) this.waitAtGate();
      return;
    }
    for (const horse of this.horses) {
      horse.groundGrade = 0;
      horse.setJockeyVisible(false);
    }
    if (reset || !this.paddock.isActive) this.paddock.setActive(true);
    this.showPaddockEnvironment(true);
    if (!this.isPaddockShot(this.shot)) this.setShot("paddockWide", true, true);
  }

  /** パドックが無いときのレース前。騎手を乗せて、ゲートの前で待つ */
  private waitAtGate() {
    this.showRiders();
    this.setShot("idle", true, true);
  }

  private showPaddockEnvironment(active: boolean) {
    this.courseEquipment.visible = !active;
    this.environment.setPaddockView(active);
  }

  private isPaddockShot(shot: Shot) {
    return shot === "paddockWide" || shot === "paddockFollow" || shot === "paddockEntry";
  }

  private notifyPaddockFocus(horse: HorseModel | null, entering = false) {
    const key = horse ? `${horse.spec.number}:${horse.spec.name}:${entering}` : "";
    if (key === this.lastPaddockFocus) return;
    this.lastPaddockFocus = key;
    this.paddockListener?.(horse && { number: horse.spec.number, name: horse.spec.name, entering });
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
        this.notifyPaddockFocus(entering, true);
      }
      return;
    }
    const focus = this.paddockFocus;
    const isFocusGone = this.shot !== "paddockWide" && (!focus || !this.horses.includes(focus));
    if (this.shot === "paddockEntry" && focus && !isFocusGone) {
      this.setShot("paddockFollow");
      this.notifyPaddockFocus(focus);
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
    // 同じ三脚から隣の馬へ振れるときだけパンする。芝生を横切る大移動はカットでつなぐ。
    this.paddockFocus = sorted[this.paddockFollowIndex];
    const isPanning =
      this.shot === "paddockFollow" &&
      this.paddockStation === this.followStation(this.paddockFocus) &&
      this.paddockSubjectPrev.distanceTo(this.paddockFocus.root.position) < 16;
    this.setShot("paddockFollow", !isPanning, true);
    if (isPanning) this.paddockOperator.retarget();
    this.notifyPaddockFocus(this.paddockFocus);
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

  /** 出走操作までニュース専用の素材は要求しない。遅れて届いた一式は次のレースでも使う。 */
  prepareNews(): Promise<NewsStudio | null> {
    this.studioLoading ??= this.loadNews().catch(error => {
      if (this.disposed) return null;
      console.warn("Failed to load news studio", error);
      // 次のレースでもう一度読み込めるようにする
      this.studioLoading = null;
      return null;
    });
    return this.studioLoading;
  }

  private async fetchNewsModel(file: string) {
    const unpack = await fetchModel(file);
    if (this.disposed) throw new Error("Scene disposed while fetching " + file);
    // ここで展開すると騎乗やレースの中継を止める。各ファイルを一歩ずつ処理する。
    return new Promise<Awaited<ReturnType<typeof unpack>>>((resolve, reject) => {
      this.newsroom.add(
        file,
        () => {
          try {
            resolve(unpack());
          } catch (error) {
            reject(error);
          }
        },
        () => reject(new DOMException("Discarded " + file, "AbortError"))
      );
    });
  }

  private prepareNewsStep() {
    const afterFinish = this.winnerCrossed || this.news;
    if (!afterFinish) return;
    if (!this.studio?.prepareStep()) this.newsroom.step();
  }

  private async loadNews() {
    const { NewsStudio, StudioRoom, loadNewsModels } = await import("./newsStudio");
    // 画面を閉じた後に読み込むと、スタジオの 3D テクスチャの中身を片付ける機会がもうない
    if (this.disposed) return null;
    const models = await loadNewsModels({ read: file => this.fetchNewsModel(file), deferCrew: true });
    if (this.disposed) return null;
    this.studioRoom ??= new StudioRoom(this.renderer, this.finishWarmTarget);
    while (!this.disposed && !this.studioRoom.isReady) await pause(20);
    if (this.disposed) return null;
    // 部屋を描くのは、中継のコマの外で済ませる
    const light = this.studioRoom.draw();
    const assembly: Generator<void, NewsStudio | null> = NewsStudio.assemble(this.renderer, models, light);
    const built = new Promise<NewsStudio | null>((ready, failed) => {
      this.newsroom.add(
        "studio",
        function* () {
          try {
            ready(yield* assembly);
          } catch (error) {
            failed(error);
          }
        },
        () => {
          ready(null);
          assembly.return(null);
        }
      );
    });
    // もうニュースの時間なら、合間を待たずに組む
    if (this.news) this.newsroom.finish();
    const studio = await built;
    if (!studio) return null;
    if (this.disposed) {
      studio.dispose();
      return null;
    }
    studio.setSize(Math.max(1, this.container.clientWidth), Math.max(1, this.container.clientHeight));
    this.studio = studio;
    return studio;
  }

  /**
   * レース後のニュースを始める。スタジオに切り替え、segments の順にカットを進め、VTR のカットではゴール前をリプレイする
   */
  startNews(segments: NewsSegment[], info: NewsWallInfo, callbacks: NewsCallbacks) {
    this.stopNews();
    const news = { segments, ending: planNewsEnding(), seconds: 0, index: -1, time: 0, startedAt: null, callbacks };
    this.news = news;
    const giveUp = () => {
      // 待つのをやめるのはこの放送だけ。取得中のスタジオは破棄しない。
      if (this.news !== news || this.disposed) return;
      this.stopNews();
      callbacks.onEnd?.();
    };
    const empty = segments.length === 0;
    if (empty) return giveUp();
    const deadline = performance.now() + NEWS_WAIT_MS;
    this.newsTimer = setTimeout(giveUp, NEWS_WAIT_MS);
    this.newsroom.finish();
    void this.prepareNews().then(studio => {
      // 読み込んでいる間に止められた / 別のニュースが始まった
      const cancelled = this.news !== news || this.disposed;
      if (cancelled) return;
      // 同期的なデコードの直後はタイマーより先に Promise の継続が走る。
      const expired = performance.now() >= deadline;
      if (!studio || expired) return giveUp();
      clearTimeout(this.newsTimer);
      studio.setInfo(info);
      this.enterNewsSegment(0);
    });
  }

  /** ニュースを途中でやめて競馬場に戻る（onEnd は呼ばない） */
  stopNews() {
    if (!this.news) return;
    clearTimeout(this.newsTimer);
    this.news = null;
    this.studio?.setOnAir(false);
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
    this.environment.vision.setFinishFrame(this.finishStillTarget.texture);
    this.finishStillState = "captured";
  }

  private developFinishStill() {
    this.finishStillState = "reading";
    const generation = this.finishStillGeneration;
    const { width, height } = this.finishStillTarget;
    const pixels = new Uint8Array(width * height * 4);
    void this.renderer
      .readRenderTargetPixelsAsync(this.finishStillTarget, 0, 0, width, height, pixels)
      .then(() => {
        if (!this.disposed && generation === this.finishStillGeneration && !this.finishPhoto) {
          this.storeFinishStill(pixels, width, height);
        }
      })
      .catch(() => {
        // The result screen can still read the original GPU frame on demand.
        if (!this.disposed && generation === this.finishStillGeneration && !this.finishPhoto)
          this.finishStillState = "readError";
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
    clearTimeout(this.newsTimer);
    this.news = null;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.field.clear();
    this.backstage.clear();
    this.newsroom.clear();
    this.shaders.dispose();
    pauseLevels();
    for (const horse of [...this.horses, ...this.stable]) horse.dispose();
    this.gate?.dispose();
    releaseGateDetail();
    this.courseDisposables.forEach(d => d.dispose());
    this.environment.dispose();
    this.daylight?.dispose();
    this.dust.dispose();
    this.contact.dispose();
    this.sun.shadow.dispose();
    this.tickets?.dispose();
    this.bloom.dispose();
    this.fog.dispose();
    this.blur.dispose();
    this.flare.dispose();
    this.cinema.dispose();
    this.output.dispose();
    this.courseProps?.dispose();
    this.furlongs.dispose();
    this.courseExtras?.dispose();
    this.pigeons?.dispose();
    // 物理のボディを消してから物理エンジンを片付ける
    this.clothFlags?.dispose();
    this.softWorld?.dispose();
    this.photoFinish.dispose();
    this.gpuTimer.dispose();
    this.finishWarmTarget.dispose();
    this.finishStillTarget.dispose();
    this.studio?.dispose();
    this.studioRoom?.dispose();
    this.paddock?.dispose();
    this.composer.dispose();
    this.raceImage.dispose();
    releaseNoise3D();
    releaseHorseSkin();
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
      horse.groundGrade = gradeAt(this.path, this.startX, this.lanes[i], this.trackAhead);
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
    clearTimeout(this.newsTimer);
    this.news = null;
    this.replay = null;
    this.resetFinishState();
    this.running = false;
    this.upset = false;
    this.race = null;
    this.racingLine = null;
    this.raceField = null;
    this.celebration = null;
    this.spray = null;
    this.winnerCrossed = false;
    this.completed = false;
    this.resetFinishStill();
    this.excitement = 0;
    this.callbacks = {};
  }

  /** 頭数・距離・馬場に合わせてコースを組み直す。パドックの裏に隠れている間は、中継の合間に回す */
  private buildCourse() {
    this.environment.setRailCourse(this.surface, this.distanceMeters);
    this.backstage.add("starting gate", () => this.rebuildGate());
    this.requestCourseMarks();
    if (this.isOnAir && !this.isInPaddock()) this.backstage.finish();
  }

  private requestCourseMarks() {
    this.backstage.add("course marks", () => {
      this.buildCourseMarks();
      // 発走地点の係員と車も置き直している。旗の布は、竿とは別にワールド座標で置いてある
      for (const part of [this.courseMarks, this.courseExtras?.group, this.clothFlags?.group]) {
        if (part) this.shaders.add(part);
      }
    });
  }

  /** 決勝線はゴール板の鏡の中心。走路には帯を描かず、芝や砂の蹄跡をそのまま残す。 */
  private buildCourseMarks() {
    const distanceMeters = this.distanceMeters;
    this.courseProps?.releaseInstances();
    this.courseDisposables.forEach(d => d.dispose());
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

    // ゲート車・係員・救急車は発走地点に合わせて置き直す
    this.courseExtras?.layout(this.startX, this.path);
    if (this.courseExtras) receiveStandShadow(this.courseExtras.group, this.environment.uniforms);
    // 発走位置も含めて200mごとに置く。備品の読み込み前後で標識を同じ位置に保つ。
    for (const { remaining, face } of furlongLayout(this.path, this.surface, distanceMeters)) {
      const pole = this.furlongs.pole(remaining, face);
      placeTrackside(
        pole,
        this.path,
        FINISH_X - remaining * WORLD_PER_METER,
        this.halfWidth + 1.1,
        Math.PI,
        1.1,
        this.surface === "turf" ? "dirt" : undefined
      );
      this.courseMarks.add(pole);
    }
    if (this.courseProps) {
      this.placeCourseProps(this.courseProps, distanceMeters);
      receiveStandShadow(this.courseMarks, this.environment.uniforms);
      return;
    }

    // glb を読み込むまでの簡易な標識。柱と標識の板は屋外で風雨にさらされた塗装（うっすら錆）
    const paintedWhite = track(
      createRustyMetalMaterial({ paint: "#ffffff", rust: 0.12, scale: 2, roughness: 0.45, metalness: 0.1 })
    );
    const red = track(
      createRustyMetalMaterial({ paint: "#d32f2f", rust: 0.12, scale: 2, roughness: 0.4, metalness: 0.1 })
    );
    // ゴール板は内ラチ側だけ（スタンド側のカメラから馬越しに見える）
    const finish = this.path.pointAt(FINISH_X);
    const pole = add(new THREE.CylinderGeometry(0.1, 0.1, 5, 10), paintedWhite);
    pole.position.set(finish.x, finish.y + 2.5, finish.z + this.halfWidth + 1.2);
    const disc = add(new THREE.CylinderGeometry(0.9, 0.9, 0.08, 32), red);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(finish.x, finish.y + 4.6, finish.z + this.halfWidth + 1.2);
    receiveStandShadow(this.courseMarks, this.environment.uniforms);
  }

  /**
   * Blender で作った標識・備品を置く。glb は +Z が走路側なので、内馬場側（走路の +Z 側）に置くものは半回転させる
   */
  private placeCourseProps(props: CourseProps, distanceMeters: number) {
    // 置き場所はコース上の位置（x = s、z = 横位置）。周回コースの形に沿って、位置と向きを決める
    const place = (
      object: THREE.Object3D,
      x: number,
      z: number,
      infield: boolean,
      radius = 1.1,
      path: CoursePath = this.path
    ) => {
      object.position.y = 0;
      placeTrackside(object, path, x, z, infield ? Math.PI : 0, radius);
      this.courseMarks.add(object);
    };
    // ゴール板は内ラチのすぐ内側、ゴール線の真横（スタンド側のカメラから馬越しに見える）
    props.setFinishBanner(this.visionInfo, distanceMeters);
    place(props.finishPost(), FINISH_X, this.halfWidth + 1.5, true);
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
    this.gate = new StartingGate(
      this.lanes,
      this.laneWidth,
      this.gateModel,
      this.horses.map(horse => horse.spec.number)
    );
    placeOnTrack(this.gate.group, this.startX, 0, 0, this.path);
    placeStallWear(this.environment.uniforms, this.gate.group, this.lanes, this.laneWidth);
    this.courseExtras?.placeGateCrew(this.gate.group, this.lanes, this.laneWidth, this.halfWidth);
    this.courseEquipment.add(this.gate.group);
    receiveStandShadow(this.gate.group, this.environment.uniforms);
    if (previous) {
      if (keepState) {
        this.gate.copyStateFrom(previous);
        this.gate.group.visible = previous.group.visible;
      }
      this.shaders.ask(this.gate.group);
      this.courseEquipment.remove(previous.group);
      previous.dispose();
    } else this.shaders.add(this.gate.group);
  }

  /** 描画先をいまの画質の段に合わせる。カメラには触れないので、カットの途中で段が変わっても画角は動かない。 */
  private sizeImage() {
    const { width, height, pixelRatio, samples, shadowSize } = this.quality.settings;
    this.renderer.setDrawingBufferSize(width, height, pixelRatio);
    const canvas = this.renderer.domElement;
    // Warm the same MSAA/depth layout used by the first televised finish frame.
    for (const target of [this.raceImage, this.finishWarmTarget]) {
      if (target.samples === samples) continue;
      // Three only reallocates for a new size, and a tier may change the samples alone.
      target.dispose();
      target.samples = samples;
    }
    // All passes, including depth and lens blur, use physical pixels.
    this.composer.setSize(canvas.width, canvas.height);
    // 光のにじみだけは一定の画角で処理する。元の画や影、レンズの解像度は維持する。
    const glow = Math.min(1, 1152 / canvas.width, 648 / canvas.height);
    this.bloom.setSize(Math.round(canvas.width * glow), Math.round(canvas.height * glow));
    const shadow = this.sun.shadow;
    shadow.mapSize.setScalar(shadowSize);
    shadow.map?.setSize(shadowSize, shadowSize);
    // 決勝写真のセンサーは、影を描き直さずに本線より先に描く。作り直した影の描画先をそのまま使わせると、
    // 深度だけが元の大きさで確保され、次に大きさが変わるまで影が消える。
    this.renderer.shadowMap.needsUpdate = true;
    if (this.racingLine && !this.winnerCrossed) this.sizeFinishStillTarget();
    this.studio?.setSize(width, height);
  }

  /** 既定の画質。いまの枠の大きさと画面の密度から決まる */
  private authoredQuality(): QualitySettings {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const { pixelRatio, samples } = liveResolution(
      width,
      height,
      window.devicePixelRatio,
      this.compact,
      this.renderer.capabilities.maxTextureSize
    );
    const shadowSize = height * pixelRatio > 1350 ? 3072 : 2048;
    return { width, height, pixelRatio, samples, shadowSize, blurTaps: this.compact ? 10 : 16, visionEvery: 2 };
  }

  private resize() {
    this.quality.fit(this.authoredQuality());
    this.sizeImage();
    const { width, height } = this.quality.settings;
    this.camera.aspect = width / height;
    this.camera.fov = this.shotFov(this.shot);
    this.camera.updateProjectionMatrix();
  }

  private setShot(shot: Shot, cut = true, force = false) {
    if (this.shot === shot && !force) return;
    if (this.shot === "pullUp" && shot !== "pullUp") this.camera.clearViewOffset();
    if ((this.shot === "board") !== (shot === "board")) this.callbacks.onBoardChange?.(shot === "board");
    this.shot = shot;
    this.updateDaylight();
    this.shotTime = 0;
    // パドック中継のカットの長さ。寄りは、手で振って次の馬に収まるまで（2 秒ほど）を含める
    if (this.isPaddockShot(shot)) {
      this.paddockCutLength = shot === "paddockWide" ? 5 + Math.random() * 2 : 4.8 + Math.random() * 2.4;
    }
    this.updateHorseLabels();
    if (cut) {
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
      const tracking = !force && (this.running || !!this.replay) && this.primeTripod();
      this.camera.updateProjectionMatrix();
      if (tracking) {
        this.camera.lookAt(this.lookAt);
        this.camera.updateMatrixWorld();
      }
      this.blur.markCut(tracking ? this.camera : undefined);
    }
  }

  private syncCoats() {
    this.scene.updateMatrixWorld();
    const { wetMirror } = this.environment;
    if (this.surface === "dirt" && GOING_WETNESS[this.going] > 0.35 && !this.isInPaddock()) {
      wetMirror.update(this.horses, this.camera.position, this.path, this.trackX, this.trackZ);
    } else {
      wetMirror.clear();
    }
    this.aimSight();
    for (const horse of this.horses) {
      const { position } = horse.root;
      const seen = this.sight.sees(position),
        casting = this.sight.seesShadow(position) && !isSheltered(position);
      horse.syncCoatSpace(this.camera, this.renderer.domElement.height, seen);
      horse.setDrawn(seen || casting, casting);
      this.aimDetail(horse);
    }
    for (const horse of this.horses) {
      if (!horse.seen || !horse.root.visible) continue;
      for (const other of this.horses) {
        if (other !== horse && other.root.visible) horse.shadeBeside(other);
      }
    }
    const distance = (horse: HorseModel) => horse.root.position.distanceToSquared(this.camera.position);
    [...this.horses].sort((a, b) => distance(a) - distance(b)).forEach((horse, rank) => horse.setDrawOrder(rank));
  }

  /** このフレームで馬を映すカメラをそろえる。どれにも映らない馬は、見た目だけの計算と描画を省く */
  private aimSight() {
    const { sight, photoFinish } = this;
    // 決勝写真のセンサーは全馬を撮り、影は 1 つ前のフレームのものを使う。撮り始める少し前から、誰も省かない
    const exposing = this.running && !this.replay && !photoFinish.done;
    sight.begin(exposing && photoFinish.xAt(this.raceT + PHOTO_LEAD_SECONDS * this.raceRate) > 0);
    sight.watch(this.camera);
    this.frameCount += 1;
    this.visionVideoDue = this.isVisionVideoDue();
    if (this.visionVideoDue) sight.watch(this.environment.vision.camera);
  }

  /** 馬のメッシュを、このフレームで写すカメラと影の、それぞれの解像度に見合う細かさにする */
  private aimDetail(horse: HorseModel) {
    const { vision } = this.environment;
    if (this.visionVideoDue) horse.aimDetail(vision.camera, vision.videoHeight);
    for (const sensor of this.photoFinish.cameras) horse.aimDetail(sensor, PHOTO_VIEW_HEIGHT);
    // 1 頭を見せるカットでは、その馬も影も、作り込んだとおりに描く
    if (this.isOperatedShot(this.shot)) return;
    const isPortrait = this.shot === "winner";
    horse.aimDetail(this.camera, this.renderer.domElement.height, isPortrait);
    const { camera, mapSize } = this.sun.shadow;
    if (!isPortrait) horse.detail.cast(this.camera, (camera.right - camera.left) / mapSize.x);
  }

  /** 競馬場を、このフレームで写すすべてのカメラから描く */
  private drawCourse() {
    this.syncCoats();
    // syncCoats が全部の行列をそろえた。写すカメラごとに、また計算させない
    this.scene.matrixWorldAutoUpdate = false;
    if (this.quality.isStruggling) this.gpuTimer.begin();
    if (this.running && !this.replay) this.photoFinish.capture(this.renderer, this.scene, this.raceT);
    this.composer.render();
    if (this.visionVideoDue) this.environment.vision.renderVideo(this.renderer, this.scene);
    this.gpuTimer.end();
    this.scene.matrixWorldAutoUpdate = true;
    // 影を落とすかどうかを見て頼むシェーダー（prepareNext）や、ループの外の描画、出走馬から外れて歩き去る馬には、
    // この判定を残さない
    for (const horse of this.horses) {
      horse.setDrawn(true);
      horse.detail.rest();
    }
  }

  private loop = () => {
    this.rafId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const elapsed = (now - (this.lastFrameAt ?? now)) / 1000;
    this.lastFrameAt = now;
    if (!this.isOnAir) return;
    this.adaptQuality(elapsed * 1000);
    const dt = Math.min(0.1, elapsed);
    this.time += elapsed;
    this.updateNews();
    this.update(dt);
    // ニュースのスタジオを映している間は、競馬場は動かすだけで描かない（VTR のカットでは競馬場を映す）
    const studio = this.studio;
    const onAir = !!this.news && this.news.index >= 0;
    studio?.setOnAir(onAir);
    const inStudio = studio && onAir && !this.replay;
    if (inStudio) {
      studio.frameInterval(document.hidden ? 0 : elapsed);
      studio.update(this.news?.time ?? 0);
      studio.render();
      // 録画はニュースの最後まで続ける（スタジオも同じキャンバスに描いている）
      this.frameListener?.(this.renderer.domElement);
      this.markNewsFrame();
      return;
    }
    this.drawCourse();
    this.frameListener?.(this.renderer.domElement);
    this.markNewsFrame();
    if (this.finishPhotoPending) {
      this.finishPhotoPending = false;
      this.captureFinishStill();
    } else if (this.finishStillState === "captured" && this.completed) {
      // The board reads the GPU texture directly. Wait for confirmation
      // before copying and flipping the pixels for the news studio, so
      // the readback cannot interrupt the pan following the winner.
      this.developFinishStill();
    }
    this.loopTime = performance.now() - now;
    this.announce.opened();
    // 簡略メッシュを作る Worker は CPU を 1 つ使う。用意が済むまでは譲り、出走が決まったら、レースに間に合うよう急ぐ
    if (this.mounting || (this.backstage.isEmpty && this.shaders.isIdle)) resumeLevels();
    this.prepareNext();
  };

  /**
   * 映っていないものの用意を 1 歩だけ進める。シェーダーを待つ間に次を組むので、作る側の手も空かない。
   * 画質を見極めている間は休む
   */
  private prepareNext() {
    const from = performance.now();
    if (this.mounting && !this.backstage.isEmpty) {
      // 出走が決まったら急ぐ。騎手が乗るまでに組めるだけ組み、シェーダーはまとめて頼んでおく
      while (!this.backstage.isEmpty && performance.now() - from < HURRY_MS) this.backstage.step();
      this.shaders.finish();
    } else if (!this.field.isEmpty) {
      // 新しい馬は、毛色や白斑によってはまだ無いシェーダーを使う。できるまで外で待たせ、今いる馬の足を止めない
      if (this.shaders.isLinked) this.field.step();
    } else if (!this.quality.isDeciding && !this.shaders.step()) {
      if (!this.backstage.isEmpty) this.backstage.step();
      else this.prepareNewsStep();
    }
    this.wasHeldUp =
      performance.now() - from > NOTICEABLE_MS || this.shaders.isInTheWay || !!this.studio?.shaders.isInTheWay;
  }

  /**
   * 前のフレームの重さを調整役に渡し、段が変わったら描画先を作り直す。大きさを変えるとキャンバスは空になるので、
   * 描く前に呼ぶ。入線したフレームは同じ loop() の中で写真に写すので、その間に大きさが変わることもない。
   */
  private adaptQuality(interval: number) {
    const programCount = this.renderer.info.programs?.length ?? 0;
    // 読み込み中・シェーダーを作ったフレーム・ニュースのスタジオ・裏のタブでは、間隔がレースの重さを表さない。
    // 裏の用意は、手間取ったフレームだけを除く。遅い機械ほど長く続くので、終わるまで待つと軽くするのが遅れる。
    const isLoading = this.wasHeldUp || (this.inPaddock && !this.paddock);
    // 確定の後も数えない。流しのカットは全馬とスタンドが一度に入り、レース中のどのカットより重いことがある。
    const isOver = this.shot === "board" || this.shot === "pullUp";
    const live = !this.running ? "calm" : this.shot === this.sampledShot ? "shot" : "cut";
    const isChanged = this.quality.frame({
      interval,
      js: this.loopTime,
      gpu: this.gpuTimer.read(),
      eligible: !isLoading && !isOver && !this.news && !document.hidden && programCount === this.programCount,
      // 入線のカットは一番見られるところなので、描画先を作り直して引っかけない。
      moment: this.news || this.shot === "finish" ? "locked" : live,
    });
    this.programCount = programCount;
    this.sampledShot = this.shot;
    if (isChanged) this.sizeImage();
  }

  /** 馬のレース内部での位置（単位） */
  private horseProgress(i: number, raceTime = this.raceT): number {
    if (!this.race || !this.racingLine) return 0;
    return (this.racingLine.distanceAt(i, raceTime * this.secondsPerUnit) / this.distanceMeters) * this.race.target;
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
  private moveHorses(
    progresses: number[],
    order: number[],
    leaderFraction: number,
    dt: number,
    realDt: number,
    seek = false
  ) {
    const target = this.race?.target ?? 1;
    const courseLength = FINISH_X - this.startX;
    const elapsed = this.raceT * this.secondsPerUnit;
    const drive = THREE.MathUtils.smootherstep(leaderFraction, 0.7, 0.82);
    this.fieldInterval = seek ? 0 : dt;
    for (let i = 0; i < this.horses.length; i++) this.previousDistances[i] = this.trackX[i];
    this.placeRunners(progresses, elapsed, this.trackX, this.trackZ);
    this.horses.forEach((horse, i) => {
      this.previousField[i].root.position.copy(horse.root.position);
      const fraction = progresses[i] / target;
      const raw = this.startX + fraction * courseLength;
      const x = this.trackX[i],
        z = this.trackZ[i];
      const speed = dt > 0 ? (x - this.prevWorldX[i]) / dt : 0;
      // フレーム時間の揺らぎだけ吸収する軽い平滑化
      this.speeds[i] += (speed - this.speeds[i]) * (1 - Math.exp(-realDt * 12));
      this.prevWorldX[i] = x;

      // コース上の位置を周回コースの形へ写し、走る向きへ向ける
      const p = this.runningPath.pointAt(x, z, this.trackPoint);
      horse.root.position.set(p.x, p.y, p.z);
      reflectionTrackPlane(horse.reflectionTrack, p, z, this.halfWidth);
      // The same tangent is used at 30/60/120 Hz and when seeking into a replay.
      // Differencing this frame against the previous display frame twisted a horse at cuts.
      const lateralSpeed = this.racingLine
        ? (this.racingLine.lateralAt(i, elapsed + 0.05) - this.racingLine.lateralAt(i, elapsed - 0.05)) / 0.1
        : 0;
      const yaw = Math.atan2(lateralSpeed, Math.max(1, speed));
      horse.root.rotation.y = Math.atan2(-p.dirZ, p.dirX) - THREE.MathUtils.clamp(yaw, -0.16, 0.16);

      // Read the bend over several metres so the rider's balance depends on the
      // track and speed, including the first frame after a replay cut.
      const previewMetres = 8;
      const ahead = this.runningPath.pointAt(x + previewMetres, z, this.trackAhead);
      const bend = Math.atan2(p.dirX * ahead.dirZ - p.dirZ * ahead.dirX, p.dirX * ahead.dirX + p.dirZ * ahead.dirZ);
      const lateralAcceleration = (this.speeds[i] ** 2 * bend) / previewMetres;
      const turnLean = THREE.MathUtils.clamp(0.6 * Math.atan(lateralAcceleration / 9.81), -0.15, 0.15);

      const rank = order.indexOf(i);
      const runOut = THREE.MathUtils.smootherstep(x + HORSE_NOSE_REACH - FINISH_X, 0, 65);
      const effort = THREE.MathUtils.lerp(0.2, Math.max(0, 1 - rank / 4), drive) * (1 - runOut);
      horse.groundGrade = gradeAt(this.runningPath, x, z, this.trackAhead);
      horse.setKickback(
        dirtMetresRun(this.surface, this.path, this.startX, x, z),
        GOING_WETNESS[this.going],
        this.spray?.at(i, elapsed) ?? 0
      );
      horse.finishAlignment = 1 - THREE.MathUtils.smootherstep(Math.abs(raw - FINISH_X), 0.48, 7.5);
      // Share the runner's break with the rider, leg contacts and kickback.
      // Race timing, camera and position continue on the official clock.
      const strideTime = this.raceField?.strideTimeAt(i, elapsed) ?? elapsed;
      horse.update(
        Math.min(dt, 0.12),
        this.speeds[i],
        effort,
        raw > FINISH_X ? undefined : strideTime,
        turnLean,
        runOut,
        x - this.startX,
        elapsed
      );
      const landings = this.surface === "dirt" && GOING_WETNESS[this.going] > 0.35 ? horse.hoofLandings : 0;
      if (!seek && (horse.hoofStrikes || landings) && this.speeds[i] > 1.5) {
        // 離地を検出したフレームで蹄がすでに浮いていても、砂煙は踏み跡から上げる。
        const dirX = Math.cos(horse.root.rotation.y),
          dirZ = -Math.sin(horse.root.rotation.y);
        for (let leg = 0; leg < 4; leg++) {
          const bit = 1 << leg;
          if (!((horse.hoofStrikes | landings) & bit)) continue;
          const sole = horse.getFootprint(leg, this.contactHoof);
          const x0 = p.x + dirX * sole.x - dirZ * sole.z;
          const z0 = p.z + dirZ * sole.x + dirX * sole.z;
          // Feet can straddle the turf/dirt boundary in the chute.
          const along = (x0 - p.x) * p.dirX + (z0 - p.z) * p.dirZ;
          const across = (z0 - p.z) * p.dirX - (x0 - p.x) * p.dirZ;
          const surface = raceSurfaceAt(this.surface, this.path, x + along, z + across);
          const y0 = p.y + horse.groundGrade * along;
          if (landings & bit) this.dust.land(x0, y0, z0, this.speeds[i], dirX, dirZ, horse.groundGrade, surface);
          if (horse.hoofStrikes & bit)
            this.dust.emit(x0, y0, z0, this.speeds[i], dirX, dirZ, surface, horse.groundGrade);
        }
      }
    });
    const after = elapsed - this.winnerSeconds;
    if (this.race && after > 0) {
      this.horses[this.race.winner].finishRider.salute(after);
      if (this.celebration && after < this.celebration.end) this.poseCelebration(this.celebration, after);
    }
    if (this.courseProps && order.length) {
      // 先頭が入れ替わるたびに中継台のカメラが振れないよう、先団の中央を追う。
      const count = Math.min(order.length, 3);
      this.fieldCenter.set(0, 0, 0);
      for (let i = 0; i < count; i++) this.fieldCenter.add(this.horses[order[i]].root.position);
      this.fieldCenter.divideScalar(count);
      this.fieldCenter.y += 1.55;
      this.courseProps.followField(this.fieldCenter, seek ? 0 : realDt);
    }
  }

  private poseCelebration(plan: Celebration, t: number) {
    const winner = this.horses[plan.winner].finishRider;
    const weight =
      easeBetween(t, plan.meet - 0.68, plan.meet + 0.09) * (1 - easeBetween(t, plan.meet + 1.32, plan.meet + 2.02));
    if (weight <= 0) return;
    const partner = this.horses[plan.partner].finishRider;
    const side = plan.side,
      opposite = side === 1 ? -1 : 1;
    winner.turnToPartner(side, weight);
    partner.turnToPartner(opposite, weight);
    winner.shoulderPosition(side, this.clasp);
    partner.shoulderPosition(opposite, this.otherShoulder);
    this.clasp.lerp(this.otherShoulder, 0.5);
    const p = this.runningPath.pointAt(this.trackX[plan.winner], 0, this.trackPoint);
    this.clasp.x += p.dirX * 0.18;
    this.clasp.z += p.dirZ * 0.18;
    this.clasp.y += 0.035 + 0.046 * Math.sin((t - plan.meet) * 7.4);
    winner.shake(side, this.clasp, weight);
    partner.shake(opposite, this.clasp, weight);
  }

  /** レース内部時刻 t の位置へ馬を飛ばす（リプレイの始まりと終わり）。速さも t の時点の速さにそろえる */
  private jumpHorsesTo(race: RaceSimulation, t: number) {
    this.dust.reset();
    const target = race.target;
    const step = 1 / 60;
    this.raceT = t;
    const before = t - step * this.raceRate;
    const progresses = this.horses.map((_, i) => this.horseProgress(i));
    const preceding = this.horses.map((_, i) => this.horseProgress(i, before));
    this.placeRunners(preceding, before * this.secondsPerUnit, this.prevWorldX, this.trackZ);
    this.placeRunners(progresses, t * this.secondsPerUnit, this.trackX, this.trackZ);
    this.horses.forEach((horse, i) => {
      this.speeds[i] = (this.trackX[i] - this.prevWorldX[i]) / step;
      horse.setTailAtCut(this.speeds[i]);
    });
    const order = this.currentOrder(progresses);
    this.moveHorses(progresses, order, Math.min(1, (progresses[order[0]] ?? 0) / target), step, step, true);
  }

  // ----- レース後のニュース -----

  /** Start the shot clock after its first rendered frame, including first-use shader compilation. */
  private markNewsFrame() {
    const news = this.news;
    if (!news || news.index < 0) return;
    if (news.startedAt === null) news.startedAt = performance.now();
    // スタジオのコマでは競馬場の prepareNext() を通らない。VTR後に届いたADも
    // カンペや締めに間に合うよう、待ちがある間だけ描画後に一歩進める。
    const pending = !this.replay && (!this.newsroom.isEmpty || this.studio?.preparingCrew);
    if (pending) this.prepareNewsStep();
  }

  /** ニュースのカットを時間で進める。最後のカットが終わったら競馬場に戻る */
  private updateNews() {
    const news = this.news;
    if (!news || news.index < 0) return;
    if (news.startedAt === null) return;
    news.time = (performance.now() - news.startedAt) / 1000;
    if (news.time < news.seconds) return;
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
    // 追加演出の尺をカンペの残り秒数に混ぜない。
    const score = segment.id === "closing" ? news.ending() : undefined;
    const airing = this.studio?.setSegment(segment, remaining, score) ?? segment;
    news.seconds = airing.seconds;
    if (segment.shot === "vtr") this.startReplay(segment.seconds);
    else this.stopReplay();
    news.callbacks.onSegment?.(index, airing);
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
    const crossed = final ? [...this.finishOrder] : this.finishOrder.filter(i => this.crossTimes[i] <= this.raceT);
    const margins = crossed
      .slice(1)
      .map((horse, k) => (labels ? marginLabel(lengthsBetween(crossed[k], horse), labels) : ""));
    const finished = new Set(crossed);
    this.environment.vision.setState({
      mode: final ? "result" : "live",
      placings: crossed,
      times: crossed.map(i => formatRaceTime(this.crossTimes[i] * this.secondsPerUnit)),
      margins,
      finalTime: crossed.length > 0 ? formatRaceTime(this.winnerSeconds) : "",
      clock: formatRaceClock(Math.min(this.raceT, winnerTime(race)) * this.secondsPerUnit),
      liveOrder: [...crossed, ...order.filter(i => !finished.has(i))],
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
    // 描画・物理は最大0.1秒刻みでも、追走カメラは馬と同じ時間だけ進める。
    let trackingDt = realDt;
    let leaderHorse: HorseModel | undefined;

    if (race && this.replay) {
      dt = this.updateReplay(race, realDt);
      trackingDt = dt;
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
      trackingDt = raceSeconds;
      this.raceT += raceSeconds * this.raceRate;
      // 時計と馬の位置は同じフレームの値で判定する。
      const progresses = this.horses.map((_, i) => this.horseProgress(i));
      const order = this.currentOrder(progresses);
      const leader = progresses[order[0]] ?? 0;
      const second = progresses[order[1]] ?? 0;
      const leaderFraction = Math.min(1, leader / target);
      const gapTop2 = ((leader - second) * this.distanceMeters) / target;
      this.excitement = Math.min(1, Math.max(this.excitement * 0.98, leaderFraction * leaderFraction));

      this.moveHorses(progresses, order, leaderFraction, raceSeconds, realDt);

      // 発馬機はスタートしたら片付ける（周回コースでは、2 周目以降に馬が発馬機の所をもう一度通る）。
      // 実際はトラクターで引いて外へ出すが、馬群が離れて画面に映らなくなってから消す
      if (this.gate?.group.visible && this.leaderX() - this.startX > GATE_CLEAR_DISTANCE) {
        this.gate.group.visible = false;
      }
      leaderHorse = this.horses[order[0]];
      this.broadcastLeaderMeters = leaderFraction * this.distanceMeters;
      this.recordCrossings(race);

      const crossingNow = !this.winnerCrossed && this.raceT >= winnerTime(race);
      if (crossingNow || (!this.winnerCrossed && this.time - this.lastTickAt >= 0.1 - 1e-6)) {
        this.lastTickAt = this.time;
        this.callbacks.onTick?.({
          order,
          leaderFraction,
          remainingMeters: Math.max(0, Math.round(this.distanceMeters * (1 - leaderFraction))),
          elapsedSeconds: Math.min(this.raceT, winnerTime(race)) * this.secondsPerUnit,
          speedKph: (this.speeds[order[0]] ?? 0) * 3.6,
          runnerLanes: this.trackZ.slice(),
          runnerMeters: progresses.map(value => (value * this.distanceMeters) / target),
          fullLapsRemaining: Math.floor((this.distanceMeters * (1 - leaderFraction)) / this.path.circumference),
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
      // Register a pending photo before testing for confirmation on this same frame.
      this.updateVisionState(order, race);
      if (this.winnerCrossed) {
        // 着順掲示板に切り替わったら掲示板を映し、確定してしばらくしたら勝ち馬に戻す
        const saluteDone = this.postFinishTime >= (this.celebration?.end ?? FINISH_HOLD_SECONDS + WINNER_HOLD_SECONDS);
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
        const settled = allFinished && this.time - this.lastCrossAt > CONFIRM_AFTER_LAST_SECONDS;
        if (
          !this.completed &&
          saluteDone &&
          this.time >= this.photoUntil &&
          this.postFinishTime > POST_FINISH_SECONDS &&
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

      if (this.winnerCrossed && this.postFinishTime >= FINISH_HOLD_SECONDS && this.shot === "finish") {
        this.setShot("winner");
      }
    } else {
      // パドックで周回している間は、パドックが馬を歩かせる
      if (!this.paddock?.isActive) {
        const waitingInStalls = this.shot === "gate";
        this.horses.forEach(horse => horse.update(dt, 0, 0, waitingInStalls ? -1 : undefined));
      }
      this.excitement *= 0.98;
    }

    this.paddock?.update(dt, this.time);
    this.contact.update(this.horses, this.runningPath, this.trackX, this.trackZ, this.isInPaddock());
    if (this.time >= this.mountAt) {
      this.mountAt = Infinity;
      this.showRiders();
    }
    this.updatePaddockCuts();

    this.stepPhysics(dt);
    this.environment.update(this.windTime, this.excitement, this.running ? this.leaderX() : this.startX, this.path);
    if (this.courseEquipment.visible) {
      this.gate?.update(dt);
      this.courseProps?.update(this.time);
      this.courseExtras?.update(this.time, this.running ? this.raceT * this.secondsPerUnit : 0);
      this.pigeons?.update(dt, this.running ? this.leaderX() : -Infinity);
      this.dust.update(dt);
      const finishSeconds = this.upset && race ? (this.raceT - winnerTime(race)) * this.secondsPerUnit : -100;
      this.environment.setFinishSeconds(finishSeconds);
      this.tickets?.update(finishSeconds, this.wind);
      this.environment.vision.update();
    }
    this.updateCamera(this.isBroadcastShot(this.shot) ? trackingDt : realDt);
    if (leaderHorse && !this.completed && this.shot !== "board") this.updateFieldDirection(leaderHorse);
    this.updateVideoCamera(realDt);
    this.updateBlur(realDt);
    const cinemaTarget = this.replay ? 0.42 : 0.32;
    this.cinemaAmount += (cinemaTarget - this.cinemaAmount) * (1 - Math.exp(-realDt * 1.5));
    const broadcast = !this.isPaddockShot(this.shot);
    const focus = broadcast && this.shot !== "board" ? this.camera.position.distanceTo(this.lookAt) : 0;
    // 太陽に向いているほど手前の馬体に露出を合わせる。画面の平均輝度を
    // 追う方式と違い、白いラチや紙吹雪が横切っても明るさが揺れない。
    const sunAngle = focus > 0 ? (this.lookAt.dot(SUN_DIRECTION) - this.camera.position.dot(SUN_DIRECTION)) / focus : 0;
    const sunshine = THREE.MathUtils.smoothstep(this.sun.intensity, 0.95, 4);
    const backlight = THREE.MathUtils.smoothstep(sunAngle, 0.09, 0.63) * sunshine;
    const shade = focus > 0 ? THREE.MathUtils.smoothstep(standShadeMargin(this.lookAt), -3.5, 3.5) * sunshine : 0;
    this.cinema.setAmount(this.cinemaAmount, broadcast, focus, backlight, shade, sunshine);
  }

  private updateFieldDirection(leader: HorseModel) {
    this.camera.updateMatrixWorld();
    this.screenAnchor.copy(leader.root.position);
    this.screenAnchor.y += 1.5;
    this.screenAnchor.applyMatrix4(this.camera.matrixWorldInverse);
    this.screenHeading
      .set(1, 0, 0)
      .applyQuaternion(leader.root.quaternion)
      .transformDirection(this.camera.matrixWorldInverse);
    const direction = fieldDirectionInView(this.screenAnchor, this.screenHeading, this.fieldTurn.direction);
    const changed = this.fieldTurn.face(direction, performance.now());
    if (changed) this.callbacks.onDirectionChange?.(direction);
  }

  /** 同じ地点の風をたてがみ、尾、勝負服に渡す。旗は布の物理でなびく。 */
  private stepPhysics(dt: number) {
    for (const horse of this.horses) {
      horse.setWind(this.wind.sample(horse.root.position, this.windTime, this.horseWind));
    }
    if (!this.softWorld || dt <= 0) return;
    if (this.courseEquipment.visible) this.clothFlags?.beforeStep(dt, this.windTime);
    this.softWorld.step(dt);
    if (this.courseEquipment.visible) this.clothFlags?.afterStep();
  }

  /**
   * ぶれとぼけの設定。ピントは注視点に合わせ、寄りのカットほど背景を大きくぼかす。
   */
  private updateBlur(dt: number) {
    const paddock = this.isPaddockShot(this.shot);
    const moving = this.running || !!this.replay;
    this.blur.temporalSampling = !this.compact && moving && this.shot !== "board" && this.shot !== "pullUp";
    this.blur.setRunners(moving ? this.horses : [], dt);
    this.blur.samples = this.quality.settings.blurTaps;
    // 足りていない機械では、次のレースで段が下がっても間に合うよう、軽い版を先に作っておく。
    this.blur.preparesLight = !moving && this.quality.isStruggling;
    const focusDistance = this.camera.position.distanceTo(this.lookAt);
    const airlight = paddock || this.shot === "board" ? 0 : 0.52;
    // スタンドから向正面までの光路も含め、馬群の少し手前までを薄い空気の層にする。
    this.fog.setClearDistance(paddock ? 50 : Math.max(16, focusDistance * 0.81), airlight);
    if (this.isOperatedShot(this.shot)) {
      this.updatePaddockFocus();
      return;
    }
    const broadcast = this.isBroadcastShot(this.shot);
    // 画面内の馬の大きさに合わせて露光を変える。寄りでは首を振る瞬間も
    // 目やハミが読めるようにし、引きでは馬場の流れを残す。
    const portrait = this.shot === "winner";
    const fieldHeight = 2 * focusDistance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) * 0.5);
    const exposure = 0.23 + 0.24 * THREE.MathUtils.smoothstep(fieldHeight, 3.8, 13);
    this.blur.setSettings({
      shutter: !moving ? 0.06 : portrait ? 0.31 : exposure,
      // 馬に寄っても芝と蹄の軌跡を残し、入線後の追走では露光を少し短くする。
      panShutter: moving && this.shot !== "board" ? (portrait ? 0.41 : 0.54) : undefined,
      tracking: moving && !portrait && this.shot !== "board",
      focusDistance,
      fieldHeight: broadcast ? fieldHeight : undefined,
      focusRange: broadcast ? undefined : Math.max(5, focusDistance * 0.14),
      // 近すぎる物体でサンプルが疎になっても、ラチや支柱が点列に分かれない上限。
      maxCoc: broadcast
        ? 0.0092
        : this.shot === "board"
          ? 0.0045
          : 0.001 + 0.0043 * (1 - THREE.MathUtils.smoothstep(this.camera.fov, 5, 26)),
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
      shutter: 0.06 + 0.1 * this.paddockPanAmount,
      tracking: false,
      focusDistance: this.paddockOperator.focusDistance,
      focusRange: Math.max(1.9, distance * 0.055),
      maxCoc: 0.007,
    });
  }

  /** パドックの寄りと入場のカットは、カメラマンが手で操作する */
  private isOperatedShot(shot: Shot) {
    return shot === "paddockFollow" || shot === "paddockEntry";
  }

  /** カットの画角（パドックの寄りと入場は、カメラマンが合わせたズーム） */
  private shotFov(shot: Shot) {
    if (shot === "board" || this.isBroadcastShot(shot)) return this.broadcastFov;
    // 馬がこちらに近づくときも、ズーム操作の遅れで蹄が画面から切れないようにする。
    // パンの途中は次の馬ではなく、現在レンズが向いている位置で画角を制限する。
    if (shot === "paddockFollow") {
      const halfHeight = Math.max(1.83, 2.2 / this.camera.aspect);
      const distance = this.cameraBase.distanceTo(this.lookAt);
      const safeFov = THREE.MathUtils.radToDeg(2 * Math.atan2(halfHeight, distance));
      return Math.max(this.paddockOperator.fov, safeFov);
    }
    if (shot === "paddockEntry") return this.paddockOperator.fov;
    return this.styleFov(shot);
  }

  /** 内側の芝生に置いた3台から、引き手と馬が斜め前から見える位置を選ぶ。 */
  private followStation(horse: HorseModel) {
    const ahead = horse.root.position.x - PADDOCK_CENTER.x + 16 * Math.cos(horse.root.rotation.y);
    return THREE.MathUtils.clamp(Math.round(ahead / 24), -1, 1) * 24;
  }

  /** カメラマンに渡す、今の馬とカメラの様子 */
  private operatorFrame(horse: HorseModel, camera: THREE.Vector3): OperatorFrame {
    const p = horse.root.position;
    // 蹄と耳の上下に歩く余白を残す。縦長の画面では馬体と引き手の横幅を優先。
    const halfHeight = this.shot === "paddockEntry" ? 4.6 : Math.max(1.94, 2.28 / this.camera.aspect);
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

  /** 抽選順で記録し、時刻は馬の鼻先が決勝線を通る表示上の時計に合わせる。 */
  private recordCrossings(race: RaceSimulation) {
    if (!this.raceField) return;
    const previousCount = this.finishOrder.length;
    for (let rank = previousCount; rank < race.order.length; rank++) {
      const horse = race.order[rank];
      const crossedAt = horse === race.winner ? winnerTime(race) : this.raceField.finishSeconds[horse] * this.raceRate;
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
      if (!photo || second === undefined || this.postFinishTime < (this.celebration?.end ?? FINISH_HOLD_SECONDS))
        return;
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
      .map(index => ({ index, x: this.photoFinish.xAt(this.crossTimes[index]) }))
      .filter(mark => mark.x >= 0 && mark.x <= 1);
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
    const liveOrder = [...this.finishOrder, ...order.filter(i => !finished.has(i))];
    // The post-race shot may outlast the result delay. Keep the live feed
    // until the photo appears instead of flashing provisional results first.
    const waitingForPhoto = photo && this.photoShownAt === Infinity;
    const results = this.completed || (!waitingForPhoto && this.time >= this.resultBoardAt);
    this.environment.vision.setState({
      mode: results ? "result" : this.time >= this.photoShownAt ? "photo" : "live",
      placings: [...this.finishOrder],
      times: this.finishOrder.map(i => formatRaceTime(this.crossTimes[i] * this.secondsPerUnit)),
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

  /** ターフビジョンの中継映像をこのフレームで描くか。画面が映っていないときと、数フレームおきの残りは描かない */
  private isVisionVideoDue() {
    const vision = this.environment.vision;
    const isTurn = this.frameCount % this.quality.settings.visionEvery === 0;
    if (this.shot === "finish" || !this.courseEquipment.visible || !isTurn || !vision.showsVideo) return false;
    this.frustumMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.frustumMatrix);
    return vision.isVideoVisible(this.frustum);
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

  private primeTripod() {
    if (!this.fieldInterval || this.shot === "start") return false;
    const plan = this.getBroadcastPlan();
    const cut = this.shot === "winner" ? plan.winner : cutAt(plan.cuts, this.leaderX());
    if (cut.shot !== this.shot) return false;
    const point = this.path.pointAt(Math.max(...this.previousDistances), 0, this.trackPoint);
    const aim = new THREE.Vector3();
    const fov = frameBroadcast(
      cut,
      this.previousField,
      this.previousDistances,
      point,
      this.camera.aspect,
      this.race?.winner ?? -1,
      aim
    );
    const initial = primeBroadcast(this.lookAt, aim, this.desiredLook, fov, this.broadcastFov, this.fieldInterval);
    if (initial === undefined) return false;
    this.prevDesiredLook.copy(aim);
    this.broadcastFov = fov;
    this.camera.fov = initial;
    return true;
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
    const offsetX = (width * (1 - w)) / 2,
      offsetY = (height * (1 - h)) / 2;
    const view = this.camera.view;
    if (
      !view?.enabled ||
      view.fullWidth !== width ||
      view.fullHeight !== height ||
      view.offsetX !== offsetX ||
      view.offsetY !== offsetY
    ) {
      this.camera.setViewOffset(width, height, offsetX, offsetY, width, height);
    }
    const availableFov = this.broadcastFrame(cut, (width * w) / (height * h), this.desiredLook);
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
      if (this.shot === "winner" && victory && !this.completed && !this.replay) {
        const pair = easeBetween(this.postFinishTime, victory.meet - 2.0, victory.meet - 0.35);
        const w = victory.winner,
          other = victory.partner;
        const along = THREE.MathUtils.lerp(this.trackX[w], (this.trackX[w] + this.trackX[other]) / 2, pair);
        const lane = THREE.MathUtils.lerp(this.trackZ[w], (this.trackZ[w] + this.trackZ[other]) / 2, pair);
        const aim = this.runningPath.pointAt(along + 0.5, lane, this.trackPoint);
        this.desiredLook.set(aim.x, aim.y + 2.2 - 0.1 * pair, aim.z);
        const lens = this.runningPath.pointAt(along + 11.6, lane - 7.2 + 6.0 * pair, this.trackPoint);
        this.desiredPos.set(lens.x, lens.y + 4.8 - 0.62 * pair, lens.z);
        const halfHeight = Math.max(1.08 + 0.31 * pair, (1.02 + 0.65 * pair) / this.camera.aspect);
        this.broadcastFov = THREE.MathUtils.radToDeg(
          2 * Math.atan(halfHeight / this.desiredLook.distanceTo(this.desiredPos))
        );
        return;
      }
      const cut =
        this.shot === "winner"
          ? plan.winner
          : this.shot === "finish"
            ? plan.cuts[plan.cuts.length - 1]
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
        // ターフビジョンの右から、パドックを斜め上に見下ろす（ゆっくり横へ流しながら降りる）
        const c = PADDOCK_CENTER;
        this.desiredPos.set(c.x + 44 + Math.sin(t * 0.08) * 6, 21 - Math.min(t, 6) * 0.5, c.z - 60);
        this.desiredLook.set(c.x - 4, 1.2, c.z + 2);
        break;
      }
      case "paddockFollow":
      case "paddockEntry": {
        const horse = this.paddockFocus;
        if (!horse) break;
        const p = horse.root.position;
        const c = PADDOCK_CENTER;
        if (this.shot === "paddockFollow") {
          if (this.paddockOperatorSnap) this.paddockStation = this.followStation(horse);
          this.desiredPos.set(c.x + this.paddockStation, 5.25, c.z);
        } else {
          // 入口の通路の横から、入ってくる馬を迎える
          const gate = this.paddock?.entranceGate(this.paddockTmp) ?? this.paddockTmp.copy(c);
          this.desiredPos.set(gate.x - 9, 3.2, gate.z - 14);
        }
        // 向ける所・ズーム・ピントはカメラマンが手で合わせる（カットで入ったときだけ、最初から合わせておく）
        if (this.paddockOperatorSnap) {
          this.paddockOperatorSnap = false;
          this.paddockSubjectPrev.copy(p);
          this.paddockSubjectVelocity.set(0, 0, 0);
          this.paddockOperator.snap(this.operatorFrame(horse, this.desiredPos));
        }
        const aim = this.paddockOperator.aim;
        this.desiredLook.set(aim.x, aim.y - (this.shot === "paddockFollow" ? 0.08 : 0), aim.z);
        break;
      }
      case "board": {
        // スタンド前の固定カメラから、確定までの間にゆっくり寄る。超横長でも庇と脚を残す。
        this.desiredPos.set(BOARD_CENTER.x - BOARD_CAMERA.right, BOARD_CAMERA.y, BOARD_CAMERA.z);
        this.desiredLook.copy(BOARD_CENTER);
        this.desiredLook.y = BOARD_CAMERA.aimY;
        const elapsed = this.completed ? this.time - this.boardShotUntil + BOARD_HOLD_AFTER_CONFIRM_SECONDS : 0;
        const { shift, height } = boardFrame(
          this.camera.aspect,
          this.container.clientWidth,
          t,
          elapsed,
          BOARD_CENTER.z - this.desiredPos.z
        );
        this.desiredLook.x -= shift;
        const distance = this.desiredPos.distanceTo(this.desiredLook);
        this.broadcastFov = THREE.MathUtils.radToDeg(2 * Math.atan2(height / 2, distance));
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
    // setShot はカット先の注視点と画角を両方設定済み。前カットの速度を引き継がない。
    const previousFov = this.broadcastFov;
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
    if (this.shot === "board") {
      // Pan and optical zoom share the same curve, keeping the last column inside the frame.
      this.cameraBase.copy(this.desiredPos);
      this.lookAt.copy(this.desiredLook);
    } else if (this.isBroadcastShot(this.shot)) {
      this.cameraBase.copy(this.desiredPos);
      panBroadcast(this.lookAt, this.desiredLook, this.desiredLookVelocity, dt);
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
    if (isOperated || this.shot === "board") {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    } else if (this.isBroadcastShot(this.shot)) {
      // 望遠では0.01度未満のズームも画面端で数ピクセルの差になる。
      this.camera.fov = zoomBroadcast(this.camera.fov, previousFov, fov, dt);
      this.camera.updateProjectionMatrix();
    } else if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 3));
      this.camera.updateProjectionMatrix();
    }
    this.cameraRoll += (style.roll - this.cameraRoll) * (1 - Math.exp(-dt * 2));
    // 見えるカメラは、バネで動かした位置に手持ちの揺れを足した所
    const shake = style.shake + PADDOCK_PAN_SHAKE * this.paddockPanAmount;
    this.camera.position.copy(this.cameraBase).add(this.handheld(shake, this.shakeOffset));
    this.camera.lookAt(this.lookAt);
    this.camera.rotateZ(this.cameraRoll);

    // Keep the shadow footprint constant within each cut. A continuously
    // zooming shadow camera makes thin rails and bridles shimmer during pans.
    const shadow = this.sun.shadow;
    const extent =
      this.shot === "paddockWide"
        ? 78
        : this.shot === "winner"
          ? 8
          : this.shot === "board"
            ? 26
            : this.isOperatedShot(this.shot) || this.shot === "backstretchClose" || this.shot === "headOn"
              ? 16
              : this.shot === "gate" || this.shot === "start" || this.shot === "finish"
                ? 22
                : 42;
    if (shadow.camera.right !== extent) {
      shadow.camera.right = shadow.camera.top = extent;
      shadow.camera.left = shadow.camera.bottom = -extent;
      shadow.camera.updateProjectionMatrix();
    }
    const texel = (extent * 2) / shadow.mapSize.x;
    this.environment.uniforms.uShadowSpan.value.set(extent * 2, shadow.camera.far - shadow.camera.near);
    shadow.bias = (-0.35 * texel) / (shadow.camera.far - shadow.camera.near);
    shadow.normalBias = 0.45 * texel;
    const target = this.sun.target.position.copy(this.lookAt);
    const sx = target.dot(SHADOW_RIGHT),
      sy = target.dot(SHADOW_UP);
    target.addScaledVector(SHADOW_RIGHT, Math.round(sx / texel) * texel - sx);
    target.addScaledVector(SHADOW_UP, Math.round(sy / texel) * texel - sy);
    this.sun.position.copy(target).addScaledVector(SUN_DIRECTION, 120);
  }
}
