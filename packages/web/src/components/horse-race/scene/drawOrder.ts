import * as THREE from "three";
import type { RenderItem } from "three/src/renderers/webgl/WebGLRenderLists.js";

// Three draws opaque objects in the order in which their materials were made.
// The sky, the verge and both courses come first. They are the most expensive
// shaders of the scene, and most of what they paint is covered again by rails,
// horses, hedges and stands. Draw them when everything else has left its depth.

/** The terrain, the shoulders, both courses and the furlong poles. */
const GROUND = 0.3;
/** What is still open then. The blades of grass (1) follow, as they do not write depth. */
export const SKY_ORDER = 0.5;

/** At equal depth the object standing on the ground was drawn later and stayed. Let it win from the front as well. */
export function drawAsGround(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>) {
  mesh.renderOrder = GROUND;
  mesh.material.depthFunc = THREE.LessDepth;
}

/**
 * Three's own order, turned round within the ground. The courses lie in one
 * plane where they branch off, and a whole lane ends up at the same depth. The
 * strip drawn last used to show there. With LessDepth it is the first.
 */
export function compareOpaque(a: RenderItem, b: RenderItem) {
  const layer = a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder;
  if (layer) return layer;
  const order = a.material.id - b.material.id || a.materialVariant - b.materialVariant || a.z - b.z || a.id - b.id;
  return a.renderOrder === GROUND ? -order : order;
}
