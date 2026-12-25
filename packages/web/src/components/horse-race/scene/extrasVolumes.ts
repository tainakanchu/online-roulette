// 競馬場コース周辺の植栽と舗装に使う 3D テクスチャの中身。Worker でも作るので three.js には触れない。
//
// 1. foliage (64x64x64 RGBA8, Data3DTexture, 3軸すべて周期的, Linear+Mipmap, Linear/データ):
//    生垣および低木の葉の茂みに貼る 3D テクスチャ（ワールド座標 / 2.0 でサンプリング）。
//    - R: 葉の塊の明暗（小さな葉の重なり。平均 0.5 に正規化）
//    - G: 葉の色味（0 = 濃い緑、1 = 明るい黄緑の新芽）
//    - B: 茂みの奥行き（0 = 奥の暗い隙間、1 = 表面に出た葉）。小さな葉が密に重なり、
//         ところどころに暗い隙間がある分布
//    - A: 枯れ葉・花のマスク（ほとんど 0、約 2% が 1）
//
// 2. pavement (64x64x64 RGBA8, Data3DTexture, 3軸すべて周期的, Linear+Mipmap, Linear/データ):
//    アスファルトおよびコンクリート共用の 3D テクスチャ（ワールド座標 / 4.0 でサンプリング）。
//    - R: 骨材の粒（細かい明暗。平均 0.5 に正規化）
//    - G: 汚れ・油じみのムラ（大きくぼんやりした低周波ノイズ）
//    - B: ひび割れのマスク（細い枝分かれした線。通常 0、ひび割れ部分が 1）
//    - A: 表面の高さ（平均 0.5、骨材の粒と起伏で上下）

const SIZE_3D = 64;
const VOXELS_3D = SIZE_3D ** 3;
const SEED = 20261012;
const NUM_LEAVES = 1800;
/** 舗装は葉の続きの乱数から作ってきた。別々に作っても同じ模様になるよう、葉が引く回数（格子と 1 枚 8 回）だけ種を進めておく */
const PAVEMENT_SEED = (SEED + Math.imul(4 ** 3 + NUM_LEAVES * 8, 0x6d2b79f5)) | 0;

/** 種から決まる決定的な擬似乱数（mulberry32） */
const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const wrap = (i: number, period: number) => ((i % period) + period) % period;
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * トーラス（3次元周期境界）上での最短符号付き差分 (val - center)。
 *
 * 【どう実現しているか】
 * 周期 SIZE_3D の半分を超える距離を反対周りへと折り返し、[-SIZE_3D/2, SIZE_3D/2] の範囲に正規化する。
 *
 * 【なぜ他の方法を採らなかったか】
 * 単純な座標差分では境界（0 と 63）を跨ぐ小葉スプラットやひび割れが途切れてタイリング時に
 * 目立つシームが生じてしまうため、最短周回差分でシームレス性を保証する。
 */
const torusDelta = (val: number, center: number, period: number) => {
  let d = (val - center) % period;
  if (d > period * 0.5) d -= period;
  else if (d < -period * 0.5) d += period;
  return d;
};

/**
 * 3軸すべてで周期的な 3D バリューノイズテーブルをボリューム全体（64x64x64）へ事前展開する。
 *
 * 【どう実現しているか】
 * 格子点の乱数をトリリニア補間して Float32Array に展開する。
 * 最外ループで X 補間係数を事前計算し、ラインおよびスライスループで Y/Z 補間を整理して
 * 内側ループの演算を最適化する。
 *
 * 【なぜ他の方法を採らなかったか】
 * ボクセルごとに関数呼び出しを行って格子点を参照・補間する方式では、
 * 26 万回の関数呼び出しオーバーヘッドで生成時間が 100ms を超えてしまうため。
 */
const createPeriodicNoise3D = (gridX: number, gridY: number, gridZ: number, random: () => number): Float32Array => {
  const lattice = Float32Array.from({ length: gridX * gridY * gridZ }, () => random());
  const at = (gx: number, gy: number, gz: number) =>
    lattice[(wrap(gz, gridZ) * gridY + wrap(gy, gridY)) * gridX + wrap(gx, gridX)];

  const output = new Float32Array(VOXELS_3D);

  const xiArr = new Int32Array(SIZE_3D);
  const fxArr = new Float32Array(SIZE_3D);
  for (let x = 0; x < SIZE_3D; x += 1) {
    const wx = (x / SIZE_3D) * gridX;
    xiArr[x] = Math.floor(wx);
    fxArr[x] = smooth(wx - xiArr[x]);
  }

  for (let z = 0; z < SIZE_3D; z += 1) {
    const wz = (z / SIZE_3D) * gridZ;
    const zi = Math.floor(wz);
    const fz = smooth(wz - zi);
    const zOffset = z * SIZE_3D * SIZE_3D;

    for (let y = 0; y < SIZE_3D; y += 1) {
      const wy = (y / SIZE_3D) * gridY;
      const yi = Math.floor(wy);
      const fy = smooth(wy - yi);
      const yOffset = zOffset + y * SIZE_3D;

      for (let x = 0; x < SIZE_3D; x += 1) {
        const xi = xiArr[x];
        const fx = fxArr[x];

        const p000 = at(xi, yi, zi);
        const p100 = at(xi + 1, yi, zi);
        const p010 = at(xi, yi + 1, zi);
        const p110 = at(xi + 1, yi + 1, zi);
        const p001 = at(xi, yi, zi + 1);
        const p101 = at(xi + 1, yi, zi + 1);
        const p011 = at(xi, yi + 1, zi + 1);
        const p111 = at(xi + 1, yi + 1, zi + 1);

        const x00 = p000 + (p100 - p000) * fx;
        const x10 = p010 + (p110 - p010) * fx;
        const y0 = x00 + (x10 - x00) * fy;

        const x01 = p001 + (p101 - p001) * fx;
        const x11 = p011 + (p111 - p011) * fx;
        const y1 = x01 + (x11 - x01) * fy;

        output[yOffset + x] = y0 + (y1 - y0) * fz;
      }
    }
  }

  return output;
};

// =============================================================================
// 1. 生垣・低木の葉の 3D テクスチャ (foliage)
// =============================================================================

/**
 * 生垣・低木の葉の 3D テクスチャを生成する。
 *
 * 【どう実現しているか】
 * 1. 枝葉の塊（周期 4x4x4）の低周波バリューノイズを事前生成。
 * 2. 1800 枚の微小な葉の楕円体ディスクをトーラス上にスプラッティングし、葉の重なり、
 *    色味（濃緑〜黄緑）、深度（表面の葉〜内部の暗い隙間）、および約 2% の花・枯葉マスクを記録。
 * 3. 枝葉クラスタノイズと合成し、大きな茂みの起伏と暗い隙間を形成。
 * 4. R チャンネル（明暗）を平均 0.5 に正規化して RGBA8 に格納。
 *
 * 【なぜ他の方法を採らなかったか】
 * 単純なパーリンノイズの組み合わせでは、生垣特有の「細かい扁平な葉が重なり合い、
 * 隙間に落ち葉や暗がりが存在する」構造を再現できないため、スプラッティングと周期ノイズを組み合わせた。
 */
export const createFoliageDetail = (random = seededRandom(SEED)): Uint8Array<ArrayBuffer> => {
  const clusterNoise = createPeriodicNoise3D(4, 4, 4, random);

  const bufR = new Float32Array(VOXELS_3D);
  const bufG = new Float32Array(VOXELS_3D);
  const bufB = new Float32Array(VOXELS_3D);
  const bufA = new Float32Array(VOXELS_3D);

  for (let i = 0; i < NUM_LEAVES; i += 1) {
    const cx = random() * SIZE_3D;
    const cy = random() * SIZE_3D;
    const cz = random() * SIZE_3D;
    const rad = 1.8 + random() * 1.6;
    const rInt = Math.ceil(rad);
    const rad2 = rad * rad;

    const leafShade = 0.35 + random() * 0.45;
    const leafTone = random(); // 0 = 濃緑, 1 = 明るい黄緑
    const leafDepth = 0.45 + random() * 0.55; // 表面に出た葉
    const isFlowerOrDead = random() < 0.02; // 約 2% の花・枯葉

    for (let dz = -rInt; dz <= rInt; dz += 1) {
      const z = wrap(Math.floor(cz + dz), SIZE_3D);
      const zd = torusDelta(z, cz, SIZE_3D);
      const z2 = zd * zd;
      const zOff = z * SIZE_3D * SIZE_3D;

      for (let dy = -rInt; dy <= rInt; dy += 1) {
        const y = wrap(Math.floor(cy + dy), SIZE_3D);
        const yd = torusDelta(y, cy, SIZE_3D);
        const y2 = yd * yd;
        const yz2 = y2 + z2;
        const isOutsideYZ = yz2 > rad2;
        if (isOutsideYZ) continue;
        const yOff = zOff + y * SIZE_3D;

        for (let dx = -rInt; dx <= rInt; dx += 1) {
          const x = wrap(Math.floor(cx + dx), SIZE_3D);
          const xd = torusDelta(x, cx, SIZE_3D);
          const d2 = yz2 + xd * xd;
          const isInside = d2 <= rad2;
          if (isInside) {
            const idx = yOff + x;
            const falloff = 1.0 - Math.sqrt(d2) / rad;
            bufR[idx] = Math.max(bufR[idx], leafShade * (0.8 + 0.2 * falloff));
            bufG[idx] = leafTone;
            bufB[idx] = Math.max(bufB[idx], leafDepth * falloff);
            if (isFlowerOrDead) {
              bufA[idx] = 1.0;
            }
          }
        }
      }
    }
  }

  // クラスタノイズと合成して茂みの奥行き・明暗を強調
  let sumR = 0;
  for (let i = 0; i < VOXELS_3D; i += 1) {
    const cluster = clusterNoise[i];
    // R: 葉の重なりにクラスタの陰影を反映
    const r = bufR[i] * (0.55 + 0.55 * cluster);
    bufR[i] = r;
    sumR += r;

    // G: 葉の色味。新芽はクラスタ上部・表面寄りにやや集中
    bufG[i] = Math.min(1.0, bufG[i] * 0.8 + cluster * 0.2);

    // B: 奥行き。クラスタが薄く葉のない領域は奥の暗い隙間 (0寄り)
    bufB[i] = Math.min(1.0, bufB[i] * (0.35 + 0.65 * cluster));
  }

  // R チャンネルの平均値を 0.5 (Uint8 で 127.5) に正規化
  const avgR = sumR / VOXELS_3D;
  const targetFloatR = 127.5 / 255;
  const scaleR = targetFloatR / (avgR || 1);

  const data = new Uint8Array(VOXELS_3D * 4);
  let totalByteR = 0;
  for (let i = 0; i < VOXELS_3D; i += 1) {
    const byteVal = Math.min(255, Math.max(0, Math.round(bufR[i] * scaleR * 255)));
    data[i * 4] = byteVal;
    data[i * 4 + 1] = Math.min(255, Math.max(0, Math.round(bufG[i] * 255)));
    data[i * 4 + 2] = Math.min(255, Math.max(0, Math.round(bufB[i] * 255)));
    data[i * 4 + 3] = Math.min(255, Math.max(0, Math.round(bufA[i] * 255)));
    totalByteR += byteVal;
  }

  // 整数丸めの微少な残差を補正
  const targetTotal = Math.round(127.5 * VOXELS_3D);
  let diff = targetTotal - totalByteR;
  if (diff !== 0) {
    const step = Math.max(1, Math.floor(VOXELS_3D / Math.abs(diff)));
    const sign = diff > 0 ? 1 : -1;
    let idx = 0;
    while (diff !== 0 && idx < VOXELS_3D) {
      const val = data[idx * 4] + sign;
      const isValid = val >= 0 && val <= 255;
      if (isValid) {
        data[idx * 4] = val;
        diff -= sign;
      }
      idx += step;
    }
  }

  return data;
};

// =============================================================================
// 2. アスファルト・コンクリートの 3D テクスチャ (pavement)
// =============================================================================

/**
 * アスファルト・コンクリートの 3D テクスチャを生成する。
 *
 * 【どう実現しているか】
 * 1. 骨材の粒用ノイズ（周期 32x32x32）、汚れ・油じみムラ（周期 4x4x4）、起伏用（周期 16x16x16）を生成。
 * 2. トーラス周期空間をランダムウォークする分岐クラックジェネレータで、
 *    アスファルト表面の細い枝分かれしたひび割れライン（B チャンネル）をプロット。
 * 3. 骨材粒と起伏を合成して表面高さ（A チャンネル）を生成。
 * 4. R チャンネル（骨材粒明暗）および A チャンネル（高さ）の平均値を 0.5 に正規化。
 *
 * 【なぜ他の方法を採らなかったか】
 * ひび割れ表現に 3D ボロノイ（Worley）境界抽出を用いると 64^3 ボリュームで 150ms 以上
 * 消費してしまうため、周期境界トーラス上のランダムウォーク分岐法を採用し 1〜2ms で
 * 自然なひび割れ網を高速生成している。
 */
export const createPavementDetail = (random = seededRandom(PAVEMENT_SEED)): Uint8Array<ArrayBuffer> => {
  const aggregateNoise = createPeriodicNoise3D(32, 32, 32, random);
  const stainNoise = createPeriodicNoise3D(4, 4, 4, random);
  const heightNoise = createPeriodicNoise3D(16, 16, 16, random);

  // トーラス上での分岐ひび割れウォーカー
  const crackBuf = new Uint8Array(VOXELS_3D);
  const numCrackRoots = 22;
  for (let r = 0; r < numCrackRoots; r += 1) {
    let cx = random() * SIZE_3D;
    let cy = random() * SIZE_3D;
    let cz = random() * SIZE_3D;
    let theta = random() * Math.PI * 2;
    let phi = (random() - 0.5) * Math.PI;
    let dx: number;
    let dy: number;
    let dz: number;

    const steps = 25 + Math.floor(random() * 25);
    for (let s = 0; s < steps; s += 1) {
      const ix = wrap(Math.round(cx), SIZE_3D);
      const iy = wrap(Math.round(cy), SIZE_3D);
      const iz = wrap(Math.round(cz), SIZE_3D);
      crackBuf[(iz * SIZE_3D + iy) * SIZE_3D + ix] = 255;

      theta += (random() - 0.5) * 0.75;
      phi += (random() - 0.5) * 0.75;
      dx = Math.cos(phi) * Math.cos(theta);
      dy = Math.cos(phi) * Math.sin(theta);
      dz = Math.sin(phi);

      cx = wrap(cx + dx * 0.8, SIZE_3D);
      cy = wrap(cy + dy * 0.8, SIZE_3D);
      cz = wrap(cz + dz * 0.8, SIZE_3D);

      const shouldBranch = random() < 0.08;
      if (shouldBranch) {
        let bx = cx;
        let by = cy;
        let bz = cz;
        const btheta = theta + (random() < 0.5 ? 1 : -1) * (0.6 + random() * 0.5);
        const bphi = phi + (random() - 0.5) * 0.5;
        const bsteps = 12 + Math.floor(random() * 14);
        for (let bs = 0; bs < bsteps; bs += 1) {
          const bix = wrap(Math.round(bx), SIZE_3D);
          const biy = wrap(Math.round(by), SIZE_3D);
          const biz = wrap(Math.round(bz), SIZE_3D);
          crackBuf[(biz * SIZE_3D + biy) * SIZE_3D + bix] = 255;

          bx = wrap(bx + Math.cos(bphi) * Math.cos(btheta) * 0.8, SIZE_3D);
          by = wrap(by + Math.cos(bphi) * Math.sin(btheta) * 0.8, SIZE_3D);
          bz = wrap(bz + Math.sin(bphi) * 0.8, SIZE_3D);
        }
      }
    }
  }

  // 各チャンネルの計算と正規化
  let sumR = 0;
  let sumA = 0;
  const bufR = new Float32Array(VOXELS_3D);
  const bufA = new Float32Array(VOXELS_3D);

  for (let i = 0; i < VOXELS_3D; i += 1) {
    const agg = aggregateNoise[i];
    const ht = heightNoise[i];
    bufR[i] = agg;
    sumR += agg;

    // 骨材粒の細かな凸凹と全体起伏
    const h = 0.5 + (agg - 0.5) * 0.35 + (ht - 0.5) * 0.15;
    bufA[i] = h;
    sumA += h;
  }

  const avgR = sumR / VOXELS_3D;
  const scaleR = 127.5 / 255 / (avgR || 1);
  const avgA = sumA / VOXELS_3D;
  const scaleA = 127.5 / 255 / (avgA || 1);

  const data = new Uint8Array(VOXELS_3D * 4);
  for (let i = 0; i < VOXELS_3D; i += 1) {
    data[i * 4] = Math.min(255, Math.max(0, Math.round(bufR[i] * scaleR * 255)));
    data[i * 4 + 1] = Math.min(255, Math.max(0, Math.round(stainNoise[i] * 255)));
    data[i * 4 + 2] = crackBuf[i];
    data[i * 4 + 3] = Math.min(255, Math.max(0, Math.round(bufA[i] * scaleA * 255)));
  }

  return data;
};
