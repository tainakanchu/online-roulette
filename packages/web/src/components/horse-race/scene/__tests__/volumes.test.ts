import { afterEach, expect, it, vi } from "vitest";
import { createFoliageDetail, createPavementDetail } from "../extrasVolumes";
import {
  NEWS_VOLUMES,
  orderVolumes,
  releaseVolumes,
  SCENE_VOLUMES,
  takeVolume,
  volumesReady,
  type VolumeDelivery,
} from "../volumeStore";
import { VOLUMES, type VolumeName } from "../volumes";
import { createVolumeTexture } from "../volumeTexture";

type Post = (message: VolumeDelivery, options: { transfer: Transferable[] }) => void;
const scope: { onmessage?: (event: { data: VolumeName[] }) => void; postMessage?: Post } = {};

/** 本物の volumes.worker.ts を同じスレッドで動かす。結果は本物と同じく、バッファの所有権ごと受け渡す。 */
class InlineWorker {
  onmessage?: (event: { data: VolumeDelivery }) => void;
  onerror?: () => void;
  readonly terminate = vi.fn();
  async postMessage(names: VolumeName[]) {
    vi.stubGlobal("self", scope);
    await import("../volumes.worker");
    scope.postMessage = (message, options) => this.onmessage?.({ data: structuredClone(message, options) });
    scope.onmessage?.({ data: names });
  }
}

/** 頼まれた名前を覚えるだけで、返事は試験の側からする。 */
class SilentWorker extends InlineWorker {
  static last: SilentWorker;
  names: VolumeName[] = [];
  constructor() {
    super();
    SilentWorker.last = this;
  }
  override async postMessage(names: VolumeName[]) {
    this.names = names;
  }
  deliver(name: VolumeName) {
    this.onmessage?.({ data: { name, voxels: new Uint8Array([1, 2, 3, 4]) } });
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, i) => value === b[i]);

afterEach(() => {
  releaseVolumes();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const names = Object.keys(VOLUMES) as VolumeName[];

it("競馬場とニュースで、すべてのボリュームを前もって頼む", () => {
  expect([...SCENE_VOLUMES, ...NEWS_VOLUMES].sort()).toEqual([...names].sort());
});

it.each(names)("%s: Worker の結果はその場で作ったものと同じバイト列で、描画スレッドでは作り直さない", async name => {
  vi.stubGlobal("Worker", InlineWorker);
  orderVolumes([name]);
  await volumesReady([name]);
  const { size, generate } = VOLUMES[name];
  const fallback = vi.spyOn(VOLUMES[name], "generate");
  const { image } = createVolumeTexture(name);
  expect([image.width, image.height, image.depth]).toEqual([size, size, size]);
  const voxels = image.data as Uint8Array;
  expect(fallback).not.toHaveBeenCalled();
  expect(voxels).toHaveLength(4 * size ** 3);
  expect(sameBytes(voxels, generate())).toBe(true);
});

it("ノイズは、芝やスタンドの見た目を合わせたときから 1 バイトも変わらない", async () => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", VOLUMES.noise.generate()));
  expect(Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("")).toBe(
    "5b5942dff21be53c747d83481e40bcc2ec2f78607cb07a4ee11d3fc2891cc929"
  );
});

it("Worker を使えなければ、これまでどおりテクスチャと一緒に作る", async () => {
  const unavailable = vi.fn(function () {
    throw new Error("workers are disabled");
  });
  vi.stubGlobal("Worker", unavailable);
  orderVolumes(SCENE_VOLUMES);
  expect(unavailable).toHaveBeenCalled();
  await volumesReady(SCENE_VOLUMES);
  const generate = vi.spyOn(VOLUMES.pigeon, "generate");
  const { image } = createVolumeTexture("pigeon");
  expect(generate).toHaveBeenCalledTimes(1);
  expect(image.data).toBe(generate.mock.results[0].value);
  expect(generate).toHaveBeenCalledTimes(1);
});

it("作っている途中なら GPU へ送るまで待ち、それでも届かなければ 1 回だけその場で作る", () => {
  vi.stubGlobal("Worker", SilentWorker);
  orderVolumes(["pigeon", "rope"]);
  const generate = vi.spyOn(VOLUMES.pigeon, "generate");
  const { image } = createVolumeTexture("pigeon");
  expect(generate).not.toHaveBeenCalled();
  expect(image.data).toBe(image.data);
  expect(generate).toHaveBeenCalledTimes(1);
  // 途中で Worker が止まっても、残りは描画スレッドで作れる。
  const rope = createVolumeTexture("rope");
  SilentWorker.last.onerror?.();
  expect(rope.image.data).toHaveLength(4 * VOLUMES.rope.size ** 3);
});

it.each<[string, () => void, number | undefined]>([
  ["Worker の失敗", () => SilentWorker.last.onerror?.(), 4],
  ["時間切れ", () => vi.advanceTimersByTime(5000), 4],
  ["画面を閉じる操作", () => releaseVolumes(), undefined],
])("%sで届かなくなっても待ち続けない", async (_, end, kept) => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", SilentWorker);
  orderVolumes(["noise", "gate"]);
  // 同じものを重ねて頼んでも、Worker は増えない。
  const worker = SilentWorker.last;
  orderVolumes(["gate"]);
  expect(SilentWorker.last).toBe(worker);
  // 遅くても届き続けている間は待つ。
  vi.advanceTimersByTime(4000);
  worker.deliver("noise");
  vi.advanceTimersByTime(4000);
  await volumesReady(["noise"]);
  const settled = vi.fn();
  const ready = volumesReady(["noise", "gate"]).then(settled);
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  end();
  await ready;
  expect(worker.terminate).toHaveBeenCalled();
  expect(takeVolume("noise")?.length).toBe(kept);
  expect(takeVolume("gate")).toBeUndefined();
});

it("届く前に使ったものは、後から届いても溜め込まない", async () => {
  vi.stubGlobal("Worker", SilentWorker);
  orderVolumes(["gate", "rail"]);
  const ready = volumesReady(["gate"]);
  expect(takeVolume("gate")).toBeUndefined();
  await ready;
  SilentWorker.last.deliver("gate");
  expect(takeVolume("gate")).toBeUndefined();
  SilentWorker.last.deliver("rail");
  expect(SilentWorker.last.terminate).toHaveBeenCalled();
  expect(takeVolume("rail")).toHaveLength(4);
  expect(takeVolume("rail")).toBeUndefined();
});

it("舗装は、葉に続けて同じ乱数から作っていたときと同じ模様になる", () => {
  let seed = 20261012;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  expect(sameBytes(createFoliageDetail(random), createFoliageDetail())).toBe(true);
  expect(sameBytes(createPavementDetail(random), createPavementDetail())).toBe(true);
});

it("Worker には three.js を、最初の画面には生成のコードを持ち込まない", () => {
  const sources = import.meta.glob<string>("../*.ts", { query: "?raw", import: "default", eager: true });
  const runtimeImports = (file: string): string[] =>
    Array.from(sources[`.${file}.ts`].matchAll(/^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm)).flatMap(
      ([, name]) => (name.startsWith("./") ? [name, ...runtimeImports(name)] : [name])
    );
  expect(runtimeImports("./volumeStore")).toEqual(["./workerWatch"]);
  expect(runtimeImports("./horseSkinStore")).toEqual(["./workerWatch"]);
  expect(runtimeImports("./racePhotoStore")).toEqual(["./racePhotoFile", "./workerWatch"]);
  expect(runtimeImports("./racePhotos.worker")).toEqual(["./racePhotoFile"]);
  const worker = runtimeImports("./volumes.worker");
  expect(worker).toContain("./noiseVolume");
  expect(worker.filter(name => !name.startsWith("./"))).toEqual([]);
});
