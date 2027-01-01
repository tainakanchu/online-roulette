import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { HorseSpec } from "../horseModel";
import { racePathFor } from "../../../../utils/trackPath";
import { RaceScene } from "../RaceScene";
import { StepQueue } from "../stepQueue";
import { createCourseUniforms } from "../surfaceCommon";

vi.mock("../thoroughbredSkin", () => ({ loadHorseSkin: async () => {} }));
vi.mock("../startingGate", () => ({
  StartingGate: vi.fn(function () {
    return { group: new THREE.Group(), dispose: vi.fn() };
  }),
}));
vi.mock("../daylight", () => ({ createDaylightProbe: () => ({ name: "calculated sky", dispose() {} }) }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const spec = (name: string): HorseSpec => ({ number: 1, name, color: "#c33", seed: 1 });

/** WebGL を使わずに、最初の画までの段取りだけを動かすシーン */
function stage() {
  const journal: string[] = [];
  const shaders = {
    isLinked: true,
    *askForPicture() {
      journal.push("ask");
      yield;
    },
    *prepareDraw() {
      journal.push("prepare draw");
      yield;
    },
    ask: vi.fn(),
  };
  const environment = {
    *buildSurroundings() {
      for (const part of ["ground", "city"]) {
        journal.push(part);
        yield;
      }
    },
  };
  const daylight = new THREE.Texture();
  let bringPaddock!: () => void, bringDaylight!: () => void;
  const horses: { spec: HorseSpec; root: THREE.Object3D }[] = [];
  const race: RaceScene = Object.assign(Object.create(RaceScene.prototype), {
    environment,
    shaders,
    scene: new THREE.Scene(),
    composer: { passes: [] },
    field: new StepQueue(),
    backstage: new StepQueue(),
    horses,
    stable: [],
    daylight: null,
    disposed: false,
    isOnAir: false,
    isOpening: false,
    paddock: null,
    shot: "idle",
    announce: { failed: vi.fn() },
    arrivals: {
      paddock: new Promise<void>(resolve => {
        bringPaddock = () => {
          Object.assign(race, { paddock: {} });
          journal.push("paddock");
          resolve();
        };
      }),
      daylight: new Promise<void>(resolve => {
        bringDaylight = () => {
          race["setDaylight"](daylight);
          resolve();
        };
      }),
    },
    createHorse(horse: HorseSpec) {
      journal.push(horse.name);
      return { spec: horse, root: new THREE.Object3D() };
    },
    takeField(field: HorseSpec[]) {
      journal.push(`field of ${field.length}`);
      horses.splice(0, horses.length, ...field.map(horse => ({ spec: horse, root: new THREE.Object3D() })));
      race["stable"].length = 0;
    },
    loadCourse() {
      if (journal.includes("course")) return;
      journal.push("course");
      race["backstage"].add("racecourse", function* () {
        yield;
        journal.push("racecourse");
      });
    },
    enterPaddock() {
      journal.push("enter paddock");
      Object.assign(race, { shot: "paddockWide" });
    },
    showPaddockEnvironment: (active: boolean) => journal.push(active ? "paddock view" : "course view"),
    waitAtGate: () => journal.push("wait at gate"),
  });
  const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  return { race, journal, shaders, daylight, bringPaddock, bringDaylight, wait };
}

it("最初の画に要るものがそろい、シェーダーができてから映す", async () => {
  const { race, journal, shaders, bringPaddock, bringDaylight, wait } = stage();
  shaders.isLinked = false;
  race.setField([spec("アオバ"), spec("コハク")], 1600);
  await wait(500);
  // パドックを待つ間に、映るものを組んでおく
  expect(journal).toEqual(["ground", "city", "アオバ", "コハク", "field of 2"]);
  bringDaylight();
  bringPaddock();
  await wait(500);
  expect(race["isOnAir"]).toBe(false);
  // コースは、最初の画の分を頼み終えてから取り寄せ、できあがりを待つ間に組む
  expect(journal.slice(5)).toEqual(["paddock", "enter paddock", "ask", "course", "racecourse"]);
  shaders.isLinked = true;
  await wait(20);
  expect(journal.at(-1)).toBe("prepare draw");
  expect(race["isOnAir"]).toBe(true);
});

it("空の写真は 3 秒だけ待ち、間に合わなければ計算で作った空で映す", async () => {
  const { race, daylight, bringPaddock, bringDaylight, wait } = stage();
  race.setField([spec("アオバ")], 1600);
  bringPaddock();
  await wait(2900);
  expect(race["isOnAir"]).toBe(false);
  await wait(200);
  expect(race["isOnAir"]).toBe(true);
  const stopgap = race["daylight"]!;
  expect(stopgap.name).toBe("calculated sky");
  // 後から届いたら差し替える
  const dispose = vi.spyOn(stopgap, "dispose");
  bringDaylight();
  expect(race["scene"].environment).toBe(daylight);
  expect(dispose).toHaveBeenCalled();
});

it("パドックが届かなければ、コースを組み終えてからゲートの前の画で映す", async () => {
  const { race, journal, bringDaylight, wait } = stage();
  race.setField([spec("アオバ")], 1600);
  bringDaylight();
  await wait(20_100);
  expect(race["isOnAir"]).toBe(true);
  expect(journal.slice(4)).toEqual(["course", "racecourse", "course view", "wait at gate", "ask", "prepare draw"]);
});

it("コースの画を用意している間に出走馬が変わったら、新しい馬も騎手を乗せて新しいゲートの前に並べる", async () => {
  const { race, journal, shaders, bringDaylight, wait } = stage();
  const takeField = race["takeField"].bind(race);
  race["takeField"] = (...field) => {
    takeField(...field);
    race["backstage"].add("starting gate", () => void journal.push("gate"));
  };
  shaders.isLinked = false;
  race.setField([spec("アオバ")], 1600);
  bringDaylight();
  await wait(20_100);
  race.setField([spec("アオバ"), spec("コハク")], 1600);
  shaders.isLinked = true;
  await wait(100);
  expect(race["isOnAir"]).toBe(true);
  const changed = journal.slice(journal.indexOf("コハク"));
  expect(changed).toEqual(["コハク", "field of 2", "gate", "course view", "wait at gate", "ask", "prepare draw"]);
});

it("コースの画を用意している間にパドックが届いたら、パドックで始める", async () => {
  const { race, journal, shaders, bringPaddock, bringDaylight, wait } = stage();
  shaders.isLinked = false;
  race.setField([spec("アオバ")], 1600);
  bringDaylight();
  await wait(20_100);
  expect(journal).toContain("wait at gate");
  bringPaddock();
  await wait(20);
  expect(journal).not.toContain("enter paddock");
  shaders.isLinked = true;
  await wait(20);
  expect(race["isOnAir"]).toBe(true);
  expect(journal.at(-1)).toBe("enter paddock");
});

it("シェーダーを待つ間に出走馬が変わったら、新しい馬の分も頼んでから映す", async () => {
  const { race, journal, shaders, bringPaddock, bringDaylight, wait } = stage();
  race.setField([spec("アオバ")], 1600);
  bringDaylight();
  bringPaddock();
  shaders.isLinked = false;
  await wait(100);
  race.setField([spec("アオバ"), spec("コハク")], 1600);
  race.setField([spec("アオバ"), spec("ヒスイ")], 2000);
  await wait(100);
  shaders.isLinked = true;
  await wait(100);
  expect(race["isOnAir"]).toBe(true);
  // 続けて変えられても、最後の頼みだけを組む。残る馬は作り直さない
  expect(journal.filter(entry => ["アオバ", "コハク", "ヒスイ"].includes(entry))).toEqual(["アオバ", "ヒスイ"]);
  expect(journal.slice(-4)).toEqual(["ヒスイ", "field of 2", "ask", "prepare draw"]);
});

it("どの段で閉じても、そこから先は何も組まない", async () => {
  for (let steps = 0; steps < 25; steps++) {
    const { race, journal, bringPaddock, bringDaylight, wait } = stage();
    bringDaylight();
    bringPaddock();
    race.setField([spec("アオバ"), spec("コハク")], 1600);
    for (let i = 0; i < steps; i++) await vi.advanceTimersToNextTimerAsync();
    const wasOnAir = race["isOnAir"];
    Object.assign(race, { disposed: true });
    race["field"].clear();
    race["backstage"].clear();
    const before = journal.length;
    await wait(30_000);
    expect(journal.length, `closed after ${steps} steps`).toBe(before);
    expect(race["isOnAir"]).toBe(wasOnAir);
  }
});

it("途中で失敗したら、待たせたままにせずに知らせる", async () => {
  const { race, wait } = stage();
  const error = new Error("no memory");
  race["environment"].buildSurroundings = () => {
    throw error;
  };
  race.setField([spec("アオバ")], 1600);
  await wait();
  expect(race["announce"].failed).toHaveBeenCalledWith(error);
  expect(race["isOnAir"]).toBe(false);
});

it("ゲートを組み直すときは、前のゲートが消える前に頼んで、同じシェーダーを引き継ぐ", () => {
  const shaders = { add: vi.fn(), ask: vi.fn() };
  const race: RaceScene = Object.assign(Object.create(RaceScene.prototype), {
    lanes: [0],
    horses: [{ spec: spec("アオバ") }],
    path: racePathFor("turf", 1600),
    startX: 0,
    environment: { uniforms: createCourseUniforms(new THREE.Vector3(0, 1, 0)) },
    courseEquipment: new THREE.Group(),
    shaders,
  });
  race["rebuildGate"]();
  const previous = race["gate"]!;
  expect(shaders.add).toHaveBeenCalledWith(previous.group);
  race["rebuildGate"]();
  expect(shaders.ask).toHaveBeenCalledWith(race["gate"]!.group);
  const [asked, gone] = [shaders.ask, vi.mocked(previous.dispose)].map(({ mock }) => mock.invocationCallOrder[0]);
  expect(asked).toBeLessThan(gone);
});

/** 中継の合間の用意。コースは 3 歩で組み終わり、スタジオのシェーダーはいつまでも残っている */
function rehearsal() {
  const { race } = stage();
  const news = vi.fn(() => true);
  const quality = { isDeciding: false };
  const shaders = { step: vi.fn(() => false), finish: vi.fn(), isInTheWay: false };
  Object.assign(race, { quality, shaders, studio: { prepareStep: news, shaders: { isInTheWay: false } } });
  race["backstage"].add("racecourse", function* () {
    yield;
    yield;
  });
  return { race, news, quality, shaders };
}

it("画質を見極めている間は、計測を乱さないよう用意を休み、結論が出たら続ける", () => {
  const { race, quality, shaders } = rehearsal();
  quality.isDeciding = true;
  for (let i = 0; i < 9; i++) race["prepareNext"]();
  expect(shaders.step).not.toHaveBeenCalled();
  expect(race["backstage"].isEmpty).toBe(false);
  quality.isDeciding = false;
  for (let i = 0; i < 3; i++) race["prepareNext"]();
  expect(race["backstage"].isEmpty).toBe(true);
});

it("騎乗合図の間は残りのコースを急いで組み、入線するまでスタジオの組み立てを待つ", () => {
  const { race, news, quality, shaders } = rehearsal();
  // 出走は、画質の見極めより急ぐ
  Object.assign(race, { mounting: true });
  quality.isDeciding = true;
  race["prepareNext"]();
  expect(race["backstage"].isEmpty).toBe(true);
  expect(shaders.finish).toHaveBeenCalled();
  expect(news).not.toHaveBeenCalled();
  quality.isDeciding = false;
  race["prepareNext"]();
  expect(news).not.toHaveBeenCalled();
  Object.assign(race, { winnerCrossed: true });
  race["prepareNext"]();
  expect(news).toHaveBeenCalledTimes(1);
});

it.each([true, false])("暗転の間に描いておくのは、用意のできたスタジオだけ（%s）", isReady => {
  const render = vi.fn<(scene: THREE.Scene) => void>();
  const studio = { isReady, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() };
  const station = { position: new THREE.Vector3(0, 2, 9) };
  const race: RaceScene = Object.assign(Object.create(RaceScene.prototype), {
    renderer: { getRenderTarget: () => null, setRenderTarget() {}, render },
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    sun: new THREE.DirectionalLight(),
    path: { pointAt: () => new THREE.Vector3() },
    dust: { points: new THREE.Group() },
    environment: { vision: { copyBroadcast() {} } },
    getBroadcastPlan: () => ({ cuts: [station], winner: station }),
    studio,
  });
  race["warmFinishBroadcast"](false);
  expect(render.mock.calls.some(([scene]) => scene === studio.scene)).toBe(isReady);
});
