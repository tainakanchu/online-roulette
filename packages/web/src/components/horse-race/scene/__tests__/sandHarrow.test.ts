import { expect, it } from "vitest";
import { textureImage } from "./textureImage";
import * as THREE from "three";
import { DIRT_HALF_WIDTH, NAKAYAMA_DIRT } from "../../../../utils/trackPath";
import { createSandHarrow, HARROW_LENGTH, HARROW_SPAN } from "../sandHarrow";

it("ダート一周で整備跡がつながり、隣の整備車の走路には同じ轍を繰り返さない", () => {
  const map = createSandHarrow();
  expect(map.wrapS).toBe(THREE.RepeatWrapping);
  expect(map.wrapT).toBe(THREE.ClampToEdgeWrapping);
  expect(map.minFilter).toBe(THREE.LinearMipmapLinearFilter);
  expect(map.generateMipmaps).toBe(true);
  const repeats = NAKAYAMA_DIRT.circumference / HARROW_LENGTH;
  expect(repeats).toBeCloseTo(Math.round(repeats));
  expect(HARROW_SPAN).toBeGreaterThan(DIRT_HALF_WIDTH * 2);

  const { data, width, height } = textureImage(map);
  const at = (x: number, y: number) => data[2 * (y * width + x)] - 128;
  let along = 0,
    seam = 0,
    across = 0,
    power = 0,
    repeated = 0;
  const pass = Math.round((3.36 * height) / HARROW_SPAN);
  for (let y = 0; y < height - pass; y++) {
    seam += Math.abs(at(0, y) - at(width - 1, y));
    for (let x = 1; x < width; x++) {
      const level = at(x, y);
      along += Math.abs(level - at(x - 1, y));
      across += Math.abs(level - at(x, y + 1));
      power += level * level;
      repeated += level * at(x, y + pass);
    }
  }
  expect(seam * (width - 1)).toBeLessThan(2 * along);
  expect(across).toBeGreaterThan(3 * along);
  expect(Math.abs(repeated / power)).toBeLessThan(0.5);
  map.dispose();
});

it("轍と盛り上がった砂の斜面で、法線が低い方を向く", () => {
  const map = createSandHarrow();
  const { data, width, height } = textureImage(map);
  const step = HARROW_SPAN / height;
  let min = 0,
    max = 0,
    error = 0;
  const level = (i: number) => (data[2 * i] - 128) / 8192;
  for (let i = 2 * width; i < width * (height - 2); i++) {
    const tilt = (data[2 * i + 1] - 128) / 512;
    const slope = (level(i + width) - level(i - width)) / (2 * step);
    error = Math.max(error, Math.abs(tilt + slope));
    min = Math.min(min, level(i));
    max = Math.max(max, level(i));
  }
  expect(min).toBeLessThan(-0.005);
  expect(max).toBeGreaterThan(0.002);
  expect(error).toBeLessThan(0.004);
  map.dispose();
});
