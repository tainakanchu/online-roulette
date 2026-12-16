import type { PaddockViewer } from "./paddockGallery";
import { standingCount } from "./standWardrobe";

// Keep the cheering and raised-ticket poses for the race. Never use the
// bottom row of the second sheet: the seated figures end at the waist.
const standing = Array.from({ length: standingCount }, (_, i) => i).filter(i => i !== 11 && i !== 16 && i !== 23);
// The same reader, photographer or phone user appears on both sheets.
const partner = new Int8Array(standingCount).fill(-1);
for (const [a, b] of [
  [6, 17],
  [8, 25],
  [12, 20],
  [4, 15],
  [7, 18],
  [14, 27],
]) {
  partner[a] = b;
  partner[b] = a;
}

/** Spread lookalikes in the view from inside the ring. The eight rows
 * on the west bend appear on top of one another in a long lens. Give
 * the nearest rows first choice, then fill the galleries behind them. */
export function paddockLooks(spots: readonly PaddockViewer[], seeds: Float32Array, palette: number) {
  const viewers = spots.map(([x, y, z, angle, , row], i) => {
    const nx = Math.cos(angle),
      nz = -Math.sin(angle);
    return { x, y, z, nx, nz, angle, i, row, tile: -1, mirror: 0, coat: 0 };
  });
  // Assign a whole radial slice before advancing along the stand. The
  // last rows otherwise inherit the few remaining distinctive poses.
  const order = viewers.slice().sort((a, b) => {
    if (a.row === undefined || b.row === undefined) {
      return Number(a.row === undefined) - Number(b.row === undefined) || a.y - b.y;
    }
    return a.angle - b.angle;
  });
  const cells = new Map<number, typeof viewers>();
  const distance = new Float32Array(standingCount),
    reverse = new Uint8Array(standingCount);
  const coatDistance = new Float32Array(palette),
    priorDye = new Int8Array(standingCount);
  const similar = new Float32Array(standingCount);
  const span = 17;
  for (const v of order) {
    const { x, y, z, nx, nz, i } = v;
    const seed = seeds[i];
    const key = Math.floor(x / span) + Math.floor(z / span) * 128;
    distance.fill(64);
    similar.fill(64);
    coatDistance.fill(6);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const neighbours = cells.get(key + a + 128 * b);
        if (!neighbours) continue;
        for (const other of neighbours) {
          const dx = x - other.x,
            dy = y - other.y,
            dz = z - other.z;
          if (Math.abs(dy) > 4.5 || dx * dx + dz * dz > span * span) continue;
          // Average the two inward normals to measure along a curved
          // row. Discount depth but retain apparent tier separation.
          const across = 0.5 * (dx * (nz + other.nz) - dz * (nx + other.nx));
          const depth = dx * nx + dz * nz;
          const d = across * across + 0.019 * depth * depth + 1.12 * dy * dy;
          const id = other.tile;
          coatDistance[other.coat] = Math.min(coatDistance[other.coat], d);
          if (d < distance[id]) {
            distance[id] = d;
            reverse[id] = 1 - other.mirror;
            priorDye[id] = other.coat;
          }
          const twin = partner[id];
          if (twin >= 0) similar[twin] = Math.min(similar[twin], d);
        }
      }
    }
    let best = -1;
    for (let k = 0; k < standing.length; k++) {
      const tile = standing[(Math.floor(seed * standing.length) + k * 11) % standing.length];
      const distinct = tile === 4 || tile === 13 || tile === 15 || tile === 21;
      const reader = tile === 6 || tile === 17;
      const score =
        Math.min(distance[tile], similar[tile] * (reader ? 1 : 3.2)) * (distinct ? 0.58 : reader ? 0.64 : 1);
      if (score > best) {
        best = score;
        v.tile = tile;
      }
    }
    v.mirror = distance[v.tile] < 64 ? reverse[v.tile] : Number(seed < 0.5);
    if (distance[v.tile] < 64) coatDistance[priorDye[v.tile]] = 0;
    // The next section of the same random number breaks ties between
    // jacket colours without linking a particular coat to a face.
    v.coat = Math.floor(seed * standing.length * palette) % palette;
    for (let k = 1, start = v.coat; k < palette; k++) {
      const dye = (start + k) % palette;
      if (coatDistance[dye] > coatDistance[v.coat]) v.coat = dye;
    }
    const cell = cells.get(key);
    if (cell) cell.push(v);
    else cells.set(key, [v]);
  }
  return viewers;
}
