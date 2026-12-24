import { expect, it } from "vitest";
import * as THREE from "three";
import { createAxisProbe } from "../axisProbe";
import { barrel } from "../horseAnatomy";
import { boundPanel } from "../saddleFabric";

const surfaces = [barrel(), boundPanel(1), boundPanel(-1).scale(1, 1, -1)];
const meshes = surfaces.map(
  geometry => new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
);

type Origin = (along: number, side: number) => [x: number, y: number, z: number];
it.each<[string, THREE.Vector3, Origin]>([
  ["across the horse", new THREE.Vector3(0, 0, -1), (along, side) => [along, 1.2 + side, 1]],
  ["down onto its back", new THREE.Vector3(0, -1, 0), (along, side) => [along, 2, side / 2]],
])("%s, meets the same point as a Raycaster", (_, direction, from) => {
  const probe = createAxisProbe(surfaces, direction);
  const raycaster = new THREE.Raycaster();
  let hits = 0,
    misses = 0;
  // Past the ends of the horse, over the edges of the cloth and through vertices of the regular panels.
  for (let i = 0; i <= 26; i++) {
    for (let j = 0; j <= 17; j++) {
      const origin = from(-1.3 + 0.1 * i, 0.05 * j);
      raycaster.set(new THREE.Vector3(...origin), direction);
      const expected = raycaster.intersectObjects(meshes, false)[0]?.point;
      expect(probe(...origin), `ray ${i}, ${j}`).toEqual(expected);
      if (expected) hits++;
      else misses++;
    }
  }
  expect(hits).toBeGreaterThan(100);
  expect(misses).toBeGreaterThan(50);
});
