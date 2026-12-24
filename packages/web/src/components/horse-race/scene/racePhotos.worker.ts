import { download } from "./racePhotoFile";
import type { PhotoDelivery, PhotoOrder } from "./racePhotoStore";

self.onmessage = async ({ data: { name, options } }: MessageEvent<PhotoOrder>) => {
  try {
    const blob = await download(name);
    const bitmap = await createImageBitmap(blob, options);
    self.postMessage({ name, photo: { blob, bitmap } } satisfies PhotoDelivery, { transfer: [bitmap] });
  } catch {
    // Without the photograph, the page leaves it to an <img>.
    self.postMessage({ name } satisfies PhotoDelivery);
  }
};
