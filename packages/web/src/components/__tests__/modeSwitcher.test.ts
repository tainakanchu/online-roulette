// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { preloadHorseRaceOnIntent } from "../../utils/preloadHorseRace";
import { ModeSwitcher } from "../ModeSwitcher";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../utils/preloadHorseRace", () => ({ preloadHorseRaceOnIntent: vi.fn() }));

it("fetches the race as the pointer reaches its tab, but not while the wheel is spinning", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const cross = (disabled: boolean) => {
    act(() => root.render(createElement(ModeSwitcher, { mode: "roulette", onChange() {}, disabled })));
    act(() => void host.querySelectorAll("button")[3]!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
  };
  cross(true);
  expect(preloadHorseRaceOnIntent).not.toHaveBeenCalled();
  cross(false);
  expect(preloadHorseRaceOnIntent).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
