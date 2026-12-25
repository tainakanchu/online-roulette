// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { loadQualityMode, saveQualityMode } from "../../../utils/raceQuality";
import { HorseRaceMode } from "../HorseRaceMode";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "ja" } }) };
});
vi.mock("../../../hooks/raceOddsWorker", () => ({ prepareOdds: vi.fn() }));
vi.mock("../RaceBroadcastHud", () => ({ RaceBroadcastHud: () => null }));
vi.mock("../scene/RaceScene", () => ({
  RaceScene: vi.fn(function () {
    return scene;
  }),
}));

const methods: Record<string, unknown> = {
  getRacingSilks: () => [],
  setQualityMode: vi.fn(),
  opened: Promise.resolve(),
};
const scene = new Proxy(methods, { get: (target, key: string) => (target[key] ??= vi.fn()) });

let host: HTMLDivElement;
let root: Root;
const select = () => host.querySelector<HTMLSelectElement>(".race-quality-select")!;
const open = (key: number) =>
  act(async () => root.render(createElement(HorseRaceMode, { key, options: ["アオバ", "コハク"] })));
const choose = (value: string) =>
  act(() => {
    select().value = value;
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  window.localStorage.clear();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

it("画質は選んだときだけシーンに渡し、開き直しても覚えている", async () => {
  await open(1);
  expect(select().value).toBe("auto");
  choose("light");
  expect(methods.setQualityMode).toHaveBeenCalledExactlyOnceWith("light");
  expect(loadQualityMode()).toBe("light");

  await open(2);
  expect(select().value).toBe("light");
  expect(methods.setQualityMode).toHaveBeenCalledTimes(1);
});

it("保存した画質は、開いただけではシーンに渡さない（?quality= の指定を打ち消さない）", async () => {
  saveQualityMode("high");
  await open(1);
  expect(select().value).toBe("high");
  expect(methods.setQualityMode).not.toHaveBeenCalled();
});

it("レース中も画質は変えられる", async () => {
  await open(1);
  act(() => host.querySelector<HTMLButtonElement>(".race-start-button")!.click());
  expect(host.querySelector<HTMLSelectElement>(".race-wind-select")!.disabled).toBe(true);
  expect(select().disabled).toBe(false);
});
