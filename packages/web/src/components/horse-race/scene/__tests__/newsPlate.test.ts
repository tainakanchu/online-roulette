import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { loadTexturePlate, plateTexture } from "../newsPlate";
import { decodesOffThread, FOR_WEBGL } from "../racePhotoFile";

vi.mock("../racePhotoFile", async original => ({
  ...(await original<typeof import("../racePhotoFile")>()),
  decodesOffThread: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function photos() {
  const image = {} as HTMLImageElement;
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  const blob = new Blob(["image"], { type: "image/webp" });
  const fetch = vi.fn(async () => new Response(blob));
  const decode = vi.fn(async () => bitmap);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("createImageBitmap", decode);
  vi.mocked(decodesOffThread).mockReturnValue(true);
  const read = vi.spyOn(THREE.ImageLoader.prototype, "loadAsync").mockResolvedValue(image);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:news");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  return { image, bitmap, blob, fetch, decode, read, revoke };
}

it("取得時は元のファイルだけ保持し、組立で上下反転済みの画素を渡す。転送後は元画像で復帰できる", async () => {
  const { image, bitmap, fetch, decode, read, revoke } = photos();
  const plate = await loadTexturePlate("sub-skin");
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/models/news/sub-skin.webp?v=video", { priority: "low" });
  expect(read).toHaveBeenCalledExactlyOnceWith("blob:news");
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:news");
  expect(decode).not.toHaveBeenCalled();
  const texture = plateTexture(plate);
  await Promise.resolve();
  expect(decode).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), FOR_WEBGL);
  expect(texture.image).toBe(bitmap);
  expect(texture.flipY).toBe(false);
  const version = texture.version;
  texture.onUpdate?.(texture);
  expect(texture.image).toBe(image);
  expect(texture.flipY).toBe(true);
  expect(texture.version).toBe(version);
  texture.dispose();
  expect(bitmap.close).toHaveBeenCalledOnce();
});

it.each(["撮影", "破棄"])("%sの方が早ければ、遅れて届く画像は使わずに解放する", async event => {
  const { image, blob, bitmap } = photos();
  const texture = plateTexture({ image, blob });
  const uploaded = event === "撮影";
  if (uploaded) texture.onUpdate?.(texture);
  else texture.dispose();
  await Promise.resolve();
  expect(texture.image).toBe(image);
  expect(texture.onUpdate).toBeNull();
  expect(bitmap.close).toHaveBeenCalledOnce();
});

it("ブラウザーが画像の上下反転に非対応なら通常の画像で表示する", async () => {
  const { image, fetch, decode, read } = photos();
  vi.mocked(decodesOffThread).mockReturnValue(false);
  const texture = plateTexture(await loadTexturePlate("wool-diff"));
  expect(read).toHaveBeenCalledExactlyOnceWith("/models/news/wool-diff.webp");
  expect(fetch).not.toHaveBeenCalled();
  expect(decode).not.toHaveBeenCalled();
  expect(texture.image).toBe(image);
  expect(texture.flipY).toBe(true);
});

it("並行デコードが失敗しても読み込み済みの画像を使える", async () => {
  const { image, blob, decode } = photos();
  decode.mockRejectedValueOnce(new Error("decode failed"));
  const texture = plateTexture({ image, blob });
  await Promise.resolve();
  expect(texture.image).toBe(image);
  expect(texture.flipY).toBe(true);
  expect(texture.onUpdate).toBeNull();
});

it("blob URL が画像に許可されない場合はそれを無効化して元の URL を使う", async () => {
  const { image, read, revoke } = photos();
  read.mockRejectedValueOnce(new Error("blocked"));
  expect(await loadTexturePlate("skyline")).toBe(image);
  expect(read).toHaveBeenLastCalledWith("/models/news/skyline.webp");
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:news");
});
