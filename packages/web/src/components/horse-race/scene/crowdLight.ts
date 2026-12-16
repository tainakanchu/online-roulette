import * as THREE from "three";
import { createSceneryShade } from "./sceneryShade";
import { standingCount } from "./standWardrobe";

/** Share one draw between the open apron and the narrower seating treads. */
export function addCrowdShadows(people: THREE.InstancedMesh, apronStart: number) {
  const shadows = createSceneryShade(people.count, 0.49);
  const variant = people.geometry.getAttribute("aVariant");
  const apron = new THREE.Vector3(1.38, 1, 1.26);
  const step = new THREE.Vector3(0.82, 1, 0.56);
  const matrix = new THREE.Matrix4();
  let count = 0;
  for (let i = 0; i < people.count; i++) {
    // The lap-only portraits have no feet and cannot stand up.
    if (variant.getX(i) >= standingCount) continue;
    people.getMatrixAt(i, matrix);
    // A seated pose lowers the hips, never the floor under the shoes.
    matrix.elements[13] += variant.getW(i) - matrix.elements[5] + 0.006;
    matrix.scale(i < apronStart ? step : apron);
    shadows.setMatrixAt(count++, matrix);
  }
  shadows.count = count;
  people.add(shadows);
  people.addEventListener("dispose", () => shadows.dispose());
}

type Viewer = { x: number; z: number; floor: number; height: number };

/**
 * Staggered rows overlap in elevation. Bake the portion of sky blocked by
 * neighbouring coats and the height of their soft shadow once, in metres.
 * Real heads and the distant portraits share the same occluders, even at
 * the transition from the standing apron to the raked seats.
 */
export function bakeCrowdLight(sun: THREE.Vector3, portraits: THREE.InstancedMesh, models: THREE.InstancedMesh[]) {
  const span = 2.5;
  const grid = new Map<number, Viewer[]>();
  const key = (x: number, z: number) => Math.floor(x / span) + Math.floor(z / span) * 2048;
  const matrix = new THREE.Matrix4();
  const batches = [portraits, ...models].map(mesh => {
    const viewers = Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix);
      const m = matrix.elements;
      const x = m[12],
        z = m[14];
      // The origin of the portrait is one unit above its feet. The
      // articulated geometry has its origin at the soles.
      const floor = m[13] - (mesh === portraits ? m[5] : 0);
      const height = m[5] * (mesh === portraits ? 1.56 : 1.68);
      const viewer = { x, z, floor, height };
      const cell = key(x, z);
      const row = grid.get(cell);
      if (row) row.push(viewer);
      else grid.set(cell, [viewer]);
      return viewer;
    });
    return { viewers, geometry: mesh.geometry };
  });

  const horizontal = Math.max(1e-5, Math.hypot(sun.x, sun.z));
  const sx = sun.x / horizontal,
    sz = sun.z / horizontal;
  for (const { viewers, geometry } of batches) {
    const light = new THREE.InstancedBufferAttribute(new Float32Array(viewers.length * 4), 4);
    for (const [i, fan] of viewers.entries()) {
      const home = key(fan.x, fan.z);
      let shade = 0,
        left = 0,
        back = 0,
        shadow = -0.5;
      for (let u = -1; u <= 1; u++) {
        for (let v = -1; v <= 1; v++) {
          const neighbours = grid.get(home + u + 2048 * v);
          if (!neighbours) continue;
          for (const other of neighbours) {
            const dx = other.x - fan.x,
              dz = other.z - fan.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < 0.01 || d2 > span * span) continue;
            const d = Math.sqrt(d2);
            const crown = other.floor + other.height - fan.floor;
            // Project the visible upper body as seen from the shoulders.
            const rise = Math.max(0, Math.min(1.2, crown - fan.height * 0.62));
            const amount = (0.108 * rise * (1 - d / span)) / (0.17 + d2);
            shade += amount;
            left += (amount * dx) / d;
            back += (amount * dz) / d;
            const reach = dx * sx + dz * sz;
            const across = Math.abs(dx * sz - dz * sx);
            if (reach > 0 && across < 0.48) {
              const edge = THREE.MathUtils.smoothstep(across, 0.1, 0.48);
              shadow = Math.max(shadow, crown - (reach * sun.y) / horizontal - 1.25 * edge);
            }
          }
        }
      }
      light.setXYZW(i, left, back, Math.min(0.43, shade), shadow / fan.height);
    }
    geometry.setAttribute("crowdLight", light);
  }
}

export const CROWD_LIGHT_VERTEX = /* glsl */ `
  attribute vec4 crowdLight;
  float openSky(vec2 normalXZ, float height) {
    float blocked = clamp(crowdLight.z + 0.94 * dot(normalXZ, crowdLight.xy), 0.0, 0.63);
    return 1.0 - blocked * (1.0 - 0.88 * smoothstep(0.58, 1.06, height));
  }
  float openSun(float height) {
    return smoothstep(crowdLight.w - 0.19, crowdLight.w + 0.19, height);
  }
`;
