import { expect, it } from "vitest";
import * as THREE from "three";
import { GroundContact } from "../groundContact";
import { PatchedMap } from "../patchedMap";
import { TurfContact } from "../turfContact";
import { uploadedTexture } from "./uploadedTexture";

it.each([1, 2])("keeps the copy on the GPU equal to the map with %i channels, however rarely it is drawn", channels => {
  const size = 32;
  const pixels = new Uint8Array(channels * size * size);
  const map = new PatchedMap(pixels, size, channels === 1 ? THREE.RedFormat : THREE.RGFormat);
  expect(map.texture.version).toBe(1); // Sent as a whole when it is first bound.
  const target = uploadedTexture(map.texture);
  let seed = 9;
  const random = (n: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  for (let frame = 0; frame < 400; frame++) {
    map.clear();
    expect(pixels.every(value => value === 0)).toBe(true);
    for (let i = random(4); i > 0; i--) {
      const left = random(size),
        top = random(size),
        right = Math.min(size - 1, left + random(9) - 1),
        bottom = Math.min(size - 1, top + random(9) - 1);
      map.cover(left, top, right, bottom);
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++)
          pixels.fill(1 + random(255), channels * (y * size + x), channels * (y * size + x + 1));
      }
    }
    if (random(3)) continue;
    map.upload(target.renderer);
    expect(target.copy).toEqual(pixels);
  }
  map.texture.dispose();
});

it("follows the footprints of a galloping field with a fraction of the contact map", () => {
  const contacts = new GroundContact(),
    turf = new TurfContact();
  const target = uploadedTexture(turf.texture);
  for (let frame = 0; frame < 120; frame++) {
    const s = 0.28 * frame;
    contacts.begin();
    for (let horse = 0; horse < 8; horse++) {
      const x = s - 1.1 * horse,
        z = 1.4 * (horse % 4);
      contacts.ellipse(x, 0, z, 1, 0, 3.1, 1.8, 0.33);
      if ((frame + 3 * horse) % 7 === 0) contacts.ellipse(x + 0.6, 0, z + 0.15, 1, 0, 0.44, 0.35, 0.94);
    }
    contacts.end();
    turf.update(contacts, s - 9, 0, frame / 60);
    // The lens cuts to a view without any grass now and then.
    if (frame % 40 < 30) {
      turf.upload(target.renderer);
      expect(target.isCurrent()).toBe(true);
    }
  }
  expect(target.texels / 90).toBeLessThan((512 * 512) / 4);
  contacts.dispose();
  turf.texture.dispose();
});
