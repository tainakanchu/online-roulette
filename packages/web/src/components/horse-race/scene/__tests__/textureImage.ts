import type { DataTexture } from "three";

// r187 also permits GPU-only storage. These tests inspect the generated CPU pixels.
export function textureImage(texture: DataTexture) {
  const { data, width, height } = texture.image;
  if (!data) throw new Error("Expected a texture with CPU pixel data");
  return { data, width, height };
}
