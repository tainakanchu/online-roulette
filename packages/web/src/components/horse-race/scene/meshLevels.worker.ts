import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { buildLevels, type PackedMesh } from "./meshLevels";

self.onmessage = ({ data: meshes }: MessageEvent<PackedMesh[]>) =>
  MeshoptSimplifier.ready
    .then(() => {
      const levels = meshes.map(mesh => buildLevels(MeshoptSimplifier, mesh));
      self.postMessage(levels, { transfer: levels.map(({ index }) => index.buffer) });
    })
    // An empty answer leaves the runner with its original meshes and calls for the next one.
    .catch(() => self.postMessage([]));
