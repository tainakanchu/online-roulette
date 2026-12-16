import { numberInk } from "../broadcastGraphics";
import { PHOTO_HEIGHT, PHOTO_WIDTH } from "./photoFinish";
import { VISION_HEIGHT, VISION_WIDTH } from "./visionDimensions";
import { drawNumerals } from "./visionNumerals";
import type { PhotoMark, VisionInfo, VisionState } from "./turfVision";

// 左は 16:9 の映像。中山の確定板に合わせ、右端に縦の着順・着差を並べる。
// https://ys223.blogspot.com/2019/04/blog-post_21.html
export const VIDEO_WIDTH = PHOTO_WIDTH;
export const BOARD_HEIGHT = PHOTO_HEIGHT;
export const BOARD_WIDTH = Math.round((BOARD_HEIGHT * VISION_WIDTH) / VISION_HEIGHT);
const CARD = 800;
const RANKS = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"];
const WHITE = "#ecf1fa",
  YELLOW = "#ffda1f",
  BLACK = "#04060a";
const FONT = 'Arial, "Hiragino Sans", "Noto Sans JP", "Noto Sans TC", sans-serif';

export function visionRows(info: VisionInfo, state: VisionState) {
  return RANKS.map((rank, i) => {
    const entry = info.entries[state.placings[i]];
    // 着差は当該馬と、その直後に入線した馬の間に表示する
    const next = info.entries[state.placings[i + 1]];
    const margin = i + 1 < RANKS.length && entry && next ? state.margins[i] : undefined;
    const time = i === 0 ? state.finalTime : state.times[i];
    return { rank, entry, margin, time: entry ? time : undefined };
  });
}

/** 接戦で鼻先が同じ位置に集まっても、番号札同士や画面の縁にかからないようにする。 */
export function photoTags(marks: PhotoMark[]) {
  const tags = marks.filter(m => m.x >= 0 && m.x <= 1).sort((a, b) => a.x - b.x);
  const pitch = 54;
  let previous = -pitch / 2;
  return tags.map(({ index, x }, i) => {
    const nose = x * VIDEO_WIDTH;
    const right = VIDEO_WIDTH - pitch * (tags.length - i - 0.5);
    const center = Math.min(right, Math.max(previous + pitch, nose));
    previous = center;
    return { index, nose, center };
  });
}

/** 画面比率が変わっても入線写真の縦横比を保つ。 */
export function finishFrameScale(width: number, height: number) {
  const ratio = width / height / (VIDEO_WIDTH / BOARD_HEIGHT);
  return { x: Math.min(1, 1 / ratio), y: Math.min(1, ratio) };
}

export function drawVisionBoard(ctx: CanvasRenderingContext2D, info: VisionInfo | null, state: VisionState) {
  ctx.fillStyle = BLACK;
  ctx.fillRect(0, 0, BOARD_WIDTH - VIDEO_WIDTH, BOARD_HEIGHT);
  if (!info) return;
  const { labels } = info;
  const rows = visionRows(info, state);
  const live = state.mode === "live";
  const judging = state.mode === "photo" || state.photo;
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const text = (
    value: string,
    x: number,
    y: number,
    size: number,
    width: number,
    color = WHITE,
    align: CanvasTextAlign = "center",
    spacing = 0
  ) => {
    ctx.fillStyle = color;
    // 横線が密な「確定」「馬場」や馬名でも、発光後に字の内側がつぶれない太さ。
    ctx.font = `500 ${size}px ${FONT}`;
    ctx.letterSpacing = `${spacing}px`;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, width);
  };
  const digits = (
    value: string,
    x: number,
    y: number,
    height: number,
    width: number,
    color = YELLOW,
    align: "center" | "right" = "center"
  ) => {
    if (!drawNumerals(ctx, value, x, y, height, width, color, align)) {
      text(value, x, y + 2, height / 0.72, width, color, align, 2);
    }
  };
  // 着差は前後の馬の中間に置く。分数だけを上下にずらし、整数部と区別する。
  const gap = (value: string, y: number) => {
    const parts = /^(?:(\d+) )?(\d)\/(\d)$/.exec(value);
    if (!parts) return digits(value, 464, y, 45, 272);
    const [, whole, above, below] = parts;
    const middle = whole ? 500 : 464;
    if (whole) digits(whole, 405, y, 51, 87);
    digits(above, middle - 33, y - 11, 38, 49);
    text("⁄", middle, y, 73, 61, YELLOW);
    digits(below, middle + 33, y + 11, 38, 49);
  };
  ctx.save();
  ctx.textBaseline = "middle";

  // 中央の出馬表は最大 18 頭。ゴール後は右の着順と馬名が横一列に並ぶ。
  rect(6, 4, CARD - 12, 76, "#005a3d");
  text(info.title, CARD / 2, 45, 56, CARD - 42, WHITE, "center", 4);
  if (live) {
    const columns = info.entries.length > 9 ? 2 : 1;
    const count = Math.ceil(info.entries.length / columns);
    const step = 410 / Math.max(5, count);
    const width = CARD / columns;
    info.entries.forEach((entry, index) => {
      const x = Math.floor(index / count) * width + 12;
      const y = 84 + ((index % count) + 0.5) * step;
      rect(x, y - step * 0.43, step, step * 0.86, entry.color);
      text(String(entry.number), x + step / 2, y + 2, step * 0.8, step * 0.95, numberInk(entry.color));
      text(entry.name, x + step + 12, y + 2, step * 0.77, width - step - 40, WHITE, "left");
    });
  } else {
    rows.forEach(({ entry, time }, i) => {
      if (!entry) return;
      const y = 125 + i * 82;
      // 写真判定の番号札と照合できるよう、出馬表の色と馬番を残す。
      if (i) rect(8, y - 42, CARD - 16, 2, "#243039");
      rect(14, y - 32, 71, 64, entry.color);
      text(String(entry.number), 49, y + 4, 62, 65, numberInk(entry.color));
      text(entry.name, 105, y + 3, 60, 426, WHITE, "left", 5);
      if (time) digits(time, CARD - 21, y, 44, 216, "#dce9f1", "right");
    });
  }
  rect(6, 498, CARD - 12, 74, "#0a2d40");
  text(info.surface, 102, 538, 51, 174);
  if (info.distanceMeters) text(`${info.distanceMeters.toLocaleString("en-US")}m`, 322, 538, 59, 246, YELLOW);
  text(labels.going, 539, 538, 42, 141);
  text(info.going, 701, 538, 54, 164, YELLOW);

  ctx.translate(CARD, 0);
  const width = BOARD_WIDTH - VIDEO_WIDTH - CARD;
  rect(0, 0, 4, BOARD_HEIGHT, "#343c42");
  text("中山", 81, 44, 51, 130, WHITE, "center", 6);
  digits(String(info.raceNumber), 224, 42, 56, 116);
  text("R", 311, 45, 60, 58);
  if (state.confirmed || judging || live) {
    const caption = state.confirmed ? labels.official : judging ? labels.photoFinish : labels.live;
    rect(364, 4, width - 372, 76, state.confirmed ? "#df0510" : judging ? "#ba4a01" : "#006545");
    text(caption, 490, 45, 63, width - 393, WHITE, "center", 9);
  }
  rows.forEach(({ rank, entry, margin }, i) => {
    const y = 125 + i * 82;
    ctx.beginPath();
    ctx.arc(77, y, 35, 0, 2 * Math.PI);
    ctx.fillStyle = "#0a49c2";
    ctx.fill();
    text(rank, 77, y + 3, 48, 62, WHITE, "center", 1);
    if (entry) digits(String(entry.number), 226, y, 63, 154);
    if (margin) gap(margin, y + 44);
  });
  rect(10, 495, width - 20, 3, "#465262");
  text(labels.time, 133, 539, 50, 228);
  if (state.finalTime) digits(state.finalTime, 431, 535, 57, 352);
  ctx.restore();
}
