const toHex = (value: number) =>
  Math.round(value * 255)
    .toString(16)
    .padStart(2, "0");

const hslToHex = (hue: number, saturation: number, lightness: number) => {
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return lightness - saturation * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return `#${toHex(channel(0))}${toHex(channel(8))}${toHex(channel(4))}`;
};

/**
 * 選択肢の色。2D ルーレットの配色は淡い色や近い色が続くので、照明の当たる皿の上でも見分けられるよう、
 * 黄金角ずつ色相をずらして明るさも変える（どの 8 個を取り出しても似た色が並びにくい）。
 */
export const optionColor = (option: number): string =>
  hslToHex((348 + option * 137.508) % 360, 0.9, [0.56, 0.44, 0.66][option % 3]);
