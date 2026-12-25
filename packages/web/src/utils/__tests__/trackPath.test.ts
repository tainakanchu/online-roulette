import { describe, expect, it } from "vitest";
import {
  COURSE_SECTIONS,
  FINISH_S,
  isDirtSection,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  NAKAYAMA_OUTER,
  nearestCoursePoint,
  racePathFor,
  runningPathFor,
  raceSurfaceAt,
  dirtMetresRun,
  tracksideOffset,
  type CoursePath,
  type CourseSection,
} from "../trackPath";
import type { TrackSurface } from "../raceCourse";

describe("中山Aコースの距離とスタンド通過", () => {
  it("ダート1200mの芝は外の方が長く、中央が砂に入る地点では内側だけ砂を蹴る", () => {
    const path = racePathFor("dirt", 1200);
    const start = FINISH_S - 1200;
    const centre = start + 78;
    expect(raceSurfaceAt("dirt", path, centre, -6)).toBe("turf");
    expect(raceSurfaceAt("dirt", path, centre, 6)).toBe("dirt");
    expect(dirtMetresRun("dirt", path, start, centre, -6)).toBe(0);
    expect(dirtMetresRun("dirt", path, start, centre, 6)).toBeGreaterThan(0);
  });

  it("内ラチ沿いの位置と向きが、曲線の継ぎ目と周回境界でも連続する", () => {
    const delta = 0.001;
    for (const path of [NAKAYAMA_INNER, NAKAYAMA_OUTER, NAKAYAMA_DIRT]) {
      let maxTravel = 0,
        maxTurn = 0;
      for (let s = FINISH_S; s <= FINISH_S + path.circumference; s += 0.011) {
        const a = path.pointAt(s - delta, 10),
          b = path.pointAt(s, 10);
        maxTravel = Math.max(maxTravel, Math.hypot(a.x - b.x, a.z - b.z));
        maxTurn = Math.max(maxTurn, Math.abs(a.dirX * b.dirZ - a.dirZ * b.dirX));
      }
      expect(maxTravel).toBeLessThan(0.002);
      expect(maxTurn).toBeLessThan(0.0001);
    }
  });

  function finishPassages(path: CoursePath, meters: number) {
    const finish = path.pointAt(FINISH_S);
    const crossings: number[] = [];
    let previous = path.pointAt(FINISH_S - meters);
    for (let run = 1; run <= meters; run++) {
      const current = path.pointAt(FINISH_S - meters + run);
      if (Math.abs(current.z - finish.z) < 0.1 && previous.x < finish.x && current.x >= finish.x - 1e-8) {
        crossings.push(run - (current.x - finish.x));
      }
      previous = current;
    }
    return crossings;
  }

  it.each([
    [1200, [1200]],
    [1600, [1600]],
    [1800, [132.9, 1800]],
    [2000, [332.9, 2000]],
    [2200, [360.3, 2200]],
    [2500, [832.9, 2500]],
    [2600, [760.3, 2600]],
    [3200, [1532.9, 3200]],
    [3600, [265.8, 1932.9, 3600]],
  ] as const)("芝%imのスタンド前では中間通過と決勝を区別できる", (distance, expected) => {
    const actual = finishPassages(racePathFor("turf", distance), distance);
    expect(actual).toHaveLength(expected.length);
    expected.forEach((at, index) => expect(actual[index]).toBeCloseTo(at, 2));
  });

  it("3200mは最初の向正面を外回りで、最後の向正面を内回りで走る", () => {
    const path = racePathFor("turf", 3200);
    const first = path.pointAt(FINISH_S - 1667.1 - 1100);
    const second = path.pointAt(FINISH_S - 1100);
    expect(first).toEqual(NAKAYAMA_OUTER.pointAt(FINISH_S - 1100));
    expect(second).toEqual(NAKAYAMA_INNER.pointAt(FINISH_S - 1100));
    expect(first.z - second.z).toBeGreaterThan(100);
  });

  it("芝とダートは異なる周長と決勝線を使い、各路面で急坂を上る", () => {
    for (const [path, length, height] of [
      [NAKAYAMA_INNER, 1667.1, 5.3],
      [NAKAYAMA_OUTER, 1839.7, 5.3],
      [NAKAYAMA_DIRT, 1493, 4.5],
    ] as const) {
      expect(path.circumference).toBe(length);
      const peak = path.pointAt(FINISH_S + 310).y;
      const bottom = path.pointAt(FINISH_S - 180).y;
      expect(peak - bottom).toBeCloseTo(height, 5);
      expect(path.pointAt(FINISH_S - 70).y - bottom).toBeCloseTo(2.2, 5);
    }
    expect(NAKAYAMA_DIRT.pointAt(FINISH_S).z).toBeGreaterThan(30);
    expect(finishPassages(racePathFor("dirt", 2400), 2400)).toEqual([907, 2400]);
  });

  it("芝1600mと3200mは2コーナーの引込線から発走し、外回りへ滑らかに合流する", () => {
    for (const [distance, firstLeg] of [
      [1600, 1600],
      [3200, 1532.9],
    ]) {
      const path = racePathFor("turf", distance);
      const gate = path.pointAt(FINISH_S - distance);
      const along = path.pointAt(FINISH_S - distance + 40);
      expect(along.x - gate.x).toBeCloseTo(40 * gate.dirX, 5);
      expect(along.z - gate.z).toBeCloseTo(40 * gate.dirZ, 5);
      const afterMerge = path.pointAt(FINISH_S - distance + firstLeg - 1350);
      const outer = NAKAYAMA_OUTER.pointAt(FINISH_S - 1350);
      expect(Math.hypot(afterMerge.x - outer.x, afterMerge.z - outer.z)).toBeLessThan(0.001);
    }
  });

  it("有馬記念の2500mは外回りに発走線があり、最終周は内回りに入る", () => {
    const path = racePathFor("turf", 2500);
    const gate = path.pointAt(FINISH_S - 2500);
    const outer = NAKAYAMA_OUTER.pointAt(FINISH_S - 832.9);
    expect(Math.hypot(gate.x - outer.x, gate.z - outer.z)).toBeLessThan(0.001);
    expect(path.pointAt(FINISH_S - 900)).toEqual(NAKAYAMA_INNER.pointAt(FINISH_S - 900));
  });

  it("ダート1200mは芝の引込線から砂の向正面に合流する", () => {
    const distance = 1200;
    const path = racePathFor("dirt", distance);
    expect(raceSurfaceAt("dirt", path, FINISH_S - distance + 77.9)).toBe("turf");
    expect(raceSurfaceAt("dirt", path, FINISH_S - distance + 78)).toBe("dirt");
    expect(raceSurfaceAt("dirt", NAKAYAMA_DIRT, FINISH_S - distance)).toBe("dirt");
    const start = path.pointAt(FINISH_S - distance);
    const sand = path.pointAt(FINISH_S - distance + 125);
    expect(nearestCoursePoint(start.x, start.z).section.surface).toBe("turf");
    expect(nearestCoursePoint(sand.x, sand.z).section.surface).toBe("dirt");
  });

  it("砂を踏んだ距離から芝の発走区間を除き、入線後も走った分だけ加える", () => {
    const distance = 1200;
    const path = racePathFor("dirt", distance);
    const start = FINISH_S - distance;
    expect(dirtMetresRun("dirt", path, start, start + 78)).toBe(0);
    expect(dirtMetresRun("dirt", path, start, start + 88)).toBeCloseTo(10);
    expect(dirtMetresRun("dirt", path, start, FINISH_S + 5)).toBeCloseTo(distance - 78 + 5);
    expect(dirtMetresRun("turf", NAKAYAMA_OUTER, start, FINISH_S)).toBe(0);
    expect(dirtMetresRun("dirt", NAKAYAMA_DIRT, start, start + 1)).toBeCloseTo(1);
  });

  it("全54設定でハロン棒・発走委員台・塔の占める範囲を芝・砂・引込線の外に取れる", () => {
    const clearance = (path: CoursePath, s: number, offset: number, radius: number) => {
      const spot = path.pointAt(s, tracksideOffset(path, s, offset, radius));
      return nearestCoursePoint(spot.x, spot.z).clearance;
    };
    for (const surface of ["turf", "dirt"] as const) {
      const halfWidth = surface === "turf" ? 13.5 : 11.5;
      for (let meters = 1000; meters <= 3600; meters += 100) {
        const path = racePathFor(surface, meters);
        for (let remain = 200; remain < Math.min(path.circumference, meters); remain += 200) {
          expect(clearance(path, FINISH_S - remain, halfWidth + 1.1, 1.1)).toBeGreaterThan(1.1);
        }
        expect(clearance(path, FINISH_S - meters - 4, -halfWidth - 2.8, 3.2)).toBeGreaterThan(3.2);
      }
    }
    for (const s of [FINISH_S + 90, FINISH_S - 260, FINISH_S - 520]) {
      expect(clearance(NAKAYAMA_DIRT, s, 20.5, 4.5)).toBeGreaterThan(4.5);
    }
  });

  it("内回りと外回りの共通区間は、固定した外回りの深さで重なる", () => {
    const gap = (s: number) => {
      const inner = NAKAYAMA_INNER.pointAt(s),
        outer = NAKAYAMA_OUTER.pointAt(s);
      return Math.hypot(inner.x - outer.x, inner.z - outer.z);
    };
    for (let run = 0; run <= 600; run += 2) {
      expect(gap(FINISH_S - run)).toBeLessThan(0.0055);
      if (run <= 200) expect(gap(FINISH_S + run)).toBeLessThan(0.0019);
    }
  });

  it("すべてのスライダー設定で、周回や分岐をまたいでも実距離を保ち、馬は描画した走路内にいる", () => {
    for (const surface of ["turf", "dirt"] as const) {
      for (let meters = 1000; meters <= 3600; meters += 100) {
        const path = racePathFor(surface, meters);
        let prev = path.pointAt(FINISH_S - meters);
        let total = 0;
        let maxDistanceToRoad = 0;
        for (let run = 1; run <= meters; run++) {
          const p = path.pointAt(FINISH_S - meters + run);
          total += Math.hypot(p.x - prev.x, p.z - prev.z);
          if (run % 40 === 0) maxDistanceToRoad = Math.max(maxDistanceToRoad, nearestCoursePoint(p.x, p.z).distance);
          prev = p;
        }
        expect(Math.abs(total - meters)).toBeLessThan(0.12);
        expect(maxDistanceToRoad).toBeLessThan(1.6);
      }
    }
  });
});

describe("外回りから共通走路への合流", () => {
  it.each([1200, 1600, 2200, 2500, 2600, 3200])("芝%imで発走位置は動かさず、合流を一続きのカーブで抜ける", meters => {
    const course = racePathFor("turf", meters);
    const route = runningPathFor("turf", meters, course);
    const lap = meters === 2500 || meters === 3200 ? NAKAYAMA_INNER.circumference : 0;
    const post = FINISH_S - lap;
    for (const lane of [7, 10, 12]) {
      const start = FINISH_S - meters;
      expect(route.pointAt(start, lane)).toEqual(course.pointAt(start, lane));
      expect(route.pointAt(post - 690, lane)).toEqual(course.pointAt(post - 690, lane));
      let maxYaw = 0,
        maxSpeedError = 0;
      for (let s = post - 811; s < post - 690; s++) {
        const a = route.pointAt(s, lane),
          b = route.pointAt(s + 1, lane);
        maxSpeedError = Math.max(maxSpeedError, Math.abs(1 - Math.hypot(b.x - a.x, b.z - a.z)));
        maxYaw = Math.max(maxYaw, Math.abs(a.dirX * b.dirZ - b.dirX * a.dirZ));
      }
      expect(maxSpeedError).toBeLessThan(0.06);
      expect(maxYaw).toBeLessThan(Math.sin((0.4 * Math.PI) / 180));
    }
  });

  it("2600mの発馬直後にも急加速せず、内回りだけの周回とダートの引込線は変更しない", () => {
    const early = runningPathFor("turf", 2600);
    let maxStep = 0;
    for (let s = FINISH_S - 2600; s < FINISH_S - 2535; s++) {
      const a = early.pointAt(s, 12),
        b = early.pointAt(s + 1, 12);
      maxStep = Math.max(maxStep, Math.hypot(a.x - b.x, a.z - b.z));
    }
    expect(maxStep).toBeLessThan(1.16);
    for (const meters of [2500, 3200, 3600]) {
      const p = runningPathFor("turf", meters).pointAt(FINISH_S - 750, 12);
      expect(p).toEqual(NAKAYAMA_INNER.pointAt(FINISH_S - 750, 12));
    }
    expect(runningPathFor("dirt", 1200)).toBe(racePathFor("dirt", 1200));
  });
});

describe("最寄りの走路の検索", () => {
  // 索引を付ける前の総当たり。同じ距離に複数の標本があれば、先に見つかったものを返す。
  const sampled = COURSE_SECTIONS.map(section => {
    const count = Math.ceil((section.end - section.start) / 3);
    return Array.from({ length: count + 1 }, (_, i) => {
      const s = section.start + ((section.end - section.start) * i) / count;
      return { ...section.path.pointAt(s), s };
    });
  });
  function scan(x: number, z: number, skip?: CourseSection | TrackSurface) {
    let best = Infinity,
      clearance = Infinity,
      index = 0,
      closest = sampled[0][0];
    COURSE_SECTIONS.forEach((section, i) => {
      if (skip === section || (typeof skip === "string" && isDirtSection(section) === (skip === "dirt"))) return;
      let sectionBest = Infinity;
      for (const p of sampled[i]) {
        const dx = x - p.x,
          dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        sectionBest = Math.min(sectionBest, d2);
        if (d2 >= best) continue;
        best = d2;
        index = i;
        closest = p;
      }
      clearance = Math.min(clearance, Math.sqrt(sectionBest) - section.halfWidth);
    });
    const lateral = (closest.x - x) * closest.dirZ + (z - closest.z) * closest.dirX;
    const { s, y } = closest;
    return { s, y, lateral, distance: Math.sqrt(best), clearance, section: COURSE_SECTIONS[index] };
  }

  let seed = 20261224;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spread = (width: number) => (random() - 0.5) * width;
  const points = [
    ...Array.from({ length: 3000 }, () => [150 + spread(1100), 230 + spread(900)]),
    // 場外のはるか遠くでも、最も近い標本は変わらない。
    ...Array.from({ length: 300 }, () => [spread(1e5), spread(1e5)]),
    ...Array.from({ length: 100 }, () => [spread(1e9), spread(1e9)]),
    ...COURSE_SECTIONS.flatMap((section, i) => {
      const trackside = Array.from({ length: 400 }, () => {
        const s = section.start + random() * (section.end - section.start);
        const p = section.path.pointAt(s, spread(60));
        return [p.x, p.z];
      });
      // 標本の真上と、周回や引込線の継ぎ目のように 2 点が重なる所。
      return [...trackside, ...sampled[i].filter((_, j) => j % 5 === 0).map(p => [p.x, p.z])];
    }),
  ];

  it.each<[string, (CourseSection | TrackSurface)?]>([
    ["除外なし"],
    ["芝を除く", "turf"],
    ["ダートを除く", "dirt"],
    ...COURSE_SECTIONS.map((section, i): [string, CourseSection] => [`区間${i}を除く`, section]),
  ])("%s: 総当たりと同じ標本・距離・余裕を返す", (_, skip) => {
    const wrong = points.filter(([x, z]) => {
      const expected = scan(x, z, skip),
        actual = nearestCoursePoint(x, z, skip);
      return (Object.keys(expected) as (keyof typeof expected)[]).some(key => !Object.is(actual[key], expected[key]));
    });
    expect(wrong).toEqual([]);
  });

  it("周回の始点と終点が重なる決勝線では、始点の側を返す", () => {
    const finish = NAKAYAMA_INNER.pointAt(FINISH_S);
    expect(nearestCoursePoint(finish.x, finish.z).s).toBe(FINISH_S);
  });
});
