import * as THREE from "three";

// 競馬場コース上の標識（ハロン棒・ゴール板）用テクスチャを手続き生成する。
// 外部画像やフォントファイルは使用せず、Canvas 2D API で直接描画することで
// ネットワーク読み込み待ちやアセットの欠損を防いでいる。

/**
 * 2D Canvas 要素とそのコンテキストを初期化して返す
 */
export const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas not available");
  }
  return { canvas, ctx };
};

/**
 * Canvas から標識用 Three.js テクスチャを生成して共通設定を適用する
 */
export const toSignTexture = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
};

// =============================================================================
// 1. ハロン棒の数字アトラス (createFurlongNumberAtlas)
// =============================================================================

export type FurlongFace = "turf" | "outer" | "dirt";

// The plate fills 94% of its atlas cell. Bake the shadow just inside
// the folded edge so it filters with the digits during a fast pan.
function enamelPlate(ctx: CanvasRenderingContext2D, cell: number, face: FurlongFace) {
  const half = cell / 2,
    r = 0.47 * cell;
  const outer = face === "outer";
  const glaze = ctx.createLinearGradient(0, -r, 0, r);
  glaze.addColorStop(0, outer ? "#a8172a" : "#c3c5be");
  glaze.addColorStop(0.09, outer ? "#c51e32" : "#f2f2eb");
  glaze.addColorStop(0.66, outer ? "#b9162c" : "#ebece6");
  glaze.addColorStop(1, outer ? "#961727" : "#c9cdc2");
  ctx.fillStyle = glaze;
  ctx.fillRect(-half, -half, cell, cell);
  const rim = (radius: number, color: string, width: number) => {
    ctx.beginPath();
    if (face === "dirt") ctx.roundRect(-radius, -radius, 2 * radius, 2 * radius, 0.07 * radius);
    else ctx.arc(0, 0, radius, 0, 2 * Math.PI);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  rim(r - 2, "rgba(39,35,24,0.54)", 4);
  rim(r - 5, "rgba(255,251,227,0.48)", 1.8);
  // Recessed fasteners clear the type on both the square and round signs.
  const d = face === "dirt" ? r - 13 : (r - 11) / Math.SQRT2;
  for (const x of [-d, d])
    for (const y of [-d, d]) {
      ctx.fillStyle = "rgba(34,30,24,0.68)";
      ctx.fillRect(x - 2, y - 2, 4, 5);
      ctx.fillStyle = "#b6b5aa";
      ctx.fillRect(x - 1.5, y - 2, 3, 2.5);
    }
}

/** 同じ距離でも芝の共用区間、外回り専用区間、ダートで色が異なる。
 * 8×8のうち白地の赤数字に36枚、外回りとダートに200m刻みで各10枚を使う。
 * 最下段は支柱などの頂点色をそのまま出せるよう白のまま残す。 */
export function createFurlongNumberAtlas() {
  const size = 2048,
    cell = size / 8;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const repeat = new THREE.Vector2(1 / 8, 1 / 8);
  const cells = Array.from({ length: 56 }, (_, i) => {
    const col = i % 8,
      row = Math.floor(i / 8);
    const outer = i >= 36 && i < 46;
    const number = i < 36 ? i + 1 : 2 * (1 + ((i - 36) % 10));
    ctx.save();
    ctx.translate((col + 0.5) * cell, (row + 0.5) * cell);
    enamelPlate(ctx, cell, outer ? "outer" : i >= 46 ? "dirt" : "turf");
    ctx.fillStyle = outer ? "#faf9f6" : i >= 46 ? "#096aa8" : "#b00f29";
    ctx.font = `700 ${number < 10 ? 225 : 201}px Arial, sans-serif`;
    ctx.translate(0, 13);
    if (number < 10) ctx.scale(1.17, 1);
    ctx.fillText(String(number), 0, 0, cell * 0.708);
    ctx.restore();
    return { offset: new THREE.Vector2(col / 8, (7 - row) / 8), repeat };
  });
  const texture = toSignTexture(canvas);
  return {
    texture,
    cellUv(meters: number, face: FurlongFace = "turf") {
      if (face === "turf") return cells[THREE.MathUtils.clamp(Math.round(meters / 100), 1, 36) - 1];
      const start = face === "outer" ? 36 : 46;
      return cells[start + THREE.MathUtils.clamp(Math.round(meters / 200), 1, 10) - 1];
    },
    dispose() {
      texture.dispose();
    },
  };
}

/** One atlas for the two printed panels either side of the winning post.
 * Changing the runners or updating the odds doesn't require a repaint. */
export function createFinishBanner() {
  const { canvas, ctx } = makeCanvas(1536, 256);
  const texture = toSignTexture(canvas);
  let printed = "";
  function print(round: string, title: string, course: string) {
    const key = JSON.stringify([round, title, course]);
    if (printed === key) return;
    printed = key;
    const paper = ctx.createLinearGradient(0, 0, 0, 128);
    paper.addColorStop(0, "#9daba6");
    paper.addColorStop(0.05, "#dadbd1");
    paper.addColorStop(0.24, "#f6f4ec");
    paper.addColorStop(0.87, "#dfdfd8");
    paper.addColorStop(1, "#9caca3");
    for (const [i, label] of [title, course].entries()) {
      ctx.save();
      ctx.translate(0, i * 128);
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, 1536, 128);
      ctx.fillStyle = "#126c68";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(162, 0);
      ctx.bezierCurveTo(142, 84, 360, 95, 448, 128);
      ctx.lineTo(0, 128);
      ctx.fill();
      ctx.fillStyle = "#94b537";
      ctx.beginPath();
      ctx.moveTo(58, 0);
      ctx.quadraticCurveTo(145, 84, 362, 128);
      ctx.lineTo(249, 128);
      ctx.fill();
      ctx.fillStyle = "#13344c";
      ctx.font = 'bold 72px "Hiragino Sans", "Noto Sans JP", sans-serif';
      ctx.textAlign = "center";
      // The inner rail uprights are 3 m apart. Keep the text within
      // each opening when viewed from the finish camera.
      ctx.fillText(i ? "NAKAYAMA" : round, i ? 634 : 438, 84, i ? 482 : 168);
      ctx.fillText(label, i ? 1230 : 941, 84, i ? 456 : 652);
      // Folded hems and eyelets along the edges of the print.
      for (const y of [10, 118])
        for (let x = 18; x < 1536; x += 150) {
          ctx.fillStyle = "#f8f5ea";
          ctx.fillRect(x - 4, y - 4, 8, 9);
          ctx.fillStyle = "#36504f";
          ctx.fillRect(x - 3, y - 3, 6, 6);
        }
      ctx.restore();
    }
    texture.needsUpdate = true;
  }
  return { texture, print, dispose: () => texture.dispose() };
}

/** Enamel and the mirrored slit on the twin panels of the winning post. */
export const createFinishPostArt = () => {
  const { canvas, ctx } = makeCanvas(384, 768);
  const enamel = ctx.createLinearGradient(0, 0, 0, 768);
  enamel.addColorStop(0, "#102932");
  enamel.addColorStop(0.22, "#336459");
  enamel.addColorStop(0.71, "#21534d");
  enamel.addColorStop(1, "#102c30");
  ctx.fillStyle = enamel;
  ctx.fillRect(0, 0, 384, 768);
  for (const x of [16, 131, 253, 368]) {
    ctx.fillStyle = "#b8b6a2";
    ctx.fillRect(x, 46, 2, 701);
    for (let y = 175; y < 755; y += 137) {
      ctx.fillStyle = "#17242b";
      ctx.fillRect(x - 4, y, 10, 10);
      ctx.fillStyle = "#abc0b9";
      ctx.fillRect(x - 3, y, 8, 6);
    }
  }
  ctx.fillStyle = "#0a242c";
  ctx.fillRect(142, 81, 100, 687);
  ctx.fillStyle = "#d4d9cc";
  for (const x of [144, 236]) ctx.fillRect(x, 80, 5, 688);
  ctx.fillStyle = "#e6e3d3";
  ctx.font = "600 62px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("中", 76, 424);
  ctx.fillText("山", 308, 424);
  const texture = toSignTexture(canvas);
  return { texture, dispose: () => texture.dispose() };
};
