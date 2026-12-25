import type { PackedSkin } from "./horseSkinSculpt";
import { watchWorker } from "./workerWatch";

// The first screen of the mode loads this file. Leave three.js to the worker.

/** Give the worker up after this many silent seconds. It answers only once, and the model may come over a slow line. */
const PATIENCE = 30;

let sculpting: Promise<PackedSkin[]> | undefined;

/** Fetch and sculpt the authored horse in a worker, once for all later scenes.
 * Ask before the scene is built, because a worker cannot boot while the main
 * thread is busy. Rejects if there is no worker or it could not do the work. */
export function sculptHorseSkin() {
  if (sculpting) return sculpting;
  sculpting = new Promise<PackedSkin[]>((resolve, reject) => {
    const worker = new Worker(new URL("./horseSkin.worker.ts", import.meta.url), { type: "module" });
    /** Takes the skins, or in words why there are none. */
    const finish = (answer: PackedSkin[] | string) => {
      watch.stop();
      worker.terminate();
      if (typeof answer === "string") reject(new Error(`The worker could not sculpt the horse: ${answer}`));
      else resolve(answer);
    };
    const watch = watchWorker(PATIENCE, () => finish("no answer"));
    worker.onmessage = ({ data }: MessageEvent<PackedSkin[] | string>) => finish(data);
    // Without a message, the script itself did not load.
    worker.onerror = ({ message }) => finish(message || "it did not start");
    worker.onmessageerror = () => finish("unreadable answer");
  });
  // The scene may take the result much later, so handle a failure here. The next visit tries again.
  sculpting.catch(() => (sculpting = undefined));
  return sculpting;
}
