import * as THREE from "three";

// A second, coarser layer groups the fine hairs into tapered locks.
// Integrate the cross section before building the mip chain: a distant
// lock should reflect an average, never a flashing single dark root.
function buildLocks(size: number, random: () => number) {
  const ridge = new Float32Array(size * size);
  for (let i = 0; i < 2900; i++) {
    const x = Math.floor(random() * size),
      y = random() * size;
    const length = 9 + Math.floor(18 * random());
    const breadth = 1.05 + 1.26 * random(),
      bend = 2.7 * (random() - 0.5);
    const rise = 0.52 + 0.48 * random();
    for (let j = 0; j < length; j++) {
      const t = j / length;
      const centre = y + bend * t * (2 - t);
      const radius = breadth * (1.0 - 0.64 * t);
      const height = rise * 4 * t * (1 - t);
      for (let v = Math.ceil(centre - radius); v < centre + radius; v++) {
        const d = (v - centre) / radius;
        const k = ((v + size) % size) * size + ((x + j) % size);
        ridge[k] += height * (1 - d * d);
      }
    }
  }
  return ridge;
}

// One linear-light texture for the entire field. R/G encode the height
// and pigment of individual hairs, B/A the slope and height of each lock.
// The ears sample just the original fine layer.
function shortHair() {
  const size = 256;
  const tile = new Float32Array(size * size * 2);
  let seed = 302423;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 16000; i++) {
    const x = Math.floor(rand() * size),
      y = rand() * size;
    const length = 7 + Math.floor(15 * rand());
    const curl = (rand() - 0.5) * 1.7,
      drift = (rand() - 0.5) * 2.5;
    const pigment = rand() - 0.56;
    for (let j = 0; j <= length; j++) {
      const t = j / length;
      const v = y + drift * t + 4 * curl * t * (1 - t);
      const row = Math.floor(v),
        fract = v - row;
      const thick = t * (1 - t);
      const at = 2 * (((row + size) % size) * size + ((x + j) % size));
      const below = (at + size * 2) % tile.length;
      const shade = pigment + t * 0.12;
      tile[at] += (1 - fract) * thick;
      tile[below] += fract * thick;
      tile[at + 1] += (1 - fract) * thick * shade;
      tile[below + 1] += fract * thick * shade;
    }
  }
  const locks = buildLocks(size, rand);
  const mean = locks.reduce((sum, v) => sum + v, 0) / locks.length;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < locks.length; i++) {
    const slope = locks[(i + size) % locks.length] - locks[(i + locks.length - size) % locks.length];
    data[4 * i] = 128 + (tile[2 * i] - 0.56) * 140;
    data[4 * i + 1] = 128 + tile[2 * i + 1] * 530;
    data[4 * i + 2] = 128 + slope * 84;
    data[4 * i + 3] = 128 + (locks[i] - mean) * 102;
  }
  const texture = new THREE.DataTexture(new Uint8Array(data.buffer), size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

let texture: THREE.DataTexture | undefined;
let users = 0;
export function acquireHorseFur() {
  texture ??= shortHair();
  users++;
  return {
    texture,
    dispose() {
      if (--users === 0) {
        texture?.dispose();
        texture = undefined;
      }
    },
  };
}
