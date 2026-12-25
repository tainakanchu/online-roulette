import { describe, expect, it } from "vitest";
import { RotorFrame } from "../../../physics/ball";
import { BOWL_RADIUS, DISH } from "../geometry";
import { createBowlGeometry } from "../scene/dishMesh";
import { createDishColliders } from "../simulate";

describe("bowl mesh", () => {
  it.each([4, 8])("follows the surface the ball rolls on with %s holes", holes => {
    const { dish } = createDishColliders(holes, new RotorFrame({ angle: 0, omega: 0 }), "steel");
    const geometry = createBowlGeometry(holes, (r, theta) => dish.heightAt(r, theta));
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    if (!index) return;
    let funnel = 0;
    for (let i = 0; i < index.count; i += 3) {
      const corners = [0, 1, 2].map(k => index.getX(i + k));
      const [x, y, z] = [
        corners.reduce((sum, c) => sum + position.getX(c), 0) / 3,
        corners.reduce((sum, c) => sum + position.getY(c), 0) / 3,
        corners.reduce((sum, c) => sum + position.getZ(c), 0) / 3,
      ];
      const r = Math.hypot(x, z);
      if (r > BOWL_RADIUS || r < 0.03) continue;
      const distance = dish.distanceToHole(x, z);
      if (distance < DISH.funnelRadius) funnel++;
      // 三角形の真ん中でも、球の半径（5.5mm）に比べて見えないほどのずれしかない
      expect(Math.abs(y - dish.heightAt(r, Math.atan2(z, x)))).toBeLessThan(distance < DISH.funnelRadius ? 3e-5 : 8e-5);
    }
    expect(funnel).toBeGreaterThan(holes * 500);

    // 法線はすり鉢の中で穴の側へ傾く
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      const offset = Math.hypot(x - DISH.ringRadius, z);
      if (offset < DISH.holeRadius + 1e-4 || offset > DISH.funnelRadius * 0.6) continue;
      const inward = -(normal.getX(i) * (x - DISH.ringRadius) + normal.getZ(i) * z) / offset;
      expect(inward).toBeGreaterThan(0.1);
      expect(normal.getY(i)).toBeGreaterThan(0.8);
    }
  });
});
