import { decodesOffThread, FOR_WEBGL, RAW } from "./racePhotoFile";
import { watchWorker } from "./workerWatch";

// Fetching, reading and decoding a photograph on the page takes three turns of
// the main thread. Each of them waits for a gap between the long tasks that
// build the scene. The first picture could wait for those of the paddock, but a
// start pressed at once showed the gate for seconds before the rest had come. A
// worker does all of it by itself and needs a single turn of the page to hand
// over the result, no more than an <img>.
// The first screen of the mode loads this file. Leave three.js to the scene.

export interface PhotoOrder {
  name: string;
  options: ImageBitmapOptions;
}
export interface RacePhoto {
  blob: Blob;
  bitmap: ImageBitmap;
}
export interface PhotoDelivery {
  name: string;
  /** Missing if the worker could not read it. */
  photo?: RacePhoto;
}

const ORDERS: PhotoOrder[] = [
  ...[
    "turf",
    "sand",
    "trees",
    "spectators",
    "stand-supporters",
    "stand-portraits",
    "stand-supporter-faces",
    "thoroughbred-coat",
    "thoroughbred-neck",
    "thoroughbred-head",
    "paddock-grooms",
    "paddock-flora",
    "gate-crew",
  ].map(name => ({ name, options: FOR_WEBGL })),
  // These are cut up on a canvas.
  ...["nakayama-facades", "nakayama-surfaces"].map(name => ({ name, options: RAW })),
];

/** Give the worker up after this many silent seconds. On a slow line, the photographs come after everything else. */
const PATIENCE = 30;

/** On their way, or waiting to be used */
const photos = new Map<string, Promise<RacePhoto>>();
let stopReading = () => {};

/** Have a worker read all photographs of the scene. Ask before the scene is
 * built, because a worker cannot boot while the main thread is busy. The
 * downloads begin after the code of the scene: nothing can be shown without it,
 * and the photographs are six times as big. */
export function orderRacePhotos(sceneCode: Promise<unknown>) {
  if (!decodesOffThread()) return;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./racePhotos.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return;
  }
  const waiting = new Map<string, (photo?: RacePhoto) => void>();
  for (const { name } of ORDERS) {
    const arrival = new Promise<RacePhoto>((resolve, reject) => {
      waiting.set(name, photo => (photo ? resolve(photo) : reject(new Error(`${name}.webp did not arrive`))));
    });
    // The scene may ask for it much later, or never. Whoever takes it handles the failure.
    arrival.catch(() => {});
    photos.set(name, arrival);
  }
  const stop = () => {
    watch.stop();
    worker.terminate();
    waiting.forEach(settle => settle());
    waiting.clear();
  };
  const watch = watchWorker(PATIENCE, stop);
  worker.onmessage = ({ data: { name, photo } }: MessageEvent<PhotoDelivery>) => {
    watch.heard();
    waiting.get(name)?.(photo);
    waiting.delete(name);
    if (waiting.size === 0) stop();
  };
  worker.onerror = worker.onmessageerror = stop;
  sceneCode.then(() => {
    watch.heard();
    for (const order of ORDERS) worker.postMessage(order);
  }, stop);
  stopReading = stop;
}

/** The photograph from the worker, or undefined if none was asked for it. The bitmap belongs to the caller from now on. */
export function takeRacePhoto(name: string) {
  const photo = photos.get(name);
  photos.delete(name);
  return photo;
}

/** There is no scene to show them any more: stop reading, and free the pixels that nobody took. */
export function releaseRacePhotos() {
  stopReading();
  for (const photo of photos.values()) {
    photo.then(
      ({ bitmap }) => bitmap.close(),
      () => {}
    );
  }
  photos.clear();
}
