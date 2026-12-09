import {
  FINISH_S,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  NAKAYAMA_OUTER,
  nearestCoursePoint,
  racePathFor,
  raceSurfaceAt,
  tracksideOffset,
  type CoursePath,
} from "../trackPath";

describe("中山Aコースの距離とスタンド通過", () => {
  it("内ラチ沿いの位置と向きが、曲線の継ぎ目と周回境界でも連続する", () => {
    const delta = 0.001;
    for (const path of [NAKAYAMA_INNER, NAKAYAMA_OUTER, NAKAYAMA_DIRT]) {
      let maxTravel = 0, maxTurn = 0;
      for (let s = FINISH_S; s <= FINISH_S + path.circumference; s += 0.011) {
        const a = path.pointAt(s - delta, 10), b = path.pointAt(s, 10);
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
          if (run % 40 === 0)
            maxDistanceToRoad = Math.max(maxDistanceToRoad, nearestCoursePoint(p.x, p.z).distance);
          prev = p;
        }
        expect(Math.abs(total - meters)).toBeLessThan(0.12);
        expect(maxDistanceToRoad).toBeLessThan(1.6);
      }
    }
  });
});
