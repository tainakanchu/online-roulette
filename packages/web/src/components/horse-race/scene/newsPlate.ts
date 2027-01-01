import * as THREE from "three";
import { decodesOffThread, FOR_WEBGL } from "./racePhotoFile";

type Encoded = { image: HTMLImageElement; blob: Blob };
export type Plate = HTMLImageElement | Encoded;

const plateURL = (name: string) => {
  // NetworkFirst がタイムアウトした場合も、動画への切り替え前の顔を再利用しない。
  const revision = name === "sub-skin" ? "?v=video" : "";
  return `${import.meta.env.BASE_URL}models/news/${name}.webp${revision}`;
};

export const loadPlate = (name: string) => new THREE.ImageLoader().loadAsync(plateURL(name));

export async function loadTexturePlate(name: string): Promise<Plate> {
  const url = plateURL(name);
  const supported = decodesOffThread() && typeof URL.createObjectURL === "function";
  if (!supported) return loadPlate(name);
  const response = await fetch(url, { priority: "low" });
  const failed = !response.ok;
  if (failed) throw new Error(`${name}.webp: ${response.status}`);
  const blob = await response.blob();
  const objectURL = URL.createObjectURL(blob);
  try {
    const image = await new THREE.ImageLoader().loadAsync(objectURL);
    return { image, blob };
  } catch {
    // blob: を画像のソースとして許可しないページでも直接の URL は使える。
    return loadPlate(name);
  } finally {
    URL.revokeObjectURL(objectURL);
  }
}

// WebGL は <img> の decode() 済みの画素を使わない。入線までは圧縮データのまま持ち、
// 組立と並行して別スレッドで展開する。遅れたら元の画像で描き、放送を待たせない。
function prepareBitmap(texture: THREE.Texture, { image, blob }: Encoded) {
  let bitmap: ImageBitmap | undefined;
  let sent = false;
  const release = () => {
    sent = true;
    texture.onUpdate = null;
    texture.removeEventListener("dispose", release);
    texture.source.data = image;
    texture.flipY = true;
    bitmap?.close();
  };
  texture.onUpdate = release;
  texture.addEventListener("dispose", release);
  void createImageBitmap(blob, FOR_WEBGL).then(result => {
    if (sent) return result.close();
    bitmap = result;
    texture.source.data = result;
    texture.flipY = false;
  }, release);
}

export const plateTexture = (file: Plate) => {
  const encoded = "blob" in file;
  const texture = new THREE.Texture(encoded ? file.image : file);
  if (encoded) prepareBitmap(texture, file);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
};
