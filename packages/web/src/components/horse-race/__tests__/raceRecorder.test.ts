// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawBroadcast, type BroadcastFrame } from "../broadcastGraphics";
import { finalizeRaceVideo } from "../finalizeRaceVideo";
import { indexRaceVideo, RaceRecorder } from "../raceRecorder";

vi.mock("../broadcastGraphics", async importOriginal => ({
  ...(await importOriginal<typeof import("../broadcastGraphics")>()),
  drawBroadcast: vi.fn(),
}));
vi.mock("../finalizeRaceVideo", () => ({ finalizeRaceVideo: vi.fn() }));

/** 録画を止めると、残りのデータ → stop の順に知らせる */
class FakeMediaRecorder extends EventTarget {
  static isTypeSupported = () => true;
  static made: FakeMediaRecorder[] = [];
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  state = "inactive";
  mimeType = "video/mp4";
  constructor(
    readonly stream: { canvas: HTMLCanvasElement },
    readonly options: { videoBitsPerSecond: number }
  ) {
    super();
    FakeMediaRecorder.made.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["movie"]) });
    this.dispatchEvent(new Event("stop"));
  }
}

const stage = (width: number, height: number) => ({ width, height }) as HTMLCanvasElement;
let now = 0;
const smoothing: string[] = [];

beforeEach(() => {
  now = 1000;
  smoothing.length = 0;
  FakeMediaRecorder.made = [];
  vi.mocked(drawBroadcast).mockReset();
  vi.mocked(finalizeRaceVideo).mockReset();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.assign(HTMLCanvasElement.prototype, {
    captureStream(this: HTMLCanvasElement) {
      return { canvas: this, getTracks: () => [] };
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
    const context = {
      imageSmoothingQuality: "low",
      save: () => {},
      restore: () => {},
      fillRect: () => {},
      // 画面を写したときの補間を控える
      drawImage() {
        smoothing.push(this.imageSmoothingQuality);
      },
    };
    return context as unknown as null;
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLCanvasElement.prototype, "captureStream");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("録画の大きさ", () => {
  const PC = { width: 1920, height: 1080 };
  const PHONE = { width: 393, height: 852 };
  /** 画面の大きさ（CSS の画素）と、ページの一部を全画面にできるブラウザか */
  const openOn = (screen: { width: number; height: number }, fullscreenEnabled: boolean) => {
    vi.stubGlobal("screen", screen);
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: fullscreenEnabled });
  };
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenEnabled");
  });

  it.each([
    ["PC の埋め込み", PC, true, 909, 568, 1080, 8_000_000],
    ["PC の全画面", PC, true, 2304, 1296, 1080, 8_000_000],
    ["全画面にできない PC の埋め込み", PC, false, 1212, 758, 720, 5_000_000],
    ["スマホの埋め込み", PHONE, true, 522, 444, 720, 5_000_000],
    ["スマホの縦向きの全画面", PHONE, true, 589, 1278, 1080, 8_000_000],
  ])("%s は、映せる細かさに足りる大きさで録る", (_, screen, canFill, width, height, lines, bitsPerSecond) => {
    openOn(screen, canFill);
    new RaceRecorder(60).captureFrame(stage(width, height));
    const [{ stream, options }] = FakeMediaRecorder.made;
    expect(stream.canvas).toMatchObject({ width: (lines * 16) / 9, height: lines });
    expect(options.videoBitsPerSecond).toBe(bitsPerSecond);
  });

  it("ページの中で出走してから全画面にしても、1080p のまま録り続ける", () => {
    openOn(PC, true);
    const recorder = new RaceRecorder(60);
    recorder.captureFrame(stage(909, 568));
    now += 100;
    recorder.captureFrame(stage(2304, 1296));
    expect(FakeMediaRecorder.made).toHaveLength(1);
    expect(FakeMediaRecorder.made[0].stream.canvas).toMatchObject({ width: 1920, height: 1080 });
  });

  it("高品質の補間は、拡大と半分より小さい縮小だけに使う", () => {
    for (const [width, height] of [
      [909, 568],
      [1920, 1080],
      [3840, 2160],
      [5120, 2880],
    ]) {
      new RaceRecorder(60).captureFrame(stage(width, height));
    }
    expect(smoothing).toEqual(["high", "low", "low", "high"]);
  });
});

it("重ねる勝負服と写真は、画面の写し方によらず高品質で縮める", () => {
  const recorder = new RaceRecorder(60);
  recorder.overlay = { ...recorder.overlay, broadcast: {} as BroadcastFrame };
  vi.mocked(drawBroadcast).mockImplementation(({ imageSmoothingQuality }) => {
    smoothing.push(imageSmoothingQuality);
    return false;
  });
  recorder.captureFrame(stage(1920, 1080));
  expect(smoothing).toEqual(["low", "high"]);
});

describe("動画の書き直し", () => {
  const record = async () => {
    const recorder = new RaceRecorder(60);
    recorder.captureFrame(stage(1920, 1080));
    const video = await recorder.stop();
    if (!video) throw new Error("no video");
    return video;
  };

  it("録画を止めただけでは行わず、保存するときに行う", async () => {
    const video = await record();
    expect(video).toMatchObject({ extension: "mp4", indexing: "pending" });
    expect(finalizeRaceVideo).not.toHaveBeenCalled();

    const movie = new Blob(["indexed movie"]);
    vi.mocked(finalizeRaceVideo).mockResolvedValue(movie);
    await expect(indexRaceVideo(video)).resolves.toEqual({ blob: movie, extension: "mp4", indexing: "done" });
    expect(finalizeRaceVideo).toHaveBeenCalledWith(video.blob, "mp4", 30);
  });

  it("書き直せなければ、元の録画をそのまま渡す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const video = await record();
    vi.mocked(finalizeRaceVideo).mockRejectedValue(new Error("no video track"));
    await expect(indexRaceVideo(video)).resolves.toEqual({ ...video, indexing: "failed" });
  });
});
