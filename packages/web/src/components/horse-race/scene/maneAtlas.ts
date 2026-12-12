import * as THREE from "three";

// The left half is a continuous undercoat. Each card on top samples a whole
// lock in the right half, so its edges can split into independent strands.
export const MANE_LOCK_TILES = 8;
export function createManeAtlas() {
  const canvas = document.createElement("canvas");
  const width = canvas.width = 2048, height = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  let state = 89451;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  function paint(left: number, span: number, undercoat: boolean, wisps = false) {
    const count = undercoat ? 3600 : (wisps ? 125 : 155);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, span, height);
    ctx.clip();
    for (let i = 0; i < count; i++) {
      const across = 2 * random() - 1;
      const x = left + span * (0.5 + across * (undercoat ? 0.5 : 0.40));
      const fork = Math.round(across * 3) / 3;
      const fan = undercoat ? 9 * Math.sin(x * 0.036) : span * ((wisps ? 0.45 : 0.22) * fork - 0.30 * across);
      const bend = (random() - 0.5) * (undercoat ? 14 : 11);
      // Short fibres fill the base of the crest without closing its fine tips.
      const shortFibre = wisps && i >= 56;
      const length = height * (shortFibre ? 0.25 + 0.35 * random() :
        0.60 + 0.39 * random() - (undercoat ? 0 : 0.22 * across ** 2));
      // Neighbouring fibres share some shading. The grouping still reads as
      // individual locks after mipmapping in a full-horse shot.
      const groupShade = 0.5 + 0.5 * Math.sin(9 * across + left * 0.031);
      const value = Math.round(24 + 115 * groupShade + 110 * random());
      ctx.strokeStyle = `rgb(${value},0,0)`;
      ctx.lineWidth = (undercoat ? 1.3 : 0.74) + (wisps ? 0.55 : 1.3) * random();
      ctx.beginPath();
      ctx.moveTo(x, -1);
      ctx.bezierCurveTo(x - bend, length * 0.32, x + fan, length * 0.73, x + fan + bend, length);
      ctx.stroke();
    }
    ctx.restore();
  }
  const half = width / 2, tileWidth = half / MANE_LOCK_TILES;
  paint(0, half, true);
  for (let i = 0; i < MANE_LOCK_TILES; i++) paint(half + i * tileWidth, tileWidth, false, i >= MANE_LOCK_TILES / 2);
  const pixels = ctx.getImageData(0, 0, width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      pixels.data[i + 2] = pixels.data[i]; // per-fibre shade
      pixels.data[i] = pixels.data[i + 3]; // coverage, including antialiased edges
      pixels.data[i + 1] = Math.round(255 * y / (height - 1));
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.channel = 1;
  atlas.anisotropy = 8;
  return atlas;
}
