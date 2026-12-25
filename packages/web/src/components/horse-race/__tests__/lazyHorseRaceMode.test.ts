// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { LazyHorseRaceMode } from "../LazyHorseRaceMode";

const network = vi.hoisted(() => ({ isUp: false }));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../scene/RaceScene", () => ({}));
vi.mock("../HorseRaceMode", () => {
  if (!network.isUp) throw new TypeError("Failed to fetch dynamically imported module");
  return { HorseRaceMode: () => "race" };
});

it("opens on the next try once the chunk can be reached again", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const host = document.createElement("div");
  const open = async () => {
    const root = createRoot(host);
    await act(async () => root.render(createElement(LazyHorseRaceMode, { options: [] })));
    return () => act(() => root.unmount());
  };
  try {
    const leave = await open();
    await vi.waitFor(() => expect(host.textContent).toBe("race.loadError"));
    leave();

    network.isUp = true;
    onLine.mockReturnValue(true);
    const leaveAgain = await open();
    await vi.waitFor(() => expect(host.textContent).toBe("race"));
    leaveAgain();
  } finally {
    vi.restoreAllMocks();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  }
});
