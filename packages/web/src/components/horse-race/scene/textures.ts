import * as THREE from "three";
import { drawAvatarBadge } from "./githubAvatar";

// three.js 用のテクスチャを Canvas で手続き生成する（外部アセットなし）

const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas not available");
  return { canvas, ctx };
};

const toTexture = (canvas: HTMLCanvasElement, repeat?: [number, number]) => {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat[0], repeat[1]);
  }
  return texture;
};

/** 芝（刈り込みの縞模様 + ノイズ） */
export const createTurfTexture = (
  base: string,
  stripe: string,
  repeat: [number, number],
  stripes = 2
) => {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = stripe;
  const w = size / (stripes * 2);
  for (let i = 0; i < stripes; i += 1) {
    ctx.fillRect(i * w * 2, 0, w, size);
  }
  // 芝目のノイズ
  for (let i = 0; i < 9000; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const light = Math.random() < 0.5;
    ctx.fillStyle = light ? "rgba(255,255,220,0.07)" : "rgba(0,30,0,0.09)";
    ctx.fillRect(x, y, 1, 2 + Math.random() * 2);
  }
  return toTexture(canvas, repeat);
};

/** 遠景の地面（ややくすんだ芝） */
export const createGroundTexture = (repeat: [number, number]) =>
  createTurfTexture("#4f7a35", "#5a8740", repeat, 1);

/** The upper part of the atlas wraps the jacket. The sleeve panels have their
 * own colours and bands, with a narrow cuff at the wrist. */
export const createSilkTexture = (color: string, pattern: number, accent: string, avatar?: CanvasImageSource) => {
  const size = 512, waist = 309;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, size, waist); ctx.clip();
  ctx.fillStyle = ctx.strokeStyle = accent;
  const panel = (coords: number[][]) => {
    ctx.beginPath(); ctx.moveTo(coords[0][0], coords[0][1]);
    for (const [x, y] of coords.slice(1)) ctx.lineTo(x, y);
    ctx.closePath(); ctx.fill();
  };
  switch (pattern % 6) {
    case 0: // A continuous sash across the chest and back.
      panel([[-16, 36], [0, 2], [256, 242], [512, 2], [528, 36], [256, 310]]);
      break;
    case 1:
      ctx.fillRect(0, 100, size, 53); ctx.fillRect(0, 164, size, 15);
      break;
    case 2:
      for (let x = -64; x < size; x += 128) {
        panel([[x, 152], [x + 64, 40], [x + 128, 152], [x + 64, 264]]);
      }
      break;
    case 3:
      ctx.fillRect(0, 0, size / 4, waist); ctx.fillRect(size / 2, 0, size / 4, waist);
      break;
    case 4:
      for (let x = -128; x < size; x += 256) {
        panel([[x, 48], [x + 128, 154], [x + 256, 48], [x + 256, 109], [x + 128, 221], [x, 109]]);
      }
      break;
    default:
      for (let row = 0; row < 4; row++) for (let col = row % 2; col < 8; col += 2) {
        ctx.fillRect(col * 64, row * 78, 64, 78);
      }
  }
  // Topstitching follows the real side seams independently of the printed motif.
  for (const x of [128, 384]) {
    ctx.fillStyle = "rgba(20,14,21,0.15)"; ctx.fillRect(x - 2, 0, 3, waist);
    ctx.fillStyle = "rgba(255,247,230,0.3)";
    for (let y = 3; y < waist; y += 6) ctx.fillRect(x + 2, y, 1, 3);
  }
  if (avatar) drawAvatarBadge(ctx, avatar, size / 2, 142, 60);
  ctx.restore();
  const contrastSleeve = ((pattern >>> 4) & 1) === 0;
  ctx.fillStyle = contrastSleeve ? accent : color;
  ctx.fillRect(0, waist, size, size - waist);
  ctx.fillStyle = contrastSleeve ? color : accent;
  ctx.fillRect(0, waist + 58, size, 25);
  if (pattern & 2) ctx.fillRect(0, waist + 93, size, 19);
  ctx.fillRect(0, 484, size, 28);
  const texture = toTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
};

/** One side of the breeches, mirrored across the saddle by their UVs. */
export function createBreechesTexture() {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = "#e0ded9";
  ctx.beginPath();
  ctx.moveTo(0, 66); ctx.bezierCurveTo(91, 67, 167, 86, 242, 119);
  ctx.lineTo(242, 108); ctx.bezierCurveTo(165, 74, 91, 55, 0, 54);
  ctx.fill();
  const seam = new Path2D();
  seam.moveTo(157, 76); seam.bezierCurveTo(159, 119, 174, 143, 194, 159);
  seam.bezierCurveTo(259, 209, 345, 235, 397, 310);
  seam.quadraticCurveTo(420, 346, 417, 405);
  const pocket = new Path2D();
  pocket.moveTo(101, 93); pocket.quadraticCurveTo(133, 105, 155, 116);
  pocket.quadraticCurveTo(151, 135, 141, 141);
  const knee = new Path2D();
  knee.moveTo(452, 284); knee.bezierCurveTo(419, 276, 390, 283, 387, 309);
  knee.bezierCurveTo(382, 339, 400, 371, 439, 401);
  knee.lineTo(506, 418); knee.lineTo(506, 284); knee.closePath();
  ctx.fillStyle = "#f1eeea";
  ctx.fill(knee);
  for (const detail of [knee, seam, pocket]) {
    ctx.setLineDash([]);
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = "#c7c4c2";
    ctx.stroke(detail);
    ctx.setLineDash([2, 3]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#fafafa";
    ctx.stroke(detail);
  }
  return toTexture(canvas);
}

/** 馬名ラベル（スプライト用） */
export const createNameLabelTexture = (num: number, name: string, color: string) => {
  const { canvas, ctx } = makeCanvas(512, 112);
  const label = name.length > 14 ? `${name.slice(0, 13)}…` : name;
  ctx.fillStyle = "rgba(10,8,25,0.72)";
  roundRect(ctx, 4, 8, 504, 96, 48);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(56, 56, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 44px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), 56, 58);
  ctx.textAlign = "left";
  ctx.font = "bold 46px sans-serif";
  ctx.fillText(label, 108, 58, 390);
  return toTexture(canvas);
};

const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

/** 看板（文字入り） */
export const createSignTexture = (text: string, bg: string, fg: string) => {
  const { canvas, ctx } = makeCanvas(512, 96);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = fg;
  ctx.font = "bold 54px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 52, 480);
  return toTexture(canvas);
};

/** 柔らかい丸（パーティクル用） */
export const createSoftDotTexture = () => {
  const { canvas, ctx } = makeCanvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.6)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return toTexture(canvas);
};
