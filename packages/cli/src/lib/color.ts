import { COLORS, getColorBrightness } from "@tainakanchu/roulette-core";

/** パレットの Hex を、どの端末でも読みやすい基本色名に寄せる */
export const toTerminalColor = (hex: string): string => {
  if (getColorBrightness(hex) > 200) return "yellow";
  const rgb = hex.replace("#", "").match(/.{2}/g);
  if (!rgb || rgb.length < 3) return "white";
  const r = parseInt(rgb[0], 16);
  const g = parseInt(rgb[1], 16);
  const b = parseInt(rgb[2], 16);
  if (r > g && r > b) return "red";
  if (g > r && g > b) return "green";
  if (b > r && b > g) return "blue";
  return "cyan";
};

/** 項目 index ごとの表示色 */
export const colorForIndex = (index: number): string =>
  toTerminalColor(COLORS[index % COLORS.length]);
