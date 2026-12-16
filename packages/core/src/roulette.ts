// 暗号学的に安全な乱数生成器
export const cryptoRandom = (): number => {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return array[0] / (0xffffffff + 1);
};

// ルーレットのロジックのインターフェース
export interface RouletteLogic {
  // 回転角度を計算
  calculateRotation: () => {
    totalRotation: number;
    duration: number;
  };
  // 最終的な選択肢のインデックスを計算
  calculateSelectedIndex: (options: string[], finalRotation: number) => number;
}

// デフォルトのルーレットロジック
export const createDefaultRouletteLogic = (
  random: () => number = cryptoRandom
): RouletteLogic => ({
  calculateRotation: () => ({
    totalRotation: 3600 + random() * 360, // 10回転 + ランダムな角度
    duration: 5000, // 5秒間
  }),
  calculateSelectedIndex: (options: string[], finalRotation: number) => {
    const sliceAngle = 360 / options.length;
    // 時計回りの回転に対して、選択肢は反時計回りにインデックスが増える
    const normalizedRotation = (360 - (finalRotation % 360)) % 360;
    const index = Math.floor(normalizedRotation / sliceAngle);
    return index;
  },
});

/**
 * まとめて取得した暗号学的乱数を順に返す乱数生成器。
 * cryptoRandom は 1 回ごとに getRandomValues を呼ぶため、
 * 数百万回の抽選（バトルモードなど）では数十倍遅くなる。
 */
export const createBufferedCryptoRandom = (
  bufferSize = 16384
): (() => number) => {
  const buffer = new Uint32Array(Math.max(1, Math.floor(bufferSize)));
  let index = buffer.length;
  return () => {
    if (index >= buffer.length) {
      crypto.getRandomValues(buffer);
      index = 0;
    }
    return buffer[index++] / (0xffffffff + 1);
  };
};
