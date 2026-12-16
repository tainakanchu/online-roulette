import { expect, it } from "vitest";
import { boundaryHouses } from "../courseBoundary";
import { courseHousingGeometry } from "../courseHousing";
import { nearestCoursePoint } from "../../../../utils/trackPath";

it("keeps the actual roof edges, railings and aerials inside their reserved plots", () => {
  const geometry = courseHousingGeometry();
  const vertices = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  let next = 0;
  // The street is one mesh in plot order. Neighbouring plots are
  // disjoint, so each house must use one continuous run of vertices.
  for (const { x, z, radius } of boundaryHouses()) {
    const start = next;
    let minNormal = Infinity;
    while (next < vertices.count && Math.hypot(vertices.getX(next) - x, vertices.getZ(next) - z) <= radius) {
      minNormal = Math.min(minNormal, Math.hypot(normals.getX(next), normals.getY(next), normals.getZ(next)));
      next++;
    }
    expect(next).toBeGreaterThan(start);
    expect(minNormal).toBeCloseTo(1, 5);
  }
  // The lane and the garden walls follow the houses in the same mesh.
  // They must remain on the raised street behind the course, outside
  // the intervening copse, with upward-facing paving.
  expect(next).toBeLessThan(vertices.count);
  let pavementVertices = 0,
    laneVertices = 0,
    clearance = Infinity,
    sheets = 0;
  // The first pole rises from ground level just after the paving.
  for (; next < vertices.count && vertices.getY(next) > 0; next++) {
    const x = vertices.getX(next),
      z = vertices.getZ(next);
    const along = 0.8 * x + 0.6 * z,
      setback = 0.8 * z - 0.6 * x;
    if (setback < 365 - 0.001) {
      clearance = Math.min(clearance, nearestCoursePoint(x, z).clearance);
      if (normals.getY(next) > 0.9) {
        if (vertices.getY(next) > 2) sheets++;
        else laneVertices++;
      }
    } else {
      expect(along < 91 || along > 115).toBe(true);
      if (normals.getY(next) > 0.9) pavementVertices++;
    }
    expect(vertices.getY(next)).toBeGreaterThan(0);
  }
  expect(pavementVertices).toBeGreaterThan(0);
  expect(laneVertices).toBeGreaterThan(0);
  expect(clearance).toBeGreaterThan(30);
  expect(sheets).toBeGreaterThan(0);
  expect(next).toBeLessThan(vertices.count);
  let minNormal = Infinity;
  for (; next < vertices.count; next++) {
    minNormal = Math.min(minNormal, Math.hypot(normals.getX(next), normals.getY(next), normals.getZ(next)));
  }
  expect(minNormal).toBeCloseTo(1, 5);
  geometry.dispose();
});
