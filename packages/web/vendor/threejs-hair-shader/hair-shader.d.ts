// https://github.com/creategamecharacters/threejs-hair-shader/tree/f0d6cf0d4d309c55b9c5d11370e0a04d04ad05d3
import type { Color, MeshPhysicalMaterial, Texture } from "three";

export type HairBackend = typeof import("three") | typeof import("three/webgpu");

export function createHairMaterials(three: HairBackend, source: null, options: {
  mode: "blend";
  atlas: Texture;
  color: Color;
  density: number;
  rootDarkening: number;
  seedVariation: number;
  roughness: number;
}): { outer: MeshPhysicalMaterial; inner: MeshPhysicalMaterial };
