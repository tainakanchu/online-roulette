import { expect, it } from "vitest";
import { spectatorCount, standingCount, wardrobe } from "../standWardrobe";

it("後列の顔と手元を各人の写真内に収め、コートの裾を靴より上に置く", () => {
  const { uPortrait, uHands, uHeld, uHem } = wardrobe;
  expect(standingCount).toBe(16 + 12);
  expect(spectatorCount).toBe(standingCount + 4);
  for (let i = 0; i < spectatorCount; i++) {
    const row = Math.floor(i / 4),
      width = i < 16 ? 256 : 887 / 4;
    const [top, bottom] =
      i < 16
        ? [row * 512, row * 512 + 512]
        : [
            [8, 507],
            [518, 1013],
            [1023, 1458],
            [1461, 1771],
          ][row - 4];
    for (const region of [uPortrait, uHands, uHeld]) {
      const { x, y, z, w } = region.value[i];
      expect(Math.floor(x / width)).toBe(i % 4);
      expect(y).toBeGreaterThan(top);
      expect(y).toBeLessThan(bottom);
      expect(Math.min(z, w)).toBeGreaterThan(0);
    }
    const head = uPortrait.value[i];
    expect(uHem.value[i]).toBeGreaterThan(head.y + head.w);
    expect(uHem.value[i]).toBeLessThan(bottom - (i < standingCount ? 50 : 0));
  }
});
