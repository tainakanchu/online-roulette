import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { PhotoDelivery, PhotoOrder, RacePhoto } from "../racePhotoStore";

class Bitmap {
  readonly close = vi.fn();
  constructor(
    readonly source: unknown,
    readonly options: ImageBitmapOptions
  ) {}
}
/** An <img> that loads as soon as the running script yields. */
class Img extends EventTarget {
  static all: Img[] = [];
  onload?: () => void;
  complete = false;
  #src = "";
  constructor() {
    super();
    Img.all.push(this);
  }
  get src() {
    return this.#src;
  }
  set src(url: string) {
    this.#src = url;
    queueMicrotask(() => {
      this.complete = true;
      this.onload?.();
      this.dispatchEvent(new Event("load"));
    });
  }
}
/** Remembers what it was asked for. The test answers. */
class SilentWorker {
  static last: SilentWorker;
  onmessage?: (event: { data: PhotoDelivery }) => void;
  onerror?: () => void;
  readonly orders: PhotoOrder[] = [];
  readonly terminate = vi.fn();
  constructor() {
    SilentWorker.last = this;
  }
  postMessage(order: PhotoOrder) {
    this.orders.push(order);
  }
  deliver(name: string) {
    const bitmap = new Bitmap(name, {});
    this.onmessage?.({ data: { name, photo: { blob: `${name} file`, bitmap } as unknown as RacePhoto } });
    return bitmap;
  }
}
const scope: { onmessage?: (event: { data: PhotoOrder }) => void; postMessage?: (data: PhotoDelivery) => void } = {};
/** Runs the real worker file on this thread. */
class InlineWorker extends SilentWorker {
  override async postMessage(order: PhotoOrder) {
    super.postMessage(order);
    vi.stubGlobal("self", scope);
    await import("../racePhotos.worker");
    scope.postMessage = data => this.onmessage?.({ data });
    scope.onmessage?.({ data: order });
  }
}
const url = (name: string) => `${import.meta.env.BASE_URL}textures/race/${name}.webp`;
const decode = vi.fn();
const download = vi.fn();
const settle = () => new Promise(resolve => setTimeout(resolve));

/** Reads the options during the call, as a browser that knows them does. */
const modern = (source: unknown, { premultiplyAlpha, colorSpaceConversion, imageOrientation }: ImageBitmapOptions) =>
  Promise.resolve(new Bitmap(source, { premultiplyAlpha, colorSpaceConversion, imageOrientation }));

/** What the browser supports is found out once per page. */
async function openPage(createImageBitmap: unknown) {
  vi.resetModules();
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  return {
    ...(await import("../racePhotos")),
    ...(await import("../racePhotoStore")),
    ...(await import("../groundTextures")),
  };
}
/** The renderer calls this right after it has uploaded a texture. */
const upload = (texture: THREE.Texture) => {
  const image = texture.image as unknown;
  texture.onUpdate?.(texture);
  return image;
};

beforeEach(() => {
  Img.all = [];
  decode.mockReset().mockImplementation(modern);
  download.mockReset().mockImplementation(async (file: string) => ({ ok: true, blob: async () => file }));
  vi.stubGlobal("fetch", download);
  vi.stubGlobal("Image", Img);
  vi.stubGlobal("document", { createElementNS: () => new Img() });
  vi.stubGlobal("ImageData", class {});
  vi.spyOn(URL, "createObjectURL").mockImplementation(file => `blob:${file}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("uploads a decoded bitmap, then keeps only the file for a lost context", async () => {
  const { loadRacePhoto } = await openPage(decode);
  const texture = loadRacePhoto("trees");
  expect(texture.version).toBe(0);
  await settle();
  const bitmap = texture.image as unknown as Bitmap;
  expect(bitmap).toBeInstanceOf(Bitmap);
  expect(bitmap.source).toBe(url("trees"));
  // WebGL flips an <img> while it copies it, but never a bitmap. That one has to come upside down.
  expect(bitmap.options).toEqual({ premultiplyAlpha: "none", colorSpaceConversion: "none", imageOrientation: "flipY" });
  expect(texture.flipY).toBe(false);
  expect(texture.version).toBe(1);
  expect(bitmap.close).not.toHaveBeenCalled();

  upload(texture);
  expect(bitmap.close).toHaveBeenCalledTimes(1);
  // Replacing the pixels must not upload them once more.
  expect(texture.version).toBe(1);
  expect(texture.source.version).toBe(1);
  const original = texture.image as unknown as Img;
  expect(original).toBeInstanceOf(Img);
  expect(original.src).toBe(`blob:${url("trees")}`);
  expect(original.complete).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(original.src);
  expect(texture.flipY).toBe(true);
  expect(upload(texture)).toBe(original);
});

it("downloads a photograph once while two textures with different settings use it", async () => {
  const { loadRacePhoto } = await openPage(decode);
  const portrait = loadRacePhoto("paddock-grooms");
  portrait.anisotropy = 8;
  await settle();
  upload(portrait);
  const parade = loadRacePhoto("paddock-grooms");
  parade.anisotropy = 4;
  await settle();
  expect(download).toHaveBeenCalledTimes(1);
  expect(parade).not.toBe(portrait);
  expect(parade.image).toBeInstanceOf(Bitmap);
  expect([portrait.anisotropy, parade.anisotropy]).toEqual([8, 4]);
  // The next scene starts afresh.
  portrait.dispose();
  portrait.dispose();
  loadRacePhoto("paddock-grooms").dispose();
  expect(download).toHaveBeenCalledTimes(1);
  parade.dispose();
  loadRacePhoto("paddock-grooms");
  expect(download).toHaveBeenCalledTimes(2);
});

it("shares one turf texture between the course and the paddock until the scene is gone", async () => {
  const { loadGroundDetail } = await openPage(decode);
  const course = loadGroundDetail("turf");
  expect(loadGroundDetail("turf")).toBe(course);
  expect(loadGroundDetail("sand")).not.toBe(course);
  expect(course.colorSpace).toBe(THREE.SRGBColorSpace);
  expect(course.wrapS).toBe(THREE.MirroredRepeatWrapping);
  expect(course.wrapT).toBe(THREE.MirroredRepeatWrapping);
  expect(course.anisotropy).toBe(8);
  course.dispose();
  expect(loadGroundDetail("turf")).not.toBe(course);
});

it("throws the pixels away if the texture was disposed in the meantime", async () => {
  const bitmaps: Bitmap[] = [];
  const { loadRacePhoto } = await openPage(
    decode.mockImplementation(async (source: unknown, options: ImageBitmapOptions) => {
      const bitmap = (await modern(source, options)) as Bitmap;
      bitmaps.push(bitmap);
      return bitmap;
    })
  );
  const texture = loadRacePhoto("turf");
  texture.dispose();
  await settle();
  expect(bitmaps.at(-1)?.source).toBe(url("turf"));
  expect(bitmaps.at(-1)?.close).toHaveBeenCalled();
  expect(texture.version).toBe(0);
});

it.each<[string, unknown]>([
  ["has no bitmaps", undefined],
  // Reads none of the options, so the picture would be upside down.
  ["ignores the orientation", async (source: unknown) => new Bitmap(source, {})],
])("lets three load an <img> if the browser %s", async (_, createImageBitmap) => {
  const Worker = vi.fn();
  vi.stubGlobal("Worker", Worker);
  const { orderRacePhotos, loadRacePhoto, loadRaceImage } = await openPage(createImageBitmap);
  orderRacePhotos(Promise.resolve());
  expect(Worker).not.toHaveBeenCalled();
  const texture = loadRacePhoto("trees");
  await settle();
  expect(texture.image).toBe(Img.all[0]);
  expect(Img.all[0].src).toBe(url("trees"));
  expect(texture.flipY).toBe(true);
  expect(texture.version).toBe(1);
  expect(await loadRaceImage("nakayama-facades")).toBe(Img.all[1]);
  expect(download).not.toHaveBeenCalled();
});

it.each<[string, () => void]>([
  ["download", () => download.mockRejectedValue(new TypeError("offline"))],
  [
    "decoder",
    () =>
      decode.mockImplementation((source: unknown, options: ImageBitmapOptions) =>
        typeof source === "string" ? Promise.reject(new Error("unsupported")) : modern(source, options)
      ),
  ],
])("falls back to an <img> if the %s fails", async (_, breakIt) => {
  const { loadRacePhoto, loadRaceImage } = await openPage(decode);
  breakIt();
  const texture = loadRacePhoto("trees");
  await settle();
  await settle();
  expect((texture.image as unknown as Img).src).toBe(url("trees"));
  expect(texture.flipY).toBe(true);
  expect(texture.version).toBe(1);
  expect(((await loadRaceImage("nakayama-surfaces")) as HTMLImageElement).src).toBe(url("nakayama-surfaces"));
});

it("draws on a canvas the right way up", async () => {
  const { loadRaceImage } = await openPage(decode);
  const image = (await loadRaceImage("nakayama-facades")) as unknown as Bitmap;
  expect(image.source).toBe(url("nakayama-facades"));
  expect(image.options.imageOrientation).toBeUndefined();
  expect(image.options.premultiplyAlpha).toBe("none");
});

const names = Object.keys(import.meta.glob("/public/textures/race/*.webp")).map(file => file.split(/[/.]/).at(-2)!);

it("orders every photograph once the code of the scene has arrived", async () => {
  vi.stubGlobal("Worker", SilentWorker);
  const { orderRacePhotos } = await openPage(decode);
  let arrive = () => {};
  orderRacePhotos(new Promise<void>(resolve => (arrive = resolve)));
  const { orders } = SilentWorker.last;
  await settle();
  expect(orders).toEqual([]);
  arrive();
  await settle();
  expect(orders.map(({ name }) => name).sort()).toEqual(names.sort());
});

it("reads the same in the worker as on the page", async () => {
  const read = async (Worker: unknown) => {
    vi.stubGlobal("Worker", Worker);
    const { orderRacePhotos, loadRacePhoto, loadRaceImage } = await openPage(decode);
    orderRacePhotos(Promise.resolve());
    const show = async (name: string) => {
      if (name.startsWith("nakayama-")) return loadRaceImage(name);
      const texture = loadRacePhoto(name);
      await vi.waitFor(() => expect(texture.version).toBe(1));
      return texture.image;
    };
    const images = (await Promise.all(names.map(show))) as unknown as Bitmap[];
    return images.map(({ source, options }) => ({ source, options }));
  };
  expect(await read(InlineWorker)).toEqual(await read(undefined));
  expect(SilentWorker.last.orders).toHaveLength(names.length);
  expect(SilentWorker.last.terminate).toHaveBeenCalled();
});

it("shows a photograph from the worker without a further step on the page", async () => {
  vi.stubGlobal("Worker", SilentWorker);
  const { orderRacePhotos, loadRacePhoto, loadRaceImage } = await openPage(decode);
  orderRacePhotos(Promise.resolve());
  const worker = SilentWorker.last;
  // One of them is there before the scene asks for it, the others arrive later.
  const early = worker.deliver("turf");
  const [turf, trees] = [loadRacePhoto("turf"), loadRacePhoto("trees")];
  const facades = loadRaceImage("nakayama-facades");
  await settle();
  expect(turf.image).toBe(early);
  expect(turf.flipY).toBe(false);
  expect([turf.version, trees.version]).toEqual([1, 0]);
  const [late, sheet] = [worker.deliver("trees"), worker.deliver("nakayama-facades")];
  await settle();
  expect(trees.image).toBe(late);
  expect(await facades).toBe(sheet);
  expect(download).not.toHaveBeenCalled();
  // Only the question which options the browser knows.
  expect(decode).toHaveBeenCalledTimes(1);
});

it("decodes the file from the worker again for the second texture of the grooms", async () => {
  vi.stubGlobal("Worker", SilentWorker);
  const { orderRacePhotos, loadRacePhoto } = await openPage(decode);
  orderRacePhotos(Promise.resolve());
  const [portrait, parade] = [loadRacePhoto("paddock-grooms"), loadRacePhoto("paddock-grooms")];
  const bitmap = SilentWorker.last.deliver("paddock-grooms");
  await settle();
  expect(portrait.image).toBe(bitmap);
  expect((parade.image as unknown as Bitmap).source).toBe("paddock-grooms file");
  expect(download).not.toHaveBeenCalled();
  upload(portrait);
  expect((portrait.image as unknown as Img).src).toBe("blob:paddock-grooms file");
});

it.each<[string, (worker: SilentWorker) => void]>([
  ["cannot read it", worker => ["trees", "nakayama-surfaces"].forEach(name => worker.onmessage?.({ data: { name } }))],
  ["breaks down", worker => worker.onerror?.()],
  ["falls silent", () => vi.advanceTimersByTime(30_000)],
])("falls back to an <img> if the worker %s", async (_, fail) => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", SilentWorker);
  const { orderRacePhotos, loadRacePhoto, loadRaceImage } = await openPage(decode);
  orderRacePhotos(Promise.resolve());
  const texture = loadRacePhoto("trees");
  const sheet = loadRaceImage("nakayama-surfaces");
  await vi.advanceTimersByTimeAsync(0);
  fail(SilentWorker.last);
  await vi.advanceTimersByTimeAsync(0);
  expect((texture.image as unknown as Img).src).toBe(url("trees"));
  expect(texture.flipY).toBe(true);
  expect(((await sheet) as HTMLImageElement).src).toBe(url("nakayama-surfaces"));
});

it("stops reading when the mode closes, and frees the pixels that nobody took", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", SilentWorker);
  const { orderRacePhotos, releaseRacePhotos, loadRacePhoto } = await openPage(decode);
  orderRacePhotos(Promise.resolve());
  const unused = SilentWorker.last.deliver("turf");
  loadRacePhoto("trees").dispose();
  releaseRacePhotos();
  await vi.advanceTimersByTimeAsync(0);
  expect(SilentWorker.last.terminate).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  expect(unused.close).toHaveBeenCalledTimes(1);
  // The closed scene does not ask for its photographs elsewhere.
  expect(download).not.toHaveBeenCalled();
  expect(Img.all).toEqual([]);
});
