import { afterEach, expect, it, vi } from "vitest";
import { loadNewsModels, NewsStudio, type NewsModels } from "../newsStudio";
import { RaceScene } from "../RaceScene";
import { StepQueue } from "../stepQueue";
import { fetchModel } from "../models";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

vi.mock("../models", async importOriginal => ({
  ...(await importOriginal<typeof import("../models")>()),
  fetchModel: vi.fn(),
}));

vi.mock("../newsEnding", () => ({ planNewsEnding: () => () => undefined }));
vi.mock("../newsStudio", () => ({ NewsStudio: { assemble: vi.fn() }, StudioRoom: vi.fn(), loadNewsModels: vi.fn() }));

it("スタジオのコードが届く前に画面を閉じたら、モデルも 3D テクスチャも頼まない", async () => {
  const scene = Object.assign(Object.create(RaceScene.prototype), { disposed: false, studioLoading: null });
  const loading = scene.prepareNews();
  scene.disposed = true;
  expect(await loading).toBeNull();
  expect(loadNewsModels).not.toHaveBeenCalled();
});

// レース本体とWebGLは構築せず、暗転から最初のカットを渡すまでを実際の順で通す。
function controlRoom() {
  vi.useFakeTimers();
  const studio = { setInfo: vi.fn(), setOnAir: vi.fn() };
  let deliver!: (room: typeof studio | null) => void;
  const loading = new Promise<typeof studio | null>(done => (deliver = done));
  const scene = Object.assign(Object.create(RaceScene.prototype), {
    newsroom: { finish: vi.fn() },
    loadNews: vi.fn(() => loading),
    enterNewsSegment: vi.fn(),
    stopReplay: vi.fn(),
    disposed: false,
  });
  const onEnd = vi.fn();
  const start = () => scene.startNews([{ id: "headline" }], {}, { onEnd });
  return { scene, onEnd, studio, deliver, start };
}

afterEach(() => vi.useRealTimers());

it("スタジオが届かなければ数秒で競馬場へ戻り、遅着分は次の出走でだけ使う", async () => {
  const { scene, onEnd, studio, deliver, start } = controlRoom();
  start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(onEnd).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scene.news).toBeNull();
  expect(scene.stopReplay).toHaveBeenCalledOnce();
  expect(onEnd).toHaveBeenCalledOnce();
  deliver(studio);
  await vi.advanceTimersByTimeAsync(0);
  expect(scene.enterNewsSegment).not.toHaveBeenCalled();
  start();
  await vi.advanceTimersByTimeAsync(5000);
  expect(scene.loadNews).toHaveBeenCalledOnce();
  expect(studio.setInfo).toHaveBeenCalledOnce();
  expect(scene.enterNewsSegment).toHaveBeenCalledExactlyOnceWith(0);
  expect(onEnd).toHaveBeenCalledOnce();
});

it("手動スキップや放送の差し替えが古いタイマーで新しいカットを終了させない", async () => {
  const { scene, onEnd, studio, deliver, start } = controlRoom();
  start();
  await vi.advanceTimersByTimeAsync(1200);
  start();
  await vi.advanceTimersByTimeAsync(2500);
  expect(onEnd).not.toHaveBeenCalled();
  scene.stopNews();
  deliver(studio);
  await vi.advanceTimersByTimeAsync(5000);
  expect(onEnd).not.toHaveBeenCalled();
  expect(studio.setInfo).not.toHaveBeenCalled();
  expect(scene.enterNewsSegment).not.toHaveBeenCalled();
});

it("取得失敗では待機を打ち切り終了通知は一回だけ", async () => {
  const { scene, onEnd, deliver, start } = controlRoom();
  start();
  deliver(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(scene.news).toBeNull();
  expect(onEnd).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5000);
  expect(onEnd).toHaveBeenCalledOnce();
});

it("画面を閉じた後の到着やタイムアウトで画面を操作しない", async () => {
  const { scene, onEnd, studio, deliver, start } = controlRoom();
  start();
  scene.disposed = true;
  deliver(studio);
  await vi.advanceTimersByTimeAsync(5000);
  expect(onEnd).not.toHaveBeenCalled();
  expect(studio.setInfo).not.toHaveBeenCalled();
});

it("出走時は取得だけを始め、入線後は一度に一つずつ展開する", async () => {
  const scene = Object.assign(Object.create(RaceScene.prototype), {
    newsroom: new StepQueue(),
    winnerCrossed: false,
    news: null,
  });
  const unpack = vi.fn(async () => ({}) as GLTF);
  vi.mocked(fetchModel).mockResolvedValue(unpack);
  const anchors = scene.fetchNewsModel("news-anchors.glb");
  const studio = scene.fetchNewsModel("news-studio.glb");
  expect(fetchModel).toHaveBeenCalledTimes(2);
  await Promise.resolve();
  scene.prepareNewsStep();
  expect(unpack).not.toHaveBeenCalled();
  scene.winnerCrossed = true;
  scene.prepareNewsStep();
  expect(unpack).toHaveBeenCalledOnce();
  scene.prepareNewsStep();
  await Promise.all([anchors, studio]);
  expect(unpack).toHaveBeenCalledTimes(2);
});

async function stagedStudio() {
  const scene = Object.assign(Object.create(RaceScene.prototype), {
    container: { clientWidth: 1000, clientHeight: 618 },
    studioRoom: { isReady: true, draw: vi.fn() },
    newsroom: new StepQueue(),
    winnerCrossed: false,
    studio: null,
    news: null,
  });
  const studio = { setSize: vi.fn(), dispose: vi.fn() };
  const progress = vi.fn();
  vi.mocked(loadNewsModels).mockResolvedValueOnce({} as NewsModels);
  vi.mocked(NewsStudio.assemble).mockImplementationOnce(function* () {
    progress();
    yield;
    progress();
    yield;
    progress();
    return studio as unknown as NewsStudio;
  });
  const ready = scene.prepareNews();
  await vi.dynamicImportSettled();
  return { scene, studio, progress, ready };
}

it("組立も入線後の一歩ずつ進め、完成したスタジオだけを現在の画面サイズで使う", async () => {
  const { scene, studio, progress, ready } = await stagedStudio();
  scene.prepareNewsStep();
  expect(progress).not.toHaveBeenCalled();
  scene.winnerCrossed = true;
  scene.prepareNewsStep();
  expect(progress).toHaveBeenCalledOnce();
  scene.prepareNewsStep();
  expect(progress).toHaveBeenCalledTimes(2);
  expect(scene.studio).toBeNull();
  scene.container.clientWidth = 630;
  scene.newsroom.finish();
  expect(await ready).toBe(studio);
  expect(scene.studio).toBe(studio);
  expect(progress).toHaveBeenCalledTimes(3);
  expect(studio.setSize).toHaveBeenCalledExactlyOnceWith(630, 618);
});

it("入線前に閉じたら、届いたファイルを展開せずに読み込み待ちを終える", async () => {
  const scene = Object.assign(Object.create(RaceScene.prototype), { newsroom: new StepQueue() });
  const unpack = vi.fn(async () => ({}) as GLTF);
  vi.mocked(fetchModel).mockResolvedValueOnce(unpack);
  const loading = scene.fetchNewsModel("news-anchors.glb");
  await Promise.resolve();
  scene.disposed = true;
  scene.newsroom.clear();
  await expect(loading).rejects.toMatchObject({ name: "AbortError" });
  expect(unpack).not.toHaveBeenCalled();
});

it("組立の途中で閉じたら、残りのステップを実行せずに準備待ちを終える", async () => {
  const { scene, studio, ready, progress } = await stagedStudio();
  scene.winnerCrossed = true;
  scene.prepareNewsStep();
  scene.disposed = true;
  scene.newsroom.clear();
  expect(await ready).toBeNull();
  expect(progress).toHaveBeenCalledOnce();
  expect(studio.setSize).not.toHaveBeenCalled();
  expect(scene.studio).toBeNull();
});

it("組立完了と同じコマで画面を閉じたら、完成品を使わず破棄する", async () => {
  const { scene, studio, ready } = await stagedStudio();
  scene.winnerCrossed = true;
  scene.newsroom.finish();
  scene.disposed = true;
  expect(await ready).toBeNull();
  expect(studio.dispose).toHaveBeenCalledOnce();
  expect(studio.setSize).not.toHaveBeenCalled();
  expect(scene.studio).toBeNull();
});
