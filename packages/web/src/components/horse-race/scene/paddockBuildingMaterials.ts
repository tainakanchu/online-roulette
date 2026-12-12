import * as THREE from "three";
import { addDetail } from "./newsMaterials";
import { getNoise3D } from "./noise3d";

/** 控室と観覧席を同じ仕上げでつなぐ。寸法はパドックのメートル座標。 */
export function createPaddockBuildingMaterials() {
  const grain = getNoise3D();
  const tile = addDetail(new THREE.MeshStandardMaterial({ color: "#bc9f7d", roughness: 0.69 }), {
    texture: grain, period: 1, space: "object",
    color: `
      vec3 p = vDetailPos;
      vec3 face = normalize(cross(dFdx(p), dFdy(p)));
      vec2 tangent = normalize(vec2(face.z, -face.x) + vec2(0.00001, 0.0));
      vec2 surface = abs(face.y) > 0.8 ? p.xz : vec2(dot(p.xz, tangent), p.y);
      vec2 grid = surface / vec2(0.295, 0.082);
      vec2 footprint = max(fwidth(grid), vec2(0.0001));
      grid.x += 0.5 * mod(floor(grid.y), 2.0);
      vec2 cell = floor(grid);
      vec2 edge = 0.5 - abs(fract(grid) - 0.5);
      vec2 coverage = clamp((edge - vec2(0.011, 0.038)) / footprint + 0.5, 0.0, 1.0);
      float resolved = 1.0 - smoothstep(0.30, 0.9, max(footprint.x, footprint.y));
      float glaze = mix(0.90, coverage.x * coverage.y, resolved);
      float kiln = textureLod(uDetail, vec3(cell * vec2(0.139, 0.127), 0.37), 0.0).r;
      vec3 fired = diffuseColor.rgb * (0.78 + 0.27 * detail.r + 0.12 * detail.g);
      fired *= mix(vec3(1.0), mix(vec3(0.84, 0.76, 0.69), vec3(1.16, 1.19, 1.22), kiln), resolved);
      diffuseColor.rgb = mix(vec3(0.18, 0.154, 0.13), fired, glaze);
      detail.a = glaze + 0.06 * detail.g;`,
    roughness: "roughnessFactor = mix(0.94, 0.59 + 0.13 * detail.r, glaze);", bump: 0.0024,
  });
  const aluminium = addDetail(new THREE.MeshStandardMaterial({ color: "#a1a7a1", roughness: 0.4, metalness: 0.65 }), {
    texture: grain, period: 0.8, space: "object",
    color: "diffuseColor.rgb *= 0.9 + 0.2 * detail.r;",
    roughness: "roughnessFactor += (detail.g - 0.5) * 0.12;",
  });
  const soffit = addDetail(new THREE.MeshStandardMaterial({ color: "#c1b49e", roughness: 0.72, metalness: 0.18 }), {
    texture: grain, period: 1, space: "object",
    color: `
      float slat = length(vec2(max(abs(vDetailPos.x) - 27.0, 0.0), vDetailPos.z)) / 0.16;
      float width = max(fwidth(slat), 0.0001);
      float valley = 0.5 - abs(fract(slat) - 0.5);
      float rib = mix(0.85, smoothstep(0.025, 0.11 + width * 0.5, valley), 1.0 - smoothstep(0.18, 0.8, width));
      diffuseColor.rgb *= (0.46 + 0.54 * rib) * (0.9 + 0.19 * detail.r);
      detail.a = rib;`, bump: 0.003,
  });
  const glass = addDetail(new THREE.MeshPhysicalMaterial({
    color: "#829d9a", metalness: 0.36, roughness: 0.13, clearcoat: 1, clearcoatRoughness: 0.075,
    transparent: true, opacity: 0.46, depthWrite: false,
  }), {
    texture: grain, period: 3.1, space: "world",
    color: "diffuseColor.rgb *= 0.97 + 0.06 * detail.r;",
    roughness: "roughnessFactor += (detail.r - 0.5) * 0.08;",
  });
  const light = new THREE.MeshStandardMaterial({ color: "#e7e3d0", emissive: "#fff5db", emissiveIntensity: 0.75, roughness: 0.55 });
  return { tile, aluminium, soffit, glass, light };
}

export type PaddockBuildingMaterials = ReturnType<typeof createPaddockBuildingMaterials>;
