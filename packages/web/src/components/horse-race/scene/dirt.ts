import * as THREE from "three";
import { getNoise3D, NOISE3D_GLSL } from "./noise3d";
import { SURFACE_GLSL, type CourseUniforms } from "./surfaceCommon";

const SAND = /* glsl */ `
  vec2 xz = vWorld.xz;
  vec3 fine = texture2D(map, xz / 1.32).rgb;
  vec3 coarse = texture2D(map, mat2(0.68, -0.73, 0.73, 0.68) * xz / 2.7 + 0.39).rgb;
  float broad = noise3(vec3(xz * 0.033, 0.27)).r;
  float soil = noise3(vec3(xz * 0.13, 0.72)).g;
  vec3 sand = mix(fine, coarse, 0.25 + 0.11 * soil);

  // The harrow and hoof marks turn with the running rail. The cell contains
  // a horseshoe rim and a shallow compacted middle, with irregular spacing.
  vec2 track = vRaceCoord.xy;
  float wobble = noise3(vec3(track.x * 0.042, track.y * 0.19, 0.52)).r;
  float phase = track.y * 24.0 + 3.5 * wobble + 0.2 * sin(track.x * 0.45);
  float harrow = sin(phase) * (1.0 - smoothstep(0.12, 0.3, fwidth(track.y)));
  vec2 stampUV = track / vec2(0.91, 0.54);
  vec2 cell = floor(stampUV);
  vec2 q = fract(stampUV) - 0.5 - (vec2(hash21(cell + 1.3), hash21(cell + 43.0)) - 0.5) * 0.60;
  q *= vec2(8.4, 7.0);
  float radius = length(q);
  float coverage = (1.0 - smoothstep(0.3, 1.0, length(fwidth(stampUV)))) * step(0.74, hash21(cell + 6.2))
    * (1.0 - smoothstep(halfWidth - 0.7, halfWidth, abs(track.y)));
  float rim = (1.0 - smoothstep(0.11, 0.38, abs(radius - 0.66))) * smoothstep(-0.77, -0.23, q.x) * coverage;
  float center = (1.0 - smoothstep(0.18, 0.77, radius)) * coverage;
  // Saturation changes gradually, with shallow ribbons of free water in the
  // low, compacted lanes. Keep grain visible beneath a thin film of water.
  float rut = noise3(vec3(track.x * 0.008, track.y * 0.19, 0.61)).r;
  float low = 0.62 * broad + 0.30 * rut + 0.08 * soil;
  float damp = (1.0 - smoothstep(0.21, 0.60, low)) * uWetness;
  float puddle = (1.0 - smoothstep(0.26, 0.38, low)) * smoothstep(0.47, 0.94, uWetness);
  diffuseColor.rgb = sand * (0.84 + 0.22 * broad + 0.13 * soil + harrow * 0.052 - rim * 0.29 - center * 0.11)
    * mix(vec3(1.0), vec3(0.50, 0.45, 0.38), uWetness) * (1.0 - 0.18 * damp - 0.12 * puddle);
`;

export function createDirtMaterial(uniforms: CourseUniforms, options: { detail: THREE.Texture; trackHalfWidth: number }) {
  const material = new THREE.MeshStandardMaterial({ map: options.detail, roughness: 0.95 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, {
      halfWidth: { value: options.trackHalfWidth },
      uNoise3D: { value: getNoise3D() },
    });
    shader.vertexShader = "attribute vec4 raceCoord;\nvarying vec4 vRaceCoord;\nvarying vec3 vWorld;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        vRaceCoord = raceCoord;
        vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = "uniform float halfWidth;\nvarying vec4 vRaceCoord;\nvarying vec3 vWorld;\n" +
      NOISE3D_GLSL + SURFACE_GLSL + shader.fragmentShader
        .replace("#include <map_fragment>", SAND)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
          roughnessFactor = mix(mix(0.94, 0.66, uWetness) - 0.12 * damp, 0.24, puddle);`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
          float height = dot(sand, vec3(0.3, 0.55, 0.15)) * 0.017 + harrow * 0.0027 - rim * 0.014 - center * 0.006;
          vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
          vec3 sandNormal = mix(bumpNormal(vWorld, n, height), n, puddle);
          normal = normalize(mat3(viewMatrix) * sandNormal);`)
        .replace("#include <opaque_fragment>", `outgoingLight = wetReflection(outgoingLight, vWorld, sandNormal, puddle * 0.44 + damp * 0.12 + uWetness * 0.03);
          #include <opaque_fragment>`);
  };
  return material;
}
