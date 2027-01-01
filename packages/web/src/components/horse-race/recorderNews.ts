import type { NewsSegment } from "../../utils/raceNews";

export const RECORDER_FONT = `"Hiragino Sans", "Noto Sans JP", "Noto Sans TC", system-ui, sans-serif`;

/** 競馬場とスタジオの切り替えで黒を挟む時間（CSS の news-blackout と合わせる） */
export const BLACKOUT_MS = 650;

/** 録画に焼き込むニュースの今のカット（文字は訳した後のもの） */
export interface RecorderNews {
  /** このカットに切り替わった時刻（performance.now() の ms）。テロップの出方と締めの溶暗の時刻を決める */
  startedAt: number;
  /** カットの長さ（秒） */
  seconds: number;
  shot: NewsSegment["shot"];
  isClosing: boolean;
  corner: string;
  vtrMark: string;
  telop: string;
  caption: string;
  /** メインキャスターの寄りで右上に出す肩のパネル（ゴールの写真） */
  shoulder: HTMLCanvasElement | null;
  raceTitle: string;
  endCard: string;
}

/** 競馬場とスタジオの切り替えに挟む黒（in: 黒くなっていく / out: 黒から明けていく） */
export interface RecorderBlackout {
  kind: "none" | "in" | "out";
  /** kind が変わった時刻（performance.now() の ms） */
  since: number;
}

type Ctx = CanvasRenderingContext2D;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const easeOut = (p: number) => 1 - (1 - p) ** 3;
const easeIn = (p: number) => p * p;
const font = (weight: number, size: number) => `${weight} ${size}px ${RECORDER_FONT}`;

export const roundRect = (ctx: Ctx, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

/** 幅 maxWidth で折り返す。英語は単語の途中で切らず、日本語は 1 文字ずつ折り返せる */
const wrapLines = (ctx: Ctx, text: string, maxWidth: number): string[] => {
  const tokens = text.match(/[A-Za-z0-9'’.,!?:;()-]+\s*|\s+|./gu) ?? [];
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    const next = line + token;
    const overflows = line.length > 0 && ctx.measureText(next.trimEnd()).width > maxWidth;
    if (!overflows) {
      line = next;
      continue;
    }
    lines.push(line.trimEnd());
    line = token.trimStart();
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
};

/** 折り返しは文字の数だけ幅を測るので、直近のものを使い回す（同じ字幕を、画面と録画がそれぞれの大きさで描き続ける） */
const wrappedCaptions = new Map<string, string[]>();
const MAX_WRAPPED_CAPTIONS = 4;

const wrapCaption = (ctx: Ctx, text: string, size: number, maxWidth: number): string[] => {
  const key = `${size} ${maxWidth} ${text}`;
  const known = wrappedCaptions.get(key);
  if (known) return known;
  ctx.font = font(600, size);
  const lines = wrapLines(ctx, text, maxWidth);
  const [oldest] = wrappedCaptions.keys();
  if (wrappedCaptions.size >= MAX_WRAPPED_CAPTIONS) wrappedCaptions.delete(oldest);
  wrappedCaptions.set(key, lines);
  return lines;
};

const fillBlack = (ctx: Ctx, width: number, height: number, alpha: number) => {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
};

/** 同じカットの間に時刻で変わるもの。動くのはカットの出だしと締めだけで、残りの時間は同じ値が続く */
const motionAt = (news: RecorderNews, now: number) => {
  const t = Math.max(0, (now - news.startedAt) / 1000);
  const endAt = news.seconds - 2.35;
  const endCard = news.isClosing && t > endAt;
  const captionDone = news.isClosing && t > 2.65;
  const date = new Date();
  return {
    clock: [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, "0")).join(":"),
    shoulder: easeOut(clamp01(t / 0.35)),
    endCard,
    captionDone,
    card: easeOut(clamp01((t - (endCard ? endAt : 0.15)) / 0.55)),
    telop: easeOut(clamp01(t / 0.4)),
    fade: news.isClosing ? easeIn(clamp01((t - (news.seconds - 0.7)) / 0.7)) : 0,
  };
};

/** 同じ大きさのキャンバスなら、これが同じ間は drawNews の絵も同じ */
export const newsMotionKey = (news: RecorderNews, now: number) => Object.values(motionAt(news, now)).join();

/** Shared on-air graphics. Use safe margins and keep the lower third clear of the results table. */
export const drawNews = (ctx: Ctx, news: RecorderNews, width: number, height: number, now = performance.now()) => {
  const { clock, shoulder, endCard, captionDone, card, telop, fade } = motionAt(news, now);
  const u = Math.min(width / 1080, height / 620);
  const pad = Math.max(width * 0.035, 24 * u);
  const top = height * 0.045;
  const gold = "#e7c58c";
  const ink = "rgba(8, 24, 33, 0.93)";
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  const label = (text: string, x: number, y: number, size: number, color: string, weight = 600, maxWidth = width) => {
    ctx.fillStyle = color;
    ctx.font = font(weight, size * u);
    ctx.fillText(text, x, y, maxWidth);
  };
  const signature = (x: number, y: number, size: number) => {
    ctx.font = `italic bold ${size * u}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = "#fffaf1";
    ctx.fillText("NEWS", x, y);
    x += ctx.measureText("NEWS").width + 4 * u;
    ctx.fillStyle = gold;
    ctx.fillText("R", x, y);
  };

  const bugH = 30 * u;
  ctx.fillStyle = ink;
  ctx.fillRect(pad, top, 110 * u, bugH);
  ctx.fillStyle = gold;
  ctx.fillRect(pad, top, 3 * u, bugH);
  signature(pad + 12 * u, top + bugH / 2, 22);
  ctx.fillStyle = "rgba(12, 29, 38, .76)";
  ctx.fillRect(pad + 110 * u, top, 61 * u, bugH);
  label(clock, pad + 118 * u, top + bugH / 2, 17, "#fffdf7");

  if (news.shot === "vtr") {
    ctx.fillStyle = gold;
    ctx.fillRect(pad + 174 * u, top, 57 * u, bugH);
    label(news.vtrMark, pad + 183 * u, top + bugH / 2, 15, "#10232d", 800, 42 * u);
  }

  if (news.shot === "mainSingle" && news.shoulder && width / height > 1.15) {
    const sw = width * 0.315,
      sh = (sw * 9) / 16;
    const x = width - pad - sw,
      y = height * 0.16;
    ctx.save();
    ctx.globalAlpha = shoulder;
    const photo = news.shoulder;
    const scale = Math.max(sw / photo.width, sh / photo.height);
    const cropW = sw / scale,
      cropH = sh / scale;
    ctx.drawImage(photo, (photo.width - cropW) / 2, (photo.height - cropH) / 2, cropW, cropH, x, y, sw, sh);
    ctx.strokeStyle = "rgba(250,245,230,.6)";
    ctx.lineWidth = u;
    ctx.strokeRect(x, y, sw, sh);
    ctx.fillStyle = ink;
    ctx.fillRect(x, y + sh, sw, 30 * u);
    ctx.fillStyle = gold;
    ctx.fillRect(x, y + sh, 3 * u, 30 * u);
    label(news.raceTitle, x + 10 * u, y + sh + 15 * u, 17, "#fffaf2", 650, sw - 20 * u);
    ctx.restore();
  }

  const opening = news.shot === "opening";
  if (opening || endCard) {
    ctx.save();
    ctx.globalAlpha = card;
    const y = height * 0.85;
    const grad = ctx.createLinearGradient(0, y - 52 * u, 0, height);
    grad.addColorStop(0, "rgba(4, 13, 18, 0)");
    grad.addColorStop(1, "rgba(4, 13, 18, .88)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, y - 52 * u, width, height - y + 52 * u);
    ctx.fillStyle = gold;
    ctx.fillRect(pad, y - 30 * u, 52 * u, 3 * u);
    signature(pad, y + 1 * u, 44);
    label(endCard ? news.endCard : news.raceTitle, pad, y + 40 * u, 19, "#eee8d9");
    ctx.restore();
  }

  const lines = wrapCaption(ctx, news.caption, 20 * u, width - 2 * pad - 28 * u);
  const lineH = 26 * u;
  const captionTop = height - height * 0.036 - lines.length * lineH;
  if (news.caption && !captionDone) {
    ctx.fillStyle = "rgba(6, 16, 21, .83)";
    ctx.fillRect(pad, captionTop - 4 * u, width - 2 * pad, lines.length * lineH + 8 * u);
    ctx.textAlign = "center";
    lines.forEach((line, i) => label(line, width / 2, captionTop + (i + 0.5) * lineH, 20, "#fffdf8", 600));
    ctx.textAlign = "left";
  }
  if (news.telop && news.shot !== "wall") {
    const base = captionTop - 17 * u;
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, base - 79 * u, (width - 2 * pad) * telop, 81 * u);
    ctx.clip();
    ctx.font = font(700, 30 * u);
    const band = Math.min(width - 2 * pad, ctx.measureText(news.telop).width + 50 * u);
    ctx.fillStyle = gold;
    ctx.fillRect(pad, base - 70 * u, 77 * u, 22 * u);
    label(news.corner, pad + 10 * u, base - 59 * u, 14, "#11232a", 750, 59 * u);
    ctx.fillStyle = ink;
    ctx.fillRect(pad, base - 48 * u, band, 48 * u);
    ctx.fillStyle = gold;
    ctx.fillRect(pad, base - 48 * u, 3 * u, 48 * u);
    label(news.telop, pad + 15 * u, base - 24 * u, 30, "#fffaf2", 700, band - 29 * u);
    ctx.restore();
  }
  fillBlack(ctx, width, height, fade);
  ctx.restore();
};

/** 競馬場とスタジオの切り替えに挟む黒 */
export const drawBlackout = (
  ctx: Ctx,
  blackout: RecorderBlackout,
  width: number,
  height: number,
  now = performance.now()
) => {
  if (blackout.kind === "none") return;
  const p = clamp01((now - blackout.since) / BLACKOUT_MS);
  const alpha = blackout.kind === "in" ? easeIn(p) : 1 - easeOut(p);
  fillBlack(ctx, width, height, alpha);
};
