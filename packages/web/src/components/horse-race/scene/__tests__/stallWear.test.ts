import { expect, it } from "vitest";
import * as THREE from "three";
import { DIRT_CHUTE, FINISH_S, NAKAYAMA_OUTER } from "../../../../utils/trackPath";
import { createCourseUniforms } from "../surfaceCommon";
import { placeStallWear } from "../stallWear";

it.each([DIRT_CHUTE, NAKAYAMA_OUTER])("anchors hoof wear to the offset stalls on the 1200m start tangent", path => {
  const u = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const gate = new THREE.Group();
  const p = path.pointAt(FINISH_S - 1200);
  gate.position.set(p.x, p.y, p.z);
  gate.rotation.y = Math.atan2(-p.dirZ, p.dirX);
  for (const [count, spacing] of [
    [8, 1.7],
    [17, 1.14],
  ]) {
    const lanes = Array.from({ length: count }, (_, i) => ((count - 1) / 2 - i) * spacing + 0.5);
    placeStallWear(u, gate, lanes, spacing);
    const { x, y: z, z: dx, w: dz } = u.uStallFrame.value;
    const { x: half, y: cells } = u.uStallGrid.value;
    for (const [i, side] of lanes.entries()) {
      const foot = gate.localToWorld(new THREE.Vector3(0.75, 0, side));
      expect((foot.x - x) * dx + (foot.z - z) * dz).toBeCloseTo(0.75);
      expect(((foot.z - z) * dx - (foot.x - x) * dz + half) * cells).toBeCloseTo(count - i - 0.5);
    }
  }
  placeStallWear(u, gate, [], 0);
  expect(u.uStallGrid.value.toArray()).toEqual([0, 0]);
});
