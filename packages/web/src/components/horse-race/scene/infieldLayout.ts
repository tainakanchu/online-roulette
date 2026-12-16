import { THIRD_TURN_CAMERA } from "../../../utils/raceCamera";
import { DIRT_HALF_WIDTH, FINISH_S, NAKAYAMA_DIRT, NAKAYAMA_OUTER, nearestCoursePoint } from "../../../utils/trackPath";
import { boundaryHouses } from "./courseBoundary";

// The public infield lies behind the chase course. Keep the sightlines from
// the grandstand to the vision board, pond and finishing post clear.
export const pavilion = { x: 204, z: 139, width: 116, depth: 23 };
// Ground-floor bays with a path through the crowd to the public doors.
export const pavilionEntrances = [1, 10, 19, 29, 38].map(i => pavilion.x + pavilion.width * ((i + 0.5) / 40 - 0.5));
// Centres and ridge lengths shared by the sheds, planting beds and baked shade.
export const serviceBuildings = [
  [-3, 157, 33],
  [61, 206, 28],
  [319, 215, 48],
  [353, 132, 34],
] as const;
export const serviceOffset = 25.4;
export const chaseOffset = serviceOffset + 3.64;
export const chaseSegment = 4;
export const bankRail = { from: 64, to: 164 };
export const serviceSpurs = [50, 288] as const;

// The dark band seen just behind the white dirt rail is low enough
// to leave its top exposed. End a section before each service road.
// The winning post and its beds use this verge on dirt race days.
export const dirtHedgeOffset = DIRT_HALF_WIDTH + 3.55;
export const dirtHedgeStations: number[] = [];
for (let station = -33; station <= 321; station += 6) {
  if (serviceSpurs.some(x => Math.abs(station - x) < 4 + 3)) continue;
  if (Math.abs(station - FINISH_S) < 14 + 3) continue;
  dirtHedgeStations.push(station);
}

// ダート内側のパトロールタワー。3角の合流を見るスタンドの望遠と
// 4角の撮影台のどちらからも馬群を遮らないよう、奥の塔はカーブの後半に置く。
export const PATROL_TOWER_X = [FINISH_S + 90, FINISH_S - 260, FINISH_S - 368];
export const chaseBeamHeight = 0.89;
const chasePoint = (s: number) => NAKAYAMA_DIRT.pointAt(s, chaseOffset);
// Each station is the end of a segment. Preserve the turnout every
// 120 metres and the wider opening for the vehicles at the finish.
export function chaseRailAt(s: number, a = chasePoint(s - chaseSegment), b = chasePoint(s)) {
  const crossing = serviceSpurs.some(x => x >= Math.min(a.x, b.x) - 3.5 && x <= Math.max(a.x, b.x) + 3.5);
  return (
    !crossing && s % 120 > 15 && Math.abs(s - 288) > 7 && (s < 44 || s > 174 || (s > bankRail.from && s <= bankRail.to))
  );
}

/** The two spurs meet the loop on the back straight as well as the home
 * straight. Use the same pair of surveyed endpoints for the rail, the
 * last support on either side of a crossing and the baked ground shade. */
export function* chaseRailPosts() {
  let post = chasePoint(0),
    previous = false;
  for (let s = chaseSegment; s < NAKAYAMA_DIRT.circumference; s += chaseSegment) {
    const next = chasePoint(s);
    const enclosed = chaseRailAt(s, post, next);
    if (enclosed || previous) yield { post, next: enclosed ? next : null };
    previous = enclosed;
    post = next;
  }
  if (previous) yield { post, next: null };
}

// Clipped planting between the chase rail and the inner enclosure.
// Leave openings opposite the service gates. The same centres and radii
// are used for the 3D bushes and the shade baked into the infield plan.
export const chaseShrubs = [
  [82, 9],
  [116, 13],
  [159, 5],
].flatMap(([start, count]) =>
  Array.from({ length: count }, (_, i) => {
    const station = start + 2.98 * i;
    // Older plants spread sideways. Keep the ends of the rows clear of
    // the gates while breaking up the regular gaps in the middle.
    const age = Math.sin(station * 1.39 + Math.cos(station * 2.38));
    const end = i === 0 || i === count - 1;
    const inset = end ? 0 : 0.68 * Math.cos(station * 0.86);
    // The hedge grows along the bank. Older crowns overlap in groups,
    // with a low shoulder where a group meets the next clearing.
    const patch = Math.sin(0.38 * station + 0.71 * Math.cos(0.57 * station));
    return {
      x: station + inset,
      z: 70.68 + 0.47 * Math.sin(station * 0.65),
      radius: 0.93 + 0.1 * age + 0.08 * Math.cos(station * 1.84),
      spread: end ? 1.22 : 1.73 + 0.2 * patch + 0.14 * age,
      height: 0.89 - 0.12 * age + 0.13 * Math.sin(station * 1.43) + 0.22 * patch,
    };
  })
);
// Anchor the shadow of each limb below its leaves, including the shorter
// growth facing the home cameras. Leave the opposite shoreline open.
export function bankBranches(x: number, z: number, radius: number, height: number, spread: number, lowShoot = true) {
  const side = Math.sign(Math.sin(x * 1.61 + z));
  const offset = side * radius * (spread - 1);
  const limbs = [
    { x: x - offset * 0.59, z, radius, height },
    { x: x + offset, z: z - 0.28 * radius, radius: radius * 0.79, height: height * (0.56 + 0.15 * Math.cos(z + x)) },
  ];
  if (lowShoot) {
    const reach = Math.sin(x * 0.74 + z * 1.31);
    limbs.push({
      x: x + radius * (0.53 * reach - 0.29 * side),
      z: z - radius * (0.82 + 0.17 * reach),
      radius: radius * (0.5 + 0.11 * Math.cos(x + 4 * z)),
      height: height * (0.38 - 0.14 * reach),
    });
  }
  return limbs;
}

// The folded covers and their shade share the same gaps at the crossings.
export const vergeCoverRuns = [
  [-44, -28],
  [-8, 7],
  [24, 42],
  [54, 99],
  [111, 153],
  [167, 194],
  [236, 248],
] as const;
export const vergeCoverOffset = 1.04;

interface Planting {
  x: number;
  z: number;
  height: number;
  shrub?: boolean;
  roadside?: boolean;
  skirt?: { x: number; z: number };
}
let cached: readonly Planting[] | undefined;
export function racePlantings() {
  if (cached) return cached;
  let seed = 621;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const trees: Planting[] = [];
  // Leave a clear apron behind the longest infield camera (59 m) and
  // behind the outside cameras on the two bends.
  const plant = (x: number, z: number, height: number, apron: number) => {
    if (nearestCoursePoint(x, z).clearance > apron + height * 0.65) trees.push({ x, z, height });
  };
  // Groups spread across the shoulder of the back straight, with occasional
  // gaps and a taller windbreak farther from the stands.
  for (let s = 416; s < NAKAYAMA_OUTER.circumference - 94; s += 24 + 24 * random()) {
    const size = 5 + Math.floor(random() * 8);
    const centre = 63 + 14 * Math.sin(s * 0.032);
    for (let j = 0; j < size; j++) {
      const depth = Math.max(55, centre + 34 * random());
      const p = NAKAYAMA_OUTER.pointAt(s + (random() - 0.5) * 48, -depth);
      const height = 4.5 + 8.4 * random() + Math.min(6, (depth - 57) * 0.1);
      plant(p.x, p.z, height, 37);
    }
  }
  // Woods shelter the two ends of the infield terrace. The centre remains a
  // lawn with scattered groups of trees, not a continuous opaque backdrop.
  for (const [x, z, count, span] of [
    [-52, 146, 24, 31],
    [-14, 203, 12, 21],
    [27, 113, 10, 15],
    [92, 201, 9, 20],
    [120, 136, 10, 12],
    [189, 194, 11, 22],
    [278, 133, 9, 12],
    [309, 161, 21, 22],
    [362, 195, 14, 18],
  ]) {
    for (let j = 0; j < count; j++) {
      const a = random() * Math.PI * 2,
        d = Math.sqrt(random()) * span;
      const px = x + d * Math.cos(a),
        pz = z + d * Math.sin(a);
      if (serviceSpurs.some(road => Math.abs(px - road) < 5)) continue;
      plant(px, pz, 3.8 + 7.7 * random(), 54);
    }
  }
  // The lower layer breaks up the skyline of trunks. Keep these plants
  // inside their parent tree's clearance radius, including on tight turns.
  for (const tree of trees.slice()) {
    if (tree.height < 6 || random() < 0.26) continue;
    const count = 2 + Math.floor(random() * 4),
      phase = 6.28 * random();
    for (let i = 0; i < count; i++) {
      const a = phase + i * 1.43;
      const r = tree.height * (0.15 + random() * 0.28);
      const x = tree.x + Math.cos(a) * r,
        z = tree.z + Math.sin(a) * r;
      if (z < 250 && serviceSpurs.some(road => Math.abs(x - road) < 4)) continue;
      trees.push({ x, z, height: Math.min(3.8, tree.height * (0.11 + 0.2 * random())), shrub: true });
    }
  }
  // The two groves at the west end of the infield slope down towards
  // the bend. Keep the sightline from the top of the stand to the inside
  // of the dirt course open. Prune the original planting after seeding
  // its undergrowth so other stands of trees keep their positions.
  for (const tree of trees) {
    if (tree.shrub || tree.x < -85 || tree.x > 9 || tree.z < 112 || tree.z > 227) continue;
    const clearance = nearestCoursePoint(tree.x, tree.z).clearance;
    const range = Math.hypot(tree.x - THIRD_TURN_CAMERA.x, tree.z - THIRD_TURN_CAMERA.z);
    // Leave room for the grade and the branches above the crown.
    const canopy = (THIRD_TURN_CAMERA.y * clearance) / (clearance + range);
    tree.height = Math.min(tree.height, Math.max(3.2, (canopy - 2.3) * 0.85));
  }
  // ターフビジョン裏の植栽。高さを変えながら通路（z=117、半幅4m）の手前に根元を収める。
  for (const [x, z, height] of [
    [177, 110, 13],
    [181, 112, 16],
    [186, 108, 11],
    [190, 111, 15],
    [194, 111, 10],
    [209, 108, 12],
    [213, 112, 15],
    [218, 112, 17],
    [225, 109, 13],
    [231, 112, 16],
    [235, 110, 18],
    [239.5, 110.5, 14],
    [246, 109, 10],
    [251, 112, 12],
  ])
    plant(x, z, height, 54);
  // Keep some windows through the lower growth to the roofs beyond.
  // Taller clumps occur together on both sides of a group of trunks.
  const understory = (s: number) => {
    const mass = 0.56 * Math.sin(s * 0.158) + 0.31 * Math.cos(s * 0.066) + 0.13 * Math.sin(s * 0.392);
    return 0.58 + 0.42 * Math.min(1, Math.max(0, 0.42 + mass));
  };
  // The low shoots spread towards the verge with a small stagger along
  // the row. Their real ground position also anchors the contact shadow.
  function roadsideShrub(p: { x: number; z: number; dirX: number; dirZ: number }, height: number) {
    const { x, z, dirX, dirZ } = p;
    const along = 0.13 * Math.sin(x * 0.36 + z * 0.65);
    const skirt = { x: x + height * (dirX * along - 0.34 * dirZ), z: z + height * (dirZ * along + 0.34 * dirX) };
    trees.push({ x, z, height, shrub: true, skirt });
  }
  for (let s = 734; s < 1680; s += 10 + random() * 15) {
    const depth = 36 + 4.5 * random();
    const count = 1 + Math.floor(random() * 3);
    for (let j = 0; j < count; j++) {
      const p = NAKAYAMA_OUTER.pointAt(s + 5.4 * j, -depth + 1.8 * random());
      const h = 7.2 + random() * 6.4;
      if (nearestCoursePoint(p.x, p.z).clearance < 16 + 0.52 * h) continue;
      trees.push({ x: p.x, z: p.z, height: h, roadside: true });
      const q = NAKAYAMA_OUTER.pointAt(s + 5.4 * j + 1.9, -depth + 2.4);
      if (nearestCoursePoint(q.x, q.z).clearance > 17) {
        const height = (2.3 + random() * 3.5) * understory(s + 5.4 * j + 1.9);
        roadsideShrub(q, height);
      }
    }
  }
  // Fill the view through the street trees with staggered hedges, leaving
  // occasional sight lines between houses. Keep the start chute open.
  for (let s = 734; s < 1690; s += 2.4 + 2.1 * random()) {
    const p = NAKAYAMA_OUTER.pointAt(s, -42 - 6 * random());
    if (nearestCoursePoint(p.x, p.z).clearance < 28) continue;
    const height = (3.3 + 1.65 * Math.sin(s * 0.069) ** 2 + 2.5 * random()) * (0.24 + 0.76 * understory(s));
    roadsideShrub(p, height);
  }
  // Shelter belts at both ends of the public enclosure, clear of the
  // paddock and the terraces themselves.
  for (const [from, to] of [
    [-132, 35],
    [341, 480],
  ]) {
    for (let x = from; x < to; x += 4.1 + random() * 5.3) {
      const z = -54 - random() * 29;
      plant(x, z, 6 + random() * 10.3, 25);
      trees.push({ x, z: z + 3.1, height: 3.8 + random() * 3.6, shrub: true });
    }
  }
  for (const [x, z, width] of serviceBuildings) {
    for (const side of [-1, 1]) {
      // On the narrow side of the shed keep the roots between the
      // facade and the paved spur. Preserve the stagger on open sides.
      const wall = x + (side * width) / 2;
      const span = serviceSpurs.reduce<number>((limit, road) => {
        const distance = (road - wall) * side;
        return distance > 0 ? Math.min(limit, distance - 4.5) : limit;
      }, 4.2);
      for (let i = 0; i < 4; i++) {
        const bx = wall + side * (2.4 + (span - 2.4) * random());
        const bz = z - 4 + 2 * i;
        if (nearestCoursePoint(bx, bz).clearance > 40)
          trees.push({ x: bx, z: bz, height: 1.8 + 2.6 * random(), shrub: true });
      }
    }
  }
  // Keep the trunks and undergrowth out of the residential plots, with
  // room for the crown to overlap the roofline in projection.
  const plots = boundaryHouses();
  cached = trees.filter(
    t =>
      !plots.some(p => (t.x - p.x) ** 2 + (t.z - p.z) ** 2 < (p.radius + 0.8) ** 2) &&
      !serviceBuildings.some(([x, z, width]) => Math.abs(t.x - x) < width / 2 + 2 && Math.abs(t.z - z) < 5.4)
  );
  return cached;
}

export const mapArea = { x: -288, z: -112, width: 1856, height: 1376, scale: 2 };

/** A shared terrain lookup in half-metre cells. R encodes proximity to the
 * maintenance road, G the ground shade. Projecting both on the existing
 * terrain avoids floating strips and z fighting across Nakayama's slopes. */
export function infieldMap(trees: readonly Planting[], sun: { x: number; y: number; z: number }) {
  const { width, height, scale } = mapArea;
  const pixels = new Uint8Array(width * height * 2);
  function mark(x: number, z: number, radius: number, channel: number, strength: number, core = 0) {
    const u = (x - mapArea.x) * scale - 0.5,
      v = (z - mapArea.z) * scale - 0.5;
    const r = radius * scale;
    for (let j = Math.max(1, Math.ceil(v - r)); j <= v + r && j < height - 1; j++) {
      for (let i = Math.max(1, Math.ceil(u - r)); i <= u + r && i < width - 1; i++) {
        const distance = Math.sqrt((i - u) ** 2 + (j - v) ** 2) / r;
        const k = 2 * (j * width + i) + channel;
        if (distance < 1) {
          const weight = Math.min(1, (1 - distance) / (1 - core));
          pixels[k] = Math.max(pixels[k], weight * strength * 255);
        }
      }
    }
  }
  const road = (x: number, z: number) => mark(x, z, 4, 0, 1);
  for (let s = 0; s < NAKAYAMA_DIRT.circumference; s += 0.46) {
    const { x, z } = NAKAYAMA_DIRT.pointAt(s, serviceOffset);
    road(x, z);
  }
  // Spurs between the two ends of the terrace and the infield vehicle loop.
  for (const x of serviceSpurs) {
    for (let z = 60; z < 262; z += 0.45) road(x, z);
  }
  for (let x: number = serviceSpurs[0]; x <= serviceSpurs[1]; x += 0.45) {
    road(x, 117);
    road(x, 163);
  }
  // Keep the fine contact near the roots. Project overlapping lobes of the
  // crown in the same direction as the real-time shadows near the runners.
  const dx = -sun.x / sun.y,
    dz = -sun.z / sun.y;
  for (const { x, z, radius, height, spread } of chaseShrubs) {
    // A soft falloff across the lawn surrounds a tighter contact under
    // each bough. Do not cast a full-height shadow from a low shoot.
    mark(x, z, radius * 2.3, 1, 0.29, 0.38);
    mark(x, z, radius * 1.26, 1, 0.94, 0.55);
    for (const limb of bankBranches(x, z, radius, height, spread)) {
      const r = limb.radius,
        h = limb.height;
      mark(limb.x, limb.z, r * 1.62 + 0.21, 1, 0.96, 0.46);
      mark(limb.x + dx * h, limb.z + dz * h, r * 1.46, 1, 0.68, 0.48);
    }
  }
  const reachX = dx * chaseBeamHeight,
    reachZ = dz * chaseBeamHeight;
  for (const { post, next } of chaseRailPosts()) {
    mark(post.x, post.z, 0.62, 1, 0.94, 0.34);
    for (let k = 1; k <= 4; k++) {
      mark(post.x + (reachX * k) / 4, post.z + (reachZ * k) / 4, 0.45, 1, 0.48);
    }
    if (!next) continue;
    // On the inside of each bend the chord is shorter than the station
    // interval. A tangent extrapolation would overshoot the last support.
    const x = next.x - post.x,
      z = next.z - post.z;
    const steps = Math.ceil(Math.hypot(x, z) / 0.32);
    for (let k = 0; k < steps; k++) {
      mark(post.x + (x * k) / steps + reachX, post.z + (z * k) / steps + reachZ, 0.46, 1, 0.39);
    }
  }
  for (const [from, to] of vergeCoverRuns) {
    for (let s = from; s < to; s += 0.23) {
      const { x, z } = NAKAYAMA_DIRT.pointAt(s, -DIRT_HALF_WIDTH - vergeCoverOffset);
      // Contact stays under the folded edge, with only a short shadow
      // beyond it. The terrain lookup already filters over half a metre.
      mark(x, z, 0.56, 1, 0.87, 0.36);
      mark(x + dx * 0.11, z + dz * 0.11, 0.62, 1, 0.42, 0.29);
    }
  }
  for (const [x, z, width] of serviceBuildings) {
    for (let px = x - width / 2; px <= x + width / 2; px += 1) {
      // The access apron and two eaves touch the terrain even on a slope.
      mark(px, z + 4.9, 3.3, 0, 1, 0.55);
      // Front returns meet the planted ends of each shed.
      if (Math.abs(px - x) <= width / 2 - 1.5) mark(px, z - 4.9, 3.3, 0, 1, 0.55);
      mark(px, z, 6.9, 1, 0.93, 0.63);
      mark(px + dx * 3.1, z + dz * 3.1, 5.5, 1, 0.72, 0.87);
    }
  }
  for (const { x, z, radius, height } of boundaryHouses()) {
    mark(x, z, radius + 2.4, 1, 0.88, 0.58);
    mark(x + dx * height, z + dz * height, radius + 1.1, 1, 0.64, 0.72);
  }
  for (const { x, z, height: h, shrub, roadside, skirt } of trees) {
    // The pruned street trees stand on narrow boles. Leave daylight
    // between the base and the shadow of the raised crown.
    mark(x, z, (shrub ? 0.95 : roadside ? 0.26 : 0.55) * h, 1, 0.9);
    if (skirt) mark(skirt.x, skirt.z, 0.64 * h, 1, 0.86, 0.38);
    for (let i = 0; i < (shrub ? 1 : 4); i++) {
      const a = x * 2.4 + z + i * 2.4;
      const rise = (roadside ? 0.52 + i * 0.1 : 0.39 + i * 0.12) * h;
      const r = (shrub ? 0.79 : (roadside ? 0.36 : 0.45) + Math.cos(a * 1.2) * 0.05) * h;
      mark(x + dx * rise + 0.11 * h * Math.sin(a), z + dz * rise + 0.11 * h * Math.cos(a), r, 1, 0.64, 0.62);
    }
  }
  for (let x = pavilion.x - pavilion.width / 2; x <= pavilion.x + pavilion.width / 2; x += 2) {
    mark(x, pavilion.z - pavilion.depth / 2, 7.5, 1, 0.81);
    mark(x, pavilion.z + pavilion.depth / 2, 7.5, 1, 0.81);
  }
  // Join the steps to the path at z=117. Use the same half-metre
  // surface lookup so the paving follows the slope of the lawn.
  const edge = pavilion.z - pavilion.depth / 2;
  for (const door of pavilionEntrances) {
    for (let z = 118; z <= edge - 1.6; z += 0.4) {
      mark(door, z, 2.22, 0, 1);
    }
    mark(door, edge - 2.03, 2.38, 1, 0.83, 0.38);
  }
  return pixels;
}
