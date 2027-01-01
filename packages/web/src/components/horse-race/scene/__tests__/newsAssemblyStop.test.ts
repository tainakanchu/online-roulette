import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { NewsAnchor } from "../newsAnchors";
import { RaceScene } from "../RaceScene";
import { StepQueue } from "../stepQueue";
import { loadNewsModels, type NewsModels } from "../newsStudio";
import { NewsScreens } from "../newsScreens";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

vi.mock("../newsStudio", async original => ({
  ...(await original<typeof import("../newsStudio")>()),
  loadNewsModels: vi.fn(),
}));

vi.mock("../newsGraphicsTextures", () => ({
  createProgramLogo: () => ({}),
  createSideScreenBackground: () => ({}),
  createFloorMonitorScreen: () => ({}),
}));

vi.mock("../newsScreens", () => ({
  NewsScreens: class {
    wall = null;
    dispose() {}
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([1, 2, 3])("組立の%d歩目で画面を閉じたら、描画前の画面とデコード画像を解放する", async steps => {
  const scene = Object.assign(Object.create(RaceScene.prototype), {
    studioRoom: { isReady: true, draw: vi.fn() },
    newsroom: new StepQueue(),
    studio: null,
    renderer: { getPixelRatio: () => 1 },
  });
  const background = { image: {}, blob: new Blob(["image"]) };
  const gltf = new THREE.Group();
  const panel = new THREE.Group();
  panel.name = "Set";
  gltf.add(panel);
  vi.mocked(loadNewsModels).mockResolvedValueOnce({
    studio: { scene: gltf },
    skyline: background,
    main: { skin: background, views: background },
    wool: [background, background, background, background],
  } as unknown as NewsModels);
  const disposeLead = vi.fn();
  vi.spyOn(NewsAnchor, "assemble").mockImplementationOnce(function* () {
    yield* [];
    return { dispose: disposeLead } as unknown as NewsAnchor;
  });
  const screens = vi.spyOn(NewsScreens.prototype, "dispose");
  const output = vi.spyOn(OutputPass.prototype, "dispose");
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ close }))
  );
  vi.stubGlobal("document", { createElement: () => ({}) });
  const ready = scene.prepareNews();
  await vi.dynamicImportSettled();
  // 最初の部品で一度止める。実時間だと高速な環境で次の手順まで進んでしまう。
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 10));
  for (let i = 0; i < steps; i++) scene.newsroom.step();
  expect(scene.newsroom.isEmpty).toBe(false);
  scene.disposed = true;
  scene.newsroom.clear();
  expect(await ready).toBeNull();
  expect(scene.studio).toBeNull();
  // 1歩目は画面、2歩目は背景と生地、3歩目はメインの組立まで進む。
  expect(close).toHaveBeenCalledTimes([0, 5, 7][steps - 1]);
  expect(disposeLead).toHaveBeenCalledTimes(steps === 3 ? 1 : 0);
  expect(screens).toHaveBeenCalledOnce();
  expect(output).toHaveBeenCalledTimes(steps === 1 ? 0 : 1);
});
