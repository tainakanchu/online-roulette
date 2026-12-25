import { beforeEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import { railChuteFor } from "../../../../utils/courseRails";
import { createEnvironment, type Environment } from "../environment";
import type { GroundContact } from "../groundContact";
import { loadModel } from "../models";
import { createModelRails } from "../rails";
import { StepQueue } from "../stepQueue";

const stage = vi.hoisted(() => {
  // 柵の組み直しだけを調べる。ほかの建物や草木は空の入れ物に置き換える。
  const scenery = async () => {
    const { Group, Vector2 } = await import("three");
    const uniform = { value: 0 };
    return {
      group: new Group(),
      perimeter: new Group(),
      grove: new Group(),
      race: new Group(),
      throwers: [],
      crowdUniforms: { uTime: uniform, uAmp: uniform, uFinishSeconds: uniform, uField: { value: new Vector2() } },
      update() {},
      dispose() {},
    };
  };
  const material = async () => new (await import("three")).MeshBasicMaterial();
  return { scenery, material };
});
vi.mock("../models", () => ({ loadModel: vi.fn(), takeNode: vi.fn() }));
vi.mock("../rails", async original => ({ ...(await original<object>()), createModelRails: vi.fn() }));
vi.mock("../grandstand", async () => {
  const part = await stage.scenery();
  return {
    *createGrandstand() {
      yield;
      return part;
    },
  };
});
vi.mock("../trees", async () => {
  const part = await stage.scenery();
  return { createBoundaryTrees: () => part };
});
vi.mock("../neighborhood", async () => {
  const part = await stage.scenery();
  return { createNeighborhood: () => part };
});
vi.mock("../nakayamaFacilities", async () => {
  const part = await stage.scenery();
  return { createNakayamaFacilities: () => part };
});
vi.mock("../nakayamaTextures", () => ({ createNakayamaTextures: () => ({ dispose() {} }) }));
vi.mock("../courseRelief", () => ({ createTurfWear: () => ({ dispose() {} }) }));
vi.mock("../groundTextures", async () => {
  const { Texture } = await import("three");
  return { loadGroundDetail: () => new Texture() };
});
vi.mock("../landscape", async () => {
  const material = await stage.material();
  return { createFarGroundMaterial: () => material };
});
vi.mock("../dirt", async () => {
  const material = await stage.material();
  return {
    *createDirtMaterial() {
      yield;
      return material;
    },
  };
});
vi.mock("../grass", async () => {
  const { Object3D } = await import("three");
  const material = await stage.material();
  return {
    createTurfMaterial: () => material,
    GrassField: class {
      mesh = new Object3D();
      setZone() {}
      setCenter() {}
      dispose() {}
    },
  };
});
vi.mock("../turfVision", async () => {
  const { Group } = await import("three");
  return {
    TurfVision: class {
      group = new Group();
      createRepeater = () => new Group();
      dispose() {}
    },
  };
});

const rails = vi.mocked(createModelRails);
let arrive: (gltf: Awaited<ReturnType<typeof loadModel>>) => void;

beforeEach(() => {
  rails.mockReset().mockImplementation(() => ({ group: new THREE.Group(), setTurf: vi.fn(), dispose: vi.fn() }));
  vi.mocked(loadModel).mockImplementation(file => new Promise(resolve => file === "rails.glb" && (arrive = resolve)));
});

async function openCourse(prepare: (environment: Environment) => void = () => {}) {
  const backstage = new StepQueue();
  const shaders = { add: vi.fn(), ask: vi.fn() };
  const environment = createEnvironment(new THREE.Vector3(0, 1, 0), {
    grassBlades: 1,
    contact: {} as GroundContact,
    detailedTrees: false,
    backstage,
    shaders,
  });
  for (const _ of environment.buildSurroundings());
  environment.loadCourse();
  prepare(environment);
  backstage.finish();
  const frame = () => environment.update(0, 0, 0);
  const deliverModel = async () => {
    arrive({} as Awaited<ReturnType<typeof loadModel>>);
    await new Promise(resolve => setTimeout(resolve));
  };
  return { environment, backstage, shaders, frame, deliverModel };
}
/** 組んだ柵のうち、選んだ距離で開ける引込線ごとに変わる内ラチの本数。 */
const segments = () => rails.mock.calls.map(([, , layout]) => layout.inner.length);

it("パドックを映している間は距離を変えても柵を組み直さず、コースに戻るときに最後の距離で 1 回だけ組む", async () => {
  const { environment, frame, deliverModel } = await openCourse();
  await deliverModel();
  expect(rails).toHaveBeenCalledTimes(1);
  environment.setPaddockView(true);
  // 1600・1800・2000・2200m とダート 1200m では、開ける引込線が違う。
  for (const meters of [1800, 2000, 2200]) {
    environment.setRailCourse("turf", meters);
    frame();
  }
  environment.setRailCourse("dirt", 1200);
  environment.setCourse("dirt", 0);
  frame();
  expect(rails).toHaveBeenCalledTimes(1);
  environment.setPaddockView(false);
  expect(rails).toHaveBeenCalledTimes(2);
  expect(railChuteFor("dirt", 1200)).not.toBe(railChuteFor("turf", 1600));
  const [mile, sprint] = segments();
  expect(sprint).not.toBe(mile);
  const [first, second] = rails.mock.results.map(({ value }) => value as ReturnType<typeof createModelRails>);
  expect(first.dispose).toHaveBeenCalled();
  expect(second.setTurf).toHaveBeenLastCalledWith(false);
  frame();
  expect(rails).toHaveBeenCalledTimes(2);

  // 選び直して元の距離に戻したら、組み直すものはない。
  environment.setPaddockView(true);
  environment.setRailCourse("turf", 1600);
  environment.setRailCourse("dirt", 1200);
  environment.setPaddockView(false);
  expect(rails).toHaveBeenCalledTimes(2);
  environment.dispose();
  // 地形の測量は最初の 1 回だけで、時間がかかる
}, 30_000);

it("組み直した柵は、前の柵が消える前に頼んで、同じシェーダーを引き継ぐ", async () => {
  const { environment, shaders, frame, deliverModel } = await openCourse();
  await deliverModel();
  environment.setRailCourse("turf", 1800);
  frame();
  const [first, second] = rails.mock.results.map(({ value }) => value as ReturnType<typeof createModelRails>);
  expect(shaders.ask).toHaveBeenLastCalledWith(second.group);
  const [asked, gone] = [shaders.ask, vi.mocked(first.dispose)].map(({ mock }) => mock.invocationCallOrder.at(-1)!);
  expect(asked).toBeLessThan(gone);
  environment.dispose();
});

it("コースを映している間の変更は次のフレームで、パドックの間に届いたモデルはコースに戻るときに組む", async () => {
  const { environment, frame, deliverModel } = await openCourse();
  environment.setPaddockView(true);
  await deliverModel();
  expect(rails).not.toHaveBeenCalled();
  environment.setPaddockView(false);
  expect(rails).toHaveBeenCalledTimes(1);
  environment.setRailCourse("turf", 1800);
  frame();
  expect(rails).toHaveBeenCalledTimes(2);
  environment.dispose();
});

it("モデルに部品が足りなければ、仮の柵のままコースを開く", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  rails.mockImplementation(() => {
    throw new Error("rails.glb: InnerRailSegment not found");
  });
  const { environment, deliverModel } = await openCourse();
  environment.setPaddockView(true);
  await deliverModel();
  expect(() => environment.setPaddockView(false)).not.toThrow();
  expect(warn).toHaveBeenCalledTimes(1);
  environment.setRailCourse("turf", 1800);
  environment.update(0, 0, 0);
  expect(rails).toHaveBeenCalledTimes(1);
  environment.dispose();
  warn.mockRestore();
});

it("パドックの間に届いたモデルは中継の合間に組み、コースに戻るときには待たせない", async () => {
  const { environment, backstage, shaders, frame, deliverModel } = await openCourse(e => e.setPaddockView(true));
  await deliverModel();
  backstage.finish();
  expect(rails).toHaveBeenCalledTimes(1);
  const [{ value: built }] = rails.mock.results;
  expect(shaders.add).toHaveBeenCalledWith((built as ReturnType<typeof createModelRails>).group);
  environment.setPaddockView(false);
  frame();
  expect(rails).toHaveBeenCalledTimes(1);
  environment.dispose();
});

it("コースを組む前に選び直されていたら、組むときの設定で組む", async () => {
  const { environment, deliverModel } = await openCourse(early => {
    early.setPaddockView(true);
    early.setCourse("dirt", 1);
    early.setRailCourse("dirt", 1200);
  });
  expect(environment.uniforms.uWetness.value).toBe(1);
  await deliverModel();
  environment.setPaddockView(false);
  expect(rails).toHaveBeenCalledTimes(1);
  const [, , layout] = rails.mock.calls[0];
  const [{ value: built }] = rails.mock.results;
  expect((built as ReturnType<typeof createModelRails>).setTurf).toHaveBeenLastCalledWith(false);
  environment.setRailCourse("turf", 1600);
  environment.update(0, 0, 0);
  expect(segments()[1]).not.toBe(layout.inner.length);
  environment.dispose();
});

it("組んでいる途中で閉じても、後から届いたモデルは誰も組まない", async () => {
  const { environment, backstage, deliverModel } = await openCourse(e => e.setPaddockView(true));
  environment.dispose();
  await deliverModel();
  expect(backstage.isEmpty).toBe(true);
  expect(rails).not.toHaveBeenCalled();
});
