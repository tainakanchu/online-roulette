import { ShaderChunk } from "three";

// A strap, lip or shoe can be narrower than a pixel. Under MSAA the
// pixel centre may lie outside the triangle, extrapolating vertex colour
// below zero or far above white. Interpolate on a covered sample instead.
// Keep Three's branches for RGB, RGBA and instanced colour intact.
const vertex = ShaderChunk.color_pars_vertex.replace(/varying /g, "centroid varying ");
const fragment = ShaderChunk.color_pars_fragment.replace(/varying /g, "centroid varying ");

export function centroidColors(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = shader.vertexShader.replace("#include <color_pars_vertex>", vertex);
  shader.fragmentShader = shader.fragmentShader.replace("#include <color_pars_fragment>", fragment);
}
