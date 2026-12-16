import * as THREE from "three";

// The same sheet supplies the neutral expressions at the gate and the front
// rows of the grandstand. Keep one mip chain even when scenes overlap.
let sheet: THREE.Texture | undefined;
let users = 0;
export function retainStaffPortraits() {
  if (!sheet) {
    sheet = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/stand-portraits.webp`);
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
