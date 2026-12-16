import * as THREE from "three";
import { retainStaffPortraits } from "./staffPortraits";
import { GateAttendants } from "./gateAttendants";

/** Four original views of racecourse staff. Scale is in metres, independent of
 * the legacy flag-pole asset. The same alpha mask cuts the sun shadow. */
export function createGateCrew() {
  const portraits = retainStaffPortraits();
  const atlas = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/gate-crew.webp`);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const geometry = new THREE.PlaneGeometry(0.88, 1.77).translate(0, 0.885, 0);
  const material = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.38, side: THREE.DoubleSide });
  const depth = new THREE.MeshDepthMaterial({
    map: atlas,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    depthPacking: THREE.RGBADepthPacking,
  });
  const pose: THREE.Material["onBeforeCompile"] = shader => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <uv_vertex>",
        `
      #include <uv_vertex>
      mat4 world = modelMatrix * instanceMatrix;
      vec3 base = world[3].xyz;
      vec2 sight = normalize(cameraPosition.xz - base.xz + vec2(0.0001, 0.0));
      vec2 right = vec2(sight.y, -sight.x);
      vec2 forward = normalize(world[0].xz);
      float variation = fract(float(gl_InstanceID) * 0.61803 + 0.13);
      float facing = dot(forward, sight);
      float tile = facing < -0.48 ? 2.0 : (variation < 0.36 ? 0.0 : variation < 0.69 ? 1.0 : 3.0);
      bool turn = (dot(forward, right) > 0.0) != (tile == 0.0 || tile == 3.0);
      vMapUv = 0.5 * (vec2(mod(tile, 2.0), 1.0 - floor(tile * 0.5)) + vec2(turn ? 1.0 - uv.x : uv.x, uv.y));
    `
      )
      .replace(
        "#include <project_vertex>",
        `
      vec3 p = base;
      p.xz += right * position.x * (0.96 + 0.08 * variation);
      p.y += (position.y - 0.028) * (0.97 + 0.065 * variation);
      vec4 mvPosition = viewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mvPosition;
    `
      );
  };
  material.onBeforeCompile = depth.onBeforeCompile = pose;
  return {
    attendants(matrices: THREE.Matrix4[]) {
      return new GateAttendants(atlas, matrices, portraits.map);
    },
    batch(matrices: THREE.Matrix4[]) {
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      mesh.name = "Nakayama gate crew";
      matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true;
      mesh.computeBoundingSphere();
      return mesh;
    },
    dispose() {
      [portraits, atlas, geometry, material, depth].forEach(resource => resource.dispose());
    },
  };
}
