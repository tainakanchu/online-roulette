import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { HorseSpec } from "../horseModel";
import { Paddock } from "../paddock";
import { RaceScene } from "../RaceScene";
import { StepQueue } from "../stepQueue";
import { createCourseUniforms } from "../surfaceCommon";

// The board and signs are painted on canvases. Their pictures do not matter here.
const context: unknown = new Proxy(
  {},
  {
    get: (_, key) => {
      if (key === "getImageData" || key === "createImageData") {
        return (a: number, b: number, width = a, height = b) => ({ data: new Uint8ClampedArray(4 * width * height) });
      }
      if (key === "measureText") return () => ({ width: 10 });
      if (String(key).startsWith("create")) return () => ({ addColorStop() {} });
      return () => {};
    },
    set: () => true,
  }
);

beforeAll(() => {
  const createElement = () => ({ width: 1, height: 1, style: {}, addEventListener() {}, getContext: () => context });
  vi.stubGlobal("document", { createElement, createElementNS: createElement });
});

afterAll(() => void vi.unstubAllGlobals());

/** 本物の馬は組むのに時間がかかるので、パドックが触る所だけを持たせる */
function fakeHorse(spec: HorseSpec) {
  const root = new THREE.Group();
  return {
    spec,
    root,
    reflectionRing: new THREE.Vector4(),
    update() {},
    setJockeyVisible() {},
    mount: () => [],
    tailor: () => [],
    bridlePosition: (out: THREE.Vector3) => out.copy(root.position).setY(1.6),
    dispose: vi.fn(),
  };
}
type FakeHorse = ReturnType<typeof fakeHorse>;

function realPaddock() {
  const scene = new THREE.Group(),
    groom = new THREE.Object3D();
  groom.name = "GroomA_Body";
  scene.add(groom);
  const model = { scene } as unknown as GLTF;
  const models = { set: model, groom: model };
  const paddock = new Paddock(models, createCourseUniforms(new THREE.Vector3(0, 1, 0)));
  for (const _ of paddock.build(models));
  return paddock;
}

/** 実物のパドックで names の馬が周回しているところ。描画とコースの組み立てだけを省く */
function paddockWith(...names: string[]) {
  const scene = new THREE.Scene();
  const paddock = realPaddock();
  const race: RaceScene = Object.assign(Object.create(RaceScene.prototype), {
    scene,
    paddock,
    field: new StepQueue(),
    backstage: new StepQueue(),
    shaders: { ask() {}, add() {}, finish() {} },
    dust: { reset() {} },
    horses: [],
    stable: [],
    surface: "turf",
    inPaddock: true,
    isOpening: true,
    isOnAir: true,
    mounting: false,
    time: 0,
    createHorse(spec: HorseSpec) {
      const horse = fakeHorse(spec);
      scene.add(horse.root);
      return horse;
    },
    stopRace() {},
    placeAtGate() {},
    buildCourse() {},
    updateHorseLabels() {},
    showPaddockEnvironment() {},
    setShot() {},
  });

  /** 画面と同じく、馬番は 1 から振り直す */
  const setEntrants = (...entrants: string[]) =>
    race.setField(
      entrants.map((name, i) => ({ number: i + 1, name, color: "#c33", seed: 1 })),
      1600
    );
  const horses = () => race["horses"] as unknown as FakeHorse[];
  const horse = (name: string) => horses().find(h => h.spec.name === name)!;
  const walk = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) paddock.update(0.1, i / 10);
  };
  const positions = (of: FakeHorse[]) => of.map(h => h.root.position.clone());
  /** seconds の間に、それぞれの馬が進んだ距離 */
  const walked = (of: FakeHorse[], seconds: number) => {
    const before = positions(of);
    walk(seconds);
    return of.map((h, i) => h.root.position.distanceTo(before[i]));
  };
  /** パドックにいる引き手の数 */
  const grooms = () => {
    let count = 0;
    paddock.group.traverse(object => void (object instanceof THREE.SkinnedMesh && count++));
    return count;
  };

  setEntrants(...names);
  race["field"].finish();
  return { race, scene, paddock, setEntrants, horses, horse, walk, positions, walked, grooms };
}

describe("出ていく途中の馬", () => {
  it("騎乗合図で出走馬は止まるが、出ていく途中の馬は出口まで歩いてから片付く", () => {
    const { race, scene, setEntrants, horses, horse, walk, positions, walked, grooms } = paddockWith(
      "A",
      "B",
      "C",
      "D"
    );
    const leaver = horse("A"); // 先頭なら、出口までの間に止まった馬がいない
    setEntrants("B", "C", "D");
    race["field"].finish();
    walk(1);

    race.callToMount();
    const stopped = positions(horses());

    expect(leaver.dispose).not.toHaveBeenCalled();
    expect(walked([leaver], 3)[0]).toBeGreaterThan(3);
    walk(150);
    expect(positions(horses())).toEqual(stopped);
    expect(leaver.dispose).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(leaver.root);
    expect(grooms()).toBe(3);
  });

  it("出ていく途中で出走すると、その馬は片付き、レースの後に残りの馬をふさがない", () => {
    const { race, scene, setEntrants, horses, horse, walk, walked, grooms } = paddockWith("A", "B", "C", "D");
    const leaver = horse("D");
    setEntrants("A", "B", "C");
    race["field"].finish();
    walk(1);

    race.callToMount();
    race.resetToGate();

    expect(leaver.dispose).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(leaver.root);
    expect(grooms()).toBe(3);
    race.showPaddock();
    walk(200);
    for (const distance of walked(horses(), 10)) expect(distance).toBeGreaterThan(10);
    expect(leaver.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("騎乗合図の間に出走馬が変わる", () => {
  it.each([
    ["増えた", ["A", "B", "C", "D"]],
    ["最後が抜けた", ["A", "B"]],
    ["先頭が抜けて番号が繰り上がった", ["B", "C"]],
  ])("%sら、止まっていた馬がまた歩き出す", (_, entrants) => {
    const { race, setEntrants, horses, walk, walked } = paddockWith("A", "B", "C");
    walk(1);
    race.callToMount();
    for (const distance of walked(horses(), 2)) expect(distance).toBe(0);

    setEntrants(...entrants);
    const stayers = horses().filter(h => ["A", "B", "C"].includes(h.spec.name));

    for (const distance of walked(stayers, 3)) expect(distance).toBeGreaterThan(3);
  });
});

describe("レース中に抜けた馬", () => {
  it.each([
    ["先頭が抜けた", ["B", "C"]],
    ["最後が抜けた", ["A", "B"]],
    ["全員が抜けた", []],
  ])("%s後のパドックに、引き手も残さない", (_, entrants) => {
    const { race, scene, setEntrants, horses, horse, walk, grooms } = paddockWith("A", "B", "C");
    const removed = ["A", "B", "C"].filter(name => !entrants.includes(name)).map(horse);
    expect(grooms()).toBe(3);
    race.callToMount();
    race.resetToGate();

    setEntrants(...entrants);
    walk(1);

    expect(horses()).toHaveLength(entrants.length);
    expect(grooms()).toBe(entrants.length);
    for (const gone of removed) {
      expect(gone.dispose).toHaveBeenCalledTimes(1);
      expect(scene.children).not.toContain(gone.root);
    }
  });
});

describe("全員が入れ替わる", () => {
  it.each([
    ["1 人を別の 1 人に替えた", ["A"], [["D"]]],
    ["全員をまとめて替えた", ["A", "B", "C"], [["D", "E", "F"]]],
    ["いったん空にして、すぐ 1 人足した", ["A", "B", "C"], [[], ["D"]]],
  ])("%sら、古い馬は歩いて出ていき、新しい馬は重ならずに入ってくる", (_, names, changes) => {
    const { scene, setEntrants, race, horses, horse, walk, walked, grooms } = paddockWith(...names);
    const old = names.map(horse);
    walk(1);

    for (const entrants of changes) {
      setEntrants(...entrants);
      race["field"].finish();
    }

    for (const gone of old) expect(gone.dispose).not.toHaveBeenCalled();
    for (let second = 0; second < 200; second++) {
      // scene にいるのは馬だけ
      const [...roots] = scene.children;
      roots.forEach((a, i) => {
        for (const b of roots.slice(i + 1)) {
          expect(a.position.distanceTo(b.position), `${second} 秒後`).toBeGreaterThan(4);
        }
      });
      walk(1);
    }
    for (const gone of old) expect(gone.dispose).toHaveBeenCalledTimes(1);
    expect(grooms()).toBe(horses().length);
    for (const distance of walked(horses(), 10)) expect(distance).toBeGreaterThan(10);
  });

  it("最初の画が出る前に替わったら、出入りを見せずに並べる", () => {
    const { race, scene, paddock, setEntrants, horse } = paddockWith("A", "B", "C");
    // パドックに誰もいない所へ来た最初の馬たちも、入場しない
    expect(paddock.enteringHorse).toBeNull();
    const old = ["A", "B", "C"].map(horse);
    race["isOnAir"] = false;

    setEntrants("D", "E", "F");
    race["field"].finish();

    for (const gone of old) {
      expect(gone.dispose).toHaveBeenCalledTimes(1);
      expect(scene.children).not.toContain(gone.root);
    }
    expect(paddock.enteringHorse).toBeNull();
  });
});

describe("門をくぐる前に抜けた馬", () => {
  it("入ってこないですぐ片付き、門をくぐった馬は歩いて出ていく", () => {
    const { race, scene, setEntrants, horse, walk, grooms } = paddockWith("A", "B", "C");
    setEntrants("D", "E", "F");
    race["field"].finish();
    const [through, ...outside] = ["D", "E", "F"].map(horse);
    walk(1);

    setEntrants("G");
    race["field"].finish();

    for (const gone of outside) {
      expect(gone.dispose).toHaveBeenCalledTimes(1);
      expect(scene.children).not.toContain(gone.root);
    }
    expect(through.dispose).not.toHaveBeenCalled();
    expect(scene.children).toContain(through.root);
    walk(300);
    expect(through.dispose).toHaveBeenCalledTimes(1);
    for (const gone of outside) expect(gone.dispose).toHaveBeenCalledTimes(1);
    expect(grooms()).toBe(1);
  });
});
