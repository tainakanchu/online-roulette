import * as THREE from "three";
import { NAKAYAMA_DIRT } from "../../../utils/trackPath";

const width = 256,
  height = 1024;
export const HARROW_LENGTH = NAKAYAMA_DIRT.circumference / 17;
export const HARROW_SPAN = 26;
const step = HARROW_SPAN / height;

/** Residual height and cross slope after levelling the cushion sand.
 * Integrate both through the mip chain so the long lens sees a broad
 * wheel rut even when individual teeth fall below one pixel. */
export function createSandHarrow() {
  const bed = new Float32Array(width * height);
  const data = new Uint8ClampedArray(width * height * 2);
  let seed = 0x47969;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const press = (x: number, offset: number, radius: number, depth: number) => {
    const center = (offset / HARROW_SPAN + 0.5) * height - 0.5;
    const half = radius / step;
    for (let y = Math.max(0, Math.ceil(center - half)); y <= center + half && y < height; y++) {
      const edge = 1 - ((y - center) / half) ** 2;
      bed[y * width + x] += depth * edge * edge;
    }
  };

  // Each pass overlaps the previous one by a different amount. Tractor
  // steering changes slowly, while a single tine may skip over harder sand.
  for (let start = -12.4; start < 12;) {
    const span = 2.86 + 0.57 * random();
    const steer = 2 * Math.PI * random();
    const axle = 0.82 + 0.11 * random();
    const wheels = [-axle, axle].map(offset => ({
      offset,
      radius: 0.14 + 0.12 * random(),
      depth: 0.003 + 0.006 * random(),
      phase: 2 * Math.PI * random(),
    }));
    const teeth = [];
    for (let offset = 0.04; offset < span; offset += 0.11 + 0.06 * random()) {
      teeth.push({ offset, depth: 0.0008 + 0.0023 * random(), phase: 2 * Math.PI * random() });
    }
    for (let x = 0; x < width; x++) {
      const t = (Math.PI * 2 * (x + 0.5)) / width;
      const left = start + 0.1 * Math.sin(t + steer) + 0.038 * Math.sin(4 * t - steer);
      const load = 0.75 + 0.23 * Math.sin(3 * t + steer);
      press(x, left, 0.19, 0.003 * load);
      for (const wheel of wheels) {
        const center = left + span / 2 + wheel.offset;
        const depth = wheel.depth * load * (0.74 + 0.38 * Math.sin(5 * t + wheel.phase));
        press(x, center, wheel.radius, -depth);
        press(x, center + Math.sign(wheel.offset) * wheel.radius, 0.09, depth * 0.24);
      }
      for (const tooth of teeth) {
        const depth = tooth.depth * load * (0.76 + 0.5 * Math.sin(8 * t + tooth.phase));
        press(x, left + tooth.offset, 0.06, -depth);
        press(x, left + tooth.offset + 0.061, 0.05, depth * 0.47);
      }
    }
    start += span;
  }

  // Both channels have a neutral value of 128. Keep a flat border for
  // the verges and average the signed slopes, not their magnitudes.
  data.fill(128, 0, 2 * width);
  data.fill(128, -2 * width);
  for (let i = width; i < bed.length - width; i++) {
    data[i * 2] = 128 + 8192 * bed[i];
    data[i * 2 + 1] = 128 - (512 * (bed[i + width] - bed[i - width])) / (2 * step);
  }
  const texture = new THREE.DataTexture(new Uint8Array(data.buffer), width, height, THREE.RGFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
