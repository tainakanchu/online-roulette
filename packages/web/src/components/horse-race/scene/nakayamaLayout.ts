import { FINISH_S } from "../../../utils/trackPath";

// 地理院写真の芝直線を +X、馬場内を +Z とする。単位は m。換算は tools/bake_nakayama.py。
export const STANDS = { start: FINISH_S - 255, end: FINISH_S + 60, front: -34 };
export const VISION_BASES = [
  { x: FINISH_S - 48, z: 92 },
  { x: FINISH_S - 206, z: 110 },
] as const;

// GLB は周回路の長径が 90 m、観覧席が -Z。現地の約 61 m に合わせ、観覧席を本館に向ける。
// 高さは建物・手すり・人の寸法を維持する。歩行距離と間隔は変換後の実寸で計算する。
export const PADDOCK = { x: FINISH_S - 55, z: -124, scale: 0.68, yaw: Math.PI };
