import { expect, it } from "vitest";
import type { PaddockViewer } from "../paddockGallery";
import { paddockLooks } from "../paddockLooks";
import { standingCount } from "../standWardrobe";

it("keeps lookalikes apart around the bend, including between adjacent treads", () => {
  const spots: PaddockViewer[] = [];
  for (let step = 0; step < 4; step++) {
    for (const row of [0, 1]) {
      const r = 24.6 + step * 2 + 0.9 * row;
      for (let j = 0; j < 45; j++) {
        if (row && (j + step) % 3) continue;
        const angle = 1.82 + (j + row * 0.41) * 0.029;
        spots.push([-27 - r * Math.sin(angle), 0.45 * (step + 1), -r * Math.cos(angle), Math.PI / 2 + angle, 1, row]);
      }
    }
  }
  const seeds = Float32Array.from(spots, (_, i) => (i * 0.65491) % 1);
  const looks = paddockLooks(spots, seeds, 17);
  const ids = new Set(looks.map(v => v.tile));
  expect(ids.size).toBeGreaterThanOrEqual(24);
  for (const id of ids) {
    expect(id).toBeGreaterThanOrEqual(0);
    expect(id).toBeLessThan(standingCount);
    expect([11, 16, 23]).not.toContain(id);
  }
  let clearance = Infinity;
  for (let i = 0; i < looks.length; i++) {
    const a = looks[i];
    for (let j = 0; j < i; j++) {
      const b = looks[j];
      if (a.tile !== b.tile && !([6, 17].includes(a.tile) && [6, 17].includes(b.tile))) continue;
      clearance = Math.min(clearance, Math.hypot(28 * (a.angle - b.angle), 1.55 * (a.y - b.y)));
    }
  }
  expect(clearance).toBeGreaterThan(1.8);
});
