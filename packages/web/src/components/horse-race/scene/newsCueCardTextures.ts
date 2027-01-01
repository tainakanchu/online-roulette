import * as THREE from "three";
import { drawCuePaper, dryMarker } from "./newsCuePaper";
import { drawMarkerLine } from "./newsMarker";

export interface CueCardOptions {
  /** 太マジックで下線を足す行。 */
  accent?: number[];
  /** ページ幅に対する左右それぞれの持ちしろ。 */
  margin?: number;
}

const createSeededRandom = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const createCueCardTexture = (lines: string[], options?: CueCardOptions): THREE.CanvasTexture => {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 768;
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas not available");
  const page = lines.join(" ").replace(/\d/g, "0");
  const seed = Array.from(page).reduce((s, key) => Math.imul(s ^ key.charCodeAt(0), 16777619), 2166136261);
  drawCuePaper(ctx, createSeededRandom(seed));

  const width = canvas.width * (1 - 2 * (options?.margin ?? 0.1));
  const rows = Math.max(1, lines.length);
  const height = Math.min(345, 615 / rows);
  const longest = Math.max(1, ...lines.map(line => Array.from(line).length));
  const gap = Math.min(height, Math.max(169, (width * 2.07) / longest));
  for (const [i, line] of lines.entries()) {
    // 秒数が変わっても紙の折れや各行の傾きは変えない。
    const random = createSeededRandom(1754 + i * 31 + seed);
    const y = 414 + (i - (rows - 1) / 2) * gap;
    drawMarkerLine(ctx, line, y, width, gap, !!options?.accent?.includes(i), random);
  }
  dryMarker(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};
