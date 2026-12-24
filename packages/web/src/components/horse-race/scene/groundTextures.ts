import * as THREE from "three";
import { loadRacePhoto } from "./racePhotos";

const inUse = new Map<string, THREE.Texture>();

/** Original material studies. The shaders combine differently rotated samples
 * with course-scale wear; mirroring removes seams between the tile edges.
 * The course and the paddock share the turf, and both retire with the scene. */
export function loadGroundDetail(surface: "turf" | "sand") {
  const shared = inUse.get(surface);
  if (shared) return shared;
  const texture = loadRacePhoto(surface);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.anisotropy = 8;
  inUse.set(surface, texture);
  texture.addEventListener("dispose", () => {
    if (inUse.get(surface) === texture) inUse.delete(surface);
  });
  return texture;
}
