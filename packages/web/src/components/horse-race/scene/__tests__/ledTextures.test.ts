import { expect, it } from "vitest";
import { textureImage } from "./textureImage";
import { createLedModuleDetail, LEDS_PER_MODULE } from "../ledTextures";

it("centres each sub-pitch joint on its module boundary, including the repeat seam", () => {
  const { texture, modulesPerTile, dispose } = createLedModuleDetail();
  try {
    const { width, height, data } = textureImage(texture);
    const mask = (x: number, y: number) =>
      data[4 * (((y + height) % height) * width + ((x + width) % width)) + 1] / 255;
    const widths = new Set<number>();
    for (let i = 0; i < modulesPerTile; i++) {
      const edge = i * LEDS_PER_MODULE;
      const mid = edge + LEDS_PER_MODULE / 2;
      for (const sample of [(p: number) => mask(p, mid), (p: number) => mask(mid, p)]) {
        const amount = sample(edge);
        expect(amount).toBeGreaterThan(0);
        expect(amount).toBeLessThan(1);
        expect(sample(edge - 1)).toBe(amount);
        expect(sample(edge - 2)).toBe(0);
        expect(sample(edge + 1)).toBe(0);
        widths.add(amount);
      }
    }
    expect(widths.size).toBeGreaterThan(1);
  } finally {
    dispose();
  }
});
