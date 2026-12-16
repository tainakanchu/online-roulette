import { MathUtils } from "three";

// 中山のマルチ画面ターフビジョンの発光面（m）。
// https://www.jra.go.jp/facilities/race/nakayama/rcmap/
export const VISION_WIDTH = 40.8;
export const VISION_HEIGHT = 9.6;
export const VISION_CENTER_Y = 7.35;
// モデル上で発光面から手前に張り出す上庇と左右の枠。外装の前端と落ちる影をそろえる。
export const VISION_HOOD_DEPTH = 0.385;
export const VISION_REVEAL_DEPTH = 0.236;

// 左側は16:9の入線映像。狭い端末では確定後だけ右側の馬名と着順を大きく映す。
export const VISION_VIDEO_WIDTH = (VISION_HEIGHT * 16) / 9;
// 着順欄側のスタンドから撮影。画面右がワールド座標の -X 方向。
// 高さは手前の監視台の日傘が勝ち時計に重ならず、通路の奥行きも見える位置。
export const BOARD_CAMERA = { right: 18.6, y: 17.5, z: -13, aimY: VISION_CENTER_Y - 0.55 } as const;
export function boardFrame(
  aspect: number,
  width: number,
  shotSeconds: number,
  confirmedSeconds: number,
  depth: number
) {
  const fill = 0.86 + 0.075 * MathUtils.smootherstep(shotSeconds, 0, 3.4);
  const crop = width < 620 ? VISION_VIDEO_WIDTH * MathUtils.smootherstep(confirmedSeconds, 0, 1.55) : 0;
  // 板の中心を狙うと手前の確定欄が大きく映り、画面からはみ出す。
  // 外枠を含む両端を見込む角度の二等分線を、パンの全区間で光軸に合わせる。
  const halfWidth = VISION_WIDTH / 2 + 0.55;
  const left = Math.atan2(crop - halfWidth - BOARD_CAMERA.right, depth);
  const right = Math.atan2(halfWidth - BOARD_CAMERA.right, depth);
  const yaw = (left + right) / 2;
  const distance = depth / Math.cos(yaw);
  return {
    shift: BOARD_CAMERA.right + depth * Math.tan(yaw),
    height: Math.max(VISION_HEIGHT + 5, (2 * distance * Math.tan((right - left) / 2)) / (fill * aspect)),
  };
}
