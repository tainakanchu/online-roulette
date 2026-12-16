import { NAKAYAMA_OUTER, nearestCoursePoint } from "../../../utils/trackPath";

interface Plot {
  x: number;
  z: number;
  angle: number;
  width: number;
  depth: number;
  height: number;
  rise: number;
  shade: number;
  radius: number;
}

// Follow the street behind the trees on the long side. The plots have
// staggered frontages and ridges. A service lane separates the two rows.
let cached: readonly Plot[] | undefined;
export function boundaryHouses() {
  if (cached) return cached;
  let seed = 89927;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const plots: Plot[] = [];
  for (const row of [0, 1]) {
    const offset = -60 - 22 * row;
    for (let s = 747; s < 1690; s += 10 + 6 * random()) {
      if (random() < 0.16) continue;
      const p = NAKAYAMA_OUTER.pointAt(s, offset + (random() - 0.5) * 5);
      const width = 6.2 + 3.5 * random(),
        depth = 7.3 + 4.7 * random();
      const radius = Math.hypot(width + 1.1, depth + 1.34) / 2;
      if (nearestCoursePoint(p.x, p.z).clearance < radius + 30) continue;
      if (plots.some(q => Math.hypot(q.x - p.x, q.z - p.z) < q.radius + radius)) continue;
      const angle = Math.atan2(-p.dirZ, p.dirX) + (random() - 0.5) * 0.34;
      plots.push({
        x: p.x,
        z: p.z,
        angle,
        width,
        depth,
        radius,
        height: (random() < 0.17 + 0.21 * row ? 8.1 : 5.7) + 1.25 * random(),
        rise: 1.3 + 1.14 * random(),
        shade: random(),
      });
    }
  }
  cached = plots;
  return cached;
}

// Pole centres on the residential side of the hedge. Their setbacks also
// keep the overhead service drop behind the broadcast tripods.
export function boundaryPoles() {
  const poles = [];
  // The line follows the same setback as it bends around the gardens,
  // with shorter spans at the trees and longer spans across driveways.
  const gaps: Record<number, number> = { 19: 1292.4, 24: 1432.2, 25: 1463.6, 26: 1494.6 };
  for (let i = 0; 748 + i * 28.8 < 1670; i++) {
    const s = gaps[i] ?? 748 + i * 28.8;
    const p = NAKAYAMA_OUTER.pointAt(s, -46);
    if (nearestCoursePoint(p.x, p.z).clearance < 30) continue;
    poles.push({ ...p, s, height: 9.4 + Math.sin(s * 0.27) * 0.46 });
  }
  return poles;
}

// Distribution poles on the lane between the two rows of houses. Its
// alignment changes at the junction with the outer chute. Leave the
// corners and the garden walls clear even on the inside of the bend.
export function streetPoles() {
  const stations = [1268, 1298, 1318, 1332, 1388, 1412, 1436, 1452, 1470, 1491, 1513];
  return stations.map(s => {
    const { x, z } = NAKAYAMA_OUTER.pointAt(s, s < 1420 ? -70 : -71);
    return { x, z, height: 8.8 + Math.sin(s * 1.17) * 0.45, cable: 5.88 + 0.36 * Math.cos(s), drop: serviceDrop(x, z) };
  });
}

// Survey coordinates of the residential lane. The poles run along its
// verge. End the paving at the two stands of trees between the homes.
// The first coordinate follows the street, the second runs uphill.
export const gardenLanes = [
  [
    [-53, 327],
    [-36, 333],
    [-25, 336.3],
    [-13, 342.1],
    [6, 350.5],
    [24, 352],
    [34, 352],
  ],
  [
    [44, 354.4],
    [54, 354],
    [64, 354],
  ],
  [
    [73.6, 353.45],
    [91, 353.4],
    [101, 352.8],
    [113, 350.45],
    [128, 349],
  ],
] as const;

// The covered parking bays sit in the larger gaps in the first row.
// Centre along the lane, setback, width and rise of the roof. Steeper
// pitches are enclosed gables, shallower ones open carports.
export const parkingBays = [
  [-17.55, 332.2, 3.26, 0.51],
  [14.9, 341.3, 3.68, 0.97],
  [49.6, 343.9, 3.7, 0.32],
  [85.5, 344.5, 3.45, 0.44],
  [102.35, 342.2, 3.45, 1.23],
  [123.5, 340.3, 3.66, 0.29],
] as const;

// Two stretches of the residential verge visible through the perimeter
// trees. Local +v runs away from the track, +u follows the lane. Leave
// breaks at the entrances rather than carrying one wall around the bend.
export function vergeGardens(side: number) {
  if (side !== 0 && side !== 3) return [];
  const across = side === 0;
  const end = across ? 523 : -204;
  const verge = across ? 555 : 597;
  const gardens = [];
  for (let u = across ? 198 : -487; u < end;) {
    const phase = u * 0.793;
    const width = 18 + 7 * Math.sin(phase);
    const entrance = 4.6 + 1.5 * Math.cos(phase * 0.38);
    const height = 0.95 + 0.32 * Math.cos(phase);
    const offset = verge + 0.8 * Math.sin(phase * 0.62);
    gardens.push({
      x: across ? u : offset,
      z: across ? offset : -u,
      dx: across ? 1 : 0,
      dz: across ? 0 : -1,
      width,
      entrance,
      height,
      road: verge + 4.4 - offset,
    });
    u += width + entrance;
  }
  return gardens;
}

export function serviceDrop(x: number, z: number) {
  // Bring a drop to the nearest second-floor corner facing this pole.
  // The frontage of a two-storey cottage can step back on that floor.
  let drop: { x: number; y: number; z: number } | undefined;
  let distance = 17;
  for (const h of boundaryHouses()) {
    const dx = x - h.x,
      dz = z - h.z,
      d = Math.hypot(dx, dz);
    if (d >= distance) continue;
    const c = Math.cos(h.angle),
      t = Math.sin(h.angle);
    if (t * dx + c * dz < h.depth / 2 + 1) continue;
    const u = Math.sign(c * dx - t * dz) * (h.width / 2 - 0.12);
    const recessed = h.height <= 7.65 && h.shade < 0.3 && h.width > 7.2;
    const v = h.depth / 2 + 0.05 - (recessed ? 1.2 + 0.7 * h.shade : 0);
    const y = (2 * h.height) / (h.height > 7.65 ? 3 : 2) - 0.76;
    drop = { x: h.x + c * u + t * v, y, z: h.z - t * u + c * v };
    distance = d;
  }
  return drop;
}
