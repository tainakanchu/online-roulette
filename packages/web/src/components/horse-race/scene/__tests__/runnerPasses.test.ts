import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as THREE from "three";
import { FINISH_S, TURF_HALF_WIDTH } from "../../../../utils/trackPath";
import { HorseModel } from "../horseModel";
import { LEVEL_ERRORS } from "../meshLevels";
import { RaceScene } from "../RaceScene";
import { setLevels } from "../runnerDetail";
import { isSheltered, RunnerSight } from "../runnerSight";

// 絵柄の中身は問わない
const context: unknown = new Proxy(
  {},
  {
    get: (_, key) => {
      if (key === "getImageData" || key === "createImageData") {
        return (a: number, b: number, width = a, height = b) => ({ data: new Uint8ClampedArray(4 * width * height) });
      }
      if (key === "measureText") return () => ({ width: 10 });
      if (String(key).startsWith("create")) return () => ({ addColorStop() {} });
      return () => {};
    },
    set: () => true,
  }
);

beforeAll(() => {
  const createElement = () => ({ width: 1, height: 1, style: {}, addEventListener() {}, getContext: () => context });
  vi.stubGlobal("document", { createElement, createElementNS: createElement });
  vi.stubGlobal("Path2D", class {});
  vi.stubGlobal("Worker", undefined);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const horseAt = (z: number) => {
  const horse = new HorseModel({ number: 1, name: "アオバ", color: "#c33", seed: 7 });
  horse.setJockeyVisible(true);
  horse.root.position.set(FINISH_S, 0, z);
  const hooves = horse.root.getObjectByName("Hooves") as THREE.Mesh;
  const index = new Uint16Array([0, 1, 2]);
  setLevels(hooves.geometry, { index, runs: LEVEL_ERRORS.map(() => [[{ start: 0, count: 3 }]]) });
  return { horse, hooves, original: hooves.geometry.index };
};

/** WebGL を使わずに、1 フレームに馬を写すカメラの順番だけを動かすシーン */
function stage(horses: ReturnType<typeof horseAt>[]) {
  const lens = () => {
    const camera = new THREE.PerspectiveCamera(8, 16 / 9, 0.5, 3000);
    camera.position.set(FINISH_S, 12, -120);
    camera.lookAt(FINISH_S, 1, 10);
    return camera;
  };
  const camera = lens(),
    screen = lens(),
    sensor = new THREE.OrthographicCamera(-1, 1, 1.08, -1.08, 0.1, 220);
  const none = null as never;
  /** このカメラと影の地図に、作り込んだままのメッシュが写るか。影を落とすメッシュがいくつあるか */
  const look = (from: THREE.Camera) =>
    horses.map(({ horse, hooves, original }) => {
      hooves.onBeforeRender(none, none, from, hooves.geometry, none, none);
      const isOriginal = hooves.geometry.index === original;
      hooves.onAfterRender(none, none, from, hooves.geometry, none, none);
      hooves.onBeforeShadow(none, none, from, from, hooves.geometry, none, none);
      const isShadowOriginal = hooves.geometry.index === original;
      hooves.onAfterShadow(none, none, from, from, hooves.geometry, none, none);
      let casters = 0;
      horse.root.traverse(object => void (casters += Number(object.castShadow)));
      return { isOriginal, isShadowOriginal, casters };
    });
  const seen: Record<string, ReturnType<typeof look>> = {};
  const sun = new THREE.DirectionalLight();
  sun.shadow.camera.left = -42;
  sun.shadow.camera.right = 42;
  sun.shadow.mapSize.setScalar(2048);
  const race: RaceScene = Object.assign(Object.create(RaceScene.prototype), {
    scene: new THREE.Scene(),
    horses: horses.map(({ horse }) => horse),
    camera,
    sun,
    sight: new RunnerSight(),
    shot: "home",
    surface: "turf",
    going: "firm",
    running: true,
    replay: null,
    raceT: 0,
    raceRate: 1,
    frameCount: 0,
    frustum: new THREE.Frustum(),
    frustumMatrix: new THREE.Matrix4(),
    courseEquipment: { visible: true },
    quality: { isStruggling: false, settings: { visionEvery: 1 } },
    gpuTimer: { end() {} },
    renderer: { domElement: { height: 540 } },
    environment: {
      wetMirror: { clear() {} },
      vision: {
        camera: screen,
        videoHeight: 270,
        showsVideo: true,
        isVideoVisible: () => true,
        renderVideo: () => (seen.screen = look(screen)),
      },
    },
    photoFinish: { cameras: [sensor], done: false, xAt: () => 0, capture: () => (seen.photo = look(sensor)) },
    composer: { render: () => (seen.picture = look(camera)) },
  });
  return { race, seen, look, cameras: [camera, screen, sensor] };
}

// 馬を組むのに 1 頭 1 秒かかる。混んだ機械でも待つ
it("カメラごとに見合う細かさで描いた馬を、作ったときのまま後の仕事に渡す", { timeout: 30_000 }, () => {
  const shaded = horseAt(TURF_HALF_WIDTH - 6),
    sunlit = horseAt(42);
  expect([shaded, sunlit].map(({ horse }) => isSheltered(horse.root.position))).toEqual([true, false]);
  const { race, seen, look, cameras } = stage([shaded, sunlit]);
  const asBuilt = look(cameras[0]);
  expect(asBuilt[0].casters).toBeGreaterThan(20);
  expect(asBuilt.map(({ isOriginal, isShadowOriginal }) => isOriginal && isShadowOriginal)).toEqual([true, true]);

  race["drawCourse"]();
  // 写真判定のセンサーが先に、大型ビジョンが最後に写す
  expect(Object.keys(seen)).toEqual(["photo", "picture", "screen"]);
  for (const view of Object.values(seen)) {
    expect(view.map(({ isOriginal, isShadowOriginal }) => isOriginal || isShadowOriginal)).toEqual([false, false]);
    expect(view.map(({ casters }) => casters)).toEqual([0, asBuilt[1].casters]);
  }
  // 影のシェーダーは castShadow を見て頼む。ループの外の描画は、同じカメラでも作り込んだままの馬を写す
  for (const camera of cameras) expect(look(camera)).toEqual(asBuilt);
  for (const { horse } of [shaded, sunlit]) horse.dispose();
});
