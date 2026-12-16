import { expect, it } from "vitest";
import { textureImage } from "./textureImage";
import * as THREE from "three";
import { createBladeAtlas, createSandRelief, createSandWear, createTurfWear } from "../courseRelief";

it("keeps the broken roots inside broader hoof impressions with no line at the tile boundary", () => {
  const map = createTurfWear();
  const { data, width, height } = textureImage(map);
  expect(map.format).toBe(THREE.RGFormat);
  expect(map.wrapS).toBe(THREE.RepeatWrapping);
  expect(map.wrapT).toBe(THREE.RepeatWrapping);
  expect(map.generateMipmaps).toBe(true);
  const compression = (x: number, y: number) => data[2 * (y * width + x)];
  let worn = 0,
    torn = 0,
    outside = 0,
    boundary = 0,
    across = 0;
  for (let y = 0; y < height; y++) {
    boundary += Math.abs(compression(width - 1, y) - compression(0, y));
    for (let x = 0; x < width; x++) {
      const load = compression(x, y);
      if (load > 0) worn++;
      if (data[2 * (y * width + x) + 1] > 0) {
        torn++;
        if (!load) outside++;
      }
      if (x) across += Math.abs(compression(x - 1, y) - load);
    }
  }
  expect(outside).toBe(0);
  expect(torn).toBeGreaterThan(0.01 * width * height);
  expect(worn).toBeGreaterThan(2 * torn);
  expect(worn).toBeLessThan(0.55 * width * height);
  expect(boundary).toBeLessThan((2 * across) / (width - 1));
  map.dispose();
});

it("leaves more intact flattened grass and faint tears than deep cuts in the sod", () => {
  const map = createTurfWear();
  const { data } = textureImage(map);
  let clear = 0,
    faded = 0,
    deep = 0;
  // A hoof can pass over a tuft and leave a large pressure mark
  // without ever cutting into the soil. The reverse cannot happen.
  for (let k = 0; k < data.length; k += 2) {
    const pressure = data[k],
      soil = data[k + 1];
    if (pressure > 80 && !soil) clear++;
    if (soil && soil < 32) faded++;
    if (soil > 80) deep++;
  }
  expect(map.anisotropy).toBeGreaterThan(1);
  expect(deep).toBeGreaterThan(data.length * 0.001);
  expect(faded).toBeGreaterThan(deep);
  expect(clear).toBeGreaterThan(2 * deep);
  map.dispose();
});

it("banks displaced sand beside the old prints, leaving only the hollow available for pooling", () => {
  const map = createSandWear();
  const { data, width, height } = textureImage(map);
  expect(map.format).toBe(THREE.RGFormat);
  expect(map.wrapS).toBe(THREE.RepeatWrapping);
  expect(map.wrapT).toBe(THREE.RepeatWrapping);
  expect(map.generateMipmaps).toBe(true);
  expect(map.anisotropy).toBeGreaterThan(1);
  let overlap = 0,
    depressed = 0,
    banked = 0,
    sheltered = 0;
  for (let k = 0; k < data.length; k += 2) {
    const pit = data[k],
      lip = data[k + 1];
    if (pit && lip) overlap++;
    depressed += pit;
    banked += lip;
    if (!pit && !lip) sheltered++;
  }
  expect(overlap).toBe(0);
  expect(depressed).toBeGreaterThan(width * height);
  expect(banked / depressed).toBeGreaterThan(0.8);
  expect(banked / depressed).toBeLessThan(1.2);
  expect(sheltered).toBeGreaterThan((width * height) / 2);
  map.dispose();
});

it("keeps transparent gutters around each tuft and tapers the tips", () => {
  const map = createBladeAtlas();
  const { data, width, height } = textureImage(map);
  const w = width / 2,
    h = height / 4;
  for (let tile = 0; tile < 8; tile++) {
    const start = (tile % 2) * w + Math.floor(tile / 2) * h * width;
    let roots = 0,
      tips = 0,
      border = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const alpha = data[4 * (start + y * width + x) + 3];
        if (y < 2 || x < 2 || y >= h - 2 || x >= w - 2) border += alpha;
        if (y < h / 4) roots += alpha;
        if (y >= (3 * h) / 4) tips += alpha;
      }
    }
    expect(border).toBe(0);
    expect(tips).toBeGreaterThan(0);
    expect(roots).toBeGreaterThan(tips);
  }
  expect(map.generateMipmaps).toBe(true);
  map.dispose();
});

it("望遠で草の房が8画素に縮んでも両端の葉が中央より短く見える", () => {
  const atlas = createBladeAtlas();
  const { data, width, height } = textureImage(atlas);
  const w = width / 2,
    h = height / 4;
  try {
    for (let tile = 0; tile < 8; tile++) {
      const start = (tile % 2) * w + Math.floor(tile / 2) * h * width;
      const profile = Array.from({ length: 8 }, (_, column) => {
        for (let row = 7; row >= 0; row--) {
          let coverage = 0;
          for (let y = (row * h) / 8; y < ((row + 1) * h) / 8; y++) {
            for (let x = (column * w) / 8; x < ((column + 1) * w) / 8; x++) {
              coverage += data[4 * (start + y * width + x) + 3] / 255;
            }
          }
          if (coverage > (0.11 * w * h) / 64) return row;
        }
        return -1;
      });
      const crest = Math.max(...profile.slice(1, -1));
      expect(crest).toBeGreaterThanOrEqual(5);
      expect(Math.max(profile[0], profile[7])).toBeLessThan(crest);
    }
  } finally {
    atlas.dispose();
  }
});

it("tiles grains with opposite slopes on either side of raised sand, including across the seam", () => {
  const map = createSandRelief();
  const { data, width, height } = textureImage(map);
  expect(map.wrapS).toBe(THREE.RepeatWrapping);
  expect(map.wrapT).toBe(THREE.RepeatWrapping);
  expect(map.generateMipmaps).toBe(true);
  const h = (x: number, y: number) => data[4 * (((y + height) % height) * width + ((x + width) % width)) + 2];
  let slopes = 0,
    reversed = 0;
  for (let i = 0; i < width; i++) {
    const dx = h(-1, i) - h(1, i),
      dz = h(i, -1) - h(i, 1);
    if (Math.abs(dx) > 10) slopes++;
    if (Math.abs(dz) > 10) slopes++;
    if ((data[4 * width * i] - 128) * dx < 0) reversed++;
    if ((data[4 * i + 1] - 128) * dz < 0) reversed++;
  }
  expect(slopes).toBeGreaterThan(width / 2);
  expect(reversed).toBe(0);
  map.dispose();
});
