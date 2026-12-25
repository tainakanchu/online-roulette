import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { liveResolution } from "../../../../utils/raceResolution";
import { applyTier, QualityController, type FrameSample } from "../../../../utils/raceQuality";
import { RaceScene } from "../RaceScene";
import { StepQueue } from "../stepQueue";

const page = { hidden: false };

beforeEach(() => {
  page.hidden = false;
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  vi.stubGlobal("document", page);
});
afterEach(() => vi.unstubAllGlobals());

/** WebGL を使わずに、描画先の管理と計測の受け渡しだけを動かすシーン */
function stage(clientWidth: number, clientHeight: number) {
  const canvas = { width: 0, height: 0 };
  const setDrawingBufferSize = vi.fn((width: number, height: number, ratio: number) => {
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
  });
  const image = () => new THREE.WebGLRenderTarget(1, 1, { samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
  const raceImage = image();
  const warmTarget = image();
  const still = new THREE.WebGLRenderTarget(1, 1);
  const shadowSize = new THREE.Vector2();
  const camera = new THREE.PerspectiveCamera();
  const studio = { setSize: vi.fn(), isReady: true };
  const shadowMap = { needsUpdate: false };
  const race: RaceScene = Object.assign(Object.create(RaceScene.prototype), {
    renderer: {
      domElement: canvas,
      capabilities: { maxTextureSize: 16384 },
      info: { programs: [] },
      initRenderTarget: vi.fn(),
      setDrawingBufferSize,
      shadowMap,
    },
    container: { clientWidth, clientHeight },
    compact: false,
    raceImage,
    finishWarmTarget: warmTarget,
    finishStillTarget: still,
    composer: { setSize: (width: number, height: number) => raceImage.setSize(width, height) },
    bloom: { setSize: vi.fn() },
    sun: { shadow: { mapSize: shadowSize, map: null } },
    camera,
    studio,
    studioLoading: Promise.resolve(),
    paddock: {},
    inPaddock: true,
    news: null,
    shot: "idle",
    sampledShot: "idle",
    running: false,
    replay: null,
    racingLine: null,
    winnerCrossed: false,
    finishPhotoPending: false,
    loopTime: 7,
    programCount: 0,
    gpuTimer: { read: () => 5 },
  });
  Object.assign(race, { quality: new QualityController("GPU", "auto", race["authoredQuality"]()) });
  race["resize"]();
  return { race, canvas, setDrawingBufferSize, raceImage, warmTarget, still, shadowSize, shadowMap, camera, studio };
}

describe("画質の段と描画先", () => {
  it.each([
    [606, 379, 1],
    [606, 379, 2],
    [1920, 1080, 1],
    [1920, 1080, 2],
  ])("既定の段は %i×%i（%ix）を liveResolution のとおりに描く", (width, height, devicePixelRatio) => {
    vi.stubGlobal("window", { devicePixelRatio });
    const { race, setDrawingBufferSize, raceImage, shadowSize } = stage(width, height);
    const { pixelRatio, samples } = liveResolution(width, height, devicePixelRatio, false, 16384);
    expect(setDrawingBufferSize).toHaveBeenLastCalledWith(width, height, pixelRatio);
    expect(raceImage.samples).toBe(samples);
    expect(shadowSize.x).toBe(height * pixelRatio > 1350 ? 3072 : 2048);
    expect(race.qualityState).toMatchObject({ mode: "auto", tier: 0, settings: { blurTaps: 16, visionEvery: 2 } });
  });

  it("MSAA だけが変わる段でも作り直し、入線の準備用の描画先と同じ構成を保つ", () => {
    const { race, raceImage, warmTarget } = stage(2560, 1440);
    const { width } = raceImage;
    const dispose = vi.fn();
    for (const target of [raceImage, warmTarget]) target.addEventListener("dispose", dispose);
    race.setQualityMode("light");
    expect(raceImage.width).toBe(width);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect([raceImage.samples, warmTarget.samples]).toEqual([2, 2]);
    race.setQualityMode("high");
    expect([raceImage.samples, warmTarget.samples]).toEqual([4, 4]);
  });

  it("影の大きさを変えたら、影を描き直さずに撮る決勝写真のセンサーにも、先に描き直させる", () => {
    const { race, shadowSize, shadowMap } = stage(2560, 1440);
    expect(shadowSize.x).toBe(3072);
    shadowMap.needsUpdate = false;
    race.setQualityMode("light");
    expect(shadowSize.x).toBe(2048);
    expect(shadowMap.needsUpdate).toBe(true);
  });

  it("入線までは写真の大きさをキャンバスに合わせ、入線した後は写した写真を残す", () => {
    const { race, canvas, still } = stage(1920, 1080);
    race.setQualityMode("light");
    expect(still.width).toBe(1);
    Object.assign(race, { racingLine: {} });
    race.setQualityMode("high");
    expect(still.width).toBe(canvas.width);
    Object.assign(race, { winnerCrossed: true });
    race.setQualityMode("light");
    expect(canvas.width).toBe(1920);
    expect(still.width).toBe(2304);
  });

  it("段を変えても画角は動かさず、窓の大きさが変わったときは段を保って合わせ直す", () => {
    const { race, canvas, raceImage, camera, studio } = stage(1920, 1080);
    camera.fov = 6.1;
    race.setQualityMode("light");
    expect(camera.fov).toBe(6.1);
    expect(studio.setSize).toHaveBeenLastCalledWith(1920, 1080);
    Object.assign(race, { container: { clientWidth: 1600, clientHeight: 1000 } });
    race["resize"]();
    expect(camera.aspect).toBe(1.6);
    expect(race.qualityState.settings).toEqual(applyTier(race["authoredQuality"](), 2));
    expect(raceImage.width).toBe(canvas.width);
  });
});

describe("段で変わる描き方", () => {
  it("ビジョンの中継映像は 2 フレームに 1 度、軽い段では 4 フレームに 1 度描く", () => {
    const { race } = stage(606, 379);
    const vision = { showsVideo: true, isVideoVisible: () => true };
    const frustum = { frustum: new THREE.Frustum(), frustumMatrix: new THREE.Matrix4() };
    Object.assign(race, { environment: { vision }, courseEquipment: { visible: true }, ...frustum });
    const drawnFrames = () =>
      Array.from({ length: 8 }, (_, i) => i + 1).filter(frameCount => {
        Object.assign(race, { frameCount });
        return race["isVisionVideoDue"]();
      });
    expect(drawnFrames()).toEqual([2, 4, 6, 8]);
    race.setQualityMode("light");
    expect(drawnFrames()).toEqual([4, 8]);
    // 入線のカットは本線の絵を写すので、別には描かない
    Object.assign(race, { shot: "finish" });
    expect(drawnFrames()).toEqual([]);
  });

  it("10 点のぶれは、足りていない機械がレースの外にいるときだけ用意する", () => {
    const { race } = stage(606, 379);
    const blur = { samples: 16, preparesLight: false, setRunners() {}, setSettings() {} };
    Object.assign(race, { blur, fog: { setClearDistance() {} }, horses: [], lookAt: new THREE.Vector3(0, 0, 9) });
    const prepared = (state: object) => {
      Object.assign(race, state);
      race["updateBlur"](1 / 60);
      return blur.preparesLight;
    };
    expect(prepared({ shot: "paddockWide" })).toBe(false);
    expect(blur.samples).toBe(16);
    race.setQualityMode("light");
    expect(prepared({ shot: "gate" })).toBe(true);
    expect(blur.samples).toBe(10);
    expect(prepared({ shot: "home", running: true })).toBe(false);
    expect(prepared({ running: false, replay: {} })).toBe(false);
  });
});

describe("調整役に渡すフレーム", () => {
  const sampled = (state: object, before: (race: RaceScene) => void = () => {}) => {
    const { race } = stage(606, 379);
    const frame = vi.fn<(sample: FrameSample) => boolean>(() => false);
    Object.assign(race, { ...state, quality: { frame } });
    before(race);
    race["adaptQuality"](16);
    return frame.mock.calls[0][0];
  };

  it("パドックでは落ち着いた場面として、間隔と計測をそのまま渡す", () => {
    expect(sampled({})).toEqual({ interval: 16, js: 7, gpu: 5, eligible: true, moment: "calm" });
  });

  it.each([
    ["パドックを読み込んでいる間", { paddock: null }],
    ["ニュースの間", { news: { index: 0 } }],
    ["シェーダーを作ったフレーム", { programCount: 3 }],
    ["確定の掲示板", { running: true, shot: "board" }],
    ["全馬とスタンドが入る、確定の後の流し", { running: true, shot: "pullUp" }],
  ])("%sは重さとして数えない", (_, state) => {
    expect(sampled(state).eligible).toBe(false);
  });

  it.each([
    ["すぐに済めば数える", 3, "", true],
    ["手間取ったら数えない", 5, "", false],
    ["作っているシェーダーが描画を待たせるブラウザでは数えない", 0, "race", false],
    ["ニュースのシェーダーも同じ", 0, "news", false],
  ])("裏の用意が残っていても、%s", (_, ms, linking, eligible) => {
    let time = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
    const backstage = new StepQueue();
    backstage.add("stand", () => void (time += ms));
    backstage.add("pond", () => {});
    const shadersOf = (scene: string) => ({ step: () => false, isInTheWay: linking === scene });
    const studio = { shaders: shadersOf("news") };
    const state = { field: new StepQueue(), backstage, shaders: shadersOf("race"), studio };
    expect(sampled(state, race => race["prepareNext"]()).eligible).toBe(eligible);
    expect(backstage.isEmpty).toBe(false);
    clock.mockRestore();
  });

  it("裏のタブは重さとして数えない", () => {
    page.hidden = true;
    expect(sampled({}).eligible).toBe(false);
  });

  it("読み込みに失敗したパドックを、レースが始まってからも待ち続けない", () => {
    expect(sampled({ paddock: null, inPaddock: false }).eligible).toBe(true);
  });

  it.each([
    ["calm", { shot: "gate", sampledShot: "paddockWide" }],
    ["shot", { running: true, shot: "home", sampledShot: "home" }],
    ["cut", { running: true, shot: "winner", sampledShot: "finish" }],
    ["cut", { running: true, shot: "board", sampledShot: "winner" }],
    ["shot", { running: true, shot: "pullUp", sampledShot: "pullUp" }],
    ["locked", { running: true, shot: "finish", sampledShot: "home" }],
    ["locked", { running: true, news: { index: -1 }, shot: "board", sampledShot: "winner" }],
  ])("段を変えてよい場面を %s と伝える: %o", (moment, state) => {
    expect(sampled(state).moment).toBe(moment);
  });

  it("段が変わったら、描く前に描画先を合わせる", () => {
    const { race, canvas, raceImage } = stage(606, 379);
    const quality = race["quality"];
    vi.spyOn(quality, "frame").mockImplementation(() => {
      quality.setMode("light");
      return true;
    });
    race["adaptQuality"](16);
    expect(canvas.width).toBe(Math.floor(606 * quality.settings.pixelRatio));
    expect(raceImage.width).toBe(canvas.width);
    expect(raceImage.samples).toBe(2);
  });
});
