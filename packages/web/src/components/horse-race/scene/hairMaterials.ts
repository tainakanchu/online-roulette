import type { Color, Texture } from "three";
import { createHairMaterials, type HairBackend } from "../../../../vendor/threejs-hair-shader/hair-shader.js";

export function raceHairMaterials(backend: HairBackend, atlas: Texture, color: Color) {
  const { inner, outer } = createHairMaterials(backend, null, {
    mode: "blend", color, atlas, rootDarkening: 0.38, density: 1.15, seedVariation: 0.26, roughness: 0.85,
  });
  // Small cards lose a stable specular tangent as their coverage is mipmapped.
  inner.specularIntensity = outer.specularIntensity = 0.16;
  outer.forceSinglePass = true;
  return [inner, outer];
}
