import * as THREE from "three";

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
export const createTurfTexture = (base: string, stripe: string, repeat: [number, number], stripes = 2) => {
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
export const createGroundTexture = (repeat: [number, number]) => createTurfTexture("#4f7a35", "#5a8740", repeat, 1);

const silkAccents = ["#ffffff", "#111111", "#ffd23f", "#e53935", "#1e88e5", "#43a047"];
const lightSilks = ["#fff9ed", "#bcdfef", "#f5ddb1", "#fffdfa", "#f0d9e9", "#cdebdc"];
const darkSilks = ["#14223a", "#81213e", "#114338", "#44265a", "#183e6c", "#821d2d"];
const printContrast = 2.5;
const luminance = (c: THREE.Color) => c.r * 0.213 + c.g * 0.715 + c.b * 0.072;
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The cap keeps the original colour. Carry its deeper dye on the body or
 * on both sleeves and the chest print, even with custom runner colours. */
export function racingColours(color: string, seed: number) {
  const cloth = new THREE.Color(color);
  const { h, s, l } = cloth.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  if (s > 0.24 && l > 0.32) {
    cloth.setHSL(h, Math.min(0.85, s * 0.92), Math.min(l, 0.41 + 0.16 * (l - 0.5)), THREE.SRGBColorSpace);
  }
  const dye = "#" + cloth.getHexString();
  // Measure the same 8-bit colour the texture and badge will receive.
  const y = luminance(cloth.set(dye));
  // Pick the panel layout independently of the chest and sleeve motifs.
  const roll = Math.imul(seed ^ (seed >>> 16), 0x9e3779b1) >>> 0;
  const layout = roll >>> 29;
  const pale = lightSilks[(roll >>> 21) % lightSilks.length];
  const ink = darkSilks[(roll >>> 18) % darkSilks.length];
  const accent = silkAccents[(seed >>> 6) % silkAccents.length];
  const paleY = luminance(new THREE.Color(pale));
  const inkY = luminance(new THREE.Color(ink));
  const lightPrint = contrast(y, paleY) >= printContrast ? pale : "#ffffff";
  // Keep each motif legible on an 18-pixel badge. Very light yellows and
  // greens need a dark print, even if another light silk was drawn.
  const trim =
    contrast(y, luminance(new THREE.Color(accent))) >= printContrast
      ? accent
      : contrast(y, inkY) >= printContrast
        ? ink
        : "#fff9ed";
  const canPrintOnWhite = contrast(y, 1) >= printContrast;
  if (layout < 2 && canPrintOnWhite) {
    return { cloth: lightPrint, trim: dye, sleeve: dye, sleeveTrim: trim };
  }
  if (layout === 2) {
    const light = contrast(paleY, luminance(new THREE.Color(trim))) >= printContrast;
    return { cloth: dye, trim, sleeve: trim, sleeveTrim: light ? pale : dye };
  }
  if (layout <= 4 && y < 0.59) {
    // Solve for stripe luminance on a pale sleeve, allowing for 8-bit rounding.
    const stripeY = (paleY + 0.05) / (printContrast + 0.05) - 0.05;
    const scale = y > stripeY ? stripeY / y : 1;
    return { cloth: dye, trim, sleeve: pale, sleeveTrim: "#" + cloth.multiplyScalar(scale).getHexString() };
  }
  if (layout === 5 && canPrintOnWhite) {
    return { cloth: dye, trim, sleeve: dye, sleeveTrim: lightPrint };
  }
  return (seed >>> 7) & 1
    ? { cloth: dye, trim, sleeve: dye, sleeveTrim: trim }
    : { cloth: dye, trim, sleeve: trim, sleeveTrim: dye };
}

const SILK_WAIST = 309;
/** The body wraps from the centre back over the side seams to the centre front.
 * Each sleeve runs from the shoulder to the elastic cuff on the same atlas. */
export const createSilkTexture = (silks: ReturnType<typeof racingColours>, pattern: number) => {
  const size = 512,
    waist = SILK_WAIST;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = silks.cloth;
  ctx.fillRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, size, waist);
  ctx.clip();
  ctx.fillStyle = ctx.strokeStyle = silks.trim;
  const panel = (coords: number[][]) => {
    ctx.beginPath();
    ctx.moveTo(coords[0][0], coords[0][1]);
    for (const [x, y] of coords.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
  };
  const star = (cx: number, cy: number, r: number) =>
    panel(
      Array.from({ length: 10 }, (_, i) => {
        const a = (Math.PI * i) / 5,
          d = r * (i % 2 ? 0.42 : 1);
        return [cx + d * Math.sin(a), cy - d * Math.cos(a)];
      })
    );
  switch ((pattern ^ (pattern >>> 13)) % 10) {
    case 0: // A continuous sash across the chest and back.
      panel([
        [-16, 36],
        [0, 2],
        [256, 242],
        [512, 2],
        [528, 36],
        [256, 310],
      ]);
      break;
    case 1:
      ctx.fillRect(0, 103, size, 65);
      ctx.fillRect(0, 184, size, 21);
      break;
    case 2:
      for (let x = -64; x < size; x += 128) {
        panel([
          [x, 152],
          [x + 64, 40],
          [x + 128, 152],
          [x + 64, 264],
        ]);
      }
      break;
    case 3:
      ctx.fillRect(0, 0, size / 4, waist);
      ctx.fillRect(size / 2, 0, size / 4, waist);
      break;
    case 4:
      for (let x = -128; x < size; x += 256) {
        panel([
          [x, 48],
          [x + 128, 154],
          [x + 256, 48],
          [x + 256, 109],
          [x + 128, 221],
          [x, 109],
        ]);
      }
      break;
    case 5:
      for (let row = 0; row < 4; row++)
        for (let col = row % 2; col < 8; col += 2) {
          ctx.fillRect(col * 64, row * 78, 64, 78);
        }
      break;
    case 6:
      for (const x of [0, 256, 512]) star(x, 149, 101);
      break;
    case 7:
      for (let x = -32; x < size; x += 128) ctx.fillRect(x, 0, 64, waist);
      break;
    case 8:
      for (let row = 0; row < 3; row++)
        for (let col = 0; col < 6; col++) {
          ctx.beginPath();
          ctx.arc(19 + (col * size) / 6 + (row % 2) * 42, 52 + row * 98, 25, 0, 2 * Math.PI);
          ctx.fill();
        }
      break;
    case 9:
      ctx.fillRect(0, 0, size, 70);
      for (const x of [0, 256, 512]) {
        panel([
          [x - 96, 53],
          [x + 96, 53],
          [x, 179],
        ]);
      }
      break;
  }
  // Side panels, lapped zip front, and a tucked waist.
  const seam = (x: number, y: number, h: number) => {
    ctx.fillStyle = "rgba(20,14,21,0.20)";
    ctx.fillRect(x - 2, y, 3, h);
    ctx.fillStyle = "rgba(255,247,230,0.38)";
    for (let i = 3; i < h; i += 6) ctx.fillRect(x + 2, y + i, 1, 3);
  };
  for (const x of [128, 384]) seam(x, 0, waist);
  seam(253, 0, waist);
  seam(261, 0, waist);
  const shade = ctx.createLinearGradient(0, 0, 0, waist);
  shade.addColorStop(0, "rgba(12,9,14,0.5)");
  shade.addColorStop(0.17, "rgba(22,12,18,0.0)");
  shade.addColorStop(0.67, "rgba(22,12,18,0.0)");
  shade.addColorStop(1, "rgba(23,13,27,0.38)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, waist);
  ctx.restore();

  ctx.fillStyle = silks.sleeve;
  ctx.fillRect(0, waist, size, size - waist);
  ctx.fillStyle = silks.sleeveTrim;
  const sleeve = (pattern >>> 15) % 6;
  if (sleeve === 0) {
    for (const x of [128, 384]) ctx.fillRect(x - 52, waist, 104, 200);
  } else if (sleeve === 1) {
    for (const x of [128, 384]) star(x, waist + 46, 38);
    ctx.fillRect(0, waist + 147, size, 17);
  } else if (sleeve === 2) {
    for (let i = 0; i < 3; i++) ctx.fillRect(0, waist + 37 + 45 * i, size, 22);
  } else if (sleeve !== 3) {
    ctx.fillRect(0, waist + 58, size, 25);
    if (sleeve === 4) ctx.fillRect(0, waist + 93, size, 19);
  }
  ctx.fillRect(0, 490, size, 22);
  ctx.fillStyle = "rgba(6,6,17,0.33)";
  ctx.fillRect(0, 489, size, 2);
  seam(256, waist, 200);
  const texture = toTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
};

/** Project the front panel and both sleeves of the actual jacket onto
 * the running-order graphic once, while the horse is being dressed. */
export function createSilkBadge(atlas: HTMLCanvasElement) {
  const { canvas, ctx } = makeCanvas(88, 88);
  ctx.scale(4, 4);
  ctx.imageSmoothingQuality = "high";
  const jacket = new Path2D("M8 2 Q11 5 14 2 L18 4 L21 18 L18 19 L16 10 L16 20 L6 20 L6 10 L4 19 L1 18 L4 4 Z");
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(5,10,15,.9)";
  ctx.lineWidth = 2.2;
  ctx.stroke(jacket);
  ctx.clip(jacket);
  ctx.drawImage(atlas, 128, 0, 256, SILK_WAIST, 5.5, 2, 11, 18);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(11 + side * 4.9, 3);
    ctx.rotate(-side * 0.2);
    ctx.drawImage(atlas, side < 0 ? 64 : 320, SILK_WAIST, 128, atlas.height - SILK_WAIST, -2.15, -1, 4.3, 17.5);
    ctx.restore();
  }
  ctx.lineWidth = 0.92;
  ctx.strokeStyle = "rgba(255,255,255,.78)";
  ctx.stroke(jacket);
  return canvas;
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

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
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
