// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { HorseRaceMode } from "../HorseRaceMode";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "ja" } }) };
});
vi.mock("../../../hooks/raceOddsWorker", () => ({ prepareOdds: vi.fn() }));
vi.mock("../raceRecorder", () => ({ isRaceRecordingSupported: () => false }));
vi.mock("../RaceBroadcastHud", () => ({ RaceBroadcastHud: () => null }));
vi.mock("../scene/RaceScene", () => ({
  // RaceScene は new で呼ばれるので、アロー関数ではなく function で返す
  RaceScene: vi.fn(function () {
    return mockScene;
  }),
}));

const mockScene = {
  opened: Promise.resolve(),
  setVision: vi.fn(),
  setPaddockEntries: vi.fn(),
  startRace: vi.fn(),
  isInPaddock: () => false,
  getRacingSilks: () => [],
  setField: vi.fn(),
  setFrameListener: vi.fn(),
  setPaddockListener: vi.fn(),
  setHorseLabelsVisible: vi.fn(),
  setSaddlecloth: vi.fn(),
  setResultPanel: vi.fn(),
  setCourse: vi.fn(),
  setWind: vi.fn(),
  stopNews: vi.fn(),
  prepareNews: vi.fn(),
  resetToGate: vi.fn(),
  prepareRace: vi.fn(),
  showGate: vi.fn(),
  showPaddock: vi.fn(),
  dispose: vi.fn(),
};

it("keeps the official board intact when next-race odds arrive, then advances on reset", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(HorseRaceMode, { options: ["アオバ", "コハク"] })));
    expect(mockScene.prepareNews).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>(".race-start-button")!.click());
    expect(mockScene.prepareNews).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(2200);
    });
    const [, callbacks] = mockScene.startRace.mock.calls[0];
    expect(mockScene.setVision).toHaveBeenLastCalledWith(expect.objectContaining({ raceNumber: 1 }));
    mockScene.setVision.mockClear();
    mockScene.setPaddockEntries.mockClear();

    act(() => {
      callbacks.onBoardChange(true);
      callbacks.onComplete();
    });
    expect(mockScene.setPaddockEntries).toHaveBeenCalledTimes(1);
    expect(mockScene.setVision).not.toHaveBeenCalled();

    act(() => host.querySelector<HTMLButtonElement>(".race-reset-button")!.click());
    expect(mockScene.setVision).toHaveBeenCalledTimes(1);
    expect(mockScene.setVision).toHaveBeenCalledWith(expect.objectContaining({ raceNumber: 2 }));
  } finally {
    act(() => root.unmount());
    window.localStorage.clear();
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  }
});
