import { danceDepth, DanceDirector, type Choreography } from "./newsDance";
import { MotionBudget } from "./newsMotionBudget";
import { inShot, showPerformer } from "./newsInShot";
import { directSegment } from "./newsDirection";
import { cameraPose, greetingSeconds, studioView } from "./newsCameras";
import { walkOn, walkOnSeconds, lastPoseSeconds } from "./newsWalkOn";
import { neutral, sampleAction, type NewsAction, type NewsPose } from "./newsActions";
import * as THREE from "three";
import { skylineMaterial, windowMaterial } from "./newsWindows";
import { studioRundown } from "./newsSetGraphics";
import { newsSetMaterial } from "./newsSetMaterials";
import { studioAir, type NewsWind } from "./newsWind";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { NewsLens } from "./newsLens";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { armJoints, deskFinish, deskShadows, deskSurface, scriptPads, scriptShadows } from "./newsDeskShading";
import { StudioBounce, shoeContacts } from "./newsLighting";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { NewsSegment, NewsShot } from "../../../utils/raceNews";
import { loadModel, takeNode, type ModelPart } from "./models";
import { NewsAnchor, type AnchorRole } from "./newsAnchors";
import { assemble, betweenFrames, complete, type Schedule } from "./newsAssembly";
import { personMaterial } from "./newsPeopleMaterials";
import type { Person, PersonMaterial } from "./newsHead";
import { NewsCrew } from "./newsCrew";
import type { CastAssets } from "./newsWardrobe";
import { addDetail, addPlanarReflection, PlanarReflection } from "./newsMaterials";
import { createFloorMonitorScreen, createProgramLogo, createSideScreenBackground } from "./newsGraphicsTextures";
import { NewsScreens, type NewsWallInfo } from "./newsScreens";
import { ShaderWarmup } from "./shaderWarmup";
import { loadPlate, loadTexturePlate, plateTexture, type Plate } from "./newsPlate";
import { NEWS_VOLUMES, orderVolumes } from "./volumeStore";
import { createVolumeTexture } from "./volumeTexture";

// レースの後に流すニュース番組のスタジオ。競馬場とは別のシーン（単位はメートル）で、同じレンダラーで描く。
// セットと人物・衣装・機材を組み合わせ、材質・照明・カメラワーク・画面の中身はここで付ける。

interface PortraitImages {
  skin: Plate;
  views: Plate;
}

export interface NewsModels {
  studio: GLTF;
  anchors: GLTF;
  wardrobe: GLTF;
  fitting?: GLTF;
  equipment: GLTF;
  crew: { model: GLTF; images: PortraitImages } | null;
  pendingCrew?: Promise<NewsModels["crew"]>;
  wool: Plate[];
  wall: HTMLImageElement;
  skyline: Plate;
  main: PortraitImages;
  sub: PortraitImages;
}

const loadPortrait = async (name: string): Promise<PortraitImages> => {
  // AD の顔はスタッフ証にも正立で転写する。
  const skinLoader = name === "ad" ? loadPlate : loadTexturePlate;
  const [skin, views] = await Promise.all([skinLoader(`${name}-skin`), loadTexturePlate(`${name}-views`)]);
  return { skin, views };
};

async function loadCrew(read: typeof loadModel) {
  try {
    const [model, images] = await Promise.all([read("news-ad.glb"), loadPortrait("ad")]);
    return { model, images };
  } catch (error) {
    console.warn("Failed to load news crew", error);
    return null;
  }
}

/** 放送ではキャスターを先に返す。ダンスプレイヤーと試着用ビューアーは最初から3人を使う。 */
export const loadNewsModels = async ({
  read = loadModel,
  deferCrew = false,
  fittingRoom = false,
} = {}): Promise<NewsModels> => {
  orderVolumes(NEWS_VOLUMES);
  const [studio, anchors, wardrobe, equipment, wall, skyline, main, sub, wool, fitting] = await Promise.all([
    read("news-studio.glb"),
    read("news-anchors.glb"),
    read("news-wardrobe.glb"),
    read("news-equipment.glb"),
    loadPlate("editorial-wall"),
    loadTexturePlate("skyline"),
    loadPortrait("main"),
    loadPortrait("sub"),
    Promise.all(["wool-diff", "wool-nor_gl", "wool-rough", "jacquard"].map(loadTexturePlate)),
    fittingRoom ? read("news-fitting.glb") : undefined,
  ]);
  const desk = { studio, anchors, wardrobe, equipment, wall, skyline, main, sub, wool, fitting };
  const pendingCrew = loadCrew(read);
  if (deferCrew) return { ...desk, crew: null, pendingCrew };
  return { ...desk, crew: await pendingCrew };
};

/** スタジオの画面。絵を描くのに時間がかかるので、セットとは別に、先に作れるようにする */
export const createNewsScreens = ({ wall }: NewsModels) =>
  new NewsScreens({
    wall,
    logo: createProgramLogo().image as CanvasImageSource,
    side: createSideScreenBackground().image as CanvasImageSource,
    floor: createFloorMonitorScreen().image as CanvasImageSource,
  });

/** 磨いた天板・艶のある床・ガラスに映る、スタジオらしい明るい部屋。一度だけ描いて環境光にする */
export class StudioRoom {
  private readonly set = new RoomEnvironment();
  private readonly shaders: ShaderWarmup;
  private light: THREE.WebGLRenderTarget | null = null;

  /** @param target 画面でない描画先ならどれでもよい。シェーダーは、画面に描くときと違うものになる */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget
  ) {
    this.shaders = new ShaderWarmup(renderer, this.set, new THREE.PerspectiveCamera(), target);
    this.shaders.ask(this.set);
  }

  /** 描けるか。シェーダーができる前に描くと、できるまで中継が止まる */
  get isReady() {
    return this.shaders.isLinked;
  }

  draw() {
    if (!this.light) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.light = pmrem.fromScene(this.set, 0.04);
      pmrem.dispose();
    }
    return this.light.texture;
  }

  dispose() {
    this.shaders.dispose();
    this.set.dispose();
    this.light?.dispose();
  }
}

/** ステージ（円形の床）の上面の高さ */
const STAGE_TOP = 0.08;
const DESK_TOP = 0.82;
const WALL_ASPECT = 16 / 9;
/** キャスターの席（main は画面の左、sub は右） */
const SEAT_X: Record<AnchorRole, number> = { main: -0.85, sub: 0.85 };

/**
 * AD の立ち位置。左と正面のスタジオカメラ（x = -1.6, 0）の間で、キャスターの方を向く。
 * 正面の放送カメラと、その引きの画角から外れた位置でカンペを出す。
 */
const CREW_POSITION = new THREE.Vector3(-0.75, 0, 4.3);

/** 画面ごとのノード名 */
const SCREEN_NODES = new Set([
  "VideoWallScreen",
  "SideScreenL",
  "SideScreenR",
  "FloorMonitorL",
  "FloorMonitorR",
  "TabletScreen",
]);

export class NewsStudio {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 60);
  private readonly composer: EffectComposer;
  private readonly graphics = new THREE.Scene();
  private readonly graphicsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  private readonly resultPanel: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly lens = new NewsLens();
  private readonly bloom: UnrealBloomPass;
  private readonly bounce = new StudioBounce();
  private readonly feet: ReturnType<typeof shoeContacts>[] = [];
  private readonly keys: THREE.SpotLight[] = [];
  private readonly rims: THREE.SpotLight[] = [];
  private depth = -0.55;
  private readonly dimmers: ((progress: number) => void)[] = [];
  private readonly reflection = new PlanarReflection(STAGE_TOP);
  private anchors!: Record<AnchorRole, NewsAnchor>;
  private crew: NewsCrew | null = null;
  private standby: NewsCrew | null = null;
  private assembleCrew?: Generator<void, NewsCrew>;
  private disposed = false;
  private info: NewsWallInfo | null = null;
  /** カットの始まりの時点の、番組の残り時間（秒） */
  private remainingAtStart = 0;
  private readonly reflectors: THREE.Object3D[] = [];
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private shot: NewsShot = "opening";
  private readonly pose = cameraPose([0, 0, 0], [0, 0, 0], 30);
  private segment: NewsSegment | null = null;
  private segmentTime = 0;
  private direction?: ReturnType<typeof directSegment>;
  private ending?: { score: Choreography; start: number };
  private director?: DanceDirector;
  private danceFocus?: number;
  /** 動作確認画面での固定カメラ。 */
  wideDance = false;
  /** 自由カメラでは本番の画角外も描画する。 */
  freeCamera = false;
  /** 試着で一人を回すときは、隣の席から伸ばした腕や影を映さない。 */
  previewSubject?: THREE.Object3D;
  private readonly handPositions = Array.from({ length: 4 * armJoints.length }, () => new THREE.Vector3());
  private contacts!: THREE.Object3D[];
  private readonly frameSize = new THREE.Vector2(1, 1);
  private onAir = false;
  private readonly motion = new MotionBudget();
  /** 映す前に、シェーダーとテクスチャを少しずつ用意する（進めるのはシーン側） */
  readonly shaders: ShaderWarmup;

  /** 中継の合間だけ進める。準備中の人物はまだカメラやシェーダーに渡さない。 */
  static *assemble(renderer: THREE.WebGLRenderer, models: NewsModels, room: THREE.Texture) {
    const screens = createNewsScreens(models);
    // 完成するまでは RaceScene.studio から破棄できない。画面を閉じた時は
    // 組み上がったところまでをここで片付け、デコード中の画像も解放する。
    let pending: { dispose(): void } | undefined = screens;
    try {
      yield;
      const work = assemble(defer => {
        const item = new NewsStudio(renderer, models, screens, room, defer);
        pending = item;
        return item;
      });
      const studio = yield* betweenFrames(work);
      pending = undefined;
      return studio;
    } finally {
      pending?.dispose();
    }
  }

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    models: NewsModels,
    private readonly screens: NewsScreens,
    room: THREE.Texture,
    schedule: Schedule = complete
  ) {
    const { studio, skyline, wool } = models;
    this.scene.background = new THREE.Color("#04060b");
    this.scene.environment = room;
    this.scene.environmentIntensity = 0.18;
    const lamps = this.addLights();

    const city = this.track(plateTexture(skyline));
    const [albedo, normal, roughness, jacquard] = wool.map((image, index) => {
      const cloth = this.track(plateTexture(image));
      cloth.wrapS = cloth.wrapT = THREE.RepeatWrapping;
      const data = index === 1 || index === 2;
      if (data) cloth.colorSpace = THREE.NoColorSpace;
      const woven = index === 3;
      if (woven) cloth.wrapS = cloth.wrapT = THREE.MirroredRepeatWrapping;
      return cloth;
    });
    const suiting = { albedo, normal, roughness, jacquard };
    const dress = (role: Person, images: PortraitImages) => {
      const views = this.track(plateTexture(images.views));
      const skin = this.track(plateTexture(images.skin));
      const portrait = { views, skin, suiting, lamps: lamps[role] };
      return (part: ModelPart) =>
        this.cached(
          `${role}:${part.materialName}`,
          () =>
            personMaterial(role, part, portrait, this.detailTextures()) ??
            this.createMaterial(part.materialName, part.color)
        );
    };
    this.disposables.push(screens);
    this.graphics.background = new THREE.Color("#0d1921");
    this.resultPanel = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(2, 2)),
      this.track(new THREE.MeshBasicMaterial({ map: this.screens.wall, toneMapped: false }))
    );
    this.graphicsCamera.position.z = 1;
    this.graphics.add(this.resultPanel);

    schedule(this.buildSet(studio, city));
    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(1);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(this.lens);
    // 光のライン・照明のレンズ・ハローだけがにじむ程度に（明るさ 1 を超える所だけ。画面全体が霞まないよう弱めに）
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.09, 0.3, 1.18);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.track(new OutputPass()));
    this.shaders = new ShaderWarmup(renderer, this.scene, this.camera, target);
    schedule(this.assembleCast(models, dress));
  }

  private *assembleCast(
    { anchors, wardrobe, fitting, equipment, crew, pendingCrew, main, sub }: NewsModels,
    dress: (role: Person, images: PortraitImages) => PersonMaterial
  ) {
    const cast = { human: anchors, wardrobe, fitting, equipment };
    // 2人が揃う前にも画面を閉じられる。完成した人から破棄の対象にする。
    const lead = this.track(yield* NewsAnchor.assemble(cast, "main", dress("AnchorM", main)));
    yield;
    const partner = this.track(yield* NewsAnchor.assemble(cast, "sub", dress("AnchorF", sub)));
    this.anchors = { main: lead, sub: partner };
    this.scene.add(this.anchors.main.group, this.anchors.sub.group);
    this.contacts = Object.values(this.anchors).flatMap(actor =>
      ["L", "R"].flatMap(side => armJoints.map(name => actor.group.getObjectByName(name + side)!))
    );
    for (const anchor of Object.values(this.anchors)) this.feet.push(shoeContacts(anchor.group, false));
    const makeCrew = ({ model, images }: NonNullable<NewsModels["crew"]>) =>
      this.installCrew({ human: model, wardrobe, equipment }, () => dress("AD", images));
    if (crew) this.crew = yield* makeCrew(crew);
    // ネットワークの完了通知で重い組み立てを始めると、その瞬間のカットが止まる。
    void pendingCrew?.then(data => {
      if (!data || this.disposed) return;
      this.assembleCrew = betweenFrames(makeCrew(data));
    });
    this.shaders.add(this.scene);
  }

  private *installCrew(files: CastAssets, material: () => PersonMaterial) {
    const actor = yield* NewsCrew.assemble(files, material());
    actor.group.position.copy(CREW_POSITION);
    actor.group.rotation.y = Math.PI;
    this.scene.add(actor.group);
    this.feet.push(shoeContacts(actor.group, true));
    return actor;
  }

  lightDancers(depth: number, progress = 1) {
    const mix = (start: number, end: number) => THREE.MathUtils.lerp(start, end, progress);
    this.depth = mix(-0.55, depth);
    // 卓の発光を残すと、前に出た出演者の靴の間に床の反射が白く浮く。
    for (const dim of this.dimmers) dim(progress);
    this.keys.forEach((light, i) => {
      const main = i === 0;
      const sign = main ? -1 : 1;
      const seat = SEAT_X[main ? "main" : "sub"];
      light.position.set(mix(main ? -2.94 : 2.32, 2.06 * sign), mix(main ? 3.32 : 3.44, 4.14), mix(3.59, depth + 3.38));
      light.target.position.set(mix(seat, 0.51 * sign), mix(1.15, 1.04), mix(-0.55, depth - 0.06));
      light.angle = THREE.MathUtils.degToRad(mix(20.4, 26));
      light.penumbra = mix(0.6, 0.48);
      light.intensity = mix(main ? 41 : 31, main ? 38 : 23);
      light.shadow.radius = mix(3.75, 2.6);
      light.shadow.camera.near = mix(2.7, 2.5);

      // 着席中は反対側の耳と肩に当て、前に出る間は3人の後ろへ追従させる。
      const rim = this.rims[i];
      rim.position.set(mix(main ? 0.91 : -0.97, -sign * 1.45), mix(2.49, 3.55), mix(-2.83, depth - 2.65));
      rim.target.position.set(mix(seat, 0.54 * sign), mix(1.3, 1.35), mix(-0.5, depth));
      rim.angle = THREE.MathUtils.degToRad(mix(22, 30));
      rim.intensity = mix(main ? 42 : 41, 46);
    });
  }

  private clearDance() {
    this.director?.close();
    this.director = undefined;
    this.danceFocus = undefined;
  }

  get performers() {
    return [this.anchors.main, this.anchors.sub, this.crew] as const;
  }

  frameInterval(seconds: number) {
    this.motion.advance(seconds);
    for (const [index, actor] of this.performers.entries()) {
      if (actor) actor.clothClock.requested = this.motion.detail(index);
    }
  }

  /** 引っかからずに映せるか */
  get isReady() {
    return this.shaders.isIdle;
  }

  get preparingCrew() {
    return !!this.assembleCrew || !!this.standby;
  }

  /** 画面外のADにも先にシェーダーを用意し、コンパイル中は出演者に含めない。 */
  prepareStep() {
    if (this.shaders.step()) return true;
    const assembly = this.assembleCrew;
    if (!this.standby && !assembly) return false;
    if (!this.shaders.isIdle) return false;
    if (assembly) {
      try {
        const step = assembly.next();
        const preparing = !step.done;
        if (preparing) return true;
        this.standby = step.value;
        this.standby.group.visible = false;
        this.shaders.add(this.standby.group);
      } catch (error) {
        console.warn("Failed to prepare news crew", error);
      }
      this.assembleCrew = undefined;
      return true;
    }
    // ADが間に合わず結果画面で始めたカットの途中で、映像をすり替えない。
    const inFallback = this.onAir && this.segment?.shot === "blooper";
    if (!this.standby || inFallback) return false;
    this.crew = this.standby;
    this.standby = null;
    this.crew.group.visible = true;
    return true;
  }

  /** 大型ビジョンに出す写真・結果 */
  setInfo(info: NewsWallInfo) {
    this.info = info;
    this.screens.setInfo(info);
  }

  /**
   * カットを切り替える。話す人・顔の向き・ビジョンの中身もカットに合わせる
   * @param remaining 番組の残り時間（このカットを含む。カンペに書く）
   */
  setSegment(segment: NewsSegment, remaining: number, score?: Choreography): NewsSegment {
    this.clearDance();
    const dance = score && this.crew && segment.id === "closing" ? score : undefined;
    this.ending = dance ? { score: dance, start: segment.seconds } : undefined;
    this.segment = dance
      ? { ...segment, seconds: segment.seconds + walkOnSeconds + dance.tracks.length / dance.fps + lastPoseSeconds }
      : segment;
    this.segmentTime = 0;
    this.remainingAtStart = remaining;
    const caption = segment.script ? this.info?.caption?.(segment.script) : undefined;
    this.direction = directSegment(segment, caption);
    const { main, sub } = this.anchors;
    main.setSpeaking(segment.speaker === "main" && segment.shot !== "vtr");
    sub.setSpeaking(segment.speaker === "sub" && segment.shot !== "vtr");
    // ひとことの場面は 2 人で顔を見合わせる。それ以外は正面のカメラを見る（聞いている人は少し相手の方へ）
    const isTalk = segment.id === "comment";
    const closing = segment.id === "closing";
    main.setLook(isTalk ? 0.32 : !closing && segment.speaker === "sub" ? 0.12 : 0);
    sub.setLook(isTalk ? -0.42 : !closing && segment.speaker === "main" ? -0.12 : 0);
    this.updateCamera(0);
    return this.segment;
  }

  update(
    shotTime: number,
    action: NewsAction = "program",
    actionTime = shotTime,
    wind: NewsWind = studioAir,
    subHead?: Pick<NewsPose, "yaw" | "pitch" | "roll">
  ) {
    const dt = Math.max(0, shotTime - this.segmentTime);
    this.segmentTime = shotTime;
    const isClosing = this.segment?.id === "closing";
    const voice = isClosing && this.segment?.speaker;
    if (voice) this.anchors[voice].setSpeaking(shotTime < greetingSeconds);
    const finale = this.ending && shotTime >= this.ending.start ? this.ending : undefined;
    if (finale) {
      const { score, start } = finale;
      // シークで挨拶から直接立ち上がる場合にも、寄り用の背景を残さない。
      if (!this.director) {
        this.updateCamera(start);
        // 挨拶の寄りからシークしても、退場時に全員を定位置へ戻す。
        for (const actor of this.performers) if (actor) showPerformer(actor, true);
      }
      const t = shotTime - start;
      this.director ??= new DanceDirector(this, score);
      const entering = t < walkOnSeconds;
      if (entering) {
        this.danceFocus = walkOn(this, t, dt, this.wideDance, this.director.first);
      } else {
        this.lightDancers(danceDepth);
        this.danceFocus = this.director.pose((t - walkOnSeconds) * score.fps, dt, this.wideDance, true);
      }
      this.contacts.forEach((joint, i) => joint.getWorldPosition(this.handPositions[i]));
      return;
    }
    if (this.director) this.clearDance();
    this.updateCamera(this.segmentTime);
    // 締めの挨拶のあと、カメラが引く間にお辞儀をする。
    const closing = isClosing && shotTime >= greetingSeconds && shotTime < greetingSeconds + 3;
    const anchors: NewsPose =
      action !== "program"
        ? sampleAction(action, actionTime)
        : closing
          ? sampleAction("bow", shotTime - greetingSeconds)
          : neutral;
    const preview = this.freeCamera || action !== "program";
    const visibleInCut = (role: AnchorRole | "AD", group: THREE.Group) =>
      this.previewSubject ? group === this.previewSubject : preview || inShot(this.shot, this.camera.aspect, role);
    const card = this.info?.cueCard(Math.max(0, this.remainingAtStart - this.segmentTime));
    const holder = action === "program" ? (this.info?.cueCardHolder ?? "AD") : "AD";
    for (const role of ["main", "sub"] as const) {
      const anchor = this.anchors[role];
      const visible = showPerformer(anchor, visibleInCut(role, anchor.group));
      if (!visible) continue;
      const holding = holder === role || anchors.holdCard;
      const trackHead = role === "sub" && action === "tpose" && subHead;
      const direction = action === "program" ? this.direction?.(role, shotTime, this.camera.position) : undefined;
      const active = direction && !holding;
      const pose = active
        ? { ...anchors, turn: anchors.turn + direction.turn, lean: anchors.lean + direction.lean }
        : trackHead
          ? { ...anchors, ...subHead }
          : anchors;
      if (card && holding) anchor.setCard(card);
      anchor.update(dt, holding ? { ...pose, holdCard: true } : pose, wind, direction);
    }
    this.contacts.forEach((joint, i) => joint.getWorldPosition(this.handPositions[i]));
    const crewVisible = this.crew && showPerformer(this.crew, visibleInCut("AD", this.crew.group));
    if (this.crew && crewVisible) {
      const crewPose = sampleAction(action, actionTime, true);
      if (card && holder === "AD") this.crew.setCard(card);
      this.crew.update(dt, holder === "AD" ? crewPose : { ...crewPose, holdCard: false }, wind);
    }
  }

  render(danceDistance?: number) {
    const results = this.segment?.shot === "wall" || (this.segment?.shot === "blooper" && !this.crew);
    if (results) {
      // Take the results graphics feed directly to air, at the actual screen resolution.
      this.renderer.render(this.graphics, this.graphicsCamera);
      return;
    }
    // 試写は引数で、本番は歩き出しからダンス終了まで同じ画面を使う。
    const danceFocus = danceDistance ?? this.danceFocus;
    const dancing = danceFocus !== undefined;
    if (dancing) this.screens.setMode("dance");
    this.bounce.updateWall(this.screens.wall, this.depth);
    this.scene.updateMatrixWorld();
    // The mirror renders first, so it cannot rely on RenderPass to update
    // the main camera after the crane move or the first frame of a cut.
    this.camera.updateMatrixWorld();
    // 人物の寄りでは床がほぼフレーム外。二つの鏡を毎コマ描かず、
    // 同じ反射カメラをカット単位で天板へ移して手前の腕と原稿を映す。
    const shot = this.shot;
    const atDesk = shot === "mainSingle" || shot === "subSingle" || shot === "twoShot" || shot === "sideTwoShot";
    const backstage = shot === "blooper";
    if (backstage) this.reflection.clear();
    else this.reflection.render(this.renderer, this.scene, this.camera, this.reflectors, atDesk ? DESK_TOP : STAGE_TOP);
    this.expose(danceFocus ?? this.camera.position.distanceTo(this.pose.target), false);
  }

  expose(distance: number, preview = true) {
    if (preview) {
      this.reflection.clear();
      this.bounce.updateWall(this.screens.wall, this.depth);
    }
    for (const foot of this.feet) foot.update();
    this.lens.setCamera(this.camera, this.composer.readBuffer, distance, preview);
    this.composer.render();
  }

  setSize(width: number, height: number) {
    // Fullscreen and the compact player use different sampling densities.
    // Do not retain the pixel ratio in effect when the studio was loaded.
    const ratio = Math.min(this.renderer.getPixelRatio(), Math.sqrt(3_686_400 / (width * height)));
    this.frameSize.set(Math.floor(width * ratio), Math.floor(height * ratio));
    this.sizeTargets();
    this.camera.aspect = width / height;
    const panelAspect = WALL_ASPECT / this.camera.aspect;
    this.resultPanel.scale.set(Math.min(1, panelAspect), Math.min(1, 1 / panelAspect), 1);
    this.updateCamera(this.segmentTime);
  }

  /**
   * 描画先は放送中だけ本来の大きさで持つ。スタジオは発走時に読み込むが、ニュースまでは映さないので、
   * その間は 1 画素に畳んで GPU のメモリーをレースに空ける。確保し直す最初のコマは、切り替えの黒に隠れる。
   */
  setOnAir(onAir: boolean) {
    if (this.onAir === onAir) return;
    this.onAir = onAir;
    if (!onAir) {
      this.frameInterval(0);
      this.clearDance();
      this.ending = undefined;
      // ダンスの立ち位置から次の放送の席への移動を、1コマ分の速度として
      // 裾や髪に伝えない。画角外の出演者は再登場時の showPerformer に任せる。
      for (const actor of this.performers) {
        const visible = actor?.group.visible;
        if (visible) actor.resume();
      }
    }
    this.sizeTargets();
  }

  dispose() {
    this.disposed = true;
    this.assembleCrew = undefined;
    this.standby?.dispose();
    this.standby?.group.removeFromParent();
    this.standby = null;
    this.clearDance();
    this.shaders.dispose();
    for (const foot of this.feet) foot.dispose();
    const castReady = !!this.anchors;
    if (castReady) this.scene.remove(this.anchors.main.group, this.anchors.sub.group);
    this.crew?.dispose();
    this.crew?.group.removeFromParent();
    this.scene.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
      if (object instanceof THREE.SpotLight) object.dispose();
    });
    this.materials.forEach(material => material.dispose());
    this.disposables.forEach(item => item.dispose());
    this.reflection.dispose();
    this.lens.dispose();
    this.bloom.dispose();
    this.composer.dispose();
  }

  // ----- 内部 -----

  private sizeTargets() {
    const width = this.onAir ? this.frameSize.x : 1;
    const height = this.onAir ? this.frameSize.y : 1;
    this.composer.setSize(width, height);
    this.reflection.setSize(width, height);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private updateCamera(t: number) {
    this.shot = studioView(this.segment, t, this.camera.aspect, this.pose);
    if (this.shot === "vtr") return;
    const single = this.shot === "mainSingle" || this.shot === "subSingle";
    if (this.segment) this.screens.setMode(single ? "backdrop" : this.segment.wall);
    this.camera.fov = this.pose.fov;
    this.camera.position.copy(this.pose.position);
    this.camera.lookAt(this.pose.target);
    this.camera.updateProjectionMatrix();
  }

  /** セットのノードを並べる。画面は画面ごとのテクスチャ、それ以外はマテリアル名で材質を決める */
  private *buildSet(gltf: GLTF, city: THREE.Texture) {
    const screenTexture: Record<string, THREE.Texture> = {
      VideoWallScreen: this.screens.wall,
      SideScreenL: this.screens.side,
      SideScreenR: this.screens.side,
      FloorMonitorL: this.screens.floor,
      FloorMonitorR: this.screens.floor,
      TabletScreen: this.screens.floor,
    };
    for (const child of gltf.scene.children) {
      const node = takeNode(gltf, child.name);
      if (!node) continue;
      const group = new THREE.Group();
      group.name = child.name;
      group.position.copy(node.origin);
      for (const part of node.parts) {
        let material: THREE.Material;
        if (SCREEN_NODES.has(child.name)) {
          material = this.screenMaterial(child.name, screenTexture[child.name]);
        } else if (part.materialName === "CityBackdrop") {
          material = this.cached("CityBackdrop", () => skylineMaterial(city));
        } else if (part.materialName === "DeskLogo" || child.name === "DeskLogo") {
          material = this.cached("DeskLogo", () => {
            const m = new THREE.MeshBasicMaterial({ map: this.screens.logo });
            m.color.setScalar(1.4);
            this.dimmers.push(progress => m.color.setScalar(THREE.MathUtils.lerp(1.4, 0.8, progress)));
            return m;
          });
        } else {
          material = this.material(part);
        }
        const mesh = new THREE.Mesh(part.geometry, material);
        const isFloor = part.materialName === "StageFloor" || part.materialName === "StudioFloor";
        mesh.receiveShadow = true;
        mesh.castShadow = !isFloor && !material.transparent && !(material instanceof THREE.MeshBasicMaterial);
        const reflector = isFloor || part.materialName === "DeskTop";
        if (reflector) this.reflectors.push(mesh);
        group.add(mesh);
      }
      this.scene.add(group);
      yield;
    }
  }

  private cached(name: string, create: () => THREE.Material) {
    let material = this.materials.get(name);
    if (!material) {
      material = create();
      this.materials.set(name, material);
    }
    return material;
  }

  private screenMaterial(node: string, texture: THREE.Texture) {
    return this.cached(`screen:${node}`, () => {
      const tablet = node === "TabletScreen";
      if (tablet) {
        // 画素の自発光をガラス表面の照り返しから独立させる。
        return new THREE.MeshPhysicalMaterial({
          color: "#06080a",
          emissive: 0xffffff,
          emissiveMap: texture,
          emissiveIntensity: 0.76,
          roughness: 0.16,
          ior: 1.51,
          clearcoat: 0.55,
          clearcoatRoughness: 0.12,
        });
      }
      const m = new THREE.MeshBasicMaterial({ map: texture });
      // LED の画面はまわりより明るい（トーンマップで沈まないよう 1 より大きく）
      m.toneMapped = false;
      return m;
    });
  }

  /** Blender のマテリアル名から材質を決める（同じ名前は共有） */
  private material(part: ModelPart): THREE.Material {
    const name = part.materialName;
    return this.cached(name, () => this.createMaterial(name, part.color));
  }

  private createMaterial(name: string, color: THREE.Color): THREE.Material {
    const glow = (hex: string, intensity: number, stage?: number) => {
      const m = new THREE.MeshBasicMaterial({ color: hex });
      const base = m.color.clone();
      m.color.multiplyScalar(intensity);
      const dimmable = stage !== undefined;
      if (dimmable) {
        this.dimmers.push(progress =>
          m.color.copy(base).multiplyScalar(THREE.MathUtils.lerp(intensity, stage, progress))
        );
      }
      return m;
    };
    const physical = (params: THREE.MeshPhysicalMaterialParameters) =>
      new THREE.MeshPhysicalMaterial({ color, ...params });
    const detail = this.detailTextures();
    const prop = newsSetMaterial(name, physical, detail.stone, texture => this.track(texture));
    if (prop) return prop;
    switch (name) {
      // ----- 床 -----
      case "StageFloor":
      case "StudioFloor": {
        const floor = physical({ roughness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.12, envMapIntensity: 0.25 });
        this.dimmers.push(progress => {
          floor.roughness = THREE.MathUtils.lerp(0.2, 0.26, progress);
        });
        return addPlanarReflection(
          addDetail(floor, {
            texture: detail.floor,
            period: 1.6,
            space: "world",
            color: `diffuseColor.rgb *= 0.78 + 0.44 * detail.r;
              diffuseColor.rgb += vec3(0.05, 0.06, 0.08) * smoothstep(0.75, 1.0, detail.g);`,
            roughness: `roughnessFactor = clamp(roughnessFactor * (0.55 + detail.b * 1.3), 0.04, 1.0);`,
            bump: 0.003,
          }),
          this.reflection,
          name === "StageFloor" ? 0.53 : 0.36,
          STAGE_TOP
        );
      }
      // ----- デスク -----
      case "DeskTop":
        return addPlanarReflection(
          addDetail(physical({ color: "#a3b4bf", roughness: 0.26, clearcoat: 0.36, clearcoatRoughness: 0.23 }), {
            texture: detail.stone,
            period: 0.8,
            space: "world",
            declarations: deskShadows,
            uniforms: { uHands: { value: this.handPositions } },
            color: deskSurface,
            lighting: `vec3 desk=vDetailPos*.8;
            float upper=smoothstep(.81,.819,desk.y);
            float ambient=sleeveShadow(desk)*propShadow(desk.xz);
            vec3 deskVisibility=mix(vec3(1.),vec3(ambient)+vec3(.004,.013,.021)*(1.-ambient),upper);
            // 斜めから見た天板の光源反射は隣の袖まで白くにじむ。
            // 拡散色を保ち、強いハイライトだけをブルーム前に丸める。
            vec3 deskHighlight = max(outgoingLight-totalDiffuse,vec3(0.));
            float intensity=dot(deskHighlight,vec3(.2126,.7152,.0722));
            outgoingLight-=deskHighlight*(intensity/(1.45+intensity));
            outgoingLight*=deskVisibility;`,
            roughness: deskFinish,
            bump: 0.00032,
          }),
          this.reflection,
          0.486,
          DESK_TOP,
          true
        );
      case "DeskWood":
      case "Hinoki":
        // 腰板は横に張った板（木目は横向き）、縦格子は縦の角材（木目は縦向き）
        return addDetail(
          physical({
            color: name === "DeskWood" ? "#925a37" : "#bc8651",
            roughness: 0.46,
            sheen: 0.09,
            sheenColor: new THREE.Color("#ffe2b8"),
          }),
          {
            texture: detail.wood,
            period: 0.5,
            space: "world",
            swizzle: name === "DeskWood" ? "yxz" : "xyz",
            color: `diffuseColor.rgb *= 0.8 + 0.36 * detail.r;
            diffuseColor.rgb *= 1.0 - 0.1 * detail.g;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.6, 0.48), detail.b);
            ${
              name === "DeskWood"
                ? `
              float flutes = 0.5 + 0.5 * cos(vDetailPos.y * 71.4);
              diffuseColor.rgb *= (0.58 + 0.42 * smoothstep(0.03, 0.31, flutes));
              diffuseColor.rgb *= 1.0 - 0.37 * smoothstep(1.36, 1.53, vDetailPos.x);
              detail.a += 0.78 * flutes;`
                : ""
            }`,
            roughness: `roughnessFactor *= 0.85 + 0.3 * detail.g;`,
            bump: 0.0015,
          }
        );
      case "DeskNavy":
      case "ScreenFrame":
      case "Mullion":
        return physical({ roughness: 0.32, metalness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.2 });
      case "WhiteFrame":
      case "Pot":
        return physical({ roughness: 0.4 });
      // ----- 光るもの（ブルームでにじむよう明るく） -----
      case "NeonLine":
        return glow("#a8dcff", 3.2, 0.67);
      case "StageRim":
        return glow("#86c8ff", 3, 0.96);
      case "Halo":
        return glow("#f4f8ff", 4);
      case "LightLens":
        return glow("#fff0d6", 6);
      case "SoftPanel":
        return glow("#f6f8ff", 2.6);
      // ----- 窓 -----
      case "Glass":
        return windowMaterial();
      // ----- 機材・椅子・小物 -----
      case "Truss":
      case "LightBody":
        return physical({ roughness: 0.45, metalness: 0.35 });
      case "Ceiling":
        return new THREE.MeshBasicMaterial({ color: "#020305" });
      case "Sneakers":
      case "Headset":
      case "Radio":
      case "Lanyard":
      case "PassCard":
      case "CueCover":
        return physical({ roughness: 0.6 });
      case "Tape":
        return physical({ roughness: 0.75, sheen: 0.3 });
      case "CuePaper":
        return physical({ roughness: 0.9 });
      case "CueSpiral":
      case "ChairMetal":
      case "Watch":
        return physical({ roughness: 0.15, metalness: 1 });
      case "Paper": {
        const pads = Array.from({ length: 20 }, () => new THREE.Vector3());
        const joints = Array.from({ length: 20 }, () => new THREE.Vector3());
        const paper = addDetail(
          physical({ roughness: 0.85, side: THREE.DoubleSide, map: this.track(studioRundown()) }),
          {
            texture: detail.stone,
            period: 0.023,
            space: "world",
            declarations: deskShadows + scriptShadows,
            uniforms: {
              uHands: { value: this.handPositions },
              uPads: { value: pads },
              uFingerJoints: { value: joints },
            },
            color: `diffuseColor.rgb *= 1. + .95 * (detail.g - .5);`,
            lighting: `vec3 page = vDetailPos*.023;
                     outgoingLight*=sleeveShadow(page)*scriptShadow(page);`,
          }
        );
        // 紙を組み立てる時点では出演者がいない。描画時にはボーンの行列も更新済み。
        let press: ReturnType<typeof scriptPads>[] | undefined;
        paper.onBeforeRender = () => {
          press ??= [this.anchors.main, this.anchors.sub].map(actor =>
            scriptPads(actor.group.getObjectByName("Skin") as THREE.SkinnedMesh)
          );
          press[0](pads, 0, joints);
          press[1](pads, 10, joints);
        };
        return paper;
      }
      default:
        return physical({ roughness: 0.6 });
    }
  }

  private detailCache: Record<string, THREE.Data3DTexture> | null = null;

  /** 質感の 3D テクスチャ（最初に要ったときに 1 回だけ作る） */
  private detailTextures() {
    if (!this.detailCache) {
      this.detailCache = {
        floor: this.track(createVolumeTexture("studioFloor")),
        stone: this.track(createVolumeTexture("deskStone")),
        wood: this.track(createVolumeTexture("hinoki")),
        wool: this.track(createVolumeTexture("wool")),
        hair: this.track(createVolumeTexture("hair")),
        skin: this.track(createVolumeTexture("skin")),
      };
    }
    return this.detailCache as Record<"floor" | "stone" | "wood" | "wool" | "hair" | "skin", THREE.Data3DTexture>;
  }

  /**
   * スタジオの照明。キャスターそれぞれに正面上からのキーライト（影あり）、カメラ側からの柔らかいフィル、
   * 後ろ上からの逆光（髪と肩の輪郭を光らせる）、背後の LED ビジョンからの青い照り返し。
   * Why not: フィルと照り返しを面光源（RectAreaLight）にすると柔らかいが、計算に使う表（約 300KB）を読み込むことになるので、
   * 向きを持つ光と広く柔らかいスポットで代える
   */
  private addLights() {
    this.bounce.intensity = 0.96;
    this.scene.add(this.bounce);
    for (const role of ["main", "sub"] as const) {
      const main = role === "main";
      const key = new THREE.SpotLight(main ? "#fff0de" : "#fff5ea", 36, 14);
      key.castShadow = true;
      key.shadow.mapSize.set(1536, 1536);
      key.shadow.bias = -0.0002;
      key.shadow.normalBias = 0.00145;
      key.shadow.camera.far = 9;
      this.keys.push(key);
      this.scene.add(key, key.target);

      const rim = new THREE.SpotLight(main ? "#add3ff" : "#bddcff", 40, 10, THREE.MathUtils.degToRad(22), 0.7, 2);
      this.rims.push(rim);
      this.scene.add(rim, rim.target);
    }
    // 放送開始時と追加演出からの復帰に同じ照明位置を使う。
    this.lightDancers(danceDepth, 0);
    // カメラ側からのフィル（顔の影を浅くする）
    const fill = new THREE.DirectionalLight("#eaf0ff", 0.31);
    fill.position.set(0, 2.2, 4.6);
    fill.target.position.set(0, 1.2, -0.5);
    this.scene.add(fill, fill.target);
    // AD はキーライトの外でセットの方を向く。プロンプターの脇から柔らかく照らす。
    const cue = new THREE.SpotLight("#fff4e9", 23, 6, THREE.MathUtils.degToRad(22), 0.8, 2);
    cue.position.set(-1.8, 2.55, 1.55);
    cue.target.position.set(CREW_POSITION.x, 1.42, CREW_POSITION.z);
    cue.castShadow = true;
    cue.shadow.mapSize.set(1024, 1024);
    cue.shadow.bias = -0.00012;
    cue.shadow.normalBias = 0.0015;
    // マイクの風防から顎下まで約10 cm離れている。狭い光源のままだと
    // ブームと風防の影が一つにつながり、首に深い溝があるように見える。
    cue.shadow.radius = 4.3;
    cue.shadow.intensity = 0.91;
    cue.shadow.camera.near = 0.3;
    cue.shadow.camera.far = 6;
    this.scene.add(cue, cue.target);
    const back = new THREE.SpotLight("#c9ddff", 7.5, 3.8, THREE.MathUtils.degToRad(28), 0.62, 2);
    back.position.set(0.48, 2.8, 5.67);
    back.target.position.set(CREW_POSITION.x, 1.45, CREW_POSITION.z);
    this.scene.add(back, back.target);
    // LED ビジョンの照り返し（背中と髪の後ろがうっすら青くなる）
    const spill = new THREE.SpotLight("#4f86ff", 8, 9, THREE.MathUtils.degToRad(70), 1, 2);
    spill.position.set(0, 2.15 + STAGE_TOP, -3.0);
    spill.target.position.set(0, 1.2, 0);
    this.scene.add(spill, spill.target);
    const frontal = fill.position.clone().sub(fill.target.position).normalize();
    return {
      AnchorM: { key: this.keys[0].position, rim: this.rims[0].position, fill: frontal },
      AnchorF: { key: this.keys[1].position, rim: this.rims[1].position, fill: frontal },
      AD: { key: cue.position, rim: back.position, fill: new THREE.Vector3(0.04, 0.134, -1) },
    };
  }
}
