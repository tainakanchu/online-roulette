import type { TrackSurface } from "./raceCourse";
import {
  COURSE_SECTIONS,
  isDirtSection,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  DIRT_CHUTE,
  MILE_CHUTE,
  TURF_2200_CHUTE,
  type CoursePath,
  type CourseSection,
} from "./trackPath";

// 芝2000mの発走点は2200mの引込線の途中。芝3200mの最初の周回はマイルと同じ引込線を使う。
export function railChuteFor(surface: TrackSurface, meters: number) {
  const dirt = surface === "dirt";
  if (dirt) return meters === 1200 ? DIRT_CHUTE : undefined;
  const mile = meters === 1600 || meters === 3200;
  if (mile) return MILE_CHUTE;
  return meters === 2000 || meters === 2200 ? TURF_2200_CHUTE : undefined;
}

// 全引込線を同時に開けると、使わない横断路が発走直後のラチを切断する。
export function createRaceRails(chute?: CoursePath, turf?: RailSegment[], dirt?: RailSegment[]) {
  const sections = COURSE_SECTIONS.filter(({ path }) => {
    const isChute = path === DIRT_CHUTE || path === MILE_CHUTE || path === TURF_2200_CHUTE;
    return !isChute || path === chute;
  });
  return createCourseRails(sections, turf, dirt, chute === DIRT_CHUTE ? chute : undefined);
}

interface Point {
  x: number;
  y: number;
  z: number;
}
interface Joint extends Point {
  ground: number;
}
export interface RailSegment {
  a: Joint;
  b: Joint;
  inner: boolean;
}
interface Quad {
  section: number;
  corners: [Point, Point, Point, Point];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
const PITCH = 3;
const OFFSET = 0.15;
const EPS = 1e-7;

function trackQuads(sections: readonly CourseSection[]) {
  const quads: Quad[][] = [];
  for (const [index, section] of sections.entries()) {
    const count = Math.ceil((section.end - section.start) / PITCH);
    const width = section.halfWidth + OFFSET;
    const edges = (i: number) => {
      const s = section.start + ((section.end - section.start) * i) / count;
      return [section.path.pointAt(s, -width), section.path.pointAt(s, width)] as const;
    };
    let last = edges(0);
    const strip: Quad[] = [];
    for (let i = 1; i <= count; i++) {
      const next = edges(i);
      const corners: Quad["corners"] = [last[0], next[0], next[1], last[1]];
      const xs = corners.map(p => p.x),
        zs = corners.map(p => p.z);
      // Use the clipping tolerance for both spatial indexing and bounds checks.
      // A tangent chute and the oval can round the same edge to adjacent floats.
      strip.push({
        section: index,
        corners,
        minX: Math.min(...xs) - EPS,
        maxX: Math.max(...xs) + EPS,
        minZ: Math.min(...zs) - EPS,
        maxZ: Math.max(...zs) + EPS,
      });
      last = next;
    }
    quads.push(strip);
  }
  return quads;
}

/** Clip a candidate rail to the four inward half planes of another racing strip.
 * A shared exterior edge belongs to just one section. An edge between two
 * adjacent racing surfaces belongs to neither, leaving that passage clear. */
function coveredInterval(a: Point, b: Point, awayX: number, awayZ: number, section: number, quad: Quad) {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 4; i++) {
    const p = quad.corners[i],
      q = quad.corners[(i + 1) % 4];
    const dx = q.x - p.x,
      dz = q.z - p.z;
    const tolerance = EPS * Math.hypot(dx, dz); // cross product is distance times edge length
    const distance = (r: Point) => {
      const value = dx * (r.z - p.z) - dz * (r.x - p.x);
      return Math.abs(value) <= tolerance ? 0 : value;
    };
    const start = distance(a),
      end = distance(b);
    if (start < 0 && end < 0) return;
    if (start === 0 && end === 0) {
      if (dx * awayZ - dz * awayX < 0 && section < quad.section) return;
    } else if (start < 0) lo = Math.max(lo, start / (start - end));
    else if (end < 0) hi = Math.min(hi, start / (start - end));
    if (hi - lo <= EPS) return;
  }
  return [lo, hi] as const;
}

const lerp = (a: Point, b: Point, t: number): Joint => ({
  ground: a.y + (b.y - a.y) * t,
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

type Interval = readonly [number, number];
function openings(covered: Interval[], append: (from: number, to: number) => void) {
  covered.sort((p, q) => p[0] - q[0]);
  let start = 0;
  for (const [from, to] of covered) {
    if (from - start > EPS) append(start, from);
    start = Math.max(start, to);
  }
  if (1 - start > EPS) append(start, 1);
}

/** Follow the union of the actual ribbons up to each intersection. Start-chute
 * end caps are deliberately open. Both the temporary and the detailed rails
 * consume these same endpoints, including the grade through a junction. */
export function createCourseRails(
  sections: readonly CourseSection[] = COURSE_SECTIONS,
  turfInserts?: RailSegment[],
  dirtInserts?: RailSegment[],
  crossing?: CoursePath
) {
  const strips = trackQuads(sections);
  const segments: RailSegment[] = [];
  // Three-metre modules intersect only their immediate neighbours. Index the
  // quads once, instead of comparing every rail with both full laps.
  const bins = new Map<string, Quad[]>();
  const cells = (min: number, max: number) => {
    const start = Math.floor(min / 32),
      end = Math.floor(max / 32);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  };
  for (const strip of strips)
    for (const quad of strip) {
      for (const x of cells(quad.minX, quad.maxX))
        for (const z of cells(quad.minZ, quad.maxZ)) {
          const key = `${x},${z}`;
          const bin = bins.get(key);
          if (bin) bin.push(quad);
          else bins.set(key, [quad]);
        }
    }
  for (const [section, strip] of strips.entries()) {
    const first = strip[0],
      last = strip[strip.length - 1];
    const closed = Math.hypot(first.corners[0].x - last.corners[1].x, first.corners[0].z - last.corners[1].z) < 0.001;
    for (const quad of strip) {
      const nearby = new Set<Quad>();
      for (const x of cells(quad.minX, quad.maxX))
        for (const z of cells(quad.minZ, quad.maxZ)) {
          for (const cell of bins.get(`${x},${z}`) ?? []) {
            // ダート1200mの発走路は芝を横切る。芝の柵だけを開け、発走路の両側はつなぐ。
            const other = sections[cell.section];
            const crossTurf =
              sections[section].path === crossing && other.path !== crossing && other.surface === "turf";
            if (cell.section !== section && !crossTurf) nearby.add(cell);
          }
        }
      const [left, nextLeft, nextRight, right] = quad.corners;
      const sides = [
        { a: left, b: nextLeft, inner: false, awayX: left.x - right.x, awayZ: left.z - right.z },
        { a: nextRight, b: right, inner: true, awayX: nextRight.x - nextLeft.x, awayZ: nextRight.z - nextLeft.z },
      ];
      // The last short piece of an angled junction can lie on the end face.
      // Keep that exposed sliver only if the centre actually joins another
      // track. An isolated start-chute mouth remains open behind the stalls.
      const addJoiningCap = (one: Point, two: Point, next: Point) => {
        const mid = lerp(one, two, 0.5);
        const isJunction = [...nearby].some(
          cell =>
            mid.x >= cell.minX &&
            mid.x <= cell.maxX &&
            mid.z >= cell.minZ &&
            mid.z <= cell.maxZ &&
            coveredInterval(mid, mid, 0, 0, section, cell)
        );
        if (!isJunction) return;
        const awayX = one.x - next.x,
          awayZ = one.z - next.z;
        sides.push({ a: one, b: mid, inner: false, awayX, awayZ }, { a: mid, b: two, inner: true, awayX, awayZ });
      };
      if (!closed && quad === first) addJoiningCap(left, right, nextLeft);
      if (!closed && quad === last) addJoiningCap(nextLeft, nextRight, left);
      for (const { a, b, inner, awayX, awayZ } of sides) {
        const minX = Math.min(a.x, b.x),
          maxX = Math.max(a.x, b.x);
        const minZ = Math.min(a.z, b.z),
          maxZ = Math.max(a.z, b.z);
        const covered: Interval[] = [];
        // On the surveyed plan parts of the dirt turn and the sprint chute
        // overlap the inner turf edge. Fit removable modules to those gaps
        // only, never across a branch or merge on the active route.
        const path = sections[section].path;
        const movable =
          inner && path === NAKAYAMA_INNER ? turfInserts : !inner && path === NAKAYAMA_DIRT ? dirtInserts : undefined;
        const reserved: Interval[] | undefined = movable ? [] : undefined;
        for (const cell of nearby) {
          if (cell.minX > maxX || cell.maxX < minX || cell.minZ > maxZ || cell.maxZ < minZ) continue;
          const interval = coveredInterval(a, b, awayX, awayZ, section, cell);
          if (!interval) continue;
          covered.push(interval);
          if (reserved && isDirtSection(sections[cell.section]) === (path === NAKAYAMA_DIRT)) reserved.push(interval);
        }
        const insert = reserved && reserved.length < covered.length ? reserved : undefined;
        openings(covered, (from, to) => {
          segments.push({ a: lerp(a, b, from), b: lerp(a, b, to), inner });
          insert?.push([from, to]);
        });
        if (insert && movable) {
          openings(insert, (from, to) => movable.push({ a: lerp(a, b, from), b: lerp(a, b, to), inner }));
        }
      }
    }
  }
  joinHandrails(segments.concat(turfInserts ?? [], dirtInserts ?? []));
  return segments.filter(segment => segment.a !== segment.b);
}

function joinHandrails(segments: RailSegment[]) {
  // Close millimetric differences from the survey tessellation using the same
  // 3D joint for the end of one module and the beginning of the next one.
  const tolerance = 0.005;
  const bins = new Map<string, Joint[]>();
  const links = new Map<Joint, { joint: Joint; rise: number }[]>();
  const findJoint = (p: Joint) => {
    const col = Math.floor(p.x / tolerance),
      row = Math.floor(p.z / tolerance);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const joint = bins.get(`${col + di},${row + dj}`)?.find(q => Math.hypot(p.x - q.x, p.z - q.z) < tolerance);
        if (joint) {
          joint.ground = joint.y = Math.max(joint.ground, p.ground);
          return joint;
        }
      }
    }
    const key = `${col},${row}`;
    const bin = bins.get(key);
    if (bin) bin.push(p);
    else bins.set(key, [p]);
    links.set(p, []);
    return p;
  };
  for (const segment of segments) {
    const a = (segment.a = findJoint(segment.a));
    const b = (segment.b = findJoint(segment.b));
    // Rails are continuous across surveyed profiles that meet at different
    // elevations. Ease the top tube over the join; posts still reach the ground.
    const rise = 0.04 * Math.hypot(a.x - b.x, a.z - b.z);
    links.get(a)!.push({ joint: b, rise });
    links.get(b)!.push({ joint: a, rise });
  }
  const queue = [...links.keys()];
  for (let i = 0; i < queue.length; i++) {
    const point = queue[i];
    for (const { joint, rise } of links.get(point)!) {
      if (point.y - rise <= joint.y + EPS) continue;
      joint.y = point.y - rise;
      queue.push(joint);
    }
  }
}
