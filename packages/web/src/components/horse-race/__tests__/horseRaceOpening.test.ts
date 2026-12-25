// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HorseRaceMode } from "../HorseRaceMode";
import type { PaddockFocus } from "../scene/RaceScene";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "ja" } }) };
});
vi.mock("../../../hooks/raceOddsWorker", () => ({ prepareOdds: vi.fn() }));
vi.mock("../RaceBroadcastHud", () => ({ RaceBroadcastHud: () => null }));
vi.mock("../scene/RaceScene", () => ({
  RaceScene: vi.fn(function () {
    return createScene();
  }),
}));

interface FakeScene {
  open: () => void;
  fail: (error: Error) => void;
  setField: ReturnType<typeof vi.fn>;
  setPaddockListener: ReturnType<typeof vi.fn<(listener: ((focus: PaddockFocus | null) => void) | null) => void>>;
  dispose: ReturnType<typeof vi.fn>;
}
let scenes: FakeScene[];
function createScene() {
  let open!: () => void, fail!: (error: Error) => void;
  const opened = new Promise<void>((resolve, reject) => ([open, fail] = [resolve, reject]));
  const methods: Record<string, unknown> = { opened, open, fail, getRacingSilks: () => [] };
  const scene = new Proxy(methods, { get: (target, key: string) => (target[key] ??= vi.fn()) });
  scenes.push(scene as unknown as FakeScene);
  return scene;
}

let host: HTMLDivElement;
let root: Root;
const mount = (options: string[], wrap = false) => {
  const mode = createElement(HorseRaceMode, { options });
  return act(async () => root.render(wrap ? createElement(StrictMode, null, mode) : mode));
};
const start = () => host.querySelector<HTMLButtonElement>(".race-start-button")!;
const shows = (part: "loading" | "error" | "message") => host.querySelector(`.race-stage-${part}`) !== null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  scenes = [];
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  window.localStorage.clear();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

it("最初の画が出るまでは読み込み中のままで、出走できない", async () => {
  await mount(["アオバ", "コハク"]);
  const [scene] = scenes;
  // 出走馬は先に渡す。シーンはそれを見て、最初の画に要るものをそろえる
  expect(scene.setField).toHaveBeenCalledTimes(1);
  expect([shows("loading"), start().disabled]).toEqual([true, true]);
  await act(async () => scene.open());
  expect([shows("loading"), start().disabled]).toEqual([false, false]);
});

it("待っている間に出走馬が変わったら、シーンに渡し直す", async () => {
  await mount(["アオバ", "コハク"]);
  await mount(["アオバ", "コハク", "ヒスイ"]);
  const [scene] = scenes;
  expect(scene.setField.mock.calls.map(([field]) => field.length)).toEqual([2, 3]);
  expect(shows("loading")).toBe(true);
});

it("抜けた参加者の馬がまだ映っている間、番号を継いだ馬の名前を付けない", async () => {
  await mount(["アオバ", "コハク", "ヒスイ"]);
  const [scene] = scenes;
  const film = (name: string) =>
    act(() => scene.setPaddockListener.mock.lastCall![0]!({ number: 1, name, entering: false }));
  const caption = () => host.querySelector(".paddock-telop-name")?.textContent;
  film("アオバ");
  expect(caption()).toBe("アオバ");
  await mount(["コハク", "ヒスイ"]);
  expect(caption()).toBeUndefined();
  film("コハク");
  expect(caption()).toBe("コハク");
});

it("組み立てに失敗したら、読み込み中のまま待たせず、開けなかったと伝える", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await mount(["アオバ", "コハク"]);
  await act(async () => scenes[0].fail(new Error("no memory")));
  expect([shows("loading"), shows("error"), start().disabled]).toEqual([false, true, true]);
});

it("StrictMode で開き直してもシーンは 1 つだけで、閉じた後の知らせには応えない", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await mount(["アオバ", "コハク"], true);
  expect(scenes).toHaveLength(1);
  const [scene] = scenes;
  expect(scene.setField).toHaveBeenCalled();
  act(() => root.unmount());
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  scene.fail(new Error("lost context"));
  await Promise.resolve();
  expect(error).not.toHaveBeenCalled();
  root = createRoot(host);
});
