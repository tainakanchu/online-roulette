import { expect, it } from "vitest";
import { finishPlanters, finishPlanting } from "../finishBeds";

const plants = finishPlanting();

it("再生のたびに同じ配色を再現し、従来の6基・792株の描画量を保つ", () => {
  expect(finishPlanting()).toEqual(plants);
  expect(new Set(plants.map(plant => plant.slot))).toEqual(new Set([0, 1, 4, 6, 7]));
  const hedge = plants.filter(plant => plant.slot === 7);
  expect(hedge).toHaveLength(66);
  expect(hedge.every(p => p.z < -0.3 && Math.abs(p.x) > 1 && p.y + p.height > 0.94)).toBe(true);
  expect(finishPlanters).toHaveLength(6);
  expect(plants).toHaveLength(6 * 33 * 4);
  for (const bed of finishPlanters) {
    const rooted = plants.filter(
      ({ x, y, z, height }) =>
        Math.abs(x - bed.x) < bed.width / 2 &&
        Math.abs(z - bed.z) < bed.depth / 2 &&
        y <= bed.height &&
        y + height > bed.height
    );
    expect(rooted).toHaveLength(33 * 4);
  }
});

it("鏡の下端や左右の横断幕の文字に花がかからない", () => {
  const obscuring = plants.filter(({ x, y, z, width, height }) => {
    const extent = Math.hypot(0.5, 0.1) * width;
    if (Math.abs(x) < 0.79 + extent) return y + height >= 0.43;
    return z > 0.18 && Math.abs(x) + extent > 5.04 && y + height > 0.4;
  });
  expect(obscuring).toEqual([]);
});

it.each([-1, 1])("決勝標の両脇で奥の株から手前へ花が連続して下がる（%i）", side => {
  const behindSurround = plants.some(plant => plant.z < 0.2 && plant.x * side < 1.14 && plant.x * side > 0.84);
  expect(behindSurround).toBe(true);
  const heights = Array.from({ length: 8 }, (_, i) => {
    const z = i < 4 ? -0.22 : 0.59;
    const rowZ = z + ((i % 4) - 1.5) * 0.23;
    const row = plants.filter(plant => Math.abs(plant.z - rowZ) < 0.05 && plant.x * side >= 2 && plant.x * side <= 4);
    return row.reduce((sum, plant) => sum + plant.y + plant.height, 0) / row.length;
  });
  expect(heights[0]).toBeGreaterThan(0.9);
  expect(heights[7]).toBeLessThan(0.36);
  for (let i = 1; i < heights.length; i++) {
    expect(heights[i - 1] - heights[i]).toBeGreaterThan(0);
    expect(heights[i - 1] - heights[i]).toBeLessThan(i <= 2 ? 0.3 : 0.2);
  }
});
