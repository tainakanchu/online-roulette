// パドックの周回路の 3D テクスチャの中身。Worker でも作るので three.js には触れない。

/**
 * 決定的擬似乱数生成器（mulberry32）。固定シード値により常に同一のテクスチャを再現する。
 *
 * Why not: Math.random() は実行環境や呼び出し順序によって結果が非決定的に変化し、
 * クライアント間や再描画ごとの見た目の揺らぎやテストの再現性低下を招くため。
 */
const createSeededRandom = (initialSeed: number): (() => number) => {
  let seed = initialSeed;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const clamp = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * 3 軸周期境界を持つ 3D バリューノイズテーブルを展開する。
 *
 * Why not: ボクセルループごとに関数呼び出しや剰余算を行う方式だと
 * 64^3 = 262,144 回のオーバーヘッドで実行時間が数十ミリ秒跳ね上がるため、
 * X/Y 軸の格子インデックスと補間重みを事前計算してインライン補間する。
 */
const createPeriodicNoise3D = (
  size: number,
  gridX: number,
  gridY: number,
  gridZ: number,
  rng: () => number
): Float32Array => {
  const lattice = Float32Array.from({ length: gridX * gridY * gridZ }, () => rng());
  const total = size * size * size;
  const output = new Float32Array(total);

  const xi0Arr = new Int32Array(size);
  const xi1Arr = new Int32Array(size);
  const fxArr = new Float32Array(size);
  for (let x = 0; x < size; x += 1) {
    const wx = (x / size) * gridX;
    const xi = Math.floor(wx);
    xi0Arr[x] = xi % gridX;
    xi1Arr[x] = (xi + 1) % gridX;
    fxArr[x] = smooth(wx - xi);
  }

  const yi0Arr = new Int32Array(size);
  const yi1Arr = new Int32Array(size);
  const fyArr = new Float32Array(size);
  for (let y = 0; y < size; y += 1) {
    const wy = (y / size) * gridY;
    const yi = Math.floor(wy);
    yi0Arr[y] = (yi % gridY) * gridX;
    yi1Arr[y] = ((yi + 1) % gridY) * gridX;
    fyArr[y] = smooth(wy - yi);
  }

  const gridSlice = gridY * gridX;

  for (let z = 0; z < size; z += 1) {
    const wz = (z / size) * gridZ;
    const zi = Math.floor(wz);
    const fz = smooth(wz - zi);
    const zOffset = z * size * size;

    const slice0 = (zi % gridZ) * gridSlice;
    const slice1 = ((zi + 1) % gridZ) * gridSlice;

    for (let y = 0; y < size; y += 1) {
      const fy = fyArr[y];
      const yOffset = zOffset + y * size;

      const row00 = slice0 + yi0Arr[y];
      const row10 = slice0 + yi1Arr[y];
      const row01 = slice1 + yi0Arr[y];
      const row11 = slice1 + yi1Arr[y];

      for (let x = 0; x < size; x += 1) {
        const fx = fxArr[x];
        const xi0 = xi0Arr[x];
        const xi1 = xi1Arr[x];

        const x00 = lattice[row00 + xi0] + (lattice[row00 + xi1] - lattice[row00 + xi0]) * fx;
        const x10 = lattice[row10 + xi0] + (lattice[row10 + xi1] - lattice[row10 + xi0]) * fx;
        const y0 = x00 + (x10 - x00) * fy;

        const x01 = lattice[row01 + xi0] + (lattice[row01 + xi1] - lattice[row01 + xi0]) * fx;
        const x11 = lattice[row11 + xi0] + (lattice[row11 + xi1] - lattice[row11 + xi0]) * fx;
        const y1 = x01 + (x11 - x01) * fy;

        output[yOffset + x] = y0 + (y1 - y0) * fz;
      }
    }
  }

  return output;
};

/**
 * 周回路のゴムチップ舗装の質感を表現する 3D テクスチャを生成する。
 *
 * 【サンプリング方法】
 * シェーダー内ではワールド座標を 3.0 で除算してサンプリングする（1 周期 3 単位 = 2m）:
 *   vec4 trackDetail = texture(uTrackDetail, worldPos / 3.0);
 *
 * 【サイズ・形式】
 * 64x64x64 ボクセル、RGBA8 (UnsignedByteType, RGBAFormat)。
 * 3 軸すべて RepeatWrapping、LinearMipmapLinearFilter / LinearFilter、generateMipmaps = true。
 *
 * 【各チャンネルの役割】
 * - R: 色むら（チップの色の混ざり。大半 0.5 付近、黒いチップ 0.15、明るいチップ 0.8 が点在）＋低周波の踏まれむら
 * - G: 蹄の跡や擦れ（馬がいつも歩く所が少し明るく擦れる低周波のむら。平均 0.5）
 * - B: 粗さの揺らぎ（平均 0.7、ゴム舗装なのでつや消し）
 * - A: 高さ（チップの粒の凹凸。平均 0.5）
 *
 * Why not: NoColorSpace（生データ）として設定する。sRGB を指定するとシェーダー側で
 * ガンマ補正が掛かり、高さや粗さの物理パラメータが非線形に歪むため。
 */
export const createPaddockTrackDetail = (): Uint8Array<ArrayBuffer> => {
  const SIZE = 64;
  const TOTAL = SIZE * SIZE * SIZE;
  const rng = createSeededRandom(4271983);

  // 周波数ごとの周期ノイズ:
  // - 低周波（踏まれむら・歩行トレース）: 4 周期
  // - 中周波（擦れ・蹄の摩耗帯）: 8 周期
  // - 粗さの揺らぎ: 4 周期
  const trampledNoise = createPeriodicNoise3D(SIZE, 4, 4, 4, rng);
  const scuffNoise = createPeriodicNoise3D(SIZE, 8, 8, 8, rng);
  const roughnessNoise = createPeriodicNoise3D(SIZE, 4, 4, 4, rng);

  const data = new Uint8Array(TOTAL * 4);

  for (let i = 0; i < TOTAL; i += 1) {
    // 高周波の微小チップ粒子（ボクセル単位の決定的擬似乱数）
    const chipRand = rng();
    const isDarkChip = chipRand < 0.12;
    const isBrightChip = chipRand > 0.88;

    let chipBase = 0.5 + (chipRand - 0.5) * 0.12;
    if (isDarkChip) {
      chipBase = 0.15 + (chipRand / 0.12) * 0.05;
    } else if (isBrightChip) {
      chipBase = 0.8 + ((chipRand - 0.88) / 0.12) * 0.06;
    }

    // --- R: 色むら（チップの混ざり + 低周波の踏まれたむら） ---
    const tr = (trampledNoise[i] - 0.5) * 0.22;
    let r = chipBase + tr;
    r = clamp(r, 0.0, 1.0);

    // --- G: 蹄の跡や擦れ（低周波の擦れ・歩行ライン。平均 0.5） ---
    const sc = (scuffNoise[i] - 0.5) * 0.28;
    const hoofImpression = trampledNoise[i] > 0.65 ? 0.08 : 0.0;
    let g = 0.5 + sc + hoofImpression;
    g = clamp(g, 0.0, 1.0);

    // --- B: 粗さの揺らぎ（平均 0.7、ゴム舗装のマット感） ---
    let b = 0.7 + (roughnessNoise[i] - 0.5) * 0.18;
    // 黒チップや擦れた部分はわずかに粗さが異なる
    if (isDarkChip) {
      b -= 0.04;
    }
    b = clamp(b, 0.0, 1.0);

    // --- A: 高さ（チップ粒の凹凸。平均 0.5） ---
    // チップ粒ごとにわずかな段差。暗いチップは沈み、明るいチップは浮き出る傾向
    let a = 0.5 + (chipRand - 0.5) * 0.2;
    if (isDarkChip) {
      a -= 0.08;
    } else if (isBrightChip) {
      a += 0.08;
    }
    a = clamp(a, 0.0, 1.0);

    const idx = i * 4;
    data[idx] = Math.round(r * 255);
    data[idx + 1] = Math.round(g * 255);
    data[idx + 2] = Math.round(b * 255);
    data[idx + 3] = Math.round(a * 255);
  }

  return data;
};
