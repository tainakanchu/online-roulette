import { expect } from "vitest";
import type { Box2, DataTexture, Texture, Vector2, WebGLRenderer } from "three";
import { textureImage } from "./textureImage";

/** The copy of a map on the GPU, and how many texels have been sent to it. */
export function uploadedTexture(texture: DataTexture) {
  const { width, data } = textureImage(texture);
  const channels = data.length / width ** 2;
  const state = {
    copy: Uint8Array.from(data),
    texels: 0,
    /** Compares a pixel at a time, as a failed toEqual would print half a megabyte. */
    isCurrent: () => state.copy.every((value, i) => value === data[i]),
  };
  const renderer = {
    copyTextureToTexture(from: DataTexture, to: Texture, { min, max }: Box2, at: Vector2) {
      expect(to).toBe(texture);
      // Three copies on the GPU instead as soon as it knows the source as a texture of its own.
      expect(from).not.toBe(texture);
      expect(from.version).toBe(0);
      expect(at.toArray()).toEqual(min.toArray());
      const pixels = textureImage(from).data;
      for (let row = min.y; row < max.y; row++) {
        const start = channels * (row * width + min.x);
        state.copy.set(pixels.subarray(start, start + channels * (max.x - min.x)), start);
      }
      state.texels += (max.x - min.x) * (max.y - min.y);
    },
  };
  return Object.assign(state, { renderer: renderer as unknown as WebGLRenderer });
}
