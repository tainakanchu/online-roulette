import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

// ガチルーレットとパチンコで共有する 3D の土台。three を読み込むので、遅延読み込みするシーンからだけ import すること。
// 長さの単位は物理と同じメートル（球は 1cm ほど）。既定値もその大きさに合わせてある。

export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ----- 後片付け -----

const isTexture = (value: unknown): value is THREE.Texture => value instanceof THREE.Texture;

/** root 以下のジオメトリ・マテリアル・テクスチャ（uniform も含む）・影を解放し、親から外す。共有していても 1 度ずつ */
export const disposeObject3D = (root: THREE.Object3D) => {
  const disposables = new Set<{ dispose(): void }>();
  root.traverse(object => {
    if (object instanceof THREE.Light) disposables.add(object);
    if (object instanceof THREE.InstancedMesh) disposables.add(object);
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line)) {
      if (!(object instanceof THREE.Sprite)) return;
    }
    // Sprite のジオメトリは three 全体で共有されている
    if (!(object instanceof THREE.Sprite)) disposables.add(object.geometry as THREE.BufferGeometry);
    const materials = [object.material, object.customDepthMaterial, object.customDistanceMaterial].flat() as (
      | THREE.Material
      | undefined
    )[];
    for (const material of materials) {
      if (!material) continue;
      disposables.add(material);
      for (const value of Object.values(material)) if (isTexture(value)) disposables.add(value);
      if (material instanceof THREE.ShaderMaterial)
        for (const { value } of Object.values(material.uniforms)) if (isTexture(value)) disposables.add(value);
    }
  });
  for (const item of disposables) item.dispose();
  root.removeFromParent();
};

// ----- 舞台 -----

export interface StageOptions {
  /** 背景色。省略すると透明（後ろの CSS が見える） */
  background?: THREE.ColorRepresentation;
  /** 金属と球に映り込む色付きの照明（部屋の壁に置く光る帯） */
  accents?: readonly THREE.ColorRepresentation[];
  environmentIntensity?: number;
  exposure?: number;
  /** 影を落とす範囲の半径（m）。狭いほど球の影が細かくなる */
  shadowRadius?: number;
  /** 主照明の向き（原点から見た光源の方向） */
  keyDirection?: THREE.Vector3Like;
  keyIntensity?: number;
  /** 光るところ（電飾）をにじませる。ポストプロセスが入るぶん重くなる。background も指定すること（透明とは併用できない） */
  bloom?: { strength: number; radius: number; threshold: number };
  /** canvas に付けるクラス名 */
  className?: string;
  onResize?: (width: number, height: number) => void;
  /** 描画コンテキストを失い、しばらく待っても戻らなかった。描画は止まったままなので、舞台ごと作り直すこと */
  onContextGone?: () => void;
}

const MAX_PIXEL_RATIO = 2;
const SHADOW_MAP_SIZE = 1024;
/** 1 フレームで進める時間の上限（秒）。隠れたタブから戻ったときに演出が飛ばないようにする */
const MAX_FRAME_SECONDS = 0.1;
/** 平均がこれより遅い状態が続いたら解像度を下げる（秒） */
const SLOW_FRAME_SECONDS = 1 / 42;
const QUALITY_WINDOW_FRAMES = 50;
/** コンテキストを失ってから、ブラウザが復帰させるのを待つ時間（ミリ秒） */
const CONTEXT_RESTORE_MS = 4000;

/**
 * レンダラー・環境光・主照明・リサイズ・描画ループをまとめた舞台。
 * シーンはこれを 1 つ持ち、scene に物を足して start() に毎フレームの処理を渡す。
 * WebGL が使えない環境ではコンストラクタが例外を投げるので、呼ぶ側で受けること。
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 30);
  readonly key: THREE.DirectionalLight;
  /** 小さい画面（≒スマホ）。形の細かさを決めるのに使う */
  readonly compact = Math.min(window.innerWidth, window.innerHeight) < 600;
  private readonly keyDirection: THREE.Vector3;
  private readonly composer: EffectComposer | null = null;
  private environment: THREE.WebGLRenderTarget | null = null;
  private readonly resizeObserver: ResizeObserver;
  private frame: ((delta: number, now: number) => void) | null = null;
  private frameId = 0;
  private lastFrameAt: number | null = null;
  private contextLost = false;
  private contextTimer: number | undefined;
  private disposed = false;
  private pixelRatioCap = MAX_PIXEL_RATIO;
  private measuredFrames = 0;
  private measuredSeconds = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: StageOptions = {}
  ) {
    const { background, bloom, exposure = 1, shadowRadius = 0.5, className } = options;
    const transparent = background === undefined;
    this.renderer = new THREE.WebGLRenderer({
      antialias: !bloom,
      alpha: transparent,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    if (background !== undefined) this.scene.background = new THREE.Color(background);
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    if (className) canvas.className = className;
    canvas.addEventListener("webglcontextlost", this.handleContextLost);
    canvas.addEventListener("webglcontextrestored", this.handleContextRestored);
    container.appendChild(canvas);

    this.keyDirection = new THREE.Vector3().copy(options.keyDirection ?? { x: 0.35, y: 1, z: 0.45 }).normalize();
    this.key = new THREE.DirectionalLight("#fff1dc", options.keyIntensity ?? 2.2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(SHADOW_MAP_SIZE);
    this.key.shadow.radius = 2.5;
    this.scene.add(this.key, this.key.target);
    this.focusShadow({ x: 0, y: 0, z: 0 }, shadowRadius);
    this.scene.environmentIntensity = options.environmentIntensity ?? 0.7;
    this.buildEnvironment();

    if (bloom) {
      this.composer = new EffectComposer(
        this.renderer,
        new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
      );
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(
        new UnrealBloomPass(new THREE.Vector2(1, 1), bloom.strength, bloom.radius, bloom.threshold)
      );
      this.composer.addPass(new OutputPass());
    }

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  /** 影を落とす範囲を合わせ直す（球に寄るカットで狭くすると、影が細かくなる） */
  focusShadow(center: THREE.Vector3Like, radius: number) {
    const { shadow, target } = this.key;
    target.position.copy(center);
    this.key.position.copy(target.position).addScaledVector(this.keyDirection, radius * 4);
    const { camera } = shadow;
    if (camera.right !== radius) {
      camera.right = camera.top = radius;
      camera.left = camera.bottom = -radius;
      camera.near = radius * 2;
      camera.far = radius * 6;
      camera.updateProjectionMatrix();
      const texel = (radius * 2) / shadow.mapSize.x;
      shadow.normalBias = texel * 0.8;
      shadow.bias = (-0.5 * texel) / (camera.far - camera.near);
    }
  }

  /** 毎フレーム update(経過秒, 時刻) を呼んでから描画する。経過秒は上限付き。もう一度呼ぶと update を差し替える */
  start(update: (delta: number, now: number) => void) {
    this.frame = update;
    if (this.frameId || this.contextLost || this.disposed) return;
    this.lastFrameAt = null;
    this.frameId = requestAnimationFrame(this.tick);
  }

  stop() {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.frame = null;
  }

  render() {
    if (this.contextLost || this.disposed) return;
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /** 今の画面を 2D canvas に写し取る（結果画像用） */
  capture(): HTMLCanvasElement {
    // 描画バッファは次のフレームで消えるので、描いた直後に同じタスクの中で写す
    this.render();
    const source = this.renderer.domElement;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext("2d")?.drawImage(source, 0, 0);
    return copy;
  }

  dispose() {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    window.clearTimeout(this.contextTimer);
    this.resizeObserver.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    canvas.removeEventListener("webglcontextrestored", this.handleContextRestored);
    disposeObject3D(this.scene);
    this.environment?.dispose();
    this.composer?.passes.forEach(pass => pass.dispose());
    this.composer?.dispose();
    this.renderer.dispose();
    // モードを行き来してもブラウザのコンテキスト数の上限に達しないよう、すぐに手放す
    if (!this.contextLost) this.renderer.forceContextLoss();
    canvas.remove();
  }

  private readonly tick = (now: number) => {
    this.frameId = requestAnimationFrame(this.tick);
    const elapsed = this.lastFrameAt === null ? 0 : Math.max(0, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    this.frame?.(Math.min(elapsed, MAX_FRAME_SECONDS), now);
    // update の中で stop / dispose されることがある
    if (!this.frameId) return;
    this.render();
    this.adaptQuality(elapsed);
  };

  /** 描画が追いつかない端末では解像度を段階的に下げる。上下に揺れないよう、戻しはしない */
  private adaptQuality(elapsed: number) {
    // 初回のシェーダー準備やタブの切り替えは数えない
    if (elapsed <= 0 || elapsed > 0.5) return;
    this.measuredFrames++;
    this.measuredSeconds += elapsed;
    if (this.measuredFrames < QUALITY_WINDOW_FRAMES) return;
    const average = this.measuredSeconds / this.measuredFrames;
    this.measuredFrames = this.measuredSeconds = 0;
    const current = this.renderer.getPixelRatio();
    if (average < SLOW_FRAME_SECONDS || current <= 1) return;
    this.pixelRatioCap = Math.max(1, current * 0.8);
    this.resize();
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height || this.disposed) return;
    const pixelRatio = Math.min(window.devicePixelRatio, this.pixelRatioCap);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer?.setPixelRatio(pixelRatio);
    this.composer?.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.options.onResize?.(width, height);
    // 大きさを変えると canvas は空になる。次のフレームまで待つと一瞬消えて見える
    if (this.frameId) this.render();
  }

  private buildEnvironment() {
    this.environment?.dispose();
    const room = new RoomEnvironment();
    // 壁を暗く、照明の板だけ明るいままにする。明るい部屋のままだと全体が白っぽくなり、金属の艶も出ない
    room.traverse(object => {
      if (object instanceof THREE.PointLight) object.intensity *= 0.22;
    });
    const { accents = ["#ffb347", "#ff3d8b", "#35c9ff"] } = this.options;
    accents.forEach((color, i) => {
      const angle = ((i + 0.5) / accents.length) * Math.PI * 2;
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(5, 0.7, 0.2),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(9) })
      );
      strip.position.set(Math.cos(angle) * 5.5, 2.4, Math.sin(angle) * 5.5);
      strip.lookAt(0, 2.4, 0);
      room.add(strip);
    });
    const generator = new THREE.PMREMGenerator(this.renderer);
    this.environment = generator.fromScene(room, 0.025);
    this.scene.environment = this.environment.texture;
    generator.dispose();
    disposeObject3D(room);
  }

  private readonly handleContextLost = (event: Event) => {
    // 既定の動作を止めないと復帰の通知が来ない
    event.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    window.clearTimeout(this.contextTimer);
    this.contextTimer = window.setTimeout(() => this.options.onContextGone?.(), CONTEXT_RESTORE_MS);
  };

  private readonly handleContextRestored = () => {
    if (this.disposed) return;
    window.clearTimeout(this.contextTimer);
    this.contextLost = false;
    // 普通のテクスチャは three が送り直すが、描いて作った環境マップの中身は失われている
    this.buildEnvironment();
    if (this.frame) this.start(this.frame);
    else this.render();
  };
}

// ----- 球 -----

const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  return { canvas, ctx };
};

/** steel: 鏡のような鋼球 / ivory: 白い樹脂の球 / super: 色の混ざったゴムの球 / heavy: つやのない鉛色の球 */
export type BallFinish = "steel" | "ivory" | "super" | "heavy";

/** 地の色と、転がって見えるように付ける薄い擦り傷の色 */
const SCRATCHES: Record<Exclude<BallFinish, "super">, { base: string; line: string; alpha: [number, number] }> = {
  steel: { base: "#1c1c1c", line: "255,255,255", alpha: [0.12, 0.3] },
  ivory: { base: "#fbf5e6", line: "120,88,48", alpha: [0.08, 0.2] },
  heavy: { base: "#474d58", line: "12,13,17", alpha: [0.15, 0.35] },
};

const drawScratches = (ctx: CanvasRenderingContext2D, finish: keyof typeof SCRATCHES) => {
  const { base, line, alpha } = SCRATCHES[finish];
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 90; i++) {
    ctx.strokeStyle = `rgba(${line},${alpha[0] + Math.random() * alpha[1]})`;
    ctx.lineWidth = 0.6 + Math.random() * 1.6;
    const x = Math.random() * 512;
    // 極の近くは経度方向に引き伸ばされるので、傷は赤道寄りに置く
    const y = 128 + (Math.random() - 0.5) * 170;
    const angle = Math.random() * Math.PI * 2;
    const length = 6 + Math.random() * 34;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 6, y - 5, x + Math.cos(angle) * length, y + Math.sin(angle) * length * 0.5);
    ctx.stroke();
  }
};

/**
 * 練り込んだ色の帯。小さく見えて色が混ざっても濁らないよう、地の黄緑に近い色を主にして、違う色は細く入れる。
 * 横の端がつながるよう、整数周期の波で描く
 */
const drawMarble = (ctx: CanvasRenderingContext2D) => {
  ctx.fillStyle = "#7dff00";
  ctx.fillRect(0, 0, 512, 256);
  for (const [color, y, width, phase] of [
    ["#2fc400", 66, 24, 0.4],
    ["#ff1f7d", 128, 10, 2.3],
    ["#2fc400", 190, 24, 4.1],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let x = -16; x <= 528; x += 8) ctx.lineTo(x, y + Math.sin((x / 256) * Math.PI * 2 + phase) * 30);
    ctx.stroke();
  }
};

const createBallMaterial = (finish: BallFinish) => {
  const { canvas, ctx } = makeCanvas(512, 256);
  if (finish === "super") drawMarble(ctx);
  else drawScratches(ctx, finish);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  if (finish === "steel")
    return new THREE.MeshStandardMaterial({ color: "#f2f5fa", metalness: 1, roughness: 0.55, roughnessMap: texture });
  texture.colorSpace = THREE.SRGBColorSpace;
  if (finish === "heavy") {
    // 暗い所でも輪郭が消えないよう、縁だけを明るくする
    return new THREE.MeshPhysicalMaterial({
      map: texture,
      roughness: 0.75,
      metalness: 0.25,
      sheen: 0.8,
      sheenColor: "#dfe8ff",
      sheenRoughness: 0.35,
    });
  }
  const gloss = { map: texture, clearcoat: 0.9, clearcoatRoughness: 0.08 };
  return finish === "ivory"
    ? new THREE.MeshPhysicalMaterial({ ...gloss, roughness: 0.28 })
    : new THREE.MeshPhysicalMaterial({
        ...gloss,
        roughness: 0.4,
        emissive: "#ffffff",
        emissiveMap: texture,
        emissiveIntensity: 0.12,
        envMapIntensity: 0.7,
      });
};

export type BallMesh = THREE.Mesh<THREE.SphereGeometry, ReturnType<typeof createBallMaterial>>;

export const createBall = (radius: number, finish: BallFinish = "steel", segments = 40): BallMesh => {
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(radius, segments, Math.ceil(segments / 2)),
    createBallMaterial(finish)
  );
  ball.castShadow = true;
  return ball;
};

/** 球の見た目だけを入れ替える */
export const setBallFinish = (ball: BallMesh, finish: BallFinish) => {
  const { map, roughnessMap } = ball.material;
  map?.dispose();
  roughnessMap?.dispose();
  ball.material.dispose();
  ball.material = createBallMaterial(finish);
};

// ----- 名前のラベル -----

const LABEL_FONT = 'Fredoka, system-ui, "Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", sans-serif';

/** Fredoka（Google Fonts）を canvas で使えるようにする。読み込めなくても timeout で先へ進む。ラベルを作る前に待つ */
export const loadLabelFont = async (timeoutMs = 1200) => {
  await Promise.race([
    document.fonts.load("700 32px Fredoka", "Aa1").catch(() => []),
    new Promise(resolve => setTimeout(resolve, timeoutMs)),
  ]);
};

const splitGraphemes = (text: string) =>
  Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), ({ segment }) => segment);

const LATIN_WORD = /[\p{Script=Latin}\d'’-]/u;

export interface FittedText {
  lines: string[];
  fontSize: number;
}

/**
 * 枠に収まる最大の文字サイズを決める。1 行 → 2 行 → 省略記号の順に試す。
 * measure は文字サイズ 1px あたりの幅（文字サイズに比例する前提）。
 */
export const fitText = (
  text: string,
  {
    width,
    height,
    minFontSize,
    maxLines = 1,
  }: { width: number; height: number; minFontSize: number; maxLines?: 1 | 2 },
  measure: (text: string) => number
): FittedText => {
  const clean = text.replace(/\s+/g, " ").trim();
  const lineHeight = 1.12;
  const oneLine = Math.min(height / lineHeight, width / Math.max(measure(clean), 1e-6));
  const twoLineHeight = height / 2 / lineHeight;
  if (maxLines === 1 || oneLine >= Math.max(minFontSize, twoLineHeight)) {
    if (oneLine >= minFontSize) return { lines: [clean], fontSize: oneLine };
  }
  const letters = splitGraphemes(clean);
  // 幅に収まるところまで（書記素の途中では切らない）
  const take = (from: number, limit: number, suffix: string) => {
    let end = from;
    while (end < letters.length && measure(letters.slice(from, end + 1).join("") + suffix) <= limit) end++;
    return end;
  };
  const ellipsize = (from: number, limit: number) => {
    const rest = letters.slice(from).join("").trim();
    if (measure(rest) <= limit) return rest;
    return `${letters
      .slice(from, take(from, limit, "…"))
      .join("")
      .trim()}…`;
  };
  if (maxLines === 1) {
    const fontSize = Math.min(minFontSize, height / lineHeight);
    return { lines: [ellipsize(0, width / fontSize)], fontSize };
  }

  // 2 行: なるべく真ん中の空白で折る。空白がなければ真ん中で折るが、英単語の途中は最後の手段にする
  const breakCost = (i: number) => {
    if (letters[i] === " " || letters[i - 1] === " ") return 0.35;
    return LATIN_WORD.test(letters[i - 1]) && LATIN_WORD.test(letters[i]) ? 50 : 1;
  };
  const half = measure(clean) / 2;
  let split = 0;
  let best = Infinity;
  for (let i = 1; i < letters.length; i++) {
    const cost = (Math.abs(measure(letters.slice(0, i).join("")) - half) + 0.1) * breakCost(i);
    if (cost < best) [split, best] = [i, cost];
  }
  const lines = [letters.slice(0, split).join("").trim(), letters.slice(split).join("").trim()];
  const fitted = Math.min(twoLineHeight, width / Math.max(...lines.map(measure), 1e-6));
  if (fitted >= minFontSize || oneLine >= minFontSize) {
    const splitsWord = split > 0 && breakCost(split) > 1;
    return fitted > oneLine && !(splitsWord && oneLine >= minFontSize)
      ? { lines, fontSize: fitted }
      : { lines: [clean], fontSize: oneLine };
  }
  const fontSize = Math.min(minFontSize, twoLineHeight);
  const limit = width / fontSize;
  const full = Math.max(1, take(0, limit, ""));
  const space = letters.lastIndexOf(" ", full);
  const first = space > full * 0.4 ? space : full;
  return { lines: [letters.slice(0, first).join("").trim(), ellipsize(first, limit)], fontSize };
};

export interface LabelStyle {
  color?: string;
  /** 縁取りの色。省略すると縁取りなし */
  outline?: string;
  /** 塗りつぶす背景。省略すると透明 */
  background?: string;
  weight?: number;
  /** 枠の高さに対する最小の文字サイズ。これでも入らなければ省略する（既定 0.36、2 行なら 0.27） */
  minFontRatio?: number;
  maxLines?: 1 | 2;
  align?: "center" | "left" | "right";
}

/** 2D canvas の枠に、名前を収まる大きさで描く（テクスチャを自前で組むとき用） */
export const drawLabel = (
  ctx: CanvasRenderingContext2D,
  text: string,
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  style: LabelStyle = {}
) => {
  const { color = "#fff", outline, background, weight = 700, maxLines = 1, align = "center" } = style;
  ctx.save();
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(x, y, width, height);
  }
  const padding = height * 0.08;
  const inner = { width: width - padding * 2, height: height - padding * 2 };
  ctx.font = `${weight} 100px ${LABEL_FONT}`;
  const { lines, fontSize } = fitText(
    text,
    { ...inner, maxLines, minFontSize: height * (style.minFontRatio ?? (maxLines === 2 ? 0.27 : 0.36)) },
    value => ctx.measureText(value).width / 100
  );
  ctx.font = `${weight} ${fontSize}px ${LABEL_FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  const anchor = align === "center" ? x + width / 2 : align === "left" ? x + padding : x + width - padding;
  // 行の高さはフォントで決まる値にそろえる（文字ごとの上端・下端で合わせると、名前によって上下にずれる）
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText("永Ag");
  lines.forEach((line, i) => {
    const center = y + height / 2 + (i - (lines.length - 1) / 2) * fontSize * 1.12;
    const baseline = center + (ascent - descent) / 2;
    if (outline) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = fontSize * 0.2;
      ctx.strokeText(line, anchor, baseline, inner.width);
    }
    ctx.fillStyle = color;
    ctx.fillText(line, anchor, baseline, inner.width);
  });
  ctx.restore();
};

export interface LabelAtlas {
  /** 全ラベルを並べた 1 枚のテクスチャ。1 つのマテリアルで全部描ける */
  texture: THREE.CanvasTexture;
  /** ラベル 1 枚の縦横比（幅 / 高さ） */
  aspect: number;
  /** index 番のラベルを貼った板（XY 平面、+Z 向き）。transform してまとめて merge できる */
  createPlane(index: number, width: number, height?: number): THREE.PlaneGeometry;
  /** index 番のラベルの UV 範囲 [u0, v0, u1, v1] */
  uvRect(index: number): readonly [u0: number, v0: number, u1: number, v1: number];
  dispose(): void;
}

/**
 * 選択肢の名前を 1 枚のテクスチャに並べる（同じ名前のポケットが何個あっても 1 枠）。
 * cellWidth × cellHeight は 1 枠のピクセル数。styles は関数なら枠ごとに変えられる。
 */
export const createLabelAtlas = (
  names: readonly string[],
  {
    cellWidth = 320,
    cellHeight = 80,
    style = {},
  }: { cellWidth?: number; cellHeight?: number; style?: LabelStyle | ((index: number) => LabelStyle) } = {}
): LabelAtlas => {
  // ミップマップで隣のラベルがにじまないよう、枠の間を空ける
  const gap = 8;
  const count = Math.max(1, names.length);
  const maxSize = 4096;
  const columns = Math.min(
    Math.max(1, Math.floor(maxSize / (cellWidth + gap))),
    Math.max(1, Math.round(Math.sqrt((count * (cellHeight + gap)) / (cellWidth + gap))))
  );
  const rows = Math.ceil(count / columns);
  const scale = Math.min(1, maxSize / (rows * (cellHeight + gap)));
  const { canvas, ctx } = makeCanvas(
    Math.ceil(columns * (cellWidth + gap) * scale),
    Math.ceil(rows * (cellHeight + gap) * scale)
  );
  ctx.scale(scale, scale);
  const cell = (index: number) => ({
    x: (index % columns) * (cellWidth + gap) + gap / 2,
    y: Math.floor(index / columns) * (cellHeight + gap) + gap / 2,
    width: cellWidth,
    height: cellHeight,
  });
  names.forEach((name, i) => drawLabel(ctx, name, cell(i), typeof style === "function" ? style(i) : style));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // 斜めから見る盤の上でも読めるように
  texture.anisotropy = 8;

  const uvRect = (index: number) => {
    const { x, y, width, height } = cell(index);
    const u = scale / canvas.width;
    const v = scale / canvas.height;
    return [x * u, 1 - (y + height) * v, (x + width) * u, 1 - y * v] as const;
  };
  return {
    texture,
    aspect: cellWidth / cellHeight,
    uvRect,
    createPlane(index, width, height = (width * cellHeight) / cellWidth) {
      const plane = new THREE.PlaneGeometry(width, height);
      const [u0, v0, u1, v1] = uvRect(index);
      const uv = plane.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
      return plane;
    },
    dispose: () => texture.dispose(),
  };
};

/** ラベル用のマテリアル。照明を受けず、指定した色のまま読める（盤になじませたいときは texture を別の材質に貼る） */
export const createLabelMaterial = (texture: THREE.Texture) =>
  new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });

// ----- 粒子 -----

export interface BurstOptions {
  position: THREE.Vector3Like;
  count: number;
  /** 飛び出す速さ（m/s）。粒ごとに 0.4〜1 倍にばらつく */
  speed: number;
  /** 飛び出す向き。省略すると上 */
  direction?: THREE.Vector3Like;
  /** 向きのばらつき（0 = 一直線、1 = 全方向） */
  spread?: number;
}

export interface SparkOptions extends BurstOptions {
  color?: THREE.ColorRepresentation;
  /** 粒の直径（m） */
  size?: number;
  /** 消えるまでの秒数 */
  life?: number;
}

const DEFAULT_UP = { x: 0, y: 1, z: 0 };
const directionBase = new THREE.Vector3();

const scatter = (out: THREE.Vector3, { direction = DEFAULT_UP, spread = 1, speed }: BurstOptions) => {
  out.randomDirection();
  directionBase.copy(direction).normalize();
  // 全方向（1）でなければ、反対側へ飛ぶ粒を折り返してから向きに寄せる
  if (spread < 1 && out.dot(directionBase) < 0) out.negate();
  return out
    .multiplyScalar(spread)
    .addScaledVector(directionBase, 1 - spread)
    .normalize()
    .multiplyScalar(speed * (0.4 + Math.random() * 0.6));
};

/** 加算合成の火花。1 回の描画で全部の粒を描く。object をシーンに足し、毎フレーム update する */
export class SparkField {
  readonly object: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  /** x: 直径、y: 明るさ */
  private readonly looks: Float32Array;
  private readonly velocities: Float32Array;
  private readonly ages: Float32Array;
  private readonly lives: Float32Array;
  private readonly baseSizes: Float32Array;
  private readonly velocity = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  private readonly drawingSize = new THREE.Vector2();
  private next = 0;
  private alive = 0;

  constructor(
    private readonly capacity = 256,
    private readonly gravity = 2.5
  ) {
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.looks = new Float32Array(capacity * 2);
    this.velocities = new Float32Array(capacity * 3);
    this.ages = new Float32Array(capacity).fill(Infinity);
    this.lives = new Float32Array(capacity);
    this.baseSizes = new Float32Array(capacity);
    const geometry = new THREE.BufferGeometry();
    for (const [name, array, itemSize] of [
      ["position", this.positions, 3],
      ["color", this.colors, 3],
      ["look", this.looks, 2],
    ] as const)
      geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.ShaderMaterial({
      uniforms: { uHalfHeight: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 color;
        attribute vec2 look;
        uniform float uHalfHeight;
        varying vec3 vColor;
        void main() {
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = min(96.0, look.x * projectionMatrix[1][1] * uHalfHeight / -view.z);
          vColor = color * look.y;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r >= 1.0) discard;
          float halo = (1.0 - r) * (1.0 - r);
          float core = smoothstep(0.45, 0.0, r);
          gl_FragColor = vec4(vColor * halo + vec3(dot(vColor, vec3(0.4))) * core, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.object = new THREE.Points(geometry, material);
    this.object.frustumCulled = false;
    this.object.visible = false;
    this.object.renderOrder = 10;
    this.object.onBeforeRender = renderer => {
      const target = renderer.getRenderTarget();
      material.uniforms.uHalfHeight.value = (target?.height ?? renderer.getDrawingBufferSize(this.drawingSize).y) / 2;
      material.uniformsNeedUpdate = true;
    };
  }

  /** 粒を放つ。上限を超えたぶんは古い粒から上書きする */
  burst(options: SparkOptions) {
    const { position, color = "#ffd27a", size = 0.012, life = 0.7 } = options;
    this.tint.set(color);
    for (let n = Math.min(options.count, this.capacity); n > 0; n--) {
      const i = this.next;
      this.next = (this.next + 1) % this.capacity;
      scatter(this.velocity, options).toArray(this.velocities, i * 3);
      this.positions.set([position.x, position.y, position.z], i * 3);
      this.tint.toArray(this.colors, i * 3);
      this.ages[i] = 0;
      this.lives[i] = life * (0.5 + Math.random() * 0.5);
      this.baseSizes[i] = size * (0.5 + Math.random() * 0.8);
    }
    this.alive = 1;
    this.update(0);
  }

  update(delta: number) {
    if (this.alive === 0) return;
    this.alive = 0;
    const drag = Math.exp(-2.2 * delta);
    for (let i = 0; i < this.capacity; i++) {
      const age = (this.ages[i] += delta);
      if (age >= this.lives[i]) {
        this.looks[i * 2] = 0;
        continue;
      }
      this.alive++;
      this.velocities[i * 3 + 1] -= this.gravity * delta;
      for (let axis = i * 3; axis < i * 3 + 3; axis++) {
        this.velocities[axis] *= drag;
        this.positions[axis] += this.velocities[axis] * delta;
      }
      const left = 1 - age / this.lives[i];
      this.looks[i * 2] = this.baseSizes[i] * (0.4 + 0.6 * left);
      this.looks[i * 2 + 1] = 2.2 * left;
    }
    this.object.visible = this.alive > 0;
    for (const attribute of Object.values(this.object.geometry.attributes)) attribute.needsUpdate = true;
  }

  clear() {
    this.ages.fill(Infinity);
    this.alive = 0;
    this.object.visible = false;
  }

  dispose() {
    disposeObject3D(this.object);
  }
}

/** カメラからの距離（金貨の半径の倍数）。これより近いと隠し、ここまで離れれば元の大きさ */
const COIN_HIDDEN_AT = 16;
const COIN_SHOWN_AT = 26;

/** 噴き上がって降る金貨。床があれば数回跳ねて寝る */
export class CoinShower {
  readonly object: THREE.InstancedMesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
  private readonly coins: {
    active: boolean;
    age: number;
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    rotation: THREE.Quaternion;
    axis: THREE.Vector3;
    spin: number;
  }[];
  private readonly matrix = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly size = new THREE.Vector3();
  private readonly gravity: number;
  private readonly floorY: number;
  private readonly life: number;
  private readonly radius: number;
  private next = 0;

  constructor(
    capacity = 90,
    {
      radius = 0.012,
      gravity = 3.5,
      floorY = -Infinity,
      life = 3.2,
    }: { radius?: number; gravity?: number; floorY?: number; life?: number } = {}
  ) {
    this.gravity = gravity;
    this.floorY = floorY + radius * 0.12;
    this.life = life;
    this.radius = radius;
    const geometry = new THREE.CylinderGeometry(radius, radius, radius * 0.2, 20);
    const material = new THREE.MeshStandardMaterial({
      color: "#ffb52e",
      // 完全な金属だと、暗い場所を映した面が茶色い円盤に見える
      metalness: 0.6,
      roughness: 0.28,
      emissive: "#7a4d00",
      emissiveIntensity: 0.5,
    });
    this.object = new THREE.InstancedMesh(geometry, material, capacity);
    this.object.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.object.frustumCulled = false;
    this.object.castShadow = true;
    this.object.visible = false;
    this.coins = Array.from({ length: capacity }, () => ({
      active: false,
      age: 0,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
      axis: new THREE.Vector3(),
      spin: 0,
    }));
  }

  burst(options: BurstOptions) {
    for (let n = Math.min(options.count, this.coins.length); n > 0; n--) {
      const coin = this.coins[this.next];
      this.next = (this.next + 1) % this.coins.length;
      coin.active = true;
      coin.age = 0;
      coin.position.copy(options.position);
      scatter(coin.velocity, options);
      coin.rotation.random();
      coin.axis.randomDirection();
      coin.spin = 6 + Math.random() * 12;
    }
    this.update(0);
  }

  /** eye（カメラの位置）を渡すと、目の前を横切って画面をふさぐ金貨を縮めて隠す */
  update(delta: number, eye?: THREE.Vector3) {
    let alive = 0;
    for (const coin of this.coins) {
      if (!coin.active) continue;
      coin.age += delta;
      if (coin.age >= this.life) {
        coin.active = false;
        continue;
      }
      coin.velocity.y -= this.gravity * delta;
      coin.position.addScaledVector(coin.velocity, delta);
      if (coin.position.y < this.floorY && coin.velocity.y < 0) {
        coin.position.y = this.floorY;
        const speed = -coin.velocity.y;
        coin.velocity.multiplyScalar(0.6);
        coin.velocity.y = speed > this.gravity * 0.06 ? speed * 0.4 : 0;
        coin.spin *= 0.5;
        // 弾むたびに少しずつ寝かせる
        coin.rotation.slerp(this.turn.identity(), coin.velocity.y === 0 ? 0.35 : 0.2);
      }
      coin.rotation.premultiply(this.turn.setFromAxisAngle(coin.axis, coin.spin * delta));
      // 消える直前に縮める（半透明にすると描画順の問題が出る）
      const near = eye ? eye.distanceTo(coin.position) / this.radius : Infinity;
      this.size.setScalar(
        Math.min(1, (this.life - coin.age) / 0.3) * THREE.MathUtils.smoothstep(near, COIN_HIDDEN_AT, COIN_SHOWN_AT)
      );
      this.object.setMatrixAt(alive++, this.matrix.compose(coin.position, coin.rotation, this.size));
    }
    this.object.count = alive;
    this.object.visible = alive > 0;
    this.object.instanceMatrix.needsUpdate = alive > 0;
  }

  clear() {
    for (const coin of this.coins) coin.active = false;
    this.object.count = 0;
    this.object.visible = false;
  }

  dispose() {
    disposeObject3D(this.object);
  }
}

// ----- カメラ -----

export interface CameraView {
  position: THREE.Vector3Like;
  target: THREE.Vector3Like;
  /** 画角（度） */
  fov?: number;
}

/** 幅 × 高さの被写体が画面に収まる距離。縦長のスマホでは横幅で決まる */
export const distanceToFit = (camera: THREE.PerspectiveCamera, width: number, height: number, fov = camera.fov) => {
  const halfTan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  return Math.max(height / 2 / halfTan, width / 2 / (halfTan * camera.aspect));
};

/** 臨界減衰のバネで 1 値を目標へ寄せる。どんな刻みでも行き過ぎず発散しない */
const spring = (value: number, velocity: number, goal: number, stiffness: number, delta: number) => {
  const offset = value - goal;
  const momentum = velocity + stiffness * offset;
  const decay = Math.exp(-stiffness * delta);
  return [goal + (offset + momentum * delta) * decay, (velocity - stiffness * momentum * delta) * decay] as const;
};

const AXES = ["x", "y", "z"] as const;

/**
 * バネで滑らかに動くカメラ。moveTo で狙いを決めておけば、毎フレームの update が追いかける。
 * 視差効果を減らす設定の端末では、揺れをなくし、寄り引きもゆっくりにする。
 */
export class CameraRig {
  private readonly position = new THREE.Vector3(0, 1, 1);
  private readonly target = new THREE.Vector3();
  private readonly positionVelocity = new THREE.Vector3();
  private readonly targetVelocity = new THREE.Vector3();
  private readonly goalPosition = new THREE.Vector3(0, 1, 1);
  private readonly goalTarget = new THREE.Vector3();
  private fov: number;
  private fovVelocity = 0;
  private goalFov: number;
  private stiffness = 4;
  private shakeLevel = 0;
  private time = 0;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly reducedMotion = prefersReducedMotion()
  ) {
    this.fov = this.goalFov = camera.fov;
  }

  /** 狙いを変える。speed は追う速さ（1/秒。2 でゆったり、8 できびきび）。毎フレーム呼んでもよい */
  moveTo({ position, target, fov = this.goalFov }: CameraView, speed = 4) {
    this.goalPosition.copy(position);
    this.goalTarget.copy(target);
    this.goalFov = fov;
    this.stiffness = this.reducedMotion ? Math.min(speed, 2) : speed;
  }

  /** カットで切り替える */
  cutTo(view: CameraView) {
    this.moveTo(view, this.stiffness);
    this.position.copy(this.goalPosition);
    this.target.copy(this.goalTarget);
    this.fov = this.goalFov;
    this.positionVelocity.setScalar(0);
    this.targetVelocity.setScalar(0);
    this.fovVelocity = 0;
    this.update(0);
  }

  /** 揺らす。strength 0〜1（0.2 で釘に当たった程度、1 で大当たり）。重ねても 1 を超えない */
  shake(strength: number) {
    if (!this.reducedMotion) this.shakeLevel = Math.min(1, this.shakeLevel + strength);
  }

  update(delta: number) {
    this.time += delta;
    for (const axis of AXES) {
      [this.position[axis], this.positionVelocity[axis]] = spring(
        this.position[axis],
        this.positionVelocity[axis],
        this.goalPosition[axis],
        this.stiffness,
        delta
      );
      [this.target[axis], this.targetVelocity[axis]] = spring(
        this.target[axis],
        this.targetVelocity[axis],
        this.goalTarget[axis],
        this.stiffness,
        delta
      );
    }
    [this.fov, this.fovVelocity] = spring(this.fov, this.fovVelocity, this.goalFov, this.stiffness, delta);
    const { camera, time } = this;
    camera.position.copy(this.position);
    camera.lookAt(this.target);
    if (this.shakeLevel > 0) {
      // 位置ではなく向きを揺らす。被写体までの距離によらず、画面上の揺れ幅がそろう
      const angle = 0.028 * this.shakeLevel ** 2 * (camera.fov / 35);
      camera.rotateX(angle * (Math.sin(time * 41) + 0.6 * Math.sin(time * 67 + 1)));
      camera.rotateY(angle * (Math.sin(time * 37 + 2) + 0.6 * Math.sin(time * 59 + 4)));
      camera.rotateZ(angle * 0.7 * Math.sin(time * 31 + 5));
      this.shakeLevel = Math.max(0, this.shakeLevel - delta * 1.7);
    }
    if (Math.abs(camera.fov - this.fov) > 1e-4) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
  }
}
