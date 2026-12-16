import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { DISTANCE_STEP, MAX_DISTANCE, MIN_DISTANCE } from "@tainakanchu/roulette-core";
import { cutAt, frameBroadcast, planBroadcast } from "../raceCamera";
import { DIRT_HALF_WIDTH, FINISH_S, nearestCoursePoint, racePathFor, TURF_HALF_WIDTH } from "../trackPath";

describe("中山の中継カメラ", () => {
  it.each(["turf", "dirt"] as const)("%sの発馬を正面寄りから捉え、走路外の別の撮影台へ一度だけ切り替える", surface => {
    for (let meters = MIN_DISTANCE; meters <= MAX_DISTANCE; meters += DISTANCE_STEP) {
      const course = racePathFor(surface, meters);
      const { cuts } = planBroadcast(course, meters);
      const start = FINISH_S - meters;
      const p = course.pointAt(start);
      const gate = cutAt(cuts, start);
      const side = cutAt(cuts, start + 30);
      expect(cutAt(cuts, start + 12)).toBe(gate);
      expect(side.shot).toBe("breakaway");
      expect(cutAt(cuts, start + 60)).toBe(side);
      const field = course.pointAt(start + 46);
      expect(Math.hypot(side.position.x - field.x, side.position.z - field.z)).toBeLessThan(105);
      for (const { position } of [gate, side]) {
        expect(nearestCoursePoint(position.x, position.z).clearance).toBeGreaterThan(2);
      }
      const dx = gate.position.x - p.x,
        dz = gate.position.z - p.z;
      const forward = dx * p.dirX + dz * p.dirZ;
      const inside = dz * p.dirX - dx * p.dirZ;
      if (meters === 1200) {
        // 発馬直後の斜め前からの画と、次の横位置で馬群の進行方向をそろえる。
        const angle = Math.atan2(inside, forward);
        expect(angle).toBeGreaterThan(Math.PI / 12);
        expect(angle).toBeLessThan(Math.PI / 5);
        const right = (side.position.z - field.z) * field.dirX - (side.position.x - field.x) * field.dirZ;
        expect(right).toBeGreaterThan(0);
      } else {
        expect(forward / Math.hypot(dx, dz)).toBeGreaterThan(0.95);
      }
    }
  });

  it.each(["turf", "dirt"] as const)("%s 1200mの発馬で両端の馬番と足元まで収める", surface => {
    const path = racePathFor(surface, 1200);
    const start = FINISH_S - 1200;
    const gate = planBroadcast(path, 1200).cuts[0];
    const half = surface === "dirt" ? DIRT_HALF_WIDTH : TURF_HALF_WIDTH;
    const p = path.pointAt(start);
    for (const count of [2, 8, 18]) {
      const spacing = Math.min(1.7, (2 * half - 3) / count);
      const lanes = Array.from({ length: count }, (_, i) => (0.5 * (count - 1) - i) * spacing + 0.5);
      const horses = lanes.map(z => ({ root: { position: path.pointAt(start, z) } }));
      for (const aspect of [16 / 9, 9 / 16]) {
        const aim = new Vector3();
        const camera = new PerspectiveCamera(
          frameBroadcast(
            gate,
            horses,
            lanes.map(() => start),
            p,
            aspect,
            0,
            aim
          ),
          aspect,
          0.1,
          800
        );
        camera.position.copy(gate.position);
        camera.lookAt(aim);
        camera.updateMatrixWorld();
        for (const z of [lanes[0] + 0.24, lanes[count - 1] - 0.24]) {
          for (const y of [0, 4.05]) {
            const corner = new Vector3(
              p.x + 2.44 * p.dirX - z * p.dirZ,
              p.y + y,
              p.z + 2.44 * p.dirZ + z * p.dirX
            ).project(camera);
            expect(Math.max(Math.abs(corner.x), Math.abs(corner.y))).toBeLessThan(0.99);
          }
        }
      }
    }
  });

  it("3200mの最初の決勝線を内馬場から映し、2度目はスタンド側から着順を追う", () => {
    const course = racePathFor("turf", 3200);
    const { cuts } = planBroadcast(course, 3200);
    const firstPass = FINISH_S - course.circumference;
    const passage = cutAt(cuts, firstPass);
    expect(passage.shot).toBe("standPass");
    expect(passage.position.z).toBeGreaterThan(course.pointAt(firstPass).z);
    expect(cutAt(cuts, FINISH_S - 40).shot).toBe("finish");
    expect(cutAt(cuts, FINISH_S + 10)).toBe(cutAt(cuts, FINISH_S));
    expect(cutAt(cuts, FINISH_S).position.z).toBeLessThan(-(TURF_HALF_WIDTH + 9));
  });

  it.each(["turf", "dirt"] as const)("%sの直線では客席を越えて蹄を捉え、多頭数は少し高い位置から撮る", surface => {
    const path = racePathFor(surface, 1200);
    const regular = planBroadcast(path, 1200, 8).cuts;
    const crowded = planBroadcast(path, 1200, 18).cuts;
    for (const s of [FINISH_S - 200, FINISH_S - 75, FINISH_S - 60, FINISH_S]) {
      const { position: low, shot } = cutAt(regular, s);
      const { position: high } = cutAt(crowded, s);
      expect(high.y - low.y).toBeGreaterThan(1);
      expect(high.x).toBe(low.x);
      expect(high.z).toBe(low.z);
      const hoof = path.pointAt(s, 7);
      // 下段席は1.02mごとに52cm上がる。一番近い列で立ち上がった人の頭と、
      // 走路の手前のラチを、内を走る馬の蹄への視線が越えること。
      const ray = (z: number) => low.y + ((hoof.y - low.y) * (z - low.z)) / (hoof.z - low.z);
      const firstRow = -(TURF_HALF_WIDTH + 9);
      expect(low.z).toBeLessThan(firstRow);
      for (let row = 0; firstRow - 1.02 * row >= low.z; row++) {
        expect(ray(firstRow - 1.02 * row)).toBeGreaterThan(0.52 * (row + 1) + 2.15);
      }
      const rail = path.pointAt(s, -(surface === "turf" ? TURF_HALF_WIDTH : DIRT_HALF_WIDTH));
      expect(ray(rail.z) - rail.y).toBeGreaterThan(1.33);
      if (shot === "finish") {
        expect(low.x).toBeCloseTo(hoof.x + FINISH_S - s);
        expect((low.y - hoof.y) / (hoof.z - low.z)).toBeLessThan(0.18);
      }
    }
  });

  it.each([1200, 1600, 2000, 2500, 3200, 3600])("%imでは同じ三脚で区間の終わりまでパンする", meters => {
    const path = racePathFor("turf", meters);
    const { cuts } = planBroadcast(path, meters);
    expect(cuts[0].shot).toBe("start");
    expect(cuts[cuts.length - 1].shot).toBe("finish");
    expect(cuts.map(cut => cut.shot)).toEqual(expect.arrayContaining(["thirdTurn", "fourthTurn", "home"]));
    cuts.forEach((cut, index) => {
      const end = cuts[index + 1]?.from ?? FINISH_S + 10;
      expect(cutAt(cuts, (end + cut.from) / 2)).toBe(cut);
      expect(cutAt(cuts, end - 0.01)).toBe(cut);
      expect(cut.position.y).toBeGreaterThan(path.pointAt(cut.from).y + 3);
    });
  });

  it.each([16 / 9, 9 / 16])("画面比率 %f で、芝とダートの1周目・2周目とも先頭争いの馬体がフレームに収まる", aspect => {
    for (const surface of ["turf", "dirt"] as const) {
      const distance = surface === "turf" ? 3200 : 2400;
      const course = racePathFor(surface, distance);
      const { cuts } = planBroadcast(course, distance);
      for (let s = FINISH_S - distance; s < FINISH_S + 30; s += 11) {
        const cut = cutAt(cuts, s);
        const offsets = [0, -0.3, -2, -4, -6, -8, -95];
        const runners = offsets.map((offset, i) => ({ root: { position: course.pointAt(s + offset, 9 - i * 3.2) } }));
        const aim = new Vector3();
        const camera = new PerspectiveCamera(
          frameBroadcast(
            cut,
            runners,
            offsets.map(d => s + d),
            course.pointAt(s),
            aspect,
            -1,
            aim
          ),
          aspect,
          0.1,
          3000
        );
        camera.position.copy(cut.position);
        camera.lookAt(aim);
        camera.updateMatrixWorld();
        for (const horse of runners.slice(0, -1)) {
          const p = horse.root.position;
          for (const dy of [0, 2.8]) {
            const screen = new Vector3(p.x, p.y + dy, p.z).project(camera);
            expect(Math.max(Math.abs(screen.x), Math.abs(screen.y), Math.abs(screen.z))).toBeLessThan(1);
          }
        }
      }
    }
  });

  it.each([
    [390, 690],
    [480, 390],
    [780, 680],
  ])("結果表示の空き枠 %i×%i に18頭の鼻先から尾まで収まる", (width, height) => {
    const course = racePathFor("turf", 3200);
    const plan = planBroadcast(course, 3200, 18);
    const aspect = width / height;
    const cut = aspect < 0.82 ? plan.pullUpWide : plan.pullUp;
    const s = Array.from({ length: 18 }, (_, i) => FINISH_S + 101 + i * 4.5);
    const horses = s.map((distance, i) => ({ root: { position: course.pointAt(distance, 8 - 7 * (i % 3)) } }));
    const aim = new Vector3();
    const fov = frameBroadcast(cut, horses, s, course.pointAt(s.at(-1)!), aspect, 17, aim);
    const camera = new PerspectiveCamera(fov, aspect, 0.1, 3000);
    camera.position.copy(cut.position);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    for (const {
      root: { position: p },
    } of horses) {
      for (const length of [-1.35, 1.55])
        for (const y of [0, 2.8]) {
          const v = new Vector3(p.x + length * p.dirX, p.y + y, p.z + length * p.dirZ).project(camera);
          expect(Math.abs(v.x)).toBeLessThan(0.97);
          expect(Math.abs(v.y)).toBeLessThan(0.97);
        }
    }
  });
});

describe("望遠で馬群を追うときの構図", () => {
  it.each(["turf", "dirt"] as const)(
    "%sの残り600mをスタンドから捉え、向正面から3角まで画面上の進行方向を保つ",
    surface => {
      for (const distance of [1200, 1600, 2000, 3200]) {
        const path = racePathFor(surface, distance);
        const { cuts } = planBroadcast(path, distance);
        const bend = cutAt(cuts, FINISH_S - 600);
        expect(bend.shot).toBe("thirdTurn");
        expect(bend.position.z).toBeLessThan(0);
        expect(bend.position.y).toBeGreaterThan(25);
        for (const remaining of [690, 660, 620, 600, 580]) {
          const s = FINISH_S - remaining;
          const { position } = cutAt(cuts, s);
          const p = path.pointAt(s);
          const side = (position.z - p.z) * p.dirX - (position.x - p.x) * p.dirZ;
          expect(side).toBeGreaterThan(0);
        }
      }
    }
  );

  it("芝1200mの外回りは、内馬場から先頭に寄り、合流は引きで映す", () => {
    const path = racePathFor("turf", 1200);
    const { cuts } = planBroadcast(path, 1200);
    const close = cutAt(cuts, FINISH_S - 900);
    expect(close.shot).toBe("backstretchClose");
    const p = path.pointAt(FINISH_S - 900);
    expect((close.position.z - p.z) * p.dirX - (close.position.x - p.x) * p.dirZ).toBeGreaterThan(35);
    expect(cutAt(cuts, FINISH_S - 740).shot).toBe("thirdTurn");
  });

  it.each(["turf", "dirt"] as const)("%sの入線後は内馬場から勝ち馬の顔と鞍上を追う", surface => {
    const path = racePathFor(surface, 1200);
    const { winner } = planBroadcast(path, 1200);
    expect(winner.position.z).toBeGreaterThan(path.pointAt(FINISH_S).z);
    expect(nearestCoursePoint(winner.position.x, winner.position.z).clearance).toBeGreaterThan(2);
    const first = path.pointAt(FINISH_S + 22);
    expect(winner.position.x - first.x).toBeGreaterThan(winner.position.z - first.z);
    for (const aspect of [16 / 9, 9 / 16]) {
      for (const advance of [19, 22, 36, 50, 65]) {
        const s = FINISH_S + advance;
        const distances = [s - 8, s, s - 1];
        const horses = distances.map((x, i) => ({ root: { position: path.pointAt(x, 6 - i * 2) } }));
        const p = horses[1].root.position;
        const aim = new Vector3();
        const fov = frameBroadcast(winner, horses, distances, path.pointAt(s), aspect, 1, aim);
        const camera = new PerspectiveCamera(fov, aspect, 0.1, 3000);
        camera.position.copy(winner.position);
        camera.lookAt(aim);
        camera.updateMatrixWorld();
        for (const [length, height] of [
          [1.9, 1.6],
          [0.7, 2.84],
          [2.22, 1.45],
        ]) {
          const v = new Vector3(p.x + length * p.dirX, p.y + height, p.z + length * p.dirZ).project(camera);
          expect(Math.max(Math.abs(v.x), Math.abs(v.y))).toBeLessThan(0.95);
        }
        if (aspect > 1 && advance === 50) {
          const fieldHeight = 2 * Math.tan((fov * Math.PI) / 360) * aim.distanceTo(camera.position);
          expect(fieldHeight).toBeLessThan(2.0);
        }
      }
    }
  });

  it.each(["turf", "dirt"] as const)("%sの直線入り口は外ラチ側から迎え、残り200mで引きに戻す", surface => {
    const path = racePathFor(surface, 1200);
    const { cuts } = planBroadcast(path, 1200);
    const entry = cutAt(cuts, FINISH_S - 300);
    expect(entry.shot).toBe("headOn");
    expect(cutAt(cuts, FINISH_S - 220)).toBe(entry);
    expect(cutAt(cuts, FINISH_S - 200).shot).toBe("home");
    const runner = path.pointAt(FINISH_S - 245);
    expect(entry.position.x - runner.x).toBeGreaterThan(100);
    expect(entry.position.z).toBeLessThan(runner.z - 16);
    expect(entry.position.y - runner.y).toBeLessThan(8);
  });

  it("1周目のスタンド前を望遠で追い、1コーナー直前に数十mだけ別のカメラに戻さない", () => {
    const path = racePathFor("turf", 3200);
    const { cuts } = planBroadcast(path, 3200);
    const i = cuts.findIndex(cut => cut.shot === "standPass");
    expect(cuts[i].position.z - path.pointAt(FINISH_S).z).toBeGreaterThan(50);
    expect(cuts[i + 1].shot).toBe("firstTurn");
  });

  it("縦長の18頭立てでも、発走直後に内外へ広がる先頭の鼻先を切らない", () => {
    const path = racePathFor("dirt", 1200);
    const cut = planBroadcast(path, 1200, 18).cuts[0];
    const aspect = 390 / 740;
    const s = cut.from + 65;
    const distances = Array.from({ length: 18 }, (_, i) => s - i * 1.42);
    const horses = distances.map((x, i) => ({ root: { position: path.pointAt(x, 10 - i * 1.2) } }));
    const aim = new Vector3();
    const fov = frameBroadcast(cut, horses, distances, path.pointAt(s), aspect, -1, aim);
    const camera = new PerspectiveCamera(fov, aspect, 0.1, 3000);
    camera.position.copy(cut.position);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    const nose = path.pointAt(s + 2, 10);
    expect(Math.abs(new Vector3(nose.x, nose.y + 1.6, nose.z).project(camera).x)).toBeLessThan(0.95);
  });

  it("後続が寄りの画角から外れるときも、視線とズームが連続している", () => {
    const path = racePathFor("turf", 1200);
    const s = FINISH_S - 12;
    const cut = cutAt(planBroadcast(path, 1200).cuts, s);
    const frame = (gap: number) => {
      const distances = [s, s - 0.3, s - gap];
      const horses = distances.map((x, i) => ({ root: { position: path.pointAt(x, i * 2.2) } }));
      const aim = new Vector3();
      const fov = frameBroadcast(cut, horses, distances, path.pointAt(s), 16 / 9, -1, aim);
      return { aim, fov };
    };
    let prev = frame(7);
    let maxPan = 0,
      maxZoom = 0;
    for (let i = 1; i <= 950; i++) {
      const next = frame(7 + i * 0.01);
      maxPan = Math.max(maxPan, prev.aim.distanceTo(next.aim));
      maxZoom = Math.max(maxZoom, Math.abs(prev.fov - next.fov));
      prev = next;
    }
    expect(maxPan).toBeLessThan(0.025);
    expect(maxZoom).toBeLessThan(0.06);
    expect(frame(7).fov).toBeGreaterThan(prev.fov);
  });
});
