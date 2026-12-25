// レース映像を 2D キャンバスに合成して MediaRecorder で録画する（1080p か 720p・H.264 の MP4 を優先）

import { drawBroadcast, numberInk, type BroadcastFrame } from "./broadcastGraphics";
import { recordingBitsPerSecond } from "../../utils/raceTiming";
import {
  drawBlackout,
  drawNews,
  RECORDER_FONT,
  roundRect,
  type RecorderBlackout,
  type RecorderNews,
} from "./recorderNews";

export interface RecorderOverlay {
  /** 実況テキスト */
  commentary: string;
  /** 残り距離 / ゴール / カウントダウンなどの短い表示 */
  status: string;
  broadcast: BroadcastFrame | null;
  /** 確定後の上位着順 */
  result: { title: string; rows: Array<{ rank: string; number: number; color: string; name: string }> } | null;
  /** レース後のニュースの今のカット（ニュースの間だけ） */
  news: RecorderNews | null;
  /** 競馬場とスタジオの切り替えに挟む黒 */
  blackout: RecorderBlackout;
}

export interface RaceVideo {
  blob: Blob;
  extension: string;
  /** 長さとシーク表。MediaRecorder の録画には付いていないので（pending）、保存するときに indexRaceVideo で付ける */
  indexing: "pending" | "done" | "failed";
}

// H.264 は 1080p・30fps を録れるレベル 4.0（avc1.xx0028）で、画質の良い High → Main → Baseline の順に試す。
// H.264 で録れないブラウザ（Firefox など）は WebM（VP9 / VP8）にする
const FORMATS = [
  { mimeType: "video/mp4;codecs=avc1.640028", extension: "mp4" },
  { mimeType: "video/mp4;codecs=avc1.4D0028", extension: "mp4" },
  { mimeType: "video/mp4;codecs=avc1.42E028", extension: "mp4" },
  { mimeType: "video/mp4;codecs=avc1", extension: "mp4" },
  { mimeType: "video/mp4", extension: "mp4" },
  { mimeType: "video/webm;codecs=vp9", extension: "webm" },
  { mimeType: "video/webm;codecs=vp8", extension: "webm" },
  { mimeType: "video/webm", extension: "webm" },
];

const FPS = 30;
/**
 * 録画の大きさ。実況・テロップの文字はこの大きさで描くので、画面が小さくても潰れない。
 * ビットレートは、30fps の H.264 で文字と芝の細かい所が崩れない値（YouTube の 1080p / 720p の推奨値と同じ）
 */
const FULL_HD = { width: 1920, height: 1080, bitsPerSecond: 8_000_000 };
const HD = { width: 1280, height: 720, bitsPerSecond: 5_000_000 };
/**
 * 画面を 16:9 に合わせるとき、上下（左右）を切り落としてよい割合の上限。
 * 16:10 のノート PC なら上下を 5% ずつ切って画面いっぱいに映し、これより多く切れる縦長・横長の画面は黒い帯を足して全体を収める
 */
const MAX_CROP = 0.15;
const FONT = RECORDER_FONT;

type Size = { width: number; height: number };

/** 画面の映像を録画の枠（16:9）のどこに描くか */
const fitSource = (source: Size, video: Size) => {
  const cover = Math.max(video.width / source.width, video.height / source.height);
  const visible = Math.min(video.width / (source.width * cover), video.height / (source.height * cover));
  const isCropSmall = 1 - visible <= MAX_CROP;
  const scale = isCropSmall ? cover : Math.min(video.width / source.width, video.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  return {
    x: (video.width - width) / 2,
    y: (video.height - height) / 2,
    width,
    height,
    scale,
    isLetterboxed: !isCropSmall,
  };
};

/**
 * 録画の大きさは途中で変えられない（MP4 は、変えた所から先を再生できなくなる）。
 * 出走してから全画面にすると 720p より細かく映る端末では、埋め込みの小さい画面でも初めから 1080p で録る。
 * 全画面にできない端末と、スマホ（1 画素を 1.5 画素までで描くので、横向きの全画面でも縦は 720 画素まで）では、
 * 720p に収めても縮まない画面を 1080p に引き伸ばしても細かさは増えず、取り込みと圧縮の手間だけが 2 倍を超えるので 720p で録る
 */
const videoFor = (source: Size) => {
  const { width, height } = window.screen;
  const canGrow = document.fullscreenEnabled && Math.min(width, height) * 1.5 > HD.height;
  return canGrow || fitSource(source, HD).scale < 1 ? FULL_HD : HD;
};

const pickFormat = () => {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return null;
  return FORMATS.find(f => MediaRecorder.isTypeSupported(f.mimeType)) ?? null;
};

export const isRaceRecordingSupported = (): boolean =>
  typeof HTMLCanvasElement !== "undefined" &&
  typeof HTMLCanvasElement.prototype.captureStream === "function" &&
  pickFormat() !== null;

/** 長さとシーク表のある動画に書き直す。書き直せなければ、録画をそのまま返す */
export const indexRaceVideo = async ({ blob, extension }: RaceVideo): Promise<RaceVideo> => {
  try {
    const { finalizeRaceVideo } = await import("./finalizeRaceVideo");
    return { blob: await finalizeRaceVideo(blob, extension, FPS), extension, indexing: "done" };
  } catch (error) {
    console.warn("Could not index race video", error);
    return { blob, extension, indexing: "failed" };
  }
};

export class RaceRecorder {
  overlay: RecorderOverlay = {
    commentary: "",
    status: "",
    broadcast: null,
    result: null,
    news: null,
    blackout: { kind: "none", since: 0 },
  };
  private readonly canvas = document.createElement("canvas");
  private readonly ctx = this.canvas.getContext("2d");
  private readonly format = pickFormat();
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private lastFrameAt = -Infinity;
  private stopped = false;
  private stopping: Promise<RaceVideo | null> | null = null;

  /**
   * @param expectedSeconds 録画の長さの見込み（秒）。長いレースでもファイルが大きくなりすぎないよう、ビットレートを下げる
   */
  constructor(private readonly expectedSeconds = 120) {}

  /** シーンの描画直後に呼ぶ（preserveDrawingBuffer なしでも読める） */
  captureFrame(source: HTMLCanvasElement) {
    if (this.stopped || !this.ctx || !this.format || source.width === 0) return;
    const now = performance.now();
    const period = 1000 / FPS;
    const elapsed = now - this.lastFrameAt;
    if (elapsed < period - 2) return;
    // Keep the 30 Hz schedule anchored when a display frame arrives a little late.
    this.lastFrameAt = Number.isFinite(elapsed) ? this.lastFrameAt + Math.floor((elapsed + 2) / period) * period : now;
    if (!this.recorder) this.begin(source);
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    const fit = fitSource(source, this.canvas);
    if (fit.isLetterboxed) {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
    }
    // 拡大・縮小で輪郭が崩れないよう、高品質の補間で描く。
    // 等倍から半分までの縮小は、隣り合う 2×2 画素の補間（low）で元の画素を取りこぼさないので、それで足りる
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = fit.scale >= 0.5 && fit.scale <= 1 ? "low" : "high";
    ctx.drawImage(source, fit.x, fit.y, fit.width, fit.height);
    // この後に重ねる写真は大きく縮めるので、高品質に戻す
    ctx.imageSmoothingQuality = "high";
    this.drawOverlay(width, height, now);
    if (this.overlay.news) drawNews(ctx, this.overlay.news, width, height, now);
    drawBlackout(ctx, this.overlay.blackout, width, height, now);
  }

  /** 録画を止めて動画を返す（1 フレームも撮れていなければ null） */
  stop(): Promise<RaceVideo | null> {
    if (this.stopping) return this.stopping;
    this.stopped = true;
    const recorder = this.recorder;
    const format = this.format;
    if (!recorder || !format || recorder.state === "inactive") {
      this.release();
      return Promise.resolve(null);
    }
    this.stopping = new Promise<RaceVideo | null>(resolve => {
      // The final dataavailable event precedes stop. Keep every track alive until both have fired.
      recorder.addEventListener(
        "stop",
        () => {
          const blob = new Blob(this.chunks, { type: recorder.mimeType || format.mimeType });
          resolve(blob.size ? { blob, extension: format.extension, indexing: "pending" } : null);
          this.chunks = [];
          this.release();
        },
        { once: true }
      );
      recorder.stop();
    });
    return this.stopping;
  }

  /** 結果を捨てて破棄する */
  dispose() {
    this.stopped = true;
    if (this.stopping) return;
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      if (this.recorder.state !== "inactive") this.recorder.stop();
    }
    this.chunks = [];
    this.release();
  }

  private begin(source: HTMLCanvasElement) {
    const { width, height, bitsPerSecond } = videoFor(source);
    this.canvas.width = width;
    this.canvas.height = height;
    // captureFrame already selects the exposures. A second 30 Hz sampler can miss a new frame.
    this.stream = this.canvas.captureStream();
    this.recorder = new MediaRecorder(this.stream, {
      mimeType: this.format?.mimeType,
      videoBitsPerSecond: recordingBitsPerSecond(this.expectedSeconds, bitsPerSecond),
    });
    this.recorder.ondataavailable = event => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    this.recorder.start(1000);
  }

  private release() {
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.recorder = null;
  }

  private drawOverlay(width: number, height: number, now: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const u = height / 360;
    const pad = 8 * u;
    const { commentary, status, broadcast, result } = this.overlay;
    if (broadcast) {
      drawBroadcast(ctx, width, height, broadcast, now);
      return;
    }
    if (this.overlay.news) return;
    ctx.save();
    ctx.textBaseline = "middle";

    // 残り距離・ゴール
    if (status) {
      ctx.font = `700 ${11 * u}px ${FONT}`;
      const w = ctx.measureText(status).width + 14 * u;
      const y = pad;
      ctx.fillStyle = "rgba(5, 28, 33, 0.90)";
      ctx.fillRect(pad, y, w, 18 * u);
      ctx.fillStyle = "#f2cd81";
      ctx.fillRect(pad, y, 2.5 * u, 18 * u);
      this.text(status, pad + 8 * u, y + 9 * u, 11 * u, "left");
    }

    // 実況
    if (commentary) {
      const h = 24 * u;
      const y = height - pad - h;
      const gradient = ctx.createLinearGradient(pad, 0, width - pad, 0);
      gradient.addColorStop(0, "#09584d");
      gradient.addColorStop(0.3, "rgba(5, 28, 33, 0.89)");
      gradient.addColorStop(1, "rgba(5, 28, 33, 0.65)");
      ctx.fillStyle = gradient;
      ctx.fillRect(pad, y, width - pad * 2, h);
      ctx.fillStyle = "#f2cd81";
      ctx.fillRect(pad, y, 2 * u, h);
      this.text(`🎙 ${commentary}`, pad + 10 * u, y + h / 2, 12 * u, "left", width - pad * 2 - 20 * u);
    }

    // 着順確定
    if (result) {
      const rowH = 22 * u;
      const boxW = Math.min(width - pad * 4, 174 * u);
      const boxH = 30 * u + rowH * result.rows.length;
      const x = width - pad - boxW;
      const y = (height - boxH) / 2 - 10 * u;
      ctx.fillStyle = "rgba(5, 28, 33, 0.92)";
      ctx.fillRect(x, y, boxW, boxH);
      ctx.fillStyle = "#09584d";
      ctx.fillRect(x, y, boxW, 26 * u);
      ctx.fillStyle = "#f2cd81";
      ctx.fillRect(x, y, 2 * u, boxH);
      this.text(result.title, x + 14 * u, y + 13 * u, 12 * u, "left", boxW - 24 * u, "#ffdb97");
      result.rows.forEach((row, i) => {
        const ry = y + 30 * u + rowH * i + rowH / 2;
        this.text(row.rank, x + 14 * u, ry, 12 * u, "left");
        ctx.fillStyle = row.color;
        roundRect(ctx, x + 52 * u, ry - 8 * u, 16 * u, 16 * u, 4 * u);
        ctx.fill();
        this.text(String(row.number), x + 60 * u, ry, 10 * u, "center", undefined, numberInk(row.color));
        this.text(row.name, x + 76 * u, ry, 12 * u, "left", boxW - 90 * u);
      });
    }
    ctx.restore();
  }

  private text(
    value: string,
    x: number,
    y: number,
    size: number,
    align: CanvasTextAlign,
    maxWidth?: number,
    color = "#fff"
  ) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = size / 4;
    ctx.fillStyle = color;
    if (maxWidth === undefined) ctx.fillText(value, x, y);
    else ctx.fillText(value, x, y, maxWidth);
    ctx.shadowBlur = 0;
  }
}
