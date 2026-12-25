import type { VolumeName } from "./volumes";
import { watchWorker } from "./workerWatch";

// 固定の種から作る 3D テクスチャの中身を、Worker で先に作っておく。
// レースの画面を開いた時点で読み込まれるので、生成のコード（volumes.ts）は型だけを見て、ここには含めない。

export interface VolumeDelivery {
  name: VolumeName;
  voxels: Uint8Array<ArrayBuffer>;
}

/** パドックを映すまでに要るもの */
export const PADDOCK_VOLUMES: readonly VolumeName[] = [
  "track",
  "lawn",
  "concrete",
  "soil",
  "curb",
  "wall",
  "steel",
  "roof",
  "rope",
];
/** 競馬場を開くときに頼む順番。どの材質も使うノイズ、最初に映すパドック、その裏で組むコースの順に要る */
export const SCENE_VOLUMES: readonly VolumeName[] = [
  "noise",
  ...PADDOCK_VOLUMES,
  "gate",
  "foliage",
  "pavement",
  "rail",
  "pigeon",
];
export const NEWS_VOLUMES: readonly VolumeName[] = ["studioFloor", "deskStone", "hinoki", "wool", "hair", "skin"];

/** この秒数だけ続けて何も届かなければ Worker をあきらめる。残りは描画スレッドで作る */
const PATIENCE = 5;

interface Order {
  voxels?: VolumeDelivery["voxels"];
  /** 届いたか、もう届かないと決まったら解決する。失敗にはならない */
  settled: Promise<void>;
  settle: () => void;
}
/** 届いて使われるのを待っているものと、作っている途中のもの */
const orders = new Map<VolumeName, Order>();
const running = new Set<() => void>();

/** Worker に作らせる。Worker を使えない環境では何もせず、使う側がその場で作る */
export function orderVolumes(names: readonly VolumeName[]) {
  const missing = new Set(names.filter(name => !orders.has(name)));
  if (missing.size === 0) return;
  let worker: Worker;
  try {
    worker = new Worker(new URL("./volumes.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return;
  }
  for (const name of missing) {
    let settle = () => {};
    const settled = new Promise<void>(resolve => (settle = resolve));
    orders.set(name, { settled, settle });
  }
  const stop = () => {
    watch.stop();
    worker.terminate();
    running.delete(stop);
    for (const name of missing) takeVolume(name);
  };
  const watch = watchWorker(PATIENCE, stop);
  running.add(stop);
  worker.onmessage = ({ data: { name, voxels } }: MessageEvent<VolumeDelivery>) => {
    watch.heard();
    const order = orders.get(name);
    if (order) {
      order.voxels = voxels;
      order.settle();
    }
    missing.delete(name);
    if (missing.size === 0) stop();
  };
  worker.onerror = worker.onmessageerror = stop;
  worker.postMessage([...missing]);
}

/** Worker が作ったか、作っている途中か。そうでなければ、待っても届かない */
export const isVolumeOrdered = (name: VolumeName) => orders.has(name);

/** 頼んだものが届くまで待つ。頼んでいないものは待たない */
export const volumesReady = (names: readonly VolumeName[]) => Promise.all(names.map(name => orders.get(name)?.settled));

/** 届いた中身を受け取る。持ち主はテクスチャに移るので、2 回目は空になる */
export function takeVolume(name: VolumeName) {
  const order = orders.get(name);
  orders.delete(name);
  order?.settle();
  return order?.voxels;
}

/** レースの画面を閉じたら、作りかけの Worker と使わなかった中身を片付ける */
export function releaseVolumes() {
  for (const stop of running) stop();
  orders.clear();
}
