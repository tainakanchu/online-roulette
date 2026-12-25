import type { PackedLevels, PackedMesh } from "./meshLevels";

// Simplified levels for the meshes of the field, built by a worker in the
// order in which they were asked for. Until they arrive, and wherever workers
// do not run, the original meshes serve.

interface Order {
  /** Gather the vertex data only once it is the turn of the order, because posting copies it. */
  pack: () => PackedMesh[];
  deliver: (levels: PackedLevels[]) => void;
}
const orders = new Set<Order>();
/** Those that the worker has, in turn. */
const posted: Order[] = [];
/** How many it may have. With a single one it would sit idle whenever the page is busy, which on the way from the
 * paddock to the gate means seconds. */
const AHEAD = 4;
let worker: Worker | undefined;

function giveUp() {
  orders.clear();
  pauseLevels();
}

function start() {
  try {
    worker = new Worker(new URL("./meshLevels.worker.ts", import.meta.url), { type: "module" });
  } catch {
    giveUp();
    return;
  }
  worker.onmessage = ({ data }: MessageEvent<PackedLevels[]>) => {
    const order = posted.shift()!;
    // The runner may have left in the meantime.
    if (orders.delete(order)) order.deliver(data);
    if (orders.size) post();
    else pauseLevels();
  };
  worker.onerror = worker.onmessageerror = giveUp;
}

/** One at a time, to keep each turn of the page short. */
function post() {
  if (posted.length === AHEAD) return;
  for (const order of orders) {
    if (posted.includes(order)) continue;
    posted.push(order);
    try {
      worker?.postMessage(order.pack());
    } catch {
      // Out of memory. Without an answer to this one, the next would go to the wrong mesh.
      giveUp();
    }
    return;
  }
}

/** Let the worker get on with the orders. It takes a core, so call this with every frame on which one can be spared. */
export function resumeLevels() {
  if (!orders.size) return;
  if (!worker) start();
  post();
}

/** The orders stay. Those of the skins, which outlive the scene, wait for the next one. */
export function pauseLevels() {
  worker?.terminate();
  worker = undefined;
  posted.length = 0;
}

/** @returns a function that cancels the order */
export function orderLevels(pack: Order["pack"], deliver: Order["deliver"]) {
  const order = { pack, deliver };
  orders.add(order);
  return () => {
    orders.delete(order);
    if (!orders.size) pauseLevels();
  };
}
