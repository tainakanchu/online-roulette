import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import type { NewsSegment, NewsShot } from "../../../../utils/raceNews";
import { cameraPose, greetingSeconds, studioView, walkOnFov } from "../newsCameras";

function view(shot: NewsShot, time: number, aspect: number, speaker: NewsSegment["speaker"] = "sub") {
  const segment: NewsSegment = { id: "closing", shot, speaker, seconds: 5, wall: "logo", telop: null, script: null };
  const pose = cameraPose([0, 0, 0], [0, 0, 0], 30);
  const actual = studioView(segment, time, aspect, pose);
  const camera = new PerspectiveCamera(pose.fov, aspect);
  camera.position.copy(pose.position);
  camera.lookAt(pose.target);
  camera.updateMatrixWorld();
  const project = (x: number, y: number, z: number) => new Vector3(x, y, z).project(camera);
  return { actual, pose, project };
}

describe.each([9 / 20, 9 / 16, 1, 1.18, 4 / 3, 16 / 9, 21 / 9])("放送の横縦比 %f", aspect => {
  it("挨拶はサブの目元を中央に収め、お辞儀で両席が映る画に戻す", () => {
    const speaking = view("closing", greetingSeconds - 1 / 30, aspect);
    expect(speaking.actual).toBe("subSingle");
    expect(Math.abs(speaking.project(0.85, 1.28, -0.38).x)).toBeLessThan(0.062);
    for (const shot of ["opening", "twoShot", "closing"] as const) {
      for (const time of [greetingSeconds, 2.6, 3.2, 5]) {
        const frame = view(shot, time, aspect);
        expect(frame.actual).toBe(shot);
        for (const x of [-1.1, 1.1]) {
          const shoulder = frame.project(x, 1.15, -0.34);
          expect(Math.abs(shoulder.x)).toBeLessThan(0.93);
        }
      }
    }
  });

  it("メインの肩まで入り、縦長の画面は顔が中央に来る", () => {
    for (const time of [0, 3, 6]) {
      const { pose, project } = view("mainSingle", time, aspect, "main");
      for (const x of [-1.1, -0.6]) expect(Math.abs(project(x, 1.17, -0.33).x)).toBeLessThan(0.99);
      const anchor = project(-0.85, 1.31, -0.36);
      const overShoulder = aspect > 1.15;
      if (overShoulder) expect(anchor.x).toBeLessThan(-0.14);
      else expect(Math.abs(anchor.x)).toBeLessThan(0.14);
      // カンペの表紙は z=3.91 付近まで届く。
      expect(pose.position.z).toBeLessThan(3.91);
    }
  });

  it("立ち上がる瞬間に画角と視点が飛ばない", () => {
    const { pose } = view("closing", 5, aspect);
    expect(pose.position.toArray()).toEqual([0, 1.71, 4.72]);
    expect(pose.target.toArray()).toEqual([0, 1.31, -0.93]);
    expect(pose.fov).toBeCloseTo(walkOnFov(aspect), 8);
    expect(view("closing", 0, aspect, null).actual).toBe("closing");
  });
});
