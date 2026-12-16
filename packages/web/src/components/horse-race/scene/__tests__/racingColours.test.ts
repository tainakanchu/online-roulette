import { expect, it } from "vitest";
import { COLORS } from "@tainakanchu/roulette-core";
import { Color } from "three";
import { racingColours } from "../textures";

function luminance(hex: string) {
  const { r, g, b } = new Color(hex);
  return 0.213 * r + 0.715 * g + 0.072 * b;
}

function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

it("keeps the runner dye on either the body or both sleeves and the chest motif", () => {
  const panels = new Set<string>();
  const sleeves = new Set<string>();
  for (let seed = 0; seed < 64; seed++) {
    const silks = racingColours("#731346", seed);
    expect(racingColours("#731346", seed)).toEqual(silks);
    if (silks.cloth !== "#731346") {
      expect(silks.trim).toBe("#731346");
      expect(silks.sleeve).toBe("#731346");
    }
    panels.add(silks.cloth);
    sleeves.add(silks.sleeve);
  }
  expect(panels.size).toBeGreaterThan(1);
  expect(sleeves.size).toBeGreaterThan(2);
});

it("separates the print from the fabric on the body and sleeves even for white and black", () => {
  for (const color of [...COLORS, "#ffffff", "#000000", "#808080", "#bada55"]) {
    let minimum = Infinity;
    for (let seed = 0; seed < 128; seed++) {
      const { cloth, trim, sleeve, sleeveTrim } = racingColours(color, seed * 123457);
      minimum = Math.min(minimum, contrast(cloth, trim), contrast(sleeve, sleeveTrim));
    }
    expect(minimum).toBeGreaterThanOrEqual(2.5);
  }
});
