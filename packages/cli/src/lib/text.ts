import stringWidth from "string-width";

/** 端末上の表示幅（全角は 2） */
export const displayWidth = (text: string): number => stringWidth(text);

/** 表示幅で右側を埋める */
export const padEndDisplay = (text: string, width: number): string =>
  text + " ".repeat(Math.max(0, width - displayWidth(text)));

/** 表示幅で左側を埋める */
export const padStartDisplay = (text: string, width: number): string =>
  " ".repeat(Math.max(0, width - displayWidth(text))) + text;

/** 表示幅の最大値 */
export const maxDisplayWidth = (texts: string[]): number =>
  texts.reduce((max, text) => Math.max(max, displayWidth(text)), 0);

const PARTIAL_BLOCKS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

/**
 * 横棒グラフの棒。1 文字を 8 分割して表示する。
 * value が 0 より大きければ最低でも細い棒を出す。
 */
export const renderBar = (value: number, max: number, width: number): string => {
  if (width <= 0 || max <= 0 || value <= 0) return "";
  const eighths = Math.max(1, Math.round((Math.min(value, max) / max) * width * 8));
  const full = Math.floor(eighths / 8);
  return "█".repeat(full) + PARTIAL_BLOCKS[eighths % 8];
};

export const formatPercent = (value: number, total: number): string =>
  total > 0 ? `${((value / total) * 100).toFixed(1)}%` : "0.0%";

export const formatNumber = (value: number): string => value.toLocaleString("en-US");

/** 1st, 2nd, 3rd, 4th, ... 11th, 12th, 13th, 21st */
export const ordinal = (n: number): string => {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
};
