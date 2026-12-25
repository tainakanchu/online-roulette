import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { MarginLabels } from "../../../utils/raceResult";
import type { RaceGrade } from "../../../utils/horseRaceStorage";
import { numberInk } from "../broadcastGraphics";
import { createLedModuleDetail, LED_MODULE_SIZE, LEDS_PER_MODULE } from "./ledTextures";
import { PHOTO_VIEW_HEIGHT, PHOTO_TAG_BAND } from "./photoFinish";
import { createLedScreenMaterial, LED_MODULE_GLSL, LED_VERTEX_GLSL, ledModuleUniforms, type LedModules } from "./props";
import { BOARD_HEIGHT, BOARD_WIDTH, drawVisionBoard, finishFrameScale, photoTags, VIDEO_WIDTH } from "./visionBoard";
import { VISION_HEIGHT, VISION_VIDEO_WIDTH, VISION_WIDTH } from "./visionDimensions";
import { CLEAR_SKY, OVERCAST_SKY } from "./surfaceCommon";

const FONT = `Arial, "Hiragino Sans", "Noto Sans JP", "Noto Sans TC", sans-serif`;
const VIDEO_SHARE = VIDEO_WIDTH / BOARD_WIDTH;
// Match the LED pitch on the portion carrying names, numbers and margins.
// The live image on the left already has its own texture.
const PANEL_HEIGHT = Math.round((VISION_HEIGHT / LED_MODULE_SIZE) * LEDS_PER_MODULE);
const PANEL_WIDTH = Math.round(((VISION_WIDTH - VISION_VIDEO_WIDTH) / LED_MODULE_SIZE) * LEDS_PER_MODULE);

export interface VisionLabels extends MarginLabels {
  /** 「第」「レース」のように、レース番号の前後に付ける言葉 */
  racePrefix: string;
  raceSuffix: string;
  time: string;
  going: string;
  official: string;
  photo: string;
  /** 写真判定の画面の見出し（「写真判定」） */
  photoFinish: string;
  /** 右の実況表示（「ルーレット実況」など） */
  live: string;
}

export interface VisionInfo {
  raceNumber: number;
  grade?: RaceGrade;
  distanceMeters?: number;
  /** 中央の出馬表に出すレース名（格付けを含む） */
  title: string;
  /** 芝・ダート */
  surface: string;
  /** 良・稍重・重・不良 */
  going: string;
  labels: VisionLabels;
  entries: Array<{ number: number; color: string; name: string }>;
}

/** live: 中継 / photo: 写真判定（決勝写真を映す） / result: 着順掲示板 */
export type VisionMode = "live" | "photo" | "result";

/** 写真判定の画面で、決勝写真の上に付ける馬番の札（x は写真の横の位置 0..1） */
export interface PhotoMark {
  index: number;
  x: number;
}

export interface VisionState {
  mode: VisionMode;
  /** ゴールした順の馬 index（中継画面の着順の枠と、着順掲示板に出す） */
  placings: number[];
  /** placings[i] と placings[i + 1] の着差の表示（例: 「クビ」「1 1/2」） */
  margins: string[];
  /** 着順に並べた各馬の走破時計 */
  times: string[];
  /** 勝ち時計（例: 1:33.5）。ゴール前は空 */
  finalTime: string;
  /** 中継映像の左上の走破時計（例: 1.05）。レース前は空 */
  clock: string;
  /** 中継映像の下に出す現在の位置順（馬 index） */
  liveOrder: number[];
  photo: boolean;
  confirmed: boolean;
}

const emptyState = (): VisionState => ({
  mode: "live",
  placings: [],
  times: [],
  margins: [],
  finalTime: "",
  clock: "",
  liveOrder: [],
  photo: false,
  confirmed: false,
});

const VIDEO_VERTEX = /* glsl */ `
  ${LED_VERTEX_GLSL}
  varying vec2 vUv;
  void main() {
    ledView();
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const VIDEO_FRAGMENT = /* glsl */ `
  uniform sampler2D uVideo;
  uniform sampler2D uOverlay;
  uniform vec2 uFrameScale;
  uniform bool uStill;
  uniform vec2 uStillLevels;
  uniform float uVideoShare;
  uniform vec3 uLedDrive;
  ${LED_MODULE_GLSL}
  varying vec2 vUv;
  vec3 drivePicture(vec3 linear) {
    float peak = max(linear.r, max(linear.g, linear.b));
    float luma = dot(linear, vec3(0.2126,0.7152,0.0722));
    vec3 signal = linear + 0.43 * (uLedDrive - 1.0) * (linear - luma);
    if (uStill) {
      // The finish frame has already passed through the broadcast camera.
      // Spread pale coats and rails out below the LED shoulder before the
      // camera films them a second time. Scale all channels (and the halo)
      // together so the saturation boost cannot overdrive coloured silks.
      float level = mix(uStillLevels.x, uStillLevels.y, peak * peak * peak);
      float boosted = max(signal.r, max(signal.g, signal.b));
      return max(signal, vec3(0.0)) * (peak * level / max(0.00001, boosted));
    }
    vec3 gain = mix(vec3(1.0), uLedDrive, smoothstep(0.24,0.88,peak));
    return max(signal, vec3(0.0)) * gain;
  }
  void main() {
    vec2 st = (vUv - 0.5) * uFrameScale + 0.5;
    // The video render target and the finish photograph have no mipmaps.
    // Integrate the lens surround symmetrically around the original ray.
    // Keep the photo tags, centre line and nose positions on their exact UVs.
    vec2 dx = dFdx(st), dy = dFdy(st);
    vec2 x = 1.26 * dx + 0.52 * dy, y = 1.26 * dy - 0.52 * dx;
    vec4 halo = 0.25 * (texture2D(uVideo, st-x) + texture2D(uVideo, st+x)
      + texture2D(uVideo, st-y) + texture2D(uVideo, st+y));
    vec3 color;
    if (uStill) {
      // 入線写真は出力済みの sRGB バイト列でミップなし。縮小時は1画素内の4点を
      // 平均し、柵や芝の細い線がカメラの移動でちらつくのを抑える。
      vec2 a = dx * 0.25;
      vec2 b = dy * 0.25;
      vec4 samples = texture2D(uVideo, st-a-b) + texture2D(uVideo, st+a-b)
        + texture2D(uVideo, st-a+b) + texture2D(uVideo, st+a+b);
      color = sRGBTransferEOTF(samples * 0.25).rgb;
      halo = sRGBTransferEOTF(halo);
      // The clock hands and rails are already softened by the first
      // camera. Recover some of their local contrast from the same four
      // surrounding taps. Keep black and white anchored without an outline.
      float peak = max(color.r, max(color.g, color.b));
      float surround = max(halo.r, max(halo.g, halo.b));
      color *= 1.0 + 0.52 * (peak - surround) * (1.0 - peak);
    } else {
      color = texture2D(uVideo, st).rgb;
      vec4 overlay = texture2D(uOverlay, vUv);
      color = mix(color, overlay.rgb, overlay.a);
      vec4 around = texture2D(uOverlay, vUv, 1.55);
      halo.rgb = mix(halo.rgb, around.rgb, around.a);
    }
    gl_FragColor = vec4(applyLedModules(drivePicture(color), drivePicture(halo.rgb), vec2(vUv.x * uVideoShare, vUv.y)), 1.0);
    #include <colorspace_fragment>
  }
`;

const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas not available");
  return { canvas, ctx };
};

const canvasTexture = (canvas: HTMLCanvasElement) => {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};

/** 6 着以下の通過では表示内容が変わらないので、大判のテクスチャを再送しない。 */
function visibleChange<T>(next: T[], prev: T[], count = Math.max(next.length, prev.length)) {
  for (let i = 0; i < count; ++i) if (next[i] !== prev[i]) return true;
  return false;
}

export class TurfVision {
  readonly group = new THREE.Group();
  /** 中継映像を撮るカメラ（動かすのはシーン側） */
  readonly camera = new THREE.PerspectiveCamera(16, VIDEO_WIDTH / BOARD_HEIGHT, 0.5, 1500);
  private readonly panel = makeCanvas(PANEL_WIDTH, PANEL_HEIGHT);
  private readonly panelTexture: THREE.CanvasTexture;
  private readonly overlay = makeCanvas(VIDEO_WIDTH, BOARD_HEIGHT);
  private readonly overlayTexture: THREE.CanvasTexture;
  private readonly programMaterial = new THREE.ShaderMaterial({
    uniforms: { frame: { value: null }, scale: { value: new THREE.Vector2(1, 1) } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `uniform sampler2D frame; uniform vec2 scale; varying vec2 vUv;
      void main() {
        vec2 st = (vUv - .5) * scale + .5;
        bool inside = all(greaterThanEqual(st, vec2(0.))) && all(lessThanEqual(st, vec2(1.)));
        gl_FragColor = inside ? texture2D(frame, st) : vec4(0., 0., 0., 1.);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  private readonly programQuad = new FullScreenQuad(this.programMaterial);
  private readonly videoTarget = new THREE.WebGLRenderTarget(640, 360, { type: THREE.HalfFloatType, samples: 2 });
  private readonly screenGeometry: THREE.PlaneGeometry;
  private readonly panelMesh: THREE.Mesh;
  private readonly videoMeshes: THREE.Mesh[];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private info: VisionInfo | null = null;
  private state: VisionState = emptyState();
  private panelDirty = true;
  private overlayDirty = true;
  /** 放送の入線写真と、接戦時にラインセンサーで撮った決勝写真は別に保持する。 */
  private finishFrame: THREE.Texture | null = null;
  private photoTexture: THREE.Texture | null = null;
  private photoMarks: PhotoMark[] = [];
  private judgeX = 0;
  private readonly videoMaterial: THREE.ShaderMaterial;
  private readonly drive = new THREE.Color();
  private readonly stillLevels = new THREE.Vector2();
  private readonly cloudCover: { value: number };

  constructor(daylight: LedModules["daylight"]) {
    this.cloudCover = daylight.uCloudCover;
    this.adjustDrive();
    this.panelTexture = this.track(canvasTexture(this.panel.canvas));
    this.panelTexture.repeat.x = 1 / (1 - VIDEO_SHARE);
    this.panelTexture.offset.x = -VIDEO_SHARE * this.panelTexture.repeat.x;
    this.overlayTexture = this.track(canvasTexture(this.overlay.canvas));
    const moduleDetail = this.track(createLedModuleDetail());
    const modules: LedModules = {
      daylight,
      texture: moduleDetail.texture,
      count: new THREE.Vector2(VISION_WIDTH / LED_MODULE_SIZE, VISION_HEIGHT / LED_MODULE_SIZE),
      perTile: moduleDetail.modulesPerTile,
    };
    // 境界を映像の右端に合わせる。映像の下に黒い板を重ねると、遠景で深度が競合する。
    this.screenGeometry = this.track(new THREE.PlaneGeometry(VISION_WIDTH, VISION_HEIGHT, 2));
    const { position, uv } = this.screenGeometry.attributes;
    for (const i of [1, 4]) {
      position.setX(i, VISION_VIDEO_WIDTH - VISION_WIDTH / 2);
      uv.setX(i, VIDEO_SHARE);
    }
    const screen = new THREE.Mesh(this.screenGeometry, this.track(createLedScreenMaterial(this.panelTexture, modules)));
    screen.material.color = this.drive;
    this.panelMesh = screen;
    this.group.add(screen);

    // 中継、写真判定、入線写真は左の 16:9 画面に切り替えて映す。
    const videoWidth = VISION_VIDEO_WIDTH;
    this.videoMaterial = this.track(
      new THREE.ShaderMaterial({
        vertexShader: VIDEO_VERTEX,
        fragmentShader: VIDEO_FRAGMENT,
        uniforms: {
          uVideo: { value: this.videoTarget.texture },
          uOverlay: { value: this.overlayTexture },
          uFrameScale: { value: new THREE.Vector2(1, 1) },
          uStill: { value: false },
          uStillLevels: { value: this.stillLevels },
          uVideoShare: { value: VIDEO_SHARE },
          uLedDrive: { value: this.drive },
          ...ledModuleUniforms(modules),
        },
      })
    );
    const video = new THREE.Mesh(this.track(new THREE.PlaneGeometry(videoWidth, VISION_HEIGHT)), this.videoMaterial);
    video.position.x = (videoWidth - VISION_WIDTH) / 2;
    this.videoMeshes = [video];
    this.selectFrame();
    this.group.add(video);
    this.disposables.push(this.videoTarget);
  }

  // 4コーナー側も同じ LED 表示・中継用レンダーターゲットを共有する。
  createRepeater() {
    const panel = new THREE.Group();
    const video = this.videoMeshes[0].clone();
    panel.add(this.panelMesh.clone(), video);
    this.videoMeshes.push(video);
    return panel;
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  setInfo(info: VisionInfo) {
    this.info = info;
    this.panelDirty = true;
    this.overlayDirty = true;
  }

  /** 表示の状態を差し替える。変わった所だけ描き直す */
  setState(next: Partial<VisionState>) {
    const prev = this.state;
    this.state = { ...prev, ...next };
    const s = this.state;
    if (
      s.mode !== prev.mode ||
      s.finalTime !== prev.finalTime ||
      s.photo !== prev.photo ||
      s.confirmed !== prev.confirmed ||
      visibleChange(s.placings, prev.placings, 5) ||
      visibleChange(s.times, prev.times, 5) ||
      visibleChange(s.margins, prev.margins, 4)
    ) {
      this.panelDirty = true;
    }
    if (
      s.mode !== prev.mode ||
      (s.mode === "live" && (s.clock !== prev.clock || visibleChange(s.liveOrder, prev.liveOrder)))
    ) {
      this.overlayDirty = true;
    }
    if (s.mode !== prev.mode) this.selectFrame();
  }

  /** RaceScene が保持する入線写真を参照する。GPU 上で完結させ、CPU への読み戻しはしない。 */
  setFinishFrame(texture: THREE.Texture) {
    this.finishFrame = texture;
    this.selectFrame();
  }

  private selectFrame() {
    const { mode } = this.state;
    const still = mode === "result" ? this.finishFrame : null;
    const source = mode === "photo" ? this.photoTexture : mode === "live" ? this.videoTarget.texture : still;
    for (const video of this.videoMeshes) video.visible = source !== null;
    // 左6インデックスは映像がない時のみ使う。右6インデックスは常に着順板。
    this.screenGeometry.setDrawRange(source ? 6 : 0, source ? 6 : 12);
    const uniforms = this.videoMaterial.uniforms;
    uniforms.uVideo.value = source;
    uniforms.uOverlay.value = still ? null : this.overlayTexture;
    uniforms.uStill.value = still !== null;
    const scale = still ? finishFrameScale(still.width, still.height) : { x: 1, y: 1 };
    uniforms.uFrameScale.value.set(scale.x, scale.y);
  }

  /**
   * 写真判定の画面に映す決勝写真と、馬番の札・判定線の位置。札は後ろの馬がゴールするたびに増える
   * @param judgeX 判定線（1 着の馬の鼻先）の写真の横の位置 0..1
   */
  setPhoto(texture: THREE.Texture, marks: PhotoMark[], judgeX: number) {
    const changed =
      texture !== this.photoTexture ||
      judgeX !== this.judgeX ||
      marks.length !== this.photoMarks.length ||
      marks.some((mark, i) => mark.index !== this.photoMarks[i].index || mark.x !== this.photoMarks[i].x);
    this.photoTexture = texture;
    this.photoMarks = marks;
    this.judgeX = judgeX;
    if (changed) this.overlayDirty = true;
    if (changed && this.state.mode === "photo") this.selectFrame();
  }

  reset() {
    this.finishFrame = null;
    this.photoTexture = null;
    this.photoMarks = [];
    this.setState(emptyState());
  }

  /** 中継映像を出しているか（映像を描く必要があるか）。写真判定の間は決勝写真を映すので描かない */
  get showsVideo() {
    return this.videoMeshes[0].visible && this.state.mode === "live";
  }

  /** 中継映像の縦の画素数 */
  get videoHeight() {
    return this.videoTarget.height;
  }

  /** シーンのカメラから中継映像の枠が見えているか */
  isVideoVisible(frustum: THREE.Frustum) {
    return this.showsVideo && this.videoMeshes.some(video => frustum.intersectsObject(video));
  }

  /** During the finish, the infield screen takes the same live feed as the broadcast truck. */
  copyBroadcast(renderer: THREE.WebGLRenderer, source: THREE.WebGLRenderTarget) {
    const previous = renderer.getRenderTarget();
    const ratio = source.width / source.height / (this.videoTarget.width / this.videoTarget.height);
    this.programMaterial.uniforms.frame.value = source.texture;
    this.programMaterial.uniforms.scale.value.set(Math.max(1, 1 / ratio), Math.max(1, ratio));
    renderer.setRenderTarget(this.videoTarget);
    this.programQuad.render(renderer);
    renderer.setRenderTarget(previous);
  }

  /**
   * 中継映像を描く。映像の枠が自分自身に映り込むと描画先のテクスチャを読みながら書くことになるので、描く間は隠す。
   * 影はメインの描画で更新した影をそのまま使う（影の描画をもう 1 回しない）
   */
  renderVideo(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    const shadowAuto = renderer.shadowMap.autoUpdate;
    const target = renderer.getRenderTarget();
    renderer.shadowMap.autoUpdate = false;
    for (const video of this.videoMeshes) video.visible = false;
    renderer.setRenderTarget(this.videoTarget);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(target);
    for (const video of this.videoMeshes) video.visible = true;
    renderer.shadowMap.autoUpdate = shadowAuto;
  }

  // Compensate for the light falling on the dark mask. Drive the emitters
  // in linear light before the lens response, leaving reflections untouched.
  // The finish photograph, video and standings use the same controller.
  private adjustDrive() {
    const cloud = THREE.MathUtils.smoothstep(this.cloudCover.value, CLEAR_SKY.cloudCover, OVERCAST_SKY.cloudCover);
    this.drive.setScalar(1.34 - 0.34 * cloud);
    // Linear midtone and peak white gains for the developed photo only.
    // Leave headroom for the reflection from the glass and module gain.
    this.stillLevels.set(0.7 - 0.025 * cloud, 0.97 - 0.055 * cloud);
  }

  /** 変わった所の Canvas を描き直す（毎フレーム呼んでよい） */
  update() {
    this.adjustDrive();
    if (this.panelDirty) {
      this.panelDirty = false;
      const { ctx } = this.panel;
      ctx.setTransform(PANEL_WIDTH / (BOARD_WIDTH - VIDEO_WIDTH), 0, 0, PANEL_HEIGHT / BOARD_HEIGHT, 0, 0);
      drawVisionBoard(ctx, this.info, this.state);
      this.panelTexture.needsUpdate = true;
    }
    if (this.overlayDirty) {
      this.overlayDirty = false;
      // 入線写真に重ねる情報はない。空のCanvasのアップロードと合成を省く。
      if (this.state.mode === "result") return;
      this.drawOverlay();
      this.overlayTexture.needsUpdate = true;
    }
  }

  private entry(index: number) {
    return this.info?.entries[index];
  }

  /**
   * 写真判定の画面: 決勝写真の上に、1 着の馬の鼻先の判定線と、ゴールした馬の馬番の札を重ねる。
   * 写真は先にゴールした馬ほど左に写り、馬は左を向いている（鼻先が札の位置）
   */
  private drawPhotoOverlay() {
    const { ctx, canvas } = this.overlay;
    // 画像上部は内ラチ側の鏡像。札の引き出し線を上下の境目で鼻先の列に合わせる。
    const lineX = this.judgeX * canvas.width;
    ctx.fillStyle = "#ff3e2a";
    ctx.fillRect(lineX - 1.5, 0, 3, canvas.height);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const middle = PHOTO_VIEW_HEIGHT + PHOTO_TAG_BAND / 2;
    for (const { index, nose, center } of photoTags(this.photoMarks)) {
      const entry = this.entry(index);
      if (!entry) continue;
      ctx.beginPath();
      ctx.moveTo(nose, PHOTO_VIEW_HEIGHT);
      ctx.lineTo(center, middle - 22);
      ctx.moveTo(nose, PHOTO_VIEW_HEIGHT + PHOTO_TAG_BAND);
      ctx.lineTo(center, middle + 22);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.fillRect(center - 25, middle - 23, 50, 46);
      ctx.fillStyle = entry.color;
      ctx.fillRect(center - 22, middle - 20, 44, 40);
      ctx.fillStyle = numberInk(entry.color);
      ctx.font = `bold 37px ${FONT}`;
      ctx.fillText(String(entry.number), center, middle + 2, 42);
    }
  }

  /** 中継映像に重ねる走破時計と位置順。 */
  private drawOverlay() {
    const { ctx, canvas } = this.overlay;
    const s = this.state;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!this.info) return;
    if (s.mode === "photo") {
      this.drawPhotoOverlay();
      return;
    }
    ctx.textBaseline = "middle";
    if (s.clock) {
      ctx.font = `bold 54px ${FONT}`;
      ctx.textAlign = "left";
      ctx.lineWidth = 7;
      ctx.strokeStyle = "rgba(0,0,0,0.8)";
      ctx.strokeText(s.clock, 30, 48);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(s.clock, 30, 48);
    }
    const step = 48;
    const width = s.liveOrder.length * step;
    const left = (canvas.width - width) / 2;
    s.liveOrder.forEach((index, i) => {
      const e = this.entry(index);
      if (!e) return;
      const cx = left + (i + 0.5) * step;
      ctx.fillStyle = e.color;
      ctx.fillRect(cx - 23, 505, 46, 48);
      ctx.fillStyle = numberInk(e.color);
      ctx.font = `bold 37px ${FONT}`;
      ctx.textAlign = "center";
      ctx.fillText(String(e.number), cx, 531, 44);
    });
  }

  dispose() {
    this.programMaterial.dispose();
    this.programQuad.dispose();
    this.disposables.forEach(d => d.dispose());
  }
}
