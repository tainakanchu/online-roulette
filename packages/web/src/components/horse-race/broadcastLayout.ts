import { COURSE_SECTIONS, FINISH_S, racePathFor } from "../../utils/trackPath";
import type { TrackSurface } from "../../utils/raceCourse";

export type Point = { x: number; y: number };
export type FieldDirection = -1 | 1;

/** Horizontal derivative of the perspective projection at the horse.
 * Keeping a dead band near head-on avoids flipping with the camera shake. */
export function fieldDirectionInView(
  anchor: { x: number; z: number },
  heading: { x: number; z: number },
  previous: FieldDirection
): FieldDirection {
  const behindCamera = anchor.z >= -0.01;
  if (behindCamera) return previous;
  const horizontal = heading.x - (heading.z * anchor.x) / anchor.z;
  return Math.abs(horizontal) < 0.12 ? previous : horizontal > 0 ? 1 : -1;
}

const TURN_MS = 720;

/** One clock for the on-screen canvas and recording, even at different frame rates. */
export class FieldTurn {
  direction: FieldDirection = 1;
  private from = 0;
  private started = -Infinity;

  private firstView = true;

  face(direction: FieldDirection, now: number) {
    const changed = direction !== this.direction;
    if (changed) {
      this.from = this.sample(now);
      this.direction = direction;
      this.started = this.firstView ? -Infinity : now;
    }
    this.firstView = false;
    return changed;
  }

  active(now: number) {
    return now < this.started + TURN_MS;
  }

  sample(now: number) {
    const t = Math.min(1, Math.max(0, (now - this.started) / TURN_MS));
    const eased = t * t * (3 - 2 * t);
    const target = this.direction === -1 ? 1 : 0;
    return this.from + (target - this.from) * eased;
  }
}

export function turnMarker(p: Point, width: number, height: number, radius: number, turn: number) {
  const mid = width / 2,
    offset = (p.x - mid) / mid;
  // Offset each arc slightly along the field, so adjacent bibs do not all cross the centre at once.
  const angle = Math.PI * (turn + 0.09 * offset * Math.sin(Math.PI * turn));
  const heading = Math.cos(angle),
    arc = Math.sin(angle);
  // At a quarter turn the lanes spread horizontally and the running order spans
  // the height of the band, instead of collapsing all numbers onto one axis.
  const halfHeight = Math.max(1, height / 2 - radius);
  const lane = (p.y - height / 2) / halfHeight;
  const cross = 0.54 * arc * arc;
  const norm = Math.max(1, Math.abs(heading) + cross);
  return {
    x: mid + ((p.x - mid) * heading - lane * (mid - radius * 1.45) * cross) / norm,
    y: height / 2 + (p.y - height / 2) * (1 - 0.9 * arc) + offset * arc * halfHeight * 0.84,
    radius: radius * (1 - 0.09 * arc * (1 - offset)),
    heading,
  };
}

type Position = { meters: number; laneFraction: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function courseGraphic(surface: TrackSurface, distance: number) {
  const course = racePathFor(surface, distance);
  const start = FINISH_S - distance;
  const view = (p: { x: number; z: number }) => ({
    x: -p.x - p.z * 0.26,
    y: -p.z * 0.58 + p.x * 0.19,
  });
  const sample = (length: number, at: (meters: number) => Point) => {
    const n = Math.ceil(length / 10);
    return Array.from({ length: n + 1 }, (_, i) => at((i * length) / n));
  };
  const route = sample(distance, m => view(course.pointAt(start + m)));
  const loops = COURSE_SECTIONS.filter(section => section.surface === surface).map(section =>
    sample(section.end - section.start, m => view(section.path.pointAt(section.start + m)))
  );
  const all = route.concat(...loops);
  const left = Math.min(...all.map(p => p.x)),
    right = Math.max(...all.map(p => p.x));
  const top = Math.min(...all.map(p => p.y)),
    bottom = Math.max(...all.map(p => p.y));
  const project = (p: Point) => ({ x: (p.x - left) / (right - left), y: (p.y - top) / (bottom - top) });
  const at = (meters: number) => project(view(course.pointAt(start + clamp(meters, 0, distance))));
  return {
    loops: loops.map(line => line.map(project)),
    route: route.map(project),
    finish: at(distance),
    at,
    gradeAt(meters: number) {
      const s = start + clamp(meters, 0, distance);
      return Math.round(100 * (course.pointAt(s + 0.5).y - course.pointAt(s - 0.5).y)) || 0;
    },
  };
}

/** Lay out the field facing right before mirroring it for the camera. Only displace a
 * number when its neighbour would cover it, including in a level break. */
export function fieldMarkers(runners: readonly Position[], width: number, height: number, maxRadius: number) {
  const radius = Math.min(maxRadius, (width - 2) / (2.35 * Math.max(0, runners.length - 1) + 2.45));
  const pitch = radius * 2.35;
  const left = radius + 1,
    right = width - radius * 1.45 - 1;
  const top = radius,
    bottom = height - radius;
  const first = runners[0]?.meters ?? 0,
    last = runners[runners.length - 1]?.meters ?? first;
  const laneMin = Math.min(...runners.map(r => r.laneFraction));
  const laneMax = Math.max(...runners.map(r => r.laneFraction));
  const laneSpan = Math.max(0.14, laneMax - laneMin);
  const points: Point[] = [];
  for (const runner of runners) {
    const y = (top + bottom) / 2 + ((runner.laneFraction - (laneMin + laneMax) / 2) / laneSpan) * (bottom - top);
    const gap = (first - runner.meters) / Math.max(20, first - last);
    let x = Math.min(points[points.length - 1]?.x ?? right, right - gap * (right - left));
    for (const ahead of points) {
      const dy = y - ahead.y;
      if (Math.abs(dy) < pitch) x = Math.min(x, ahead.x - Math.sqrt(pitch ** 2 - dy ** 2));
    }
    points.push({ x, y });
  }
  // Work back from the tail if a compact trailing group runs into the edge.
  // Expanding its gaps toward the leader preserves the diameter of every bib.
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    p.x = Math.max(p.x, points[i + 1]?.x ?? left);
    for (let j = i + 1; j < points.length; j++) {
      const dy = p.y - points[j].y;
      if (Math.abs(dy) < pitch) p.x = Math.max(p.x, points[j].x + Math.sqrt(pitch ** 2 - dy ** 2));
    }
  }
  return { radius, points };
}

/** Posts are fixed on the course. Interpolate between the drawn bibs so a
 * horse crosses the line at the right distance even in a bunched field. */
export function distancePosts(
  runners: readonly { meters: number }[],
  points: readonly Point[],
  width: number,
  distance: number,
  liveLeader: number
) {
  const posts: Array<{ remaining: number; x: number }> = [];
  const last = runners.length - 1;
  if (last < 0) return posts;
  const front = runners[0].meters,
    rear = runners[last].meters;
  const advance = liveLeader - front;
  const pixelsPerMeter = width / Math.max(20, front - rear);
  // Include a few metres beyond each edge so the player starts animating before a line enters.
  const near = distance - liveLeader - (width - points[0].x) / pixelsPerMeter - 5;
  const far = distance - (rear + advance) + points[last].x / pixelsPerMeter + 5;
  const firstPost = Math.max(100, 100 * Math.ceil(near / 100));
  for (let remaining = firstPost; remaining <= far && remaining < distance; remaining += 100) {
    const m = distance - remaining - advance;
    let x = points[0].x + (m - front) * pixelsPerMeter;
    if (m < rear) x = points[last].x + (m - rear) * pixelsPerMeter;
    else if (m < front) {
      const i = runners.findIndex(runner => runner.meters <= m);
      const gap = runners[i - 1].meters - runners[i].meters;
      const t = (runners[i - 1].meters - m) / gap;
      x = points[i - 1].x + (points[i].x - points[i - 1].x) * t;
    }
    posts.push({ remaining, x });
  }
  return posts;
}
