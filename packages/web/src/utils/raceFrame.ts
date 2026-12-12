// JRA の枠色（1 白 2 黒 3 赤 4 青 5 黄 6 緑 7 橙 8 桃）
export const FRAME_COLORS = [
  { bg: "#ffffff", fg: "#111" },
  { bg: "#111111", fg: "#fff" },
  { bg: "#e53935", fg: "#fff" },
  { bg: "#1e63d6", fg: "#fff" },
  { bg: "#fdd835", fg: "#111" },
  { bg: "#2e9d47", fg: "#fff" },
  { bg: "#fb8c00", fg: "#111" },
  { bg: "#f48fb1", fg: "#111" },
];

/** 馬番 → 枠番（9 頭以上は外枠から 2 頭ずつ入る JRA 方式） */
export const frameNumber = (horseNumber: number, fieldSize: number): number => {
  if (fieldSize <= 8) return horseNumber;
  const base = Math.floor(fieldSize / 8);
  const extra = fieldSize % 8;
  let cumulative = 0;
  for (let frame = 1; frame <= 8; frame += 1) {
    cumulative += base + (frame > 8 - extra ? 1 : 0);
    if (horseNumber <= cumulative) return frame;
  }
  return 8;
};
