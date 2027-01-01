import { CanvasTexture } from "three";

const width = 1024;
const height = 768;

function sheet() {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const unavailable = ctx === null;
  if (unavailable) throw new Error("Missing canvas for cue paper");
  return ctx;
}

function pulp(ctx: CanvasRenderingContext2D, random: () => number) {
  // パルプの大きな濃淡、紙の目、微細なざらつきを違う縮尺で重ねる。
  const noise = sheet();
  for (const [scale, opacity] of [
    [64, 1],
    [12, 0.49],
    [3, 0.39],
    [1, 0.29],
  ]) {
    const w = Math.ceil(width / scale);
    const h = Math.ceil(height / scale);
    noise.canvas.width = w;
    noise.canvas.height = h;
    const grain = noise.createImageData(w, h);
    for (let i = 0; i < grain.data.length; i += 4) {
      const value = 77 + random() * 100;
      grain.data[i] = grain.data[i + 1] = grain.data[i + 2] = value;
      grain.data[i + 3] = 255;
    }
    noise.putImageData(grain, 0, 0);
    ctx.globalAlpha = opacity;
    ctx.drawImage(noise.canvas, 0, 0, w, h, 0, 0, width, height);
  }
  ctx.globalAlpha = 1;
  fibres(ctx, random, 7100, 0.38);
}

function fibres(ctx: CanvasRenderingContext2D, random: () => number, count: number, alpha: number) {
  for (const tone of [30, 231]) {
    ctx.strokeStyle = `rgba(${tone},${tone},${tone},${alpha})`;
    ctx.lineWidth = tone === 30 ? 0.77 : 0.6;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const x = random() * width;
      const y = random() * height;
      const dx = (0.5 - random()) * (3 + 18 * random());
      const dy = (0.5 - random()) * (2 + 10 * random());
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 0.52 * dx, y + 0.47 * dy + (random() - 0.5) * 3, x + dx, y + dy);
    }
    ctx.stroke();
  }
}

// 細かな折れ筋は色と高さで位置をそろえ、インクの下にも陰影をつなげる。
function crease(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  bow: number,
  strength: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineCap = "round";
  for (const [offset, weight, alpha] of [
    [5, 21, 0.15],
    [-4, 9, 0.26],
    [1, 7, 0.38],
    [0, 1.7, 0.55],
    [-1.8, 1.7, 0.56],
  ]) {
    const shade = offset < 0 ? "255,255,255" : "10,10,10";
    const fade = ctx.createLinearGradient(0, 0, length, 0);
    fade.addColorStop(0, `rgba(${shade},${strength * alpha})`);
    const crumpled = Math.abs(bow) >= 5;
    if (crumpled) {
      const gap = 0.44 + 0.18 * Math.sin(y);
      fade.addColorStop(gap, `rgba(${shade},0)`);
      fade.addColorStop(gap + 0.17, `rgba(${shade},${strength * alpha * 0.5})`);
    }
    fade.addColorStop(1, `rgba(${shade},0)`);
    ctx.lineWidth = weight;
    ctx.strokeStyle = fade;
    ctx.beginPath();
    ctx.moveTo(0, offset);
    ctx.bezierCurveTo(length * 0.22, bow + offset, length * 0.62, -bow * 0.39 + offset, length, 0);
    ctx.stroke();
  }
  ctx.restore();
}

function smudge(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, opacity: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const rub = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  rub.addColorStop(0, `rgba(88,69,52,${opacity})`);
  rub.addColorStop(1, "rgba(88,69,52,0)");
  ctx.fillStyle = rub;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function binding(ctx: CanvasRenderingContext2D, random: () => number) {
  // tools/news/build.py の cue() にある14本のリングと紙面の交点（mm）。
  const y = ((5 + 13 * Math.sqrt(1 - (6.5 / 14) ** 2)) * height) / 300;
  for (let i = 0; i < 14; i++) {
    const x = ((18 + i * 28) * width) / 400;
    smudge(ctx, x, y - 3, 19, 23, 0.24);
    smudge(ctx, x - 2, y / 2, 12, y, 0.13);
    const wear = random() * 1.35;
    crease(ctx, x, y, -1.7 + random() * 0.4, 14 + wear * 12, 2, 0.42);
    ctx.beginPath();
    ctx.ellipse(x, y - wear, 6.8 + 0.33 * random(), 7.8 + wear, 0, 0, 2 * Math.PI);
    ctx.strokeStyle = "#fffef8";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#4a4138";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, y - 2 - wear, 6.1, 6.4 + wear, 0, 0, 2 * Math.PI);
    ctx.fillStyle = "#1c1b1a";
    ctx.fill();
  }
}

function makePaper() {
  let state = 62713;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const relief = sheet();
  pulp(relief, random);
  // 人差し指と小指の付近に集まったヨレ。左右の握り方に合わせて曲がり方を変える。
  crease(relief, 0, 286, 0.35, 154, -9, 0.74);
  crease(relief, 0, 312, 0.04, 71, 6, 0.37);
  crease(relief, 0, 409, -0.16, 83, 7, 0.33);
  crease(relief, 0, 489, -0.25, 138, 10, 0.62);
  crease(relief, 0, 501, 0.39, 67, -5, 0.36);
  crease(relief, width, 276, 2.76, 86, -6, 0.31);
  crease(relief, width, 331, 3.5, 164, -12, 0.75);
  crease(relief, width, 378, 3.2, 108, -7, 0.46);
  crease(relief, width, 467, 3.14, 68, 8, 0.39);
  crease(relief, width, 496, 2.77, 135, -8, 0.58);
  crease(relief, width, 505, 2.5, 69, 6, 0.41);
  const paper = sheet();
  const pixels = relief.getImageData(0, 0, width, height);
  const tooth = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const horizontal = Math.min(y, height - 1 - y);
    for (let x = 0; x < width; x++) {
      const i = 4 * (x + y * width);
      const edge = Math.min(horizontal, x, width - 1 - x);
      const fade = Math.max(0, 1 - edge / 24);
      const scuff = fade * fade * fade * (18 + random() * 24);
      tooth[x + y * width] = pixels.data[i];
      const shade = 242 + (pixels.data[i] - 127) * 0.31 - scuff;
      pixels.data[i] = shade;
      pixels.data[i + 1] = shade - 2;
      pixels.data[i + 2] = shade - 8 - scuff * 0.18;
    }
  }
  paper.putImageData(pixels, 0, 0);
  for (const edge of [0, width]) {
    smudge(paper, edge, 410, 145, 246, 0.11);
    smudge(paper, edge, height, 116, 103, 0.09);
  }
  binding(paper, random);
  return { paper: paper.canvas, relief: relief.canvas, tooth };
}

// 秒数を書き換えるたびに、紙目や指の当たる場所が動くのを防ぐ。
let cached: ReturnType<typeof makePaper> | undefined;
const stock = () => (cached ??= makePaper());

export function drawCuePaper(ctx: CanvasRenderingContext2D, random: () => number) {
  ctx.drawImage(stock().paper, 0, 0, ctx.canvas.width, ctx.canvas.height);
  // 紙をめくっても束全体に付いた折れ癖は残る。各ページの縁の擦れと指の跡だけを変える。
  for (const edge of [0, width]) {
    const left = edge === 0;
    const sign = left ? 1 : -1;
    const inward = left ? 0 : Math.PI;
    for (let i = 0; i < 14; i++) {
      smudge(ctx, edge + sign * random() * 86, 265 + random() * 295, 16 + random() * 45, 5 + random() * 18, 0.105);
    }
    crease(
      ctx,
      edge,
      177 + random() * 441,
      inward + random() * 1.6 - 0.8,
      80 + random() * 122,
      13 * random() - 5,
      0.23
    );
    const corner = 29 + random() * 78;
    const slope = 0.58 + random() * 0.51;
    crease(ctx, edge, height - corner, inward + sign * slope, corner * 2.6, random() * 9 - 4, 0.16 + random() * 0.27);
    crease(
      ctx,
      edge + sign * random() * 242,
      0,
      inward + sign * (0.61 + random() * 0.66),
      145 + random() * 180,
      12 * random(),
      0.23
    );
  }
}

// 紙の谷ではインクが途切れる。繊維と無関係な白点を撒くと、拡大したとき
// にザラつきが文字の輪郭や紙の凹凸から浮いて見える。
export function dryMarker(ctx: CanvasRenderingContext2D) {
  const { tooth } = stock();
  const top = 88;
  const stamp = ctx.getImageData(0, top, width, height - top);
  const pixels = stamp.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const value = pixels[i];
    const paper = value >= 183;
    if (paper) continue;
    const fiber = tooth[top * width + (i >> 2)];
    const dry = Math.max(0, 112 - fiber);
    const fade = Math.min(1, Math.max(0, (value - 10) * 0.11));
    const scatter = fade * ((126 - fiber) * 0.225 + Math.min(63, dry * dry * 0.054));
    pixels[i] += scatter;
    pixels[i + 1] += scatter;
    pixels[i + 2] += scatter * 0.94;
  }
  ctx.putImageData(stamp, 0, top);
}

let board: HTMLCanvasElement | undefined;

export function createCueCover() {
  if (!board) {
    const back = sheet();
    let state = 93455;
    const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    back.fillStyle = "#f3e9d9";
    back.fillRect(0, 0, width, height);
    back.globalAlpha = 0.32;
    back.drawImage(stock().relief, 0, 0);
    back.globalAlpha = 1;
    fibres(back, random, 11900, 0.19);
    for (const edge of [0, width]) {
      smudge(back, edge, 382, 141, 244, 0.16);
      smudge(back, edge, height, 82, 132, 0.19);
      crease(back, edge, height - 54, edge ? 2.2 : 0.91, 86, 3, 0.29);
    }
    board = back.canvas;
  }
  const texture = new CanvasTexture(board);
  texture.anisotropy = 4;
  return texture;
}

export function createCuePaperBump() {
  return new CanvasTexture(stock().relief);
}
