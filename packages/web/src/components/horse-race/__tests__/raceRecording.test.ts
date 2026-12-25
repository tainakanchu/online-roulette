// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { downloadImage } from "../../../utils/imageUtils";
import { HorseRaceMode } from "../HorseRaceMode";
import { indexRaceVideo, RaceRecorder, type RaceVideo } from "../raceRecorder";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { language: "ja" } }) };
});
vi.mock("../../../hooks/raceOddsWorker", () => ({ prepareOdds: vi.fn() }));
vi.mock("../../../utils/imageUtils", async importOriginal => ({
  ...(await importOriginal<typeof import("../../../utils/imageUtils")>()),
  downloadImage: vi.fn(),
}));
vi.mock("../RaceBroadcastHud", () => ({ RaceBroadcastHud: () => null }));
vi.mock("../raceRecorder", () => ({
  isRaceRecordingSupported: () => true,
  indexRaceVideo: vi.fn(),
  RaceRecorder: vi.fn(function () {
    return { captureFrame: vi.fn(), stop: () => Promise.resolve(recording), dispose: vi.fn() };
  }),
}));
vi.mock("../scene/RaceScene", () => ({
  RaceScene: vi.fn(function () {
    return scene;
  }),
}));

// 結果のまとめ（getRaceSummary）がないので、確定したらニュースを挟まずに録画を終える
const methods: Record<string, unknown> = {
  getRacingSilks: () => [],
  startRace: vi.fn(),
  opened: Promise.resolve(),
};
const scene = new Proxy(methods, { get: (target, key: string) => (target[key] ??= vi.fn()) });
const recording: RaceVideo = { blob: new Blob(["raw"]), extension: "mp4", indexing: "pending" };

const onNotify = vi.fn();
let host: HTMLDivElement;
let root: Root;
const button = (name: string) => host.querySelector<HTMLButtonElement>(`.race-${name}`);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const start = () => act(() => button("start-button")!.click());
/** 出走したレースを確定させる */
const complete = async () => {
  await wait(2200);
  const [, callbacks] = vi.mocked(methods.startRace as (...args: unknown[]) => void).mock.lastCall as [
    unknown,
    { onComplete: () => void },
  ];
  act(() => callbacks.onComplete());
};
/** 出走から確定まで進め、録画があれば止める */
const race = async () => {
  start();
  await complete();
  await wait(4000);
};

const indexed: RaceVideo = { blob: new Blob(["indexed"]), extension: "mp4", indexing: "done" };
/** 書き直しを終わらせずにおく。終わらせる関数を返す */
const holdIndexing = () => {
  let finish = () => {};
  vi.mocked(indexRaceVideo).mockReturnValue(
    new Promise(resolve => {
      finish = () => resolve(indexed);
    })
  );
  return () => act(async () => finish());
};

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(createElement(HorseRaceMode, { options: ["アオバ", "コハク"], onNotify })));
});

afterEach(() => {
  act(() => root.unmount());
  window.localStorage.clear();
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

it("録画を切ると、録画せず、保存ボタンも出さない", async () => {
  expect(button("record-toggle")!.getAttribute("aria-pressed")).toBe("true");
  act(() => button("record-toggle")!.click());
  expect(button("record-toggle")!.getAttribute("aria-pressed")).toBe("false");
  await race();
  expect(RaceRecorder).not.toHaveBeenCalled();
  expect(button("video-button")).toBeNull();

  // 開き直しても切ったまま
  await act(async () => root.render(createElement(HorseRaceMode, { key: 2, options: ["アオバ", "コハク"] })));
  expect(button("record-toggle")!.getAttribute("aria-pressed")).toBe("false");
});

it("録画を切ると軽くなることを、触れなくても読める説明で添える", () => {
  const hint = host.querySelector(`#${button("record-toggle")!.getAttribute("aria-describedby")}`);
  expect(hint!.textContent).toBe("race.video.recordHint");
});

it("描いたフレームは、走っているレースの録画に渡す", async () => {
  await race();
  start();
  const [listener] = vi.mocked(methods.setFrameListener as (...args: unknown[]) => void).mock.lastCall as [
    (canvas: HTMLCanvasElement) => void,
  ];
  const canvas = document.createElement("canvas");
  listener(canvas);
  const [previous, current] = vi.mocked(RaceRecorder).mock.results.map(({ value }) => value);
  expect(previous.captureFrame).not.toHaveBeenCalled();
  expect(current.captureFrame).toHaveBeenCalledExactlyOnceWith(canvas);
});

it("保存を押してから 1 度だけ書き直し、その間は 2 回押せない", async () => {
  await race();
  expect(RaceRecorder).toHaveBeenCalledTimes(1);
  expect(indexRaceVideo).not.toHaveBeenCalled();

  const finishIndexing = holdIndexing();
  act(() => button("video-button")!.click());
  expect(button("video-button")).toMatchObject({ disabled: true });
  expect(button("video-button")!.textContent).toContain("race.video.preparing");
  act(() => button("video-button")!.click());
  expect(downloadImage).not.toHaveBeenCalled();
  await finishIndexing();
  expect(downloadImage).toHaveBeenCalledTimes(1);
  expect(onNotify).toHaveBeenLastCalledWith("race.video.downloaded");

  // もう一度押したときは待たずに、クリックの中でダウンロードを始める
  button("video-button")!.click();
  expect(downloadImage).toHaveBeenCalledTimes(2);
  expect(downloadImage).toHaveBeenLastCalledWith(indexed.blob, expect.stringMatching(/^horse-race-.*\.mp4$/));
  expect(indexRaceVideo).toHaveBeenCalledTimes(1);
});

it("書き直している間に次のレースを始めても、前の動画は保存だけして、次のレースの動画として出さない", async () => {
  await race();
  const finishIndexing = holdIndexing();
  act(() => button("video-button")!.click());
  start();
  await finishIndexing();
  expect(downloadImage).toHaveBeenCalledExactlyOnceWith(indexed.blob, expect.any(String));

  await complete();
  expect(button("video-button")).toMatchObject({ disabled: true });
  expect(button("video-button")!.textContent).toContain("race.video.recording");
  await wait(4000);
  expect(button("video-button")!.textContent).toContain("race.video.save");
});

it("書き直せなかったときは、元の録画を保存してシークの制限を知らせる", async () => {
  await race();
  vi.mocked(indexRaceVideo).mockResolvedValue({ ...recording, indexing: "failed" });
  await act(async () => button("video-button")!.click());
  expect(downloadImage).toHaveBeenCalledWith(recording.blob, expect.any(String));
  expect(onNotify).toHaveBeenLastCalledWith("race.video.indexingFailed");
});
