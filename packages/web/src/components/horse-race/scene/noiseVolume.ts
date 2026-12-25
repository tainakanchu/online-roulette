// 共有の 3D ノイズテクスチャ（noise3d.ts）の中身。Worker でも作るので three.js には触れない。
// 最初の 1 枚を描くのはこれができてからなので、格子の計算はテクセルごとに繰り返さず、軸ごとの表にしておく。

const SIZE = 64;

/** 種から決まる乱数（mulberry32）。毎回同じテクスチャを作る */
const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const wrap = (i: number, period: number) => ((i % period) + period) % period;
const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** テクセルの中心の座標。格子単位（0..period で 1 周期） */
const texelCenter = (i: number, period: number) => ((i + 0.5) / SIZE) * period;

/** 周期 period の格子点に乱数を置いたバリューノイズ。テクセルの番号で引く */
const periodicValueNoise = (period: number, random: () => number) => {
  const lattice = Float32Array.from({ length: period ** 3 }, () => random());
  // どの軸でも共通の、両隣の格子点と混ぜる割合
  const near = new Uint8Array(SIZE);
  const far = new Uint8Array(SIZE);
  const blend = new Float64Array(SIZE);
  for (let i = 0; i < SIZE; i += 1) {
    const x = texelCenter(i, period);
    near[i] = Math.floor(x);
    far[i] = wrap(near[i] + 1, period);
    blend[i] = smooth(x - near[i]);
  }
  const at = (x: number, y: number, z: number) => lattice[(z * period + y) * period + x];
  return (x: number, y: number, z: number) => {
    const x0 = near[x];
    const x1 = far[x];
    const y0 = near[y];
    const y1 = far[y];
    const z0 = near[z];
    const z1 = far[z];
    const fx = blend[x];
    const fy = blend[y];
    return lerp(
      lerp(lerp(at(x0, y0, z0), at(x1, y0, z0), fx), lerp(at(x0, y1, z0), at(x1, y1, z0), fx), fy),
      lerp(lerp(at(x0, y0, z1), at(x1, y0, z1), fx), lerp(at(x0, y1, z1), at(x1, y1, z1), fx), fy),
      blend[z]
    );
  };
};

/** 周期 cells の Worley ノイズ。最も近い特徴点までの距離（セル幅単位）と、そのセルの乱数をテクセルの番号で引く */
const periodicWorley = (cells: number, random: () => number) => {
  const count = cells ** 3;
  const offsets = Float32Array.from({ length: count * 3 }, () => random());
  const ids = Float32Array.from({ length: count }, () => random());
  return (i: number, j: number, k: number): [number, number] => {
    const x = texelCenter(i, cells);
    const y = texelCenter(j, cells);
    const z = texelCenter(k, cells);
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const cz = Math.floor(z);
    let best = Infinity;
    let bestId = 0;
    for (let nz = cz - 1; nz <= cz + 1; nz += 1) {
      const layer = wrap(nz, cells) * cells;
      for (let ny = cy - 1; ny <= cy + 1; ny += 1) {
        const row = (layer + wrap(ny, cells)) * cells;
        for (let nx = cx - 1; nx <= cx + 1; nx += 1) {
          const index = row + wrap(nx, cells);
          const px = nx + offsets[index * 3] - x;
          const py = ny + offsets[index * 3 + 1] - y;
          const pz = nz + offsets[index * 3 + 2] - z;
          const d = px * px + py * py + pz * pz;
          if (d < best) {
            best = d;
            bestId = ids[index];
          }
        }
      }
    }
    return [Math.sqrt(best), bestId];
  };
};

/** 値の分布を 0..1 いっぱいに引き伸ばす（8bit の精度を無駄にしない） */
const normalize = (values: Float32Array) => {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const range = max - min || 1;
  return values.map(v => (v - min) / range);
};

export const createNoiseVolume = (): Uint8Array<ArrayBuffer> => {
  const random = seededRandom(20261012);
  const coarse = [periodicValueNoise(4, random), periodicValueNoise(8, random), periodicValueNoise(16, random)];
  const fine = [periodicValueNoise(32, random), periodicValueNoise(64, random)];
  const worley = periodicWorley(8, random);
  const voxels = SIZE ** 3;
  const smoothChannel = new Float32Array(voxels);
  const fineChannel = new Float32Array(voxels);
  const data = new Uint8Array(voxels * 4);
  for (let z = 0; z < SIZE; z += 1) {
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const i = (z * SIZE + y) * SIZE + x;
        smoothChannel[i] = coarse[0](x, y, z) * 0.5 + coarse[1](x, y, z) * 0.3 + coarse[2](x, y, z) * 0.2;
        fineChannel[i] = fine[0](x, y, z) * 0.6 + fine[1](x, y, z) * 0.4;
        const [distance, id] = worley(x, y, z);
        data[i * 4 + 2] = Math.min(255, distance * 255);
        data[i * 4 + 3] = id * 255;
      }
    }
  }
  const r = normalize(smoothChannel);
  const g = normalize(fineChannel);
  for (let i = 0; i < voxels; i += 1) {
    data[i * 4] = r[i] * 255;
    data[i * 4 + 1] = g[i] * 255;
  }
  return data;
};
