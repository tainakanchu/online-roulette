import { describe, expect, it } from "vitest";
import { createCourseRails, createRaceRails, railChuteFor } from "../courseRails";
import {
  COURSE_SECTIONS,
  DIRT_CHUTE,
  DIRT_HALF_WIDTH,
  FINISH_S,
  MILE_CHUTE,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  runningPathFor,
  tracksideOffset,
  TURF_2200_CHUTE,
  TURF_HALF_WIDTH,
  type CourseSection,
} from "../trackPath";

const rails = createCourseRails();
const straight = (from: number, to: number, z: number, halfWidth: number): CourseSection => ({
  path: {
    circumference: to - from,
    pointAt: (s: number, lateral = 0) => ({ x: s, y: 0, z: z + lateral, dirX: 1, dirZ: 0 }),
  },
  start: from,
  end: to,
  surface: "turf",
  halfWidth,
});

describe("中山の走路とラチ", () => {
  it.each([
    ["turf", 1200, undefined],
    ["turf", 1600, MILE_CHUTE],
    ["turf", 3200, MILE_CHUTE],
    ["turf", 2000, TURF_2200_CHUTE],
    ["turf", 2200, TURF_2200_CHUTE],
    ["dirt", 1200, DIRT_CHUTE],
    ["dirt", 1800, undefined],
  ] as const)("%s %im の発走に必要な引込線だけを開ける", (surface, meters, chute) => {
    expect(railChuteFor(surface, meters)).toBe(chute);
  });

  it.each([
    [MILE_CHUTE, TURF_HALF_WIDTH, -1136],
    [DIRT_CHUTE, DIRT_HALF_WIDTH, -886],
  ] as const)("発走路と他の走路が交差しても外ラチが途切れない %#", (chute, width, s) => {
    const edges = createRaceRails(chute);
    const p = chute.pointAt(s, -width - 0.15);
    const nearest = Math.min(
      ...edges.map(({ a, b }) => {
        const dx = b.x - a.x,
          dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
      })
    );
    expect(nearest).toBeLessThan(0.2);
  });

  it("芝の日だけダートと重なる内ラチを補い、両側の固定ラチと同じ高さでつなぐ", () => {
    const turf: typeof rails = [];
    const fixed = createCourseRails(COURSE_SECTIONS, turf);
    expect(fixed).toEqual(rails);
    const joints = new Set(fixed.flatMap(({ a, b }) => [a, b]));
    const joined = new Set(turf.flatMap(({ a, b }) => [a, b]).filter(p => joints.has(p)));
    expect(joined.size).toBe(4); // 両コーナーの入口と出口
    expect(turf.every(({ a, b, inner }) => inner && a !== b)).toBe(true);
    const all = fixed.concat(turf);
    for (const [from, to] of [
      [555, 805],
      [1110, 1310],
    ]) {
      let gap = 0;
      for (let remaining = from; remaining <= to; remaining += 0.5) {
        const p = NAKAYAMA_INNER.pointAt(FINISH_S - remaining, TURF_HALF_WIDTH + 0.15);
        let nearest = Infinity;
        for (const { a, b } of all) {
          if (Math.abs(p.x - a.x) > 4 || Math.abs(p.z - a.z) > 4) continue;
          const x = b.x - a.x,
            z = b.z - a.z;
          const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z)));
          nearest = Math.min(nearest, Math.hypot(p.x - a.x - t * x, p.y - a.y - t * (b.y - a.y), p.z - a.z - t * z));
        }
        gap = Math.max(gap, nearest);
      }
      expect(gap).toBeLessThan(0.02);
    }
    for (const remaining of [600, 1200]) {
      const offset = tracksideOffset(NAKAYAMA_INNER, FINISH_S - remaining, TURF_HALF_WIDTH + 1.1, 1.1, "dirt");
      expect(offset - TURF_HALF_WIDTH).toBeGreaterThan(1);
      expect(offset - TURF_HALF_WIDTH).toBeLessThan(2.5);
    }
  });

  it("合流時は内ラチ沿いも外枠も馬体の幅を残して柵を通過する", () => {
    const inserts: typeof rails = [];
    const turf = createRaceRails(railChuteFor("turf", 1200), inserts).concat(inserts);
    const junction = NAKAYAMA_INNER.pointAt(FINISH_S - 740);
    const nearby = turf.filter(({ a }) => Math.hypot(a.x - junction.x, a.z - junction.z) < 110);
    expect(nearby.length).toBeGreaterThan(0);
    for (const meters of [1200, 2500, 2600, 3200]) {
      const path = runningPathFor("turf", meters);
      const start = FINISH_S - meters;
      let clearance = Infinity;
      for (const lane of [-12.7, -9, -4, 0, 5, 9, 12]) {
        const from = meters === 1200 ? 390 : meters === 3200 ? 730 : 0;
        for (let s = start + from; s <= start + from + 140; s++) {
          const p = path.pointAt(s, lane);
          for (const { a, b } of nearby) {
            const x = b.x - a.x,
              z = b.z - a.z;
            const f = ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z);
            const t = Math.max(0, Math.min(1, f));
            clearance = Math.min(clearance, Math.hypot(p.x - a.x - t * x, p.z - a.z - t * z));
          }
        }
      }
      expect(clearance).toBeGreaterThan(0.5);
    }
  });

  it("ダートでは外ラチを曲線に沿って補い、1200mの引込線は塞がない", () => {
    const turf: typeof rails = [],
      dirt: typeof rails = [];
    const fixed = createCourseRails(COURSE_SECTIONS, turf, dirt);
    expect(fixed).toEqual(rails);
    expect(dirt.every(({ a, b, inner }) => !inner && a !== b)).toBe(true);
    const distance = (p: { x: number; z: number }) => {
      let nearest = Infinity;
      for (const { a, b } of dirt) {
        const x = b.x - a.x,
          z = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z)));
        nearest = Math.min(nearest, Math.hypot(p.x - a.x - t * x, p.z - a.z - t * z));
      }
      return nearest;
    };
    for (const [from, to] of [
      [530, 700],
      [1110, 1180],
    ]) {
      for (let remaining = from; remaining <= to; remaining++) {
        const edge = NAKAYAMA_DIRT.pointAt(FINISH_S - remaining, -DIRT_HALF_WIDTH - 0.15);
        expect(distance(edge)).toBeLessThan(0.02);
      }
    }
    for (const lane of [-10.7, 0, 10.7]) {
      for (let s = FINISH_S - 1200; s < DIRT_CHUTE.mergeS; s++) {
        expect(distance(DIRT_CHUTE.pointAt(s, lane))).toBeGreaterThan(0.8);
      }
    }
  });

  it.each([0, 2 ** -44, -(2 ** -44)])("重なる直線の座標差 %f m で外縁が二重にならない", difference => {
    const edges = createCourseRails([straight(0, 20, 0, 5), straight(11.4, 30, difference, 5)]);
    const length = edges.reduce((total, { a, b }) => total + Math.hypot(b.x - a.x, b.z - a.z), 0);
    expect(length).toBeCloseTo(60, 8);
    for (const { a, b } of edges) {
      expect(Math.abs(a.z)).toBeCloseTo(5.15, 8);
      expect(Math.abs(b.z)).toBeCloseTo(5.15, 8);
    }
  });

  it("空間索引の境界の両側に丸められた共通の縁に、馬路を隔てる柵を置かない", () => {
    const edge = 32,
      width = 5,
      offsetWidth = width + 0.15;
    const gap = 2 ** -44;
    const edges = createCourseRails([
      straight(0, 30, edge - offsetWidth - gap, width),
      straight(0, 30, edge + offsetWidth + gap, width),
    ]);
    expect(edges).toHaveLength(20);
    for (const { a, b } of edges) {
      expect(Math.abs(a.z - edge)).toBeCloseTo(2 * offsetWidth, 8);
      expect(Math.abs(b.z - edge)).toBeCloseTo(2 * offsetWidth, 8);
    }
  });

  it("すべてのラチが端でつながり、引込線の発走側だけが開く", () => {
    const degree = new Map<(typeof rails)[number]["a"], number>();
    for (const { a, b } of rails) for (const point of [a, b]) degree.set(point, 1 + (degree.get(point) ?? 0));
    const ends = [...degree].filter(([, count]) => count === 1).map(([point]) => point);
    expect([...degree.values()].every(count => count <= 2)).toBe(true);
    expect(ends).toHaveLength(6);
    for (const chute of [MILE_CHUTE, TURF_2200_CHUTE, DIRT_CHUTE]) {
      const gate = chute.pointAt(chute.mergeS - chute.length);
      const halfWidth = chute === DIRT_CHUTE ? DIRT_HALF_WIDTH : TURF_HALF_WIDTH;
      const onCap = ends.filter(end => {
        const x = end.x - gate.x,
          z = end.z - gate.z;
        return Math.abs(x * gate.dirX + z * gate.dirZ) < 0.03 && Math.hypot(x, z) <= halfWidth + 0.18;
      });
      expect(onCap).toHaveLength(2);
    }
    for (const { a, b } of rails) {
      expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(0.04 * Math.hypot(a.x - b.x, a.z - b.z) + 1e-6);
    }
  });

  it("芝内・外、ダート、発走用引込線の両端の馬路からも柵が離れている", () => {
    const buckets = new Map<string, typeof rails>();
    const key = (x: number, z: number) => `${x},${z}`;
    for (const rail of rails) {
      const { a, b } = rail;
      for (let x = Math.floor((Math.min(a.x, b.x) - 1) / 12); x <= Math.floor((Math.max(a.x, b.x) + 1) / 12); x++) {
        for (let z = Math.floor((Math.min(a.z, b.z) - 1) / 12); z <= Math.floor((Math.max(a.z, b.z) + 1) / 12); z++) {
          const k = key(x, z),
            existing = buckets.get(k);
          if (existing) existing.push(rail);
          else buckets.set(k, [rail]);
        }
      }
    }
    let nearest = Infinity;
    for (const section of COURSE_SECTIONS) {
      const { path, start, end, halfWidth } = section;
      for (let s = start; s < end; s += 1.5) {
        for (const lane of [-halfWidth + 1, 0, halfWidth - 1]) {
          const p = path.pointAt(s, lane);
          const local = buckets.get(key(Math.floor(p.x / 12), Math.floor(p.z / 12))) ?? [];
          for (const { a, b } of local) {
            const dx = b.x - a.x,
              dz = b.z - a.z;
            const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
            nearest = Math.min(nearest, Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz));
          }
        }
      }
    }
    expect(nearest).toBeGreaterThan(0.98);
  });

  it("4コーナー出口の共通直線でラチを二重に間引かない", () => {
    // Inside rail between the old two missing handrail modules at the chute junction.
    const p = NAKAYAMA_INNER.pointAt(-45, TURF_HALF_WIDTH + 0.15);
    expect(
      rails.some(
        ({ a, b }) =>
          Math.min(a.x, b.x) <= p.x &&
          Math.max(a.x, b.x) >= p.x &&
          Math.abs(a.z - p.z) < 0.08 &&
          Math.abs(b.z - p.z) < 0.08
      )
    ).toBe(true);
  });
});
