import { expect, it } from "vitest";
import * as THREE from "three";
import { DIRT_HALF_WIDTH, racePathFor, TURF_HALF_WIDTH } from "../../../../utils/trackPath";
import { reflectionTrackPlane } from "../courseReflection";

it.each(["turf", "dirt"] as const)("reflects both rails as the runner changes lanes on %s", surface => {
  const course = racePathFor(surface, 1200);
  const width = surface === "dirt" ? DIRT_HALF_WIDTH : TURF_HALF_WIDTH;
  const plane = new THREE.Vector4();
  for (const station of [-655, -318, 290]) {
    for (const lateral of [-width + 1, 0, width - 1]) {
      const p = course.pointAt(station, lateral);
      reflectionTrackPlane(plane, p, lateral, width);
      for (const side of [-1, 1]) {
        const rail = course.pointAt(station, side * width);
        expect(plane.x * rail.x + plane.y * rail.z + plane.z).toBeCloseTo(side, 5);
        expect(plane.w - rail.y).toBeCloseTo(1.04, 5);
      }
    }
  }
});
