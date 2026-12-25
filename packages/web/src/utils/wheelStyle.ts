import { readLocalStorage } from "./localStorage";
import { QUERY_KEYS, readQueryParam } from "./urlQuery";

/** ルーレットの見せ方。simple: 2D の円盤 / real: 球の物理演算で決める 3D の盤 */
export type WheelStyle = "simple" | "real";

export const WHEEL_STYLES: readonly WheelStyle[] = ["simple", "real"];

export const WHEEL_STYLE_STORAGE_KEY = "roulette-wheel-style";

const parseWheelStyle = (value: string | null): WheelStyle | null =>
  WHEEL_STYLES.find(style => style === value) ?? null;

// URL クエリを優先し、なければ前回の選択を使う。
// ただしルーレットを指す URL に wheel がなければ、シンプルで共有されたもの（下の wheelStyleQuery が省く）なので従う
export const readInitialWheelStyle = (): WheelStyle =>
  parseWheelStyle(readQueryParam(QUERY_KEYS.wheel)) ??
  (readQueryParam(QUERY_KEYS.mode) === "roulette"
    ? "simple"
    : (parseWheelStyle(readLocalStorage(WHEEL_STYLE_STORAGE_KEY)) ?? "simple"));

/** URL に載せる値。ルーレット以外のモードと既定のシンプルでは載せない（共有 URL を短く保つ） */
export const wheelStyleQuery = (isRouletteMode: boolean, style: WheelStyle): string | null =>
  isRouletteMode && style === "real" ? style : null;
