import { beforeEach, describe, expect, it, vi } from "vitest";
import { HalfFloatType, LinearFilter, WebGLRenderer } from "three";
import { LiveSampling } from "../liveSampling";

describe("中継のフレーム間の合成", () => {
  const copyFramebufferToTexture = vi.fn();
  const renderer = { copyFramebufferToTexture } as unknown as WebGLRenderer;

  beforeEach(() => copyFramebufferToTexture.mockClear());

  it("カメラの切り替え時には前の絵を混ぜず、同じサイズのバッファを次のコマで再利用する", () => {
    const history = new LiveSampling();
    history.begin(1920, 1080, true);
    expect(history.previous).toBeUndefined();
    history.save(renderer);
    const image = history.previous;
    expect(image?.type).toBe(HalfFloatType);
    expect(image?.minFilter).toBe(LinearFilter);
    expect(copyFramebufferToTexture).toHaveBeenCalledWith(image);
    history.reset();
    history.begin(1920, 1080, true);
    expect(history.previous).toBeUndefined();
    history.save(renderer);
    expect(history.previous).toBe(image);
    history.dispose();
  });

  it("全画面への切り替えとレース終了で不要な画像を解放し、無効な間はコピーしない", () => {
    const history = new LiveSampling();
    const dispose = vi.fn();
    history.begin(1312, 820, true);
    history.save(renderer);
    history.previous?.addEventListener("dispose", dispose);
    history.begin(3840, 2160, true);
    expect(history.previous).toBeUndefined();
    expect(dispose).toHaveBeenCalledTimes(1);
    history.save(renderer);
    expect(history.previous?.image.width).toBe(3840);
    history.previous?.addEventListener("dispose", dispose);
    history.begin(3840, 2160, false);
    history.save(renderer);
    history.dispose();
    expect(history.previous).toBeUndefined();
    expect(copyFramebufferToTexture).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(2);
  });
});
