import { PerspectiveCamera, Vector3 } from "three";
import { cutAt, frameBroadcast, planBroadcast } from "../raceCamera";
import { FINISH_S, racePathFor } from "../trackPath";

describe("中山の中継カメラ", () => {
  it("3200mの最初の決勝線を内馬場から映し、2度目はスタンド側から着順を追う", () => {
    const course = racePathFor("turf", 3200);
    const { cuts } = planBroadcast(course, 3200);
    const firstPass = FINISH_S - course.circumference;
    const passage = cutAt(cuts, firstPass);
    expect(passage.shot).toBe("standPass");
    expect(passage.position.z).toBeGreaterThan(course.pointAt(firstPass).z);
    expect(cutAt(cuts, FINISH_S - 40).shot).toBe("finish");
    expect(cutAt(cuts, FINISH_S + 10)).toBe(cutAt(cuts, FINISH_S));
    expect(cutAt(cuts, FINISH_S).position.z).toBeLessThan(-30);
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
        const camera = new PerspectiveCamera(frameBroadcast(cut, runners, offsets.map(d => s + d), course.pointAt(s), aspect, -1, aim), aspect, 0.1, 3000);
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

  it.each([[390, 690], [480, 390], [780, 680]])("結果表示の空き枠 %i×%i に18頭の鼻先から尾まで収まる", (width, height) => {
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
    for (const { root: { position: p } } of horses) {
      for (const length of [-1.35, 1.55]) for (const y of [0, 2.8]) {
        const v = new Vector3(p.x + length * p.dirX, p.y + y, p.z + length * p.dirZ).project(camera);
        expect(Math.abs(v.x)).toBeLessThan(0.97);
        expect(Math.abs(v.y)).toBeLessThan(0.97);
      }
    }
  });
});
