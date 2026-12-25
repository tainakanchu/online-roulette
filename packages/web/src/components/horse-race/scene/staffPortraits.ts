import * as THREE from "three";
import { loadRacePhoto } from "./racePhotos";

// The same sheet supplies the neutral expressions at the gate and the front
// rows of the grandstand. Keep one mip chain even when scenes overlap.
let sheet: THREE.Texture | undefined;
let users = 0;
export function retainStaffPortraits() {
  if (!sheet) {
    sheet = loadRacePhoto("stand-portraits");
    sheet.colorSpace = THREE.SRGBColorSpace;
    sheet.anisotropy = 4;
  }
  users++;
  return {
    map: sheet,
    dispose() {
      if (--users === 0) {
        sheet?.dispose();
        sheet = undefined;
      }
    },
  };
}
