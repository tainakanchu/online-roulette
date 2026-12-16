import { expect, it } from "vitest";
import { DataUtils, MathUtils } from "three";
import { lowerAfternoonSun } from "../skyLatitude";
import { SUN_DIRECTION } from "../standCanopy";

it("空の明るい帯を直射光の高さへ移しても地平線より下の反射色は変わらない", () => {
  const width = 4,
    height = 512;
  const pixels = new Uint16Array(width * height * 4);
  const one = DataUtils.toHalfFloat(1);
  for (let y = 0; y < height; y++) {
    const altitude = 90 - ((y + 0.5) * 180) / height;
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      pixels[at] = DataUtils.toHalfFloat(x === 2 ? 13 * Math.exp(-((altitude - 33) ** 2) / 8) : 0.5);
      pixels[at + 1] = DataUtils.toHalfFloat(y / height);
      pixels[at + 2] = DataUtils.toHalfFloat(0.07);
      pixels[at + 3] = one;
    }
  }
  const bottom = pixels.slice(pixels.length / 2);
  const altitude = Math.asin(SUN_DIRECTION.y);
  lowerAfternoonSun(pixels, width, height, altitude);
  let peak = 0,
    row = 0,
    previous = -1;
  for (let y = 0; y < height; y++) {
    const at = (y * width + 2) * 4;
    const red = DataUtils.fromHalfFloat(pixels[at]);
    if (red > peak) {
      peak = red;
      row = y;
    }
    expect(pixels[at - 4]).toBe(DataUtils.toHalfFloat(0.5));
    expect(pixels[at + 1]).toBeGreaterThan(previous);
    expect(pixels[at + 3]).toBe(one);
    previous = pixels[at + 1];
  }
  expect(peak).toBeGreaterThan(12.8);
  expect(Math.abs(90 - ((row + 0.5) * 180) / height - MathUtils.radToDeg(altitude))).toBeLessThan(180 / height);
  expect(pixels.subarray(pixels.length / 2)).toEqual(bottom);
});
