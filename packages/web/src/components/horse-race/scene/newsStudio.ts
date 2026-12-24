import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { NewsSegment, NewsShot } from "../../../utils/raceNews";
import { loadModel, takeNode, type ModelPart } from "./models";
import { NewsAnchor, type AnchorRole } from "./newsAnchors";
import { NewsCrew } from "./newsCrew";
import { addDetail, addFloorReflection, PlanarReflection } from "./newsMaterials";
import { createFloorMonitorScreen, createProgramLogo, createSideScreenBackground } from "./newsGraphicsTextures";
import { NewsScreens, type NewsWallInfo } from "./newsScreens";
import { ShaderWarmup } from "./shaderWarmup";
import { NEWS_VOLUMES, orderVolumes } from "./volumeStore";
import { createVolumeTexture } from "./volumeTexture";

// レースの後に流すニュース番組のスタジオ。競馬場とは別のシーン（単位はメートル）で、同じレンダラーで描く。
// セット（news-studio.glb）とキャスター（news-anchors.glb）は Blender で作り、材質・照明・カメラワーク・画面の中身はここで付ける。

export type NewsModels = [
  studio: GLTF,
  anchors: GLTF,
  crew: GLTF | null,
  portraits: HTMLImageElement,
  wall: HTMLImageElement,
  skyline: HTMLImageElement,
  director: HTMLImageElement,
];

const loadPlate = (name: string) =>
  new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}models/news/${name}.webp`);

const plateTexture = (image: HTMLImageElement) => {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
};

/** スタジオのモデルを読み込む（レースが始まったら先に読み始めておく）。AD は読めなくてもニュースは流す */
export const loadNewsModels = (): Promise<NewsModels> => {
  orderVolumes(NEWS_VOLUMES);
  return Promise.all([
    loadModel("news-studio.glb"),
    loadModel("news-anchors.glb"),
    loadModel("news-ad.glb").catch(error => {
      console.warn("Failed to load news crew", error);
      return null;
    }),
    loadPlate("presenters"),
    loadPlate("editorial-wall"),
    loadPlate("skyline"),
    loadPlate("floor-director"),
  ]);
};

/** スタジオの画面。絵を描くのに時間がかかるので、セットとは別に、先に作れるようにする */
export const createNewsScreens = ([, , , , wall, , director]: NewsModels) =>
  new NewsScreens({
    wall,
    director,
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
const WALL_ASPECT = 16 / 9;
/** キャスターの席（main は画面の左、sub は右） */
const SEAT_X: Record<AnchorRole, number> = { main: -0.85, sub: 0.85 };

// The portrait geometry only has a front face. The sky blocked by the two
// cuffs and folded hands must shade the paper as well as the stone below it.
const DESK_CONTACT = /* glsl */ `
  float deskLight(vec2 position) {
    vec2 p = vec2(abs(position.x) - ${SEAT_X.sub}, position.y + 0.13);
    vec2 distanceToHands = vec2(max(abs(p.x) - 0.17, 0.0), p.y);
    vec2 near = distanceToHands / vec2(0.075, 0.055);
    vec2 far = distanceToHands / vec2(0.14, 0.15);
    return 1.0 - 0.46 * exp(-dot(near, near)) - 0.32 * exp(-dot(far, far));
  }
`;
/**
 * AD の立ち位置。左と正面のスタジオカメラ（x = -1.6, 0）の間で、キャスターの方を向く。
 * 正面の放送カメラと、その引きの画角から外れた位置でカンペを出す。
 */
const CREW_POSITION = new THREE.Vector3(-0.75, 0, 4.3);

interface CameraPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** 縦の画角（度） */
  fov: number;
}

const pose = (position: [number, number, number], target: [number, number, number], fov: number): CameraPose => ({
  position: new THREE.Vector3(...position),
  target: new THREE.Vector3(...target),
  fov,
});

const lerpPose = (a: CameraPose, b: CameraPose, t: number, out: CameraPose) => {
  out.position.lerpVectors(a.position, b.position, t);
  out.target.lerpVectors(a.target, b.target, t);
  out.fov = THREE.MathUtils.lerp(a.fov, b.fov, t);
  return out;
};

const easeInOut = (t: number) => {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * カットごとのカメラ。スタジオカメラ（ペデスタル）の前から望遠で撮る。カットの間はゆっくり寄る・引く。
 * [始まり, 終わり, 動きにかける秒数]
 */
const SHOTS: Record<Exclude<NewsShot, "vtr">, [CameraPose, CameraPose, number]> = {
  // 番組の頭: クレーンで高い所から降りてくる
  opening: [pose([0.14, 1.93, 4.72], [0, 1.36, -1.1], 40), pose([0, 1.57, 4.32], [0, 1.27, -0.92], 36), 3],
  // メインキャスターを画面の左 1/3 に置き、右の空いた所に肩のパネル（HTML）を出す
  mainSingle: [
    pose([-0.92, 1.38, 3.95], [-0.6, 1.26, -0.32], 12.8),
    pose([-0.92, 1.38, 3.8], [-0.6, 1.26, -0.32], 12.5),
    6,
  ],
  subSingle: [pose([1.08, 1.3, 3.95], [0.6, 1.14, -0.55], 12.5), pose([1.06, 1.29, 3.75], [0.6, 1.14, -0.55], 12), 6],
  // 2 人の頭が画面の上 1/3 に来るよう、少し上から
  twoShot: [pose([0, 1.5, 4.5], [0, 1.18, -0.6], 24), pose([0, 1.48, 4.2], [0, 1.18, -0.6], 23), 5],
  sideTwoShot: [pose([3.0, 1.6, 3.6], [-0.2, 1.2, -1], 30), pose([2.8, 1.55, 3.4], [-0.2, 1.2, -1], 29), 5],
  // 背後の大型ビジョンを正面から（下の縁に 2 人の頭が少し入る）
  wall: [pose([0, 2.1, 2.7], [0, 2.1, -3.2], 33), pose([0, 2.12, 2.3], [0, 2.12, -3.2], 31), 6],
  // 切り替えの手違い: メインキャスターの左後ろから、スタジオカメラとカンペを掲げる AD を撮ってしまう（慌ててズームする）
  blooper: [pose([-1.9, 1.72, -1.25], [-0.5, 1.2, 4.3], 30), pose([-1.86, 1.7, -1.2], [-0.7, 1.3, 4.3], 19), 2.3],
  // 番組の終わり: ツーショットから引いて、スタジオ全体へ
  closing: [pose([0, 1.48, 4.2], [0, 1.18, -0.6], 23), pose([0, 1.71, 4.72], [0, 1.31, -0.93], 37), 5],
};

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
  private readonly bloom: UnrealBloomPass;
  private readonly reflection = new PlanarReflection(STAGE_TOP);
  private readonly anchors: Record<AnchorRole, NewsAnchor>;
  private readonly crew: NewsCrew | null;
  private info: NewsWallInfo | null = null;
  /** カットの始まりの時点の、番組の残り時間（秒） */
  private remainingAtStart = 0;
  private readonly floors: THREE.Object3D[] = [];
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly pose = pose([0, 0, 0], [0, 0, 0], 30);
  private segment: NewsSegment | null = null;
  private segmentTime = 0;
  private readonly frameSize = new THREE.Vector2(1, 1);
  private onAir = false;
  /** 映す前に、シェーダーとテクスチャを少しずつ用意する（進めるのはシーン側） */
  readonly shaders: ShaderWarmup;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    [studio, anchors, crew, portraits, , skyline]: NewsModels,
    private readonly screens: NewsScreens,
    room: THREE.Texture
  ) {
    this.scene.background = new THREE.Color("#04060b");
    this.scene.environment = room;
    this.scene.environmentIntensity = 0.29;

    const city = this.track(plateTexture(skyline));
    const atlas = this.track(plateTexture(portraits));
    this.disposables.push(screens);
    this.graphics.background = new THREE.Color("#0d1921");
    this.resultPanel = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(2, 2)),
      this.track(new THREE.MeshBasicMaterial({ map: this.screens.wall, toneMapped: false }))
    );
    this.graphicsCamera.position.z = 1;
    this.graphics.add(this.resultPanel);

    this.buildSet(studio, city);
    this.anchors = {
      main: new NewsAnchor(anchors, "main", atlas, part => this.material(part)),
      sub: new NewsAnchor(anchors, "sub", atlas, part => this.material(part)),
    };
    this.scene.add(this.anchors.main.group, this.anchors.sub.group);
    this.crew = crew ? new NewsCrew(crew, part => this.material(part)) : null;
    if (this.crew) {
      this.crew.group.position.copy(CREW_POSITION);
      // モデルは +Z を向いているので、キャスター（-Z）の方へ回す
      this.crew.group.rotation.y = Math.PI;
      this.scene.add(this.crew.group);
    }
    this.addLights();

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(1);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // 光のライン・照明のレンズ・ハローだけがにじむ程度に（明るさ 1 を超える所だけ。画面全体が霞まないよう弱めに）
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.09, 0.3, 1.18);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.shaders = new ShaderWarmup(renderer, this.scene, this.camera, target);
    this.shaders.add(this.scene);
  }

  /** 引っかからずに映せるか */
  get isReady() {
    return this.shaders.isIdle;
  }

  /** 大型ビジョンに出す写真・結果 */
  setInfo(info: NewsWallInfo) {
    this.info = info;
    this.screens.setInfo(info);
  }

  /**
   * カットを切り替える。話す人・顔の向き・ビジョンの中身もカットに合わせる
   * @param remaining 番組の残り時間（このカットを含む。AD のカンペに書く）
   */
  setSegment(segment: NewsSegment, remaining: number) {
    this.segment = segment;
    this.segmentTime = 0;
    this.remainingAtStart = remaining;
    const single = segment.shot === "mainSingle" || segment.shot === "subSingle";
    this.screens.setMode(segment.shot === "blooper" ? "cue" : single ? "backdrop" : segment.wall);
    const { main, sub } = this.anchors;
    main.setFrontCamera(segment.shot !== "blooper");
    sub.setFrontCamera(segment.shot !== "blooper");
    main.setSpeaking(segment.speaker === "main" && segment.shot !== "vtr");
    sub.setSpeaking(segment.speaker === "sub" && segment.shot !== "vtr");
    // ひとことの場面は 2 人で顔を見合わせる。それ以外は正面のカメラを見る（聞いている人は少し相手の方へ）
    const isTalk = segment.id === "comment";
    const closing = segment.id === "closing";
    main.setLook(isTalk ? 0.32 : !closing && segment.speaker === "sub" ? 0.12 : 0);
    sub.setLook(isTalk ? -0.42 : !closing && segment.speaker === "main" ? -0.12 : 0);
    this.updateCamera(0);
  }

  update(shotTime: number) {
    const dt = Math.max(0, shotTime - this.segmentTime);
    this.segmentTime = shotTime;
    // 締めの挨拶のあとは、カメラが引く間、正面を向いて静かに待つ。
    if (this.segment?.id === "closing" && this.segment.speaker && shotTime >= 1.9) {
      this.anchors[this.segment.speaker].setSpeaking(false);
    }
    this.anchors.main.update(dt);
    this.anchors.sub.update(dt);
    if (this.info) {
      const card = this.info.cueCard(Math.max(0, this.remainingAtStart - this.segmentTime));
      this.crew?.setCard(card);
      this.crew?.update(dt);
      if (this.segment?.shot === "blooper") this.screens.setCueCard(card);
    }
    this.updateCamera(this.segmentTime);
  }

  render() {
    const insert = this.segment?.shot === "blooper";
    if (this.segment?.shot === "wall" || insert) {
      // A short motorized zoom onto the floor director's actual cue.
      this.graphicsCamera.zoom = insert ? 1 + 0.065 * easeInOut(this.segmentTime / 1.9) : 1;
      this.graphicsCamera.updateProjectionMatrix();
      // Take the results graphics feed directly to air, at the actual screen resolution.
      this.renderer.render(this.graphics, this.graphicsCamera);
      return;
    }
    this.scene.updateMatrixWorld();
    // The mirror renders first, so it cannot rely on RenderPass to update
    // the main camera after the crane move or the first frame of a cut.
    this.camera.updateMatrixWorld();
    this.reflection.render(this.renderer, this.scene, this.camera, this.floors);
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
    this.sizeTargets();
  }

  dispose() {
    this.shaders.dispose();
    this.anchors.main.dispose();
    this.anchors.sub.dispose();
    this.crew?.dispose();
    this.scene.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
      if (object instanceof THREE.SpotLight) object.dispose();
    });
    this.materials.forEach(material => material.dispose());
    this.disposables.forEach(item => item.dispose());
    this.reflection.dispose();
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
    const shot = this.segment?.shot ?? "opening";
    if (shot === "vtr") return;
    const [from, to, seconds] = SHOTS[shot];
    lerpPose(from, to, easeInOut(t / seconds), this.pose);
    // 縦長の画面では横が狭くなるので、画角を広げて 2 人が収まるようにする
    const narrow = this.camera.aspect < 1.2;
    this.camera.fov = narrow ? Math.min(70, this.pose.fov * 1.7) : this.pose.fov;
    this.camera.position.copy(this.pose.position);
    this.camera.lookAt(this.pose.target);
    this.camera.updateProjectionMatrix();
  }

  /** セットのノードを並べる。画面は画面ごとのテクスチャ、それ以外はマテリアル名で材質を決める */
  private buildSet(gltf: GLTF, city: THREE.Texture) {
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
          material = this.cached("CityBackdrop", () => {
            const m = new THREE.MeshBasicMaterial({ map: city });
            // 窓の外の夜景は自分で光っている（照明に左右されない）
            m.toneMapped = false;
            return m;
          });
        } else if (part.materialName === "DeskLogo" || child.name === "DeskLogo") {
          material = this.cached("DeskLogo", () => {
            const m = new THREE.MeshBasicMaterial({ map: this.screens.logo });
            m.color.setScalar(1.4);
            return m;
          });
        } else {
          material = this.material(part);
        }
        const mesh = new THREE.Mesh(part.geometry, material);
        const isFloor = part.materialName === "StageFloor" || part.materialName === "StudioFloor";
        mesh.receiveShadow = true;
        mesh.castShadow = !isFloor && !(material instanceof THREE.MeshBasicMaterial);
        if (isFloor) this.floors.push(mesh);
        group.add(mesh);
      }
      this.scene.add(group);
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
    const glow = (hex: string, intensity: number) => {
      const m = new THREE.MeshBasicMaterial({ color: hex });
      m.color.multiplyScalar(intensity);
      return m;
    };
    const physical = (params: THREE.MeshPhysicalMaterialParameters) =>
      new THREE.MeshPhysicalMaterial({ color, ...params });
    const detail = this.detailTextures();
    switch (name) {
      // ----- 床 -----
      case "StageFloor":
      case "StudioFloor":
        return addFloorReflection(
          addDetail(physical({ roughness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.12, envMapIntensity: 0.25 }), {
            texture: detail.floor,
            period: 1.6,
            space: "world",
            color: `diffuseColor.rgb *= 0.78 + 0.44 * detail.r;
              diffuseColor.rgb += vec3(0.05, 0.06, 0.08) * smoothstep(0.75, 1.0, detail.g);`,
            roughness: `roughnessFactor = clamp(roughnessFactor * (0.55 + detail.b * 1.3), 0.04, 1.0);`,
            bump: 0.003,
          }),
          this.reflection,
          name === "StageFloor" ? 0.6 : 0.45
        );
      // ----- デスク -----
      case "DeskTop":
        return addDetail(physical({ color: "#b0c2ce", roughness: 0.2, clearcoat: 0.55, clearcoatRoughness: 0.13 }), {
          texture: detail.stone,
          period: 0.8,
          space: "world",
          declarations: DESK_CONTACT,
          color: `diffuseColor.rgb *= mix(1.0, 0.78, smoothstep(0.56, 0.86, detail.r)) * (0.97 + 0.06 * detail.g);
            diffuseColor.rgb *= deskLight(vDetailPos.xz * 0.8);`,
          roughness: `roughnessFactor = clamp(roughnessFactor + (detail.b - 0.2) * 0.2, 0.05, 1.0);`,
          bump: 0.0008,
        });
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
        return glow("#a8dcff", 3.2);
      case "StageRim":
        return glow("#86c8ff", 3);
      case "Halo":
        return glow("#f4f8ff", 4);
      case "LightLens":
        return glow("#fff0d6", 6);
      case "SoftPanel":
        return glow("#f6f8ff", 2.6);
      // ----- 窓 -----
      case "Glass":
        return physical({
          color: "#9fb7d4",
          roughness: 0.04,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
          envMapIntensity: 1.2,
        });
      case "Prompter":
        return physical({ color: "#1b2330", roughness: 0.05, transparent: true, opacity: 0.7, envMapIntensity: 1.5 });
      // ----- 植栽 -----
      case "Moss":
        return addDetail(physical({ roughness: 0.95, sheen: 0.6, sheenColor: new THREE.Color("#a6c46a") }), {
          texture: detail.skin,
          period: 0.06,
          space: "world",
          color: `diffuseColor.rgb *= 0.7 + 0.6 * detail.g;`,
          bump: 0.004,
        });
      case "Leaf":
        return physical({ roughness: 0.6, side: THREE.DoubleSide });
      // ----- 機材・椅子・小物 -----
      case "Truss":
      case "LightBody":
      case "CameraBody":
      case "Tablet":
        return physical({ roughness: 0.45, metalness: 0.35 });
      case "Ceiling":
        return new THREE.MeshBasicMaterial({ color: "#020305" });
      case "ChairLeather":
      case "Shoes":
        return addDetail(physical({ roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.4 }), {
          texture: detail.skin,
          period: 0.03,
          space: "object",
          roughness: `roughnessFactor = clamp(roughnessFactor + (0.5 - detail.g) * 0.4, 0.2, 0.8);`,
          bump: 0.002,
        });
      case "StaffShirt":
      case "StaffPants":
        return addDetail(
          physical({ roughness: 0.85, sheen: 0.4, sheenColor: color.clone().lerp(new THREE.Color("#ffffff"), 0.3) }),
          {
            texture: detail.wool,
            period: 0.04,
            space: "object",
            color: `diffuseColor.rgb *= 0.9 + 0.2 * detail.r;`,
            bump: 0.0008,
          }
        );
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
      case "Paper":
        return addDetail(physical({ roughness: 0.85, side: THREE.DoubleSide }), {
          texture: detail.stone,
          period: 1,
          space: "world",
          declarations: DESK_CONTACT,
          color: `vec2 sheet = vDetailPos.xz;
            float line = abs(fract(sheet.y * 120.0) - 0.5);
            float ink = (1.0 - smoothstep(0.07, 0.23, line)) * (1.0 - smoothstep(0.3, 0.8, fwidth(sheet.y) * 120.0));
            float margin = 1.0 - smoothstep(0.067, 0.086, abs(abs(sheet.x) - 0.85));
            diffuseColor.rgb *= deskLight(sheet) * (1.0 - 0.48 * ink * margin);`,
        });
      // ----- キャスター -----
      case "Skin":
        return addDetail(
          physical({ roughness: 0.55, sheen: 0.25, sheenColor: new THREE.Color("#ffc6a8"), sheenRoughness: 0.6 }),
          {
            texture: detail.skin,
            period: 0.04,
            space: "object",
            color: `diffuseColor.rgb *= 0.95 + 0.1 * detail.r;`,
            roughness: `roughnessFactor = clamp(roughnessFactor + (detail.b - 0.5) * 0.2 + (0.5 - detail.g) * 0.3, 0.3, 0.9);`,
            bump: 0.0012,
          }
        );
      case "Hair":
      case "HairM":
      case "HairF":
      case "Brow":
        // 毛束の筋は控えめに（強いと頭の上で毛の断面が編み目のように見える）。艶は髪の色のまま弱く（青い逆光で色が浮かないように）
        return addDetail(
          physical({ roughness: 0.45, sheen: 0.3, sheenColor: color.clone().multiplyScalar(2), sheenRoughness: 0.4 }),
          {
            texture: detail.hair,
            period: 0.08,
            space: "object",
            color: `diffuseColor.rgb *= (0.85 + 0.25 * detail.r) * (0.82 + 0.18 * detail.g);`,
            roughness: `roughnessFactor = clamp(roughnessFactor + (detail.b - 0.5) * 0.15, 0.25, 0.8);`,
            bump: 0.0008,
          }
        );
      case "EyeWhite":
      case "Iris":
      case "Pupil":
        // 目は濡れているので、照明の映り込み（キャッチライト）が出るように艶を強く
        return physical({ roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03 });
      case "Lips":
        return physical({ roughness: 0.4, clearcoat: 0.3, clearcoatRoughness: 0.3 });
      case "MouthInner":
        return physical({ roughness: 0.7 });
      case "Teeth":
        return physical({ roughness: 0.3 });
      case "SuitM":
      case "JacketF":
      case "SkirtF":
        // 艶（sheen）は布の縁がわずかに光る程度に。強いと紺のスーツが灰色に見える
        return addDetail(
          physical({ roughness: 0.8, sheen: 0.12, sheenColor: color.clone().lerp(new THREE.Color("#ffffff"), 0.2) }),
          {
            texture: detail.wool,
            period: 0.05,
            space: "object",
            color: `diffuseColor.rgb *= (0.84 + 0.28 * detail.r) * (0.94 + 0.12 * detail.b);`,
            roughness: `roughnessFactor = clamp(roughnessFactor + (detail.g - 0.5) * 0.2, 0.5, 1.0);`,
            bump: 0.001,
          }
        );
      case "Shirt":
      case "Blouse":
      case "Tie":
        return addDetail(
          physical({ roughness: name === "Tie" ? 0.38 : 0.62, sheen: 0.5, sheenColor: new THREE.Color("#ffffff") }),
          {
            texture: detail.wool,
            period: name === "Tie" ? 0.02 : 0.03,
            space: "object",
            color: `diffuseColor.rgb *= 0.95 + 0.1 * detail.r;`,
            bump: 0.0006,
          }
        );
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
    this.scene.add(new THREE.HemisphereLight("#9fb4d6", "#0b1220", 0.35));
    for (const role of ["main", "sub"] as const) {
      const x = SEAT_X[role];
      const key = new THREE.SpotLight("#fff2e2", 39, 14, THREE.MathUtils.degToRad(22), 0.6, 2);
      key.position.set(x + Math.sign(x) * 0.8, 4.4, 4.2);
      key.target.position.set(x, 1.15, -0.55);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.bias = -0.0002;
      key.shadow.normalBias = 0.02;
      this.scene.add(key, key.target);

      const rim = new THREE.SpotLight("#dfe9ff", 40, 10, THREE.MathUtils.degToRad(26), 0.7, 2);
      rim.position.set(x - Math.sign(x) * 1.2, 4.3, -3.0);
      rim.target.position.set(x, 1.3, -0.5);
      this.scene.add(rim, rim.target);
    }
    // カメラ側からのフィル（顔の影を浅くする）
    const fill = new THREE.DirectionalLight("#f3f6ff", 0.55);
    fill.position.set(0, 2.2, 4.6);
    fill.target.position.set(0, 1.2, -0.5);
    this.scene.add(fill, fill.target);
    // LED ビジョンの照り返し（背中と髪の後ろがうっすら青くなる）
    const spill = new THREE.SpotLight("#4f86ff", 7, 9, THREE.MathUtils.degToRad(70), 1, 2);
    spill.position.set(0, 2.15 + STAGE_TOP, -3.0);
    spill.target.position.set(0, 1.2, 0);
    this.scene.add(spill, spill.target);
  }
}
