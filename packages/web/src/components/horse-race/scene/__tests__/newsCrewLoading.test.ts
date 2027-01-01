import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { afterEach, expect, it, vi } from "vitest";
import { RaceScene } from "../RaceScene";
import { StepQueue } from "../stepQueue";
import { loadNewsModels, NewsStudio } from "../newsStudio";
vi.mock("../volumeStore", () => ({ NEWS_VOLUMES: [], orderVolumes: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

function setup() {
  const plate = {} as HTMLImageElement;
  const images = vi.spyOn(THREE.ImageLoader.prototype, "loadAsync").mockResolvedValue(plate);
  const model = {} as GLTF;
  const ad = {} as GLTF;
  let deliver!: (value: GLTF) => void;
  const late = new Promise<GLTF>(resolve => (deliver = resolve));
  const read = vi.fn(async (file: string) => (file === "news-ad.glb" ? late : model));
  return { read, images, model, plate, deliver: () => deliver(ad), ad };
}

it("放送ではADを待たずに開始し、ダウンロードの終わったADを後から使う", async () => {
  const { read, model, images, plate, deliver, ad } = setup();
  const news = await loadNewsModels({ read, deferCrew: true });
  expect(news.anchors).toBe(model);
  expect(news.crew).toBeNull();
  expect(images.mock.calls.filter(([url]) => url.includes("/news/ad-"))).toHaveLength(2);
  deliver();
  expect(await news.pendingCrew).toEqual({ model: ad, images: { skin: plate, views: plate } });
  expect(read.mock.calls.filter(([file]) => file === "news-ad.glb")).toHaveLength(1);
});

it("ADの3Dモデルが届いても写真の遅延が本編を止めない", async () => {
  const { read, model, plate, images, deliver } = setup();
  let complete!: (image: HTMLImageElement) => void;
  const portrait = new Promise<HTMLImageElement>(resolve => (complete = resolve));
  images.mockImplementation(async url => (url.includes("/ad-skin.") ? portrait : plate));
  deliver();
  const news = await loadNewsModels({ read, deferCrew: true });
  expect(news.studio).toBe(model);
  expect(news.crew).toBeNull();
  complete(plate);
  expect((await news.pendingCrew)?.images.skin).toBe(plate);
});

it.each([
  ["放送", true],
  ["ダンス", false],
] as const)("%sでは着替え用の衣装を取得しない", async (_name, deferCrew) => {
  const { read, deliver } = setup();
  deliver();
  const models = await loadNewsModels({ read, deferCrew });
  expect(read).not.toHaveBeenCalledWith("news-fitting.glb");
  expect(models.fitting).toBeUndefined();
});

it("試着でのみ上着を脱いだ袖と藤沢の着替えを読み込む", async () => {
  const { read, deliver, model } = setup();
  deliver();
  const models = await loadNewsModels({ read, fittingRoom: true });
  expect(read).toHaveBeenCalledWith("news-fitting.glb");
  expect(models.fitting).toBe(model);
});

it("試着とダンスのプレイヤーは最初のカットで3人とも揃う", async () => {
  const { read, deliver, ad } = setup();
  const loading = loadNewsModels({ read });
  deliver();
  const news = await loading;
  expect(news.crew?.model).toBe(ad);
  expect(news.pendingCrew).toBeUndefined();
});

it("ADだけ取得に失敗しても結果画面と通常の締めを使える", async () => {
  const { read, model } = setup();
  const fail = vi.spyOn(console, "warn").mockImplementation(() => {});
  const news = await loadNewsModels({
    read: file => (file === "news-ad.glb" ? Promise.reject(new Error("missing")) : read(file)),
    deferCrew: true,
  });
  expect(news.anchors).toBe(model);
  expect(news.crew).toBeNull();
  expect(await news.pendingCrew).toBeNull();
  expect(fail).toHaveBeenCalledOnce();
});

it("シェーダー準備中や結果を表示中のADを画面に出さず、次のカットで合流させる", () => {
  const candidate = { group: new THREE.Group() };
  const shaders = { step: vi.fn(() => false), isIdle: true, add: vi.fn() };
  const assembleCrew = vi.fn(function* () {
    yield;
    return candidate;
  });
  const studio = Object.assign(Object.create(NewsStudio.prototype), {
    shaders,
    assembleCrew: assembleCrew(),
    onAir: true,
    segment: { shot: "blooper" },
    crew: null,
  });
  studio.prepareStep();
  expect(shaders.add).not.toHaveBeenCalled();
  expect(studio.crew).toBeNull();
  shaders.isIdle = false;
  studio.prepareStep();
  expect(shaders.add).not.toHaveBeenCalled();
  shaders.isIdle = true;
  studio.prepareStep();
  expect(shaders.add).toHaveBeenCalledWith(candidate.group);
  expect(candidate.group.visible).toBe(false);
  shaders.isIdle = false;
  studio.prepareStep();
  expect(studio.crew).toBeNull();
  shaders.isIdle = true;
  studio.prepareStep();
  expect(studio.crew).toBeNull();
  studio.segment = { shot: "twoShot" };
  studio.prepareStep();
  expect(studio.crew).toBe(candidate);
  expect(candidate.group.visible).toBe(true);
  expect(assembleCrew).toHaveBeenCalledOnce();
});

it("VTR後に届いたADを結果画面で一歩ずつ用意し、結果の代替表示中は差し替えない", () => {
  const actor = { group: new THREE.Group() };
  const shaders = { step: vi.fn(() => false), isIdle: true, add: vi.fn() };
  const studio = Object.assign(Object.create(NewsStudio.prototype), {
    shaders,
    onAir: true,
    segment: { shot: "wall" },
    crew: null,
  });
  const newsroom = new StepQueue();
  const news = { index: 3, startedAt: null };
  const scene = Object.assign(Object.create(RaceScene.prototype), { studio, news, newsroom });
  const unpack = vi.fn(() => {
    studio.assembleCrew = (function* () {
      yield;
      return actor;
    })();
  });
  newsroom.add("news-ad.glb", unpack);

  // VTR中の展開は競馬場の描画後に別途行う。
  scene.replay = {};
  scene.markNewsFrame();
  expect(unpack).not.toHaveBeenCalled();
  scene.replay = null;
  scene.markNewsFrame();
  expect(unpack).toHaveBeenCalledOnce();
  scene.markNewsFrame();
  expect(shaders.add).not.toHaveBeenCalled();
  scene.markNewsFrame();
  expect(shaders.add).toHaveBeenCalledExactlyOnceWith(actor.group);
  expect(studio.crew).toBeNull();
  shaders.isIdle = false;
  scene.markNewsFrame();
  expect(studio.crew).toBeNull();

  studio.segment = { shot: "blooper" };
  shaders.isIdle = true;
  scene.markNewsFrame();
  expect(studio.crew).toBeNull();
  studio.segment = { shot: "twoShot" };
  scene.markNewsFrame();
  expect(studio.crew).toBe(actor);
  const steps = shaders.step.mock.calls.length;
  scene.markNewsFrame();
  expect(shaders.step).toHaveBeenCalledTimes(steps);
});
