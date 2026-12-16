import { expect, it } from "vitest";
import { DIRT_CHUTE, FINISH_S } from "../../../../utils/trackPath";
import { hoof } from "../horseHoof";
import { fitCoronet, gradeAt, HEEL, SOLE_DEPTH, supportHoof, TOE } from "../hoofSupport";

it("keeps the tip of the pastern inside the hoof as the fetlock takes weight", () => {
  const model = hoof();
  const p = model.getAttribute("position");
  // Front tip of the final pastern section, relative to the coronet pivot.
  const dx = 0.098 * fitCoronet(0.14 - 0.119, 0.098) - 0.041;
  const dy = 0.119 - 0.087;
  for (const angle of [0, 0.35, 0.67, 0.77]) {
    const x = 0.041 + dx * Math.cos(angle) + dy * Math.sin(angle);
    const depth = 0.087 + dy * Math.cos(angle) - dx * Math.sin(angle);
    let front = -Infinity;
    for (let i = 0; i < p.count; i++) {
      if (-p.getY(i) <= depth) front = Math.max(front, p.getX(i));
    }
    expect(x).toBeLessThan(front);
  }
  expect(fitCoronet(0.021, -0.014)).toBe(1);
  expect(fitCoronet(0.09, 0.086)).toBe(1);
  model.dispose();
});

it("bears on the open shoe, leaving the frog and sole clear of the ground", () => {
  const model = hoof();
  const p = model.getAttribute("position"),
    plate = model.getAttribute("plate");
  const bearing: number[] = [];
  let tissueDepth = 0,
    heelGap = Infinity;
  for (let i = 0; i < p.count; i++) {
    if (!plate.getX(i)) tissueDepth = Math.max(tissueDepth, -p.getY(i));
    else if (p.getX(i) < 0) heelGap = Math.min(heelGap, Math.abs(p.getZ(i)));
    if (Math.abs(p.getY(i) + SOLE_DEPTH) < 1e-6) bearing.push(p.getX(i));
  }
  expect(Math.min(...bearing)).toBeCloseTo(HEEL, 6);
  expect(Math.max(...bearing)).toBeCloseTo(TOE, 6);
  expect(tissueDepth).toBeLessThan(SOLE_DEPTH - 0.002);
  expect(heelGap).toBeGreaterThan(0.018);
  expect(model.getAttribute("normal").array.every(Number.isFinite)).toBe(true);
  model.dispose();
});

it("plants the actual hoof rim instead of rotating the toe into the ground at push-off", () => {
  const model = hoof();
  const vertices = model.getAttribute("position");
  const sample = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  const target = { ankleY: 0, pitch: 0 };
  const grades = [0, -0.02, 0.02, ...[0, 25, 78, 148].map(m => gradeAt(DIRT_CHUTE, FINISH_S - 1200 + m, 7, sample))];
  for (const grade of grades) {
    for (const x of [-1.5, -0.6, 0.6, 1.5]) {
      for (const pitch of [-0.17, -0.1, 0, 0.06]) {
        const pose = supportHoof(x, 0, pitch, grade, target);
        const sin = Math.sin(pose.pitch),
          cos = Math.cos(pose.pitch);
        let lowest = Infinity;
        for (let i = 0; i < vertices.count; i++) {
          const vx = vertices.getX(i),
            vy = vertices.getY(i);
          const px = x + vx * cos - vy * sin;
          const py = pose.ankleY + vx * sin + vy * cos;
          lowest = Math.min(lowest, py - grade * px);
        }
        expect(lowest).toBeCloseTo(0, 6);
      }
    }
  }
  model.dispose();
});

it("leaves the airborne arc independent of the slope", () => {
  const airborne = (grade: number) => supportHoof(-0.8, 0.55, -0.92, grade, { ankleY: 0, pitch: 0 });
  expect(airborne(-0.02)).toEqual(airborne(0.02));
});
