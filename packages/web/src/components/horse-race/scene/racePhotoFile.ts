// Uploading an <img> makes the browser decode it once more on the main thread,
// even right after image.decode(): WebGL asks for the raw pixels, not for the
// ones prepared for the page. The 19 megapixels of the racecourse stalled its
// first frames that way. An ImageBitmap is decoded elsewhere and only copied.

// Take the pixels as they are in the file, like three does with an <img>.
export const RAW: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
export const FOR_WEBGL: ImageBitmapOptions = { ...RAW, imageOrientation: "flipY" };

let readsOptions: boolean | undefined;
/** Browsers that do not know these options ignore them, and would return the picture
 * upside down. Those that do know them read them during the call. */
export function decodesOffThread() {
  if (readsOptions !== undefined) return readsOptions;
  if (typeof createImageBitmap === "undefined") return (readsOptions = false);
  const unread = new Set(Object.keys(FOR_WEBGL));
  const options = new Proxy(FOR_WEBGL, {
    get(target, key: keyof ImageBitmapOptions) {
      unread.delete(key);
      return target[key];
    },
  });
  createImageBitmap(new ImageData(1, 1), options).then(
    bitmap => bitmap.close(),
    () => {}
  );
  return (readsOptions = unread.size === 0);
}

export const urlOf = (name: string) => `${import.meta.env.BASE_URL}textures/race/${name}.webp`;

export async function download(name: string) {
  // Images give way to the models and the code, as they do in an <img>.
  const response = await fetch(urlOf(name), { priority: "low" });
  if (!response.ok) throw new Error(`${name}.webp: ${response.status}`);
  return response.blob();
}
