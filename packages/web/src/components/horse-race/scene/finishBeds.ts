/** Finish-local metres, with the front edge facing the running rail (+Z). */
export const finishPlanters = [0, -1, 1].flatMap(side =>
  [false, true].map(front => ({
    x: side * 8.26,
    z: front ? 0.59 : -0.22,
    width: 9.8 * (side ? 0.68 : 1),
    depth: 1.25 * 0.65,
    height: front ? 0.19 : side ? 0.65 : 0.47,
    front,
  }))
);

// Crown heights above ground. Cascade over the riser between the two
// central beds but keep a low fringe in front of the race banners.
const centre = [0.97, 0.91, 0.82, 0.73, 0.64, 0.53, 0.4, 0.32];
const wings = [1.06, 1.03, 0.98, 0.92, 0.37, 0.36, 0.34, 0.3];
const palette = [0, 4, 1, 4, 0, 6];

// Behind the detachable G1 surround, plant right up to the narrower
// permanent post, so the base stays covered when the surround comes off.
function columnX(col: number, halfWidth: number, clearance: number) {
  if (!clearance) return (col / 16 - 1) * halfWidth;
  const span = halfWidth - clearance;
  return col < 16 ? -halfWidth + (col / 15) * span : clearance + ((col - 16) / 16) * span;
}

/** Batch the original six lots of 4 × 33 plants without repeating or
 * mirroring a single arrangement along the full length of the finish. */
export function finishPlanting() {
  let seed = 2741;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const plants = [];
  for (const bed of finishPlanters) {
    const wing = bed.x !== 0;
    for (let row = 0; row < 4; row++) {
      const tier = row + (bed.front ? 4 : 0);
      // Distribute every tall row around the post, leaving only low
      // flowers in front of its mirror and the removable race fascia.
      const clearance = wing || tier >= 6 ? 0 : tier === 5 || tier < 2 ? 1.35 : 1.1;
      const half = bed.width * 0.5 - (bed.front && !wing ? 0.18 : 0.15);
      const top = (wing ? wings : centre)[tier];
      for (let col = 0; col < 33; col++) {
        const lateral = columnX(col, half, clearance);
        const x = bed.x + lateral + (random() - 0.5) * 0.07;
        const z = bed.z + (row - 1.5) * 0.23 + (random() - 0.5) * 0.05;
        const y = bed.height - (bed.front && row === 3 ? 0.105 : 0.025);
        // Taller clipped foliage conceals the feet of the timing rigs.
        // Reuse the rear two rows behind the central bank of flowers.
        const hedge = !wing && tier < 2;
        const width = (hedge ? 0.71 : wing ? 0.31 : 0.41) + random() * 0.12;
        const crown =
          (top + (hedge ? 0.27 - 0.12 * tier : 0)) * (0.96 + 0.05 * Math.sin(x * 4.2 + z * 1.7) + 0.1 * random());
        const low = bed.front && (wing || (tier >= 6 && Math.abs(x) < 1.3));
        // Colour drifts cross row boundaries like a planted ribbon.
        const drift = x * 1.03 + 0.77 * z + 0.52 * Math.sin(1.8 * x + 2.3 * z + 0.7);
        const group = Math.floor(13 + drift + 0.34 * random()) + (random() < 0.16 ? 1 : 0);
        plants.push({
          x,
          y,
          z,
          width,
          height: (low ? Math.min(crown, 0.39) : crown) - y,
          slot: hedge ? 7 : palette[group % palette.length],
          phase: random() * Math.PI,
          shade: (0.72 + 0.25 * random()) * (hedge ? 0.49 : tier === 7 ? 0.74 : 1),
        });
      }
    }
  }
  return plants;
}
