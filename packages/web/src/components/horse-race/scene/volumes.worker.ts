import { VOLUMES, type VolumeName } from "./volumes";
import type { VolumeDelivery } from "./volumeStore";

self.onmessage = ({ data: names }: MessageEvent<VolumeName[]>) => {
  // 1 つできるたびに渡す。先に要るものから使い始められる。
  for (const name of names) {
    const voxels = VOLUMES[name].generate();
    self.postMessage({ name, voxels } satisfies VolumeDelivery, { transfer: [voxels.buffer] });
  }
};
