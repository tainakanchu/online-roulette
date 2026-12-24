import * as THREE from "three";
import { loadRaceImage } from "./racePhotos";

// ミップマップで別の区画の色が混じらないよう、読込時に4分割してから個別に繰り返す。
function sheet(name: string, colors: [string, string, string, string]) {
  const maps = colors.map(color => {
    const canvas = document.createElement("canvas");
    // 初回描画後にサイズを変えると、確保済みの GPU テクスチャに転送できない。
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 4;
    return map;
  });
  let disposed = false;
  const print = (image: ImageBitmap | HTMLImageElement) => {
    const size = image.width / 2;
    maps.forEach((map, i) => {
      const canvas = map.image as HTMLCanvasElement;
      const context = canvas.getContext("2d")!;
      // 境界の圧縮色を避ける。瓦とガラスの境目は縦樋に沿って数画素右に寄っている。
      const inset = name === "facades" && i === 3 ? 6 : 2;
      context.drawImage(
        image,
        (i % 2) * size + inset,
        Math.floor(i / 2) * size + 2,
        size - inset - 2,
        size - 4,
        0,
        0,
        canvas.width,
        canvas.height
      );
      map.needsUpdate = true;
    });
  };
  loadRaceImage(`nakayama-${name}`)
    .then(image => {
      if (!disposed) print(image);
      if ("close" in image) image.close();
    })
    .catch(error => console.warn(`Failed to load the ${name} of Nakayama`, error));
  return {
    maps,
    dispose() {
      disposed = true;
      maps.forEach(map => map.dispose());
    },
  };
}

export function createNakayamaTextures() {
  const facades = sheet("facades", ["#d8ccc1", "#c7c5bf", "#5d626a", "#455962"]);
  const surfaces = sheet("surfaces", ["#606064", "#baafa1", "#c1c6cb", "#c4c2bc"]);
  const [house, balcony, tile, glass] = facades.maps;
  const [asphalt, paving, metal, concrete] = surfaces.maps;
  return {
    house,
    balcony,
    tile,
    glass,
    asphalt,
    paving,
    metal,
    concrete,
    dispose() {
      facades.dispose();
      surfaces.dispose();
    },
  };
}

export type NakayamaTextures = ReturnType<typeof createNakayamaTextures>;
