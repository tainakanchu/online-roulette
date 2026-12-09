import * as THREE from "three";
import type { NewsWall } from "../../../utils/raceNews";
import type { CueCardText } from "./newsCrew";

// ニューススタジオの画面に映すもの。背後の大型 LED ビジョンは番組のロゴ・ゴールの瞬間の写真・レース結果の表を切り替え、
// 左右の縦長モニターと床の返しモニターは番組の画面を映す。背景の絵柄（newsGraphicsTextures.ts）の上に文字と写真を重ねて描く。

const FONT = `"Hiragino Sans", "Noto Sans JP", "Noto Sans TC", system-ui, sans-serif`;
const WALL_WIDTH = 1920;
const WALL_HEIGHT = 1080;

export interface NewsResultRow {
  rank: string;
  number: number;
  color: string;
  name: string;
  /** 前の馬との着差（1 着は空） */
  margin: string;
}

export interface NewsWallInfo {
  /** ゴールの瞬間のフレーム */
  photo: HTMLCanvasElement | null;
  /** レース名（格付けを含む） */
  race: string;
  winner: string;
  /** 芝 1600m・良 など */
  course: string;
  /** 勝ち時計の表示（例: 勝ちタイム 1:33.5） */
  time: string;
  resultTitle: string;
  corner: string;
  rows: NewsResultRow[];
  /** 番組の残り時間（秒）から、AD のカンペに書くこと（翻訳済み）を決める */
  cueCard: (remainingSeconds: number) => CueCardText;
}

/** 背景の絵柄（agy が描いたテクスチャの画像） */
export interface NewsScreenArt {
  wall: CanvasImageSource;
  director: CanvasImageSource;
  logo: CanvasImageSource;
  side: CanvasImageSource;
  floor: CanvasImageSource;
}

const createCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  return { canvas, ctx };
};

const toTexture = (canvas: HTMLCanvasElement) => {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};

/** 写真を枠いっぱいに切り抜いて描く（縦横比は保つ） */
const drawCover = (
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  x: number,
  y: number,
  width: number,
  height: number
) => {
  const scale = Math.max(width / image.width, height / image.height);
  const sw = width / scale;
  const sh = height / scale;
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x, y, width, height);
};

/** 幅に収まるよう文字を縮める */
const fitText = (ctx: CanvasRenderingContext2D, text: string, size: number, maxWidth: number, weight = "bold") => {
  let font = size;
  ctx.font = `${weight} ${font}px ${FONT}`;
  while (ctx.measureText(text).width > maxWidth && font > 12) {
    font -= 2;
    ctx.font = `${weight} ${font}px ${FONT}`;
  }
  return font;
};

export class NewsScreens {
  readonly wall: THREE.CanvasTexture;
  readonly side: THREE.CanvasTexture;
  readonly floor: THREE.CanvasTexture;
  readonly logo: THREE.CanvasTexture;
  private readonly wallCtx: CanvasRenderingContext2D;
  private info: NewsWallInfo | null = null;
  private lastCue = "";
  private mode: NewsWall | "backdrop" | "cue" = "logo";

  constructor(private readonly art: NewsScreenArt) {
    const wall = createCanvas(WALL_WIDTH, WALL_HEIGHT);
    this.wallCtx = wall.ctx;
    this.wall = toTexture(wall.canvas);

    const side = createCanvas(540, 960);
    side.ctx.drawImage(art.side, 0, 0, 540, 960);
    this.side = toTexture(side.canvas);

    const floor = createCanvas(640, 360);
    floor.ctx.drawImage(art.floor, 0, 0, 640, 360);
    this.floor = toTexture(floor.canvas);

    const logo = createCanvas(1200, 320);
    logo.ctx.drawImage(art.logo, 0, 0, 1200, 320);
    this.logo = toTexture(logo.canvas);

    this.draw();
  }

  setInfo(info: NewsWallInfo) {
    this.info = info;
    this.draw();
  }

  setMode(mode: NewsWall | "backdrop" | "cue") {
    if (mode === this.mode) return;
    this.mode = mode;
    this.lastCue = "";
    this.draw();
  }

  setCueCard(card: CueCardText) {
    if (this.mode !== "cue") return;
    const key = card.lines.join("\n") + "|" + card.accent.join(",");
    if (key === this.lastCue) return;
    this.lastCue = key;
    const ctx = this.wallCtx;
    ctx.drawImage(this.art.director, 0, 0, WALL_WIDTH, WALL_HEIGHT);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const midY = WALL_HEIGHT * 0.65;
    const lineHeight = card.lines.length > 1 ? 95 : 125;
    card.lines.forEach((line, index) => {
      ctx.fillStyle = card.accent.includes(index) ? "#ad3027" : "#232321";
      fitText(ctx, line, lineHeight * 0.82, WALL_WIDTH * 0.305);
      ctx.fillText(line, WALL_WIDTH * 0.5, midY + (index - (card.lines.length - 1) / 2) * lineHeight);
    });
    this.wall.needsUpdate = true;
  }

  dispose() {
    this.wall.dispose();
    this.side.dispose();
    this.floor.dispose();
    this.logo.dispose();
  }

  private draw() {
    const ctx = this.wallCtx;
    ctx.drawImage(this.art.wall, 0, 0, WALL_WIDTH, WALL_HEIGHT);
    const info = this.info;
    if (this.mode === "photo" && info?.photo) this.drawPhoto(ctx, info, info.photo);
    else if (this.mode === "result" && info) this.drawResult(ctx, info);
    else if (this.mode !== "backdrop") this.drawLogo(ctx);
    this.wall.needsUpdate = true;
  }

  private drawLogo(ctx: CanvasRenderingContext2D) {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#e6bd79";
    ctx.fillRect(126, 403, 92, 5);
    ctx.font = `600 33px ${FONT}`;
    ctx.fillText(this.info?.corner ?? "RACING", 127, 477);
    ctx.fillStyle = "#faf7ef";
    ctx.font = 'italic 151px Georgia, "Times New Roman", serif';
    ctx.fillText("NEWS", 115, 646);
    const width = ctx.measureText("NEWS").width;
    ctx.fillStyle = "#e6bd79";
    ctx.fillText("R", 135 + width, 646);
  }

  /**
   * ゴールの瞬間の写真を全面に、左上に小さくコーナー名とレース名。
   * ツーショットではビジョンの下半分がキャスターの頭の後ろに来るので、下には文字を置かない（頭に文字が重なって読めない）
   */
  private drawPhoto(ctx: CanvasRenderingContext2D, info: NewsWallInfo, photo: HTMLCanvasElement) {
    drawCover(ctx, photo, 0, 0, WALL_WIDTH, WALL_HEIGHT);
    const shade = ctx.createLinearGradient(0, 0, 0, WALL_HEIGHT * 0.35);
    shade.addColorStop(0, "rgba(4, 10, 28, 0.85)");
    shade.addColorStop(1, "rgba(4, 10, 28, 0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WALL_WIDTH, WALL_HEIGHT);

    // コーナーの見出し（青い帯に白い文字）とレース名
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#1565c0";
    ctx.fillRect(90, 70, 220, 64);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    fitText(ctx, info.corner, 40, 190);
    ctx.fillText(info.corner, 200, 102);
    ctx.textAlign = "left";
    fitText(ctx, info.race, 54, WALL_WIDTH - 480);
    ctx.fillText(info.race, 340, 102);
  }

  /** レース結果の表（着順・馬番・馬名・着差）と勝ち時計 */
  private drawResult(ctx: CanvasRenderingContext2D, info: NewsWallInfo) {
    const left = 100;
    const split = 771;
    ctx.fillStyle = "#0d1c25";
    ctx.fillRect(0, 0, WALL_WIDTH, WALL_HEIGHT);
    if (info.photo) {
      drawCover(ctx, info.photo, 0, 0, split, WALL_HEIGHT);
      const shade = ctx.createLinearGradient(0, 260, 0, 1000);
      shade.addColorStop(0, "rgba(6, 17, 22, .05)");
      shade.addColorStop(0.58, "rgba(6, 17, 22, .7)");
      shade.addColorStop(1, "#091922");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, split, WALL_HEIGHT);
    }
    ctx.fillStyle = "#e3b873";
    ctx.fillRect(split, 0, 6, WALL_HEIGHT);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ead2a6";
    fitText(ctx, info.course, 40, split - left * 2, "600");
    ctx.fillText(info.course, left, 604);
    ctx.fillStyle = "#faf8f4";
    fitText(ctx, info.race, 72, split - left * 1.45);
    ctx.fillText(info.race, left, 707);
    fitText(ctx, info.time, 47, split - left * 1.45, "500");
    ctx.fillText(info.time, left, 796);

    const x = split + 75;
    ctx.fillStyle = "#e3b873";
    ctx.fillRect(x, 155, 82, 5);
    ctx.fillStyle = "#fbf9f0";
    fitText(ctx, info.resultTitle, 62, 850);
    ctx.fillText(info.resultTitle, x, 242);
    const rows = info.rows.slice(0, 5);
    rows.forEach((row, index) => {
      const y = 292 + index * 115;
      const w = WALL_WIDTH - x - 90;
      ctx.fillStyle = index === 0 ? "#274755" : (index % 2 ? "#152b36" : "#1b323e");
      ctx.fillRect(x, y, w, 104);
      ctx.fillStyle = index === 0 ? "#f4cd8d" : "#d8e0e1";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      fitText(ctx, row.rank, 40, 98, "600");
      ctx.fillText(row.rank, x + 24, y + 52);
      ctx.fillStyle = row.color;
      ctx.fillRect(x + 135, y + 22, 60, 60);
      const badge = new THREE.Color(row.color);
      ctx.fillStyle = 0.2126 * badge.r + 0.7152 * badge.g + 0.0722 * badge.b > 0.35 ? "#132029" : "#fff";
      ctx.textAlign = "center";
      ctx.font = `bold 40px ${FONT}`;
      ctx.fillText(String(row.number), x + 165, y + 52);
      ctx.textAlign = "left";
      ctx.fillStyle = "#fffdf8";
      fitText(ctx, row.name, 47, w - 390);
      ctx.fillText(row.name, x + 225, y + 52);
      ctx.textAlign = "right";
      ctx.fillStyle = "#d4dbda";
      fitText(ctx, row.margin, 32, 150, "500");
      ctx.fillText(row.margin, x + w - 24, y + 52);
    });
  }
}
