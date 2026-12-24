// ポケットの割り付け。どの選択肢も同じ数のポケットを持つ（公平性の前提）。

/** ポケットが細くなりすぎて球が入らなくなる手前の上限 */
export const MAX_REAL_OPTIONS = 60;
/** ヨーロピアンのルーレットと同じ 37 になるべく近づける */
const IDEAL_POCKETS = 37;

export type PocketColor = "red" | "black" | "green";

export interface WheelLayout {
  /** 盤に載せる選択肢（上限を超えた分は除く） */
  options: readonly string[];
  /** 上限を超えて載せられなかった数 */
  excluded: number;
  pockets: number;
  /** 1 つの選択肢が持つポケットの数（全員同じ） */
  copies: number;
  /** ポケット → 選択肢の番号。同じ並びを copies 回くり返すので、同じ選択肢は等間隔に散らばる */
  pocketOptions: readonly number[];
}

/** optionCount の倍数のうち、37 に一番近い数（同じ近さなら少ない方） */
export const pocketCountFor = (optionCount: number): number => {
  const low = Math.max(1, Math.floor(IDEAL_POCKETS / optionCount)) * optionCount;
  const high = low + optionCount;
  return Math.abs(high - IDEAL_POCKETS) < Math.abs(low - IDEAL_POCKETS) ? high : low;
};

export const createWheelLayout = (options: readonly string[]): WheelLayout => {
  if (options.length === 0) {
    throw new Error("wheel needs at least one option");
  }
  const used = options.slice(0, MAX_REAL_OPTIONS);
  const pockets = pocketCountFor(used.length);
  return {
    options: used,
    excluded: options.length - used.length,
    pockets,
    copies: pockets / used.length,
    pocketOptions: Array.from({ length: pockets }, (_, i) => i % used.length),
  };
};

/** 赤黒を交互に塗る。奇数だと 1 か所余るので、本物の「0」と同じ緑にする（見た目だけで、当たりやすさは同じ） */
export const pocketColor = (pocket: number, pockets: number): PocketColor => {
  if (pockets % 2 === 1 && pocket === 0) {
    return "green";
  }
  return pocket % 2 === 1 ? "red" : "black";
};
