import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { HorseRaceMode } from "../HorseRaceMode";

jest.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "ja" } }) };
});
jest.mock("../../../hooks/raceOddsWorker", () => ({ prepareOdds: jest.fn() }));
jest.mock("../raceRecorder", () => ({ isRaceRecordingSupported: () => false }));
jest.mock("../RaceBroadcastHud", () => ({ RaceBroadcastHud: () => null }));
jest.mock("../scene/RaceScene", () => ({ RaceScene: jest.fn(() => mockScene) }));

const mockScene = {
  setVision: jest.fn(),
  setPaddockEntries: jest.fn(),
  startRace: jest.fn(),
  isInPaddock: () => false,
  getRacingSilks: () => [],
  setField: jest.fn(),
  setFrameListener: jest.fn(),
  setPaddockListener: jest.fn(),
  setHorseLabelsVisible: jest.fn(),
  setSaddlecloth: jest.fn(),
  setResultPanel: jest.fn(),
  setCourse: jest.fn(),
  setWind: jest.fn(),
  stopNews: jest.fn(),
  prepareNews: jest.fn(),
  resetToGate: jest.fn(),
  prepareRace: jest.fn(),
  showGate: jest.fn(),
  showPaddock: jest.fn(),
  dispose: jest.fn(),
};

it("keeps the official board intact when next-race odds arrive, then advances on reset", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(HorseRaceMode, { options: ["アオバ", "コハク"] })));
    act(() => host.querySelector<HTMLButtonElement>(".race-start-button")!.click());
    act(() => { jest.advanceTimersByTime(2200); });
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
    jest.useRealTimers();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  }
});
