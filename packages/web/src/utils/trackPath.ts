import type { TrackSurface } from "./raceCourse";

/** The finish line is the origin of lap distance; on the home straight s increases with world X. */
export const FINISH_S = 260;
export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
}
export interface CoursePath {
  readonly circumference: number;
  pointAt(s: number, lateral?: number, out?: TrackPoint): TrackPoint;
}
const emptyPoint = (): TrackPoint => ({ x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 });
type Point = readonly [number, number];
type Cubic = readonly [number, number, number, number, number, number];

// Control points read from JRA's plan, in its image coordinate system. Both turf loops
// share turns one and four. Calibrate longitudinal distances against the A-course survey.
// https://www.jra.go.jp/facilities/race/nakayama/course/index.html
const finish: Point = [235, 319];
const firstTurn: Cubic[] = [
  [211, 319, 193, 319, 184, 319],
  [133, 316, 95, 276, 95, 220],
];
const innerBranch: Cubic[] = [
  [95, 166, 145, 119, 194, 119],
  [251, 119, 344, 119, 395, 119],
  [407, 119, 420, 120, 432, 125],
];
const finalTurn: Cubic[] = [
  [469, 140, 514, 173, 515, 216],
  [517, 269, 477, 319, 432.5, 319],
  [348, 319, 281, 319, 235, 319],
];
const outerBranch = (height: number): Cubic[] => [
  [95, 154, 112, 52 - height, 167, 24 - height],
  [187, 13 - height, 213, 17 - height, 246, 21 - height],
  [315, 30 - height, 373, 53 - height, 414, 104],
  [422, 115, 427, 123, 432, 125],
];
const dirtShape: Cubic[] = [
  [216, 297, 202, 297, 194, 297],
  [143, 297, 116, 258, 116, 219],
  [116, 169, 155, 139, 198, 139],
  [259, 139, 340, 139, 406, 139],
  [448, 139, 491, 171, 491, 216],
  [491, 261, 469, 297, 427.5, 297],
  [354, 297, 286, 297, 235, 297],
];

class SurveyLine {
  private readonly knots: Point[] = [];
  private readonly arc: number[] = [0];
  readonly length: number;
  constructor(origin: Point, curves: Cubic[]) {
    const vertices: Point[] = [origin];
    const arc = [0];
    let length = 0;
    for (const [ax, az, bx, bz, ex, ez] of curves) {
      const [sx, sz] = vertices[vertices.length - 1];
      for (let i = 1; i <= 64; i++) {
        const t = i / 64;
        const u = 1 - t;
        const x = u * u * u * sx + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * ex;
        const z = u * u * u * sz + 3 * u * u * t * az + 3 * u * t * t * bz + t * t * t * ez;
        const prev = vertices[vertices.length - 1];
        length += Math.hypot(x - prev[0], z - prev[1]);
        vertices.push([x, z]);
        arc.push(length);
      }
    }
    const end = vertices[vertices.length - 1];
    if (end[0] !== origin[0] || end[1] !== origin[1]) {
      // Open survey sections are used only to measure the locations of junctions.
      this.length = length;
      return;
    }
    // Even spacing makes the spline parameter travel in metres. Its wrapped
    // neighbours also give the finish post the same tangent on both laps.
    const count = Math.ceil(length / 4);
    let j = 1;
    for (let i = 0; i < count; i++) {
      const distance = (length * i) / count;
      while (arc[j] < distance) j++;
      const t = (distance - arc[j - 1]) / (arc[j] - arc[j - 1]);
      const a = vertices[j - 1],
        b = vertices[j];
      this.knots.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    // Smoothing a bend slightly shortens it. Measure the finished spline so the
    // stopwatch, distance poles and the rendered lap all use the same metres.
    const p = emptyPoint();
    this.sample(0, p);
    let px = p.x,
      pz = p.z;
    for (let i = 1; i <= count * 4; i++) {
      this.sample(i / 4, p);
      this.arc.push(this.arc[i - 1] + Math.hypot(p.x - px, p.z - pz));
      px = p.x;
      pz = p.z;
    }
    this.length = this.arc[this.arc.length - 1];
  }

  atFraction(fraction: number, out: TrackPoint) {
    const measure = fraction * this.length;
    let left = 0,
      right = this.arc.length - 1;
    while (right - left > 1) {
      const mid = (left + right) >>> 1;
      if (this.arc[mid] <= measure) left = mid;
      else right = mid;
    }
    const t = (measure - this.arc[left]) / (this.arc[right] - this.arc[left]);
    this.sample((left + t) / 4, out);
  }

  private sample(sample: number, out: TrackPoint) {
    const knots = this.knots;
    const n = knots.length;
    const index = Math.floor(sample);
    const t = sample - index,
      u = 1 - t;
    const a = knots[(index + n - 1) % n],
      b = knots[index % n];
    const c = knots[(index + 1) % n],
      d = knots[(index + 2) % n];
    // Position and tangent share a periodic cubic B-spline. A discontinuous
    // normal moves a horse on the rail sideways even if its lane never changes.
    const k0 = u ** 3 / 6,
      k1 = (4 - 6 * t * t + 3 * t ** 3) / 6;
    const k2 = (1 + 3 * t + 3 * t * t - 3 * t ** 3) / 6,
      k3 = t ** 3 / 6;
    const x = a[0] * k0 + b[0] * k1 + c[0] * k2 + d[0] * k3;
    const z = a[1] * k0 + b[1] * k1 + c[1] * k2 + d[1] * k3;
    const tx = (b[0] - a[0]) * u * u + (c[0] - b[0]) * (1 + 2 * u * t) + (d[0] - c[0]) * t * t;
    const tz = (b[1] - a[1]) * u * u + (c[1] - b[1]) * (1 + 2 * u * t) + (d[1] - c[1]) * t * t;
    out.x = x;
    out.z = z;
    const norm = Math.hypot(tx, tz);
    out.dirX = -tx / norm;
    out.dirZ = -tz / norm;
  }
}
const innerSurvey = new SurveyLine(finish, [...firstTurn, ...innerBranch, ...finalTurn]);
const imageScale = 1667.1 / innerSurvey.length;
// The published plan is schematic. At this depth of the outer excursion both loops have
// their measured length *and* the common sections occupy identical positions. Solved for
// length * imageScale = 1839.7 by bisection, which is too slow to repeat whenever the race is opened.
const outerSurvey = new SurveyLine(finish, [...firstTurn, ...outerBranch(-8.91556829214096), ...finalTurn]);
const wrap = (x: number, span: number) => ((x % span) + span) % span;

export class TrackPath implements CoursePath {
  readonly straightStart: number;
  private readonly heights: Point[];
  constructor(
    readonly circumference: number,
    private readonly line: SurveyLine,
    dirt = false
  ) {
    this.straightStart = FINISH_S - (dirt ? 308 : 310);
    // Elevation is relative to the finish. The last climb gains 2.2 m in 110 m;
    // the high point is before turn two and the low point is 180 m from home.
    this.heights = [
      [0, 0],
      [70, 0.35],
      [230, dirt ? 2.05 : 2.65],
      [310, dirt ? 2.3 : 3.1],
      [circumference - 820, 0.7],
      [circumference - 610, -0.75],
      [circumference - 390, -1.45],
      [circumference - 180, -2.2],
      [circumference - 70, 0],
      [circumference, 0],
    ];
  }
  pointAt(s: number, lateral = 0, out = emptyPoint()): TrackPoint {
    const phase = wrap(s - FINISH_S, this.circumference);
    this.line.atFraction(phase / this.circumference, out);
    const scale = this.circumference / this.line.length;
    out.x = FINISH_S + (finish[0] - out.x) * scale - out.dirZ * lateral;
    out.z = (finish[1] - out.z) * scale + out.dirX * lateral;
    for (let i = 1; i < this.heights.length; i++) {
      const [end, elevation] = this.heights[i];
      if (phase > end) continue;
      const [start, previous] = this.heights[i - 1];
      out.y = previous + ((elevation - previous) * (phase - start)) / (end - start);
      break;
    }
    return out;
  }
}
export const NAKAYAMA_INNER = new TrackPath(1667.1, innerSurvey);
export const NAKAYAMA_OUTER = new TrackPath(1839.7, outerSurvey);
export const NAKAYAMA_DIRT = new TrackPath(1493, new SurveyLine([235, 297], dirtShape), true);
export const TURF_HALF_WIDTH = 13.5;
export const DIRT_HALF_WIDTH = 11.5;

/** A tangent chute continues the back straight past the bend to the starting gate. */
class StartChute implements CoursePath {
  readonly circumference: number;
  readonly merge: TrackPoint;
  constructor(
    readonly oval: TrackPath,
    readonly mergeS: number,
    readonly length: number
  ) {
    this.circumference = oval.circumference;
    this.merge = oval.pointAt(mergeS);
  }
  pointAt(s: number, lateral = 0, out = emptyPoint()) {
    if (s >= this.mergeS) return this.oval.pointAt(s, lateral, out);
    const along = s - this.mergeS;
    const p = this.merge;
    this.oval.pointAt(s, 0, out);
    out.x = p.x + p.dirX * along - p.dirZ * lateral;
    out.z = p.z + p.dirZ * along + p.dirX * lateral;
    out.dirX = p.dirX;
    out.dirZ = p.dirZ;
    return out;
  }
}
// Shared by the mile and the first lap of the 3200 m. Dirt 1200 starts on turf
// outside the sand oval, on the extension of the dirt back straight.
export const MILE_CHUTE = new StartChute(NAKAYAMA_OUTER, FINISH_S - 1420, 191);
export const DIRT_CHUTE = new StartChute(NAKAYAMA_DIRT, FINISH_S - 1000, 211);
export const DIRT_1200_TURF_END = DIRT_CHUTE.mergeS - 122;

// The outside gates have a longer turf run (JRA-VAN, 中山ダート1200m).
// Approximate the diagonal across our 23 m chute, keeping 78 m at centre.
export const DIRT_ENTRY_SKEW = 0.45;
export const dirtEntryAt = (lateral: number) => DIRT_1200_TURF_END - lateral * DIRT_ENTRY_SKEW;

export function raceSurfaceAt(surface: TrackSurface, path: CoursePath, s: number, lateral = 0): TrackSurface {
  return path === DIRT_CHUTE && s < dirtEntryAt(lateral) ? "turf" : surface;
}

/** Distance on sand, including the run-out. The chute starts on turf. */
export function dirtMetresRun(surface: TrackSurface, path: CoursePath, start: number, s: number, lateral = 0) {
  if (surface !== "dirt") return 0;
  return Math.max(0, s - (path === DIRT_CHUTE ? Math.max(start, dirtEntryAt(lateral)) : start));
}

export const TURF_2200_CHUTE = new StartChute(NAKAYAMA_OUTER, FINISH_S - 297, 76);
export const TURF_2000_CHUTE = new StartChute(NAKAYAMA_INNER, FINISH_S - 297, 48);

const outerFinish = (meters: number) => [1200, 1600, 2200, 2600].includes(meters);

/** s always increases from FINISH_S - race distance up to FINISH_S, including at lap changes. */
export function racePathFor(surface: TrackSurface, meters: number): CoursePath {
  if (surface === "dirt") return meters === 1200 ? DIRT_CHUTE : NAKAYAMA_DIRT;
  const finalLap = outerFinish(meters) ? NAKAYAMA_OUTER : NAKAYAMA_INNER;
  if (meters === 1600) return MILE_CHUTE;
  let first: CoursePath = finalLap;
  if (meters === 3200) first = MILE_CHUTE;
  if (meters === 2500) first = NAKAYAMA_OUTER;
  if (meters === 2200) first = TURF_2200_CHUTE;
  if (meters === 2000) first = TURF_2000_CHUTE;
  if (first === finalLap) return finalLap;
  return {
    circumference: finalLap.circumference,
    pointAt(s, lateral = 0, out) {
      return s < FINISH_S - finalLap.circumference
        ? first.pointAt(s + finalLap.circumference, lateral, out)
        : finalLap.pointAt(s, lateral, out);
    },
  };
}

/** Only the branch between the two junctions needs a second turf surface. */
const branchStart = FINISH_S + new SurveyLine(finish, firstTurn).length * imageScale;
const branchEnd = FINISH_S + NAKAYAMA_OUTER.circumference - new SurveyLine([432, 125], finalTurn).length * imageScale;
// The surveyed junction follows the edge of a taper. Offsetting its tight S bend
// by a full lane can change ground speed by almost 50%. Run across the opening
// on a tangent-matched cubic, leaving the actual grass, markers and rails alone.
const junction = branchEnd - NAKAYAMA_OUTER.circumference;
const exit = junction + 40;

function mergeEdge(entry: number, lateral: number) {
  const at = (s: number) => NAKAYAMA_OUTER.pointAt(s, lateral);
  const tangent = (s: number) => {
    const a = at(s - 0.5),
      b = at(s + 0.5);
    return { x: (b.x - a.x) * (exit - entry), z: (b.z - a.z) * (exit - entry) };
  };
  const a = at(entry),
    b = at(exit),
    da = tangent(entry),
    db = tangent(exit);
  return (t: number, out: TrackPoint) => {
    const u = 1 - t;
    const h = t * t * (1 + 2 * u);
    out.x = a.x + h * (b.x - a.x) + t * u * (u * da.x - t * db.x);
    out.z = a.z + h * (b.z - a.z) + t * u * (u * da.z - t * db.z);
    const left = u * (1 - 3 * t),
      right = t * (3 * t - 2);
    out.dirX = 6 * t * u * (b.x - a.x) + left * da.x + right * db.x;
    out.dirZ = 6 * t * u * (b.z - a.z) + left * da.z + right * db.z;
  };
}

function mergeSpan(entry: number) {
  return { entry, length: exit - entry, centre: mergeEdge(entry, 0), inside: mergeEdge(entry, TURF_HALF_WIDTH) };
}

const fullMerge = mergeSpan(junction - 65);
// The first 2600 m junction is only 20 m from the stalls.
const startMerge = mergeSpan(FINISH_S - 2600 + NAKAYAMA_OUTER.circumference + 2);

/** Use the same path for bodies, hoof contact and spray. Never move a starting stall. */
export function runningPathFor(
  surface: TrackSurface,
  meters: number,
  course = racePathFor(surface, meters)
): CoursePath {
  if (surface !== "turf") return course;
  // 2500 and 3200 pass through this junction on the approach to their first stand pass.
  const lastLap = outerFinish(meters);
  if (!lastLap && meters !== 2500 && meters !== 3200) return course;
  const centre = emptyPoint(),
    inner = emptyPoint();
  return {
    circumference: course.circumference,
    pointAt(s, lateral = 0, out = emptyPoint()) {
      course.pointAt(s, lateral, out);
      const launch = meters === 2600 && s < FINISH_S - NAKAYAMA_OUTER.circumference;
      const span = launch ? startMerge : fullMerge;
      const local = lastLap && !launch ? s : s + course.circumference;
      if (local <= span.entry || local >= exit) return out;

      // Leave the outside rail fixed. A horse already wide of the pack has
      // less free space across the opening than the horses on the inside.
      const room = launch ? 1 : Math.min(1, Math.max(0, (lateral + TURF_HALF_WIDTH - 0.75) / 19));
      const t = (local - span.entry) / span.length;
      span.centre(t, centre);
      span.inside(t, inner);
      const lane = lateral / TURF_HALF_WIDTH;
      const x = out.x,
        z = out.z;
      out.x += room * (centre.x + lane * (inner.x - centre.x) - out.x);
      out.z += room * (centre.z + lane * (inner.z - centre.z) - out.z);
      const dx = (1 - room) * out.dirX + (room * (centre.dirX + lane * (inner.dirX - centre.dirX))) / span.length;
      const dz = (1 - room) * out.dirZ + (room * (centre.dirZ + lane * (inner.dirZ - centre.dirZ))) / span.length;
      // Crossing the slope obliquely also moves the foot of the normal
      // along the surveyed ribbon. Sample the height under the new line.
      const along = (out.x - x) * out.dirX + (out.z - z) * out.dirZ;
      out.y = course.pointAt(s + along, 0, centre).y;
      // Where the two turf strips overlap the higher surface is visible.
      NAKAYAMA_INNER.pointAt(local, 0, inner);
      const forward = (out.x - inner.x) * inner.dirX + (out.z - inner.z) * inner.dirZ;
      NAKAYAMA_INNER.pointAt(local + forward, 0, inner);
      if (Math.hypot(out.x - inner.x, out.z - inner.z) < TURF_HALF_WIDTH) out.y = Math.max(out.y, inner.y);

      const length = Math.hypot(dx, dz);
      out.dirX = dx / length;
      out.dirZ = dz / length;
      return out;
    },
  };
}

export interface CourseSection {
  path: CoursePath;
  start: number;
  end: number;
  halfWidth: number;
  surface: TrackSurface;
}
// The turf start of the dirt sprint remains part of the dirt route.
export const isDirtSection = (section: CourseSection) => section.surface === "dirt" || section.path === DIRT_CHUTE;
const chuteSection = (path: StartChute, surface: TrackSurface, halfWidth: number): CourseSection => ({
  path,
  start: path.mergeS - path.length,
  end: path.mergeS,
  halfWidth,
  surface,
});
export const COURSE_SECTIONS: CourseSection[] = [
  {
    path: NAKAYAMA_INNER,
    start: FINISH_S,
    end: FINISH_S + NAKAYAMA_INNER.circumference,
    halfWidth: TURF_HALF_WIDTH,
    surface: "turf",
  },
  { path: NAKAYAMA_OUTER, start: branchStart, end: branchEnd, halfWidth: TURF_HALF_WIDTH, surface: "turf" },
  {
    path: NAKAYAMA_DIRT,
    start: FINISH_S,
    end: FINISH_S + NAKAYAMA_DIRT.circumference,
    halfWidth: DIRT_HALF_WIDTH,
    surface: "dirt",
  },
  chuteSection(MILE_CHUTE, "turf", TURF_HALF_WIDTH),
  chuteSection(TURF_2200_CHUTE, "turf", TURF_HALF_WIDTH),
  { ...chuteSection(DIRT_CHUTE, "dirt", DIRT_HALF_WIDTH), start: DIRT_1200_TURF_END },
  { ...chuteSection(DIRT_CHUTE, "turf", DIRT_HALF_WIDTH), end: DIRT_1200_TURF_END },
];

interface CourseSample extends TrackPoint {
  s: number;
}
/** Consecutive samples of a section. They follow the curve, so halving a run also halves its bounds. */
interface SampleRun {
  from: number;
  to: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  halves?: [SampleRun, SampleRun];
}

function boundRun(samples: CourseSample[], from: number, to: number): SampleRun {
  const run: SampleRun = { from, to, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = from; i < to; i++) {
    const { x, z } = samples[i];
    run.minX = Math.min(run.minX, x);
    run.maxX = Math.max(run.maxX, x);
    run.minZ = Math.min(run.minZ, z);
    run.maxZ = Math.max(run.maxZ, z);
  }
  if (to - from > 16) {
    const mid = (from + to) >>> 1;
    run.halves = [boundRun(samples, from, mid), boundRun(samples, mid, to)];
  }
  return run;
}

// Sampled on the first lookup, by the scene. The first screen of the mode already evaluates this module.
let sampledSections: { samples: CourseSample[]; run: SampleRun }[] | undefined;
const sampleSections = () =>
  COURSE_SECTIONS.map(section => {
    const count = Math.ceil((section.end - section.start) / 3);
    const samples = Array.from({ length: count + 1 }, (_, i) => {
      const s = section.start + ((section.end - section.start) * i) / count;
      return { ...section.path.pointAt(s), s };
    });
    return { samples, run: boundRun(samples, 0, samples.length) };
  });

/** Squared distance to the bounds. Rounding keeps the order of the exact values,
 * so this never exceeds the squared distance computed for a sample inside. */
function distanceToRun(run: SampleRun, x: number, z: number) {
  const dx = Math.max(run.minX - x, x - run.maxX, 0),
    dz = Math.max(run.minZ - z, z - run.maxZ, 0);
  return dx * dx + dz * dz;
}

const nearest = { index: 0, d2: Infinity };
/** Leaves the closest sample in `nearest`. Of several at the same distance the
 * earliest counts: a lap starts and ends at the same point. */
function visitRun(samples: CourseSample[], run: SampleRun, x: number, z: number) {
  if (!run.halves) {
    for (let i = run.from; i < run.to; i++) {
      const dx = x - samples[i].x,
        dz = z - samples[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 > nearest.d2 || (d2 === nearest.d2 && i > nearest.index)) continue;
      nearest.d2 = d2;
      nearest.index = i;
    }
    return;
  }
  let [near, far] = run.halves;
  let reach = distanceToRun(near, x, z),
    farReach = distanceToRun(far, x, z);
  if (farReach < reach) {
    [near, far] = [far, near];
    [reach, farReach] = [farReach, reach];
  }
  if (reach <= nearest.d2) visitRun(samples, near, x, z);
  if (farReach <= nearest.d2) visitRun(samples, far, x, z);
}

/** Used at construction time to keep rails open at junctions and place scenery outside the racing strips. */
export function nearestCoursePoint(x: number, z: number, skip?: CourseSection | TrackSurface) {
  sampledSections ??= sampleSections();
  let best = Infinity;
  let clearance = Infinity;
  let index = 0;
  let closest = sampledSections[0].samples[0];
  for (let i = 0; i < sampledSections.length; i++) {
    const section = COURSE_SECTIONS[i];
    if (skip === section || (typeof skip === "string" && isDirtSection(section) === (skip === "dirt"))) continue;
    const { samples, run } = sampledSections[i];
    // A section farther away than both results so far cannot change either.
    const reach = distanceToRun(run, x, z);
    if (reach > best && Math.sqrt(reach) - section.halfWidth >= clearance) continue;
    nearest.d2 = Infinity;
    visitRun(samples, run, x, z);
    clearance = Math.min(clearance, Math.sqrt(nearest.d2) - section.halfWidth);
    if (nearest.d2 >= best) continue;
    best = nearest.d2;
    index = i;
    closest = samples[nearest.index];
  }
  const lateral = (closest.x - x) * closest.dirZ + (z - closest.z) * closest.dirX;
  return {
    s: closest.s,
    y: closest.y,
    lateral,
    distance: Math.sqrt(best),
    clearance,
    section: COURSE_SECTIONS[index],
  };
}

/** Keep signs at the marked distance. Move them laterally past any intersecting racing strips. */
export function tracksideOffset(path: CoursePath, s: number, preferred: number, radius: number, skip?: "dirt") {
  const side = Math.sign(preferred) || 1;
  let lateral = preferred;
  for (let step = 0; step < 80; step++) {
    const p = path.pointAt(s, lateral);
    const { clearance } = nearestCoursePoint(p.x, p.z, skip);
    if (clearance >= radius + 0.15) break;
    lateral += side * Math.max(1, radius + 0.25 - clearance);
  }
  return lateral;
}
