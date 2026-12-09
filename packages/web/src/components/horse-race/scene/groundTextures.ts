import * as THREE from "three";

/** Original material studies. The shaders combine differently rotated samples
 * with course-scale wear; mirroring removes seams between the tile edges. */
export function loadGroundDetail(surface: "turf" | "sand") {
  const texture = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/${surface}.webp`);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}
