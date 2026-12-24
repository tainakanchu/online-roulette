import * as THREE from "three";
import { decodesOffThread, download, FOR_WEBGL, RAW, urlOf } from "./racePhotoFile";
import { takeRacePhoto } from "./racePhotoStore";

/** What was asked for and has neither arrived nor failed yet. */
const underWay = new Set<Promise<void>>();
function watch(arrival: Promise<unknown>) {
  const settled = arrival.then(
    () => {},
    () => {}
  );
  underWay.add(settled);
  void settled.then(() => underWay.delete(settled));
}

/** Settles when every photograph asked for so far can be shown. The first picture waits for it, so that none of them pops in. */
export const racePhotosReady = () => Promise.all(underWay);

/** Files behind the textures in use. The grooms need two textures of one photograph. */
const files = new Map<string, { blob: Promise<Blob>; users: number }>();

/** A photograph from public/textures/race. As with TextureLoader, the texture can be
 * used at once and fills in later. Set colour space, wrapping and anisotropy on it. */
export function loadRacePhoto(name: string) {
  if (!decodesOffThread()) {
    const loader = new THREE.TextureLoader();
    let texture!: THREE.Texture;
    watch(new Promise(resolve => (texture = loader.load(urlOf(name), resolve, undefined, resolve))));
    return texture;
  }
  const texture = new THREE.Texture();
  // The worker decodes each photograph once, for the first texture that asks for it.
  const early = takeRacePhoto(name);
  const file = files.get(name) ?? { blob: early?.then(({ blob }) => blob) ?? download(name), users: 0 };
  files.set(name, file);
  file.users++;
  let disposed = false;
  texture.addEventListener("dispose", () => {
    if (disposed) return;
    disposed = true;
    if (--file.users === 0) files.delete(name);
  });
  const show = (image: ImageBitmap | HTMLImageElement, flipY: boolean) => {
    texture.image = image;
    texture.flipY = flipY;
    texture.needsUpdate = true;
  };
  const shown = file.blob
    .then(async blob => {
      const bitmap = (await early)?.bitmap ?? (await createImageBitmap(blob, FOR_WEBGL));
      if (disposed) return bitmap.close();
      show(bitmap, false);
      const original = new Image();
      original.onload = () => URL.revokeObjectURL(original.src);
      original.src = URL.createObjectURL(blob);
      texture.onUpdate = () => {
        // The GPU has its copy now. Keep the file instead of the decoded pixels.
        // three reads it only if the browser takes the WebGL context away.
        texture.onUpdate = null;
        texture.source.data = original;
        texture.flipY = true;
        bitmap.close();
      };
    })
    .catch(async () => {
      if (!disposed) show(await new THREE.ImageLoader().loadAsync(urlOf(name)), true);
    });
  watch(shown);
  return texture;
}

/** The same photographs for a canvas, the right way up. */
export function loadRaceImage(name: string) {
  const image = decodeForCanvas(name);
  watch(image);
  return image;
}

async function decodeForCanvas(name: string): Promise<ImageBitmap | HTMLImageElement> {
  if (decodesOffThread()) {
    try {
      return (await takeRacePhoto(name))?.bitmap ?? (await createImageBitmap(await download(name), RAW));
    } catch {
      // Leave it to the <img>, as above.
    }
  }
  return new THREE.ImageLoader().loadAsync(urlOf(name));
}
