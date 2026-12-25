import * as THREE from "three";
import { drawLabel } from "../../ball-game/stageKit";
import { POCKETS } from "../geometry";
import { GlowPoints } from "./glow";

// 入賞口の下の札。待っている間は「?」で、打ち出した直後に裏返って、その口で残る名前が出る。

export interface PocketCard {
  /** 上から順に出す名前 */
  names: readonly { label: string; color: string }[];
  /** 出していない分も含めた人数 */
  total: number;
  /** 出しきれない人数などの、最後の 1 行 */
  note: string | null;
  /** 「穴2倍」のような小さい印 */
  badge: string | null;
}

const WIDTH = 0.058;
const HEIGHT = 0.03;
const DEPTH = 0.0024;
const PIXELS_PER_METER = 7600;
/** 札の中心。透明な樋の通り道をよけた位置 */
const PLACES = POCKETS.map(({ x, y }, i) => ({ x: x + [-0.005, 0.001, 0.005][i], y: y - [0.058, 0.0525, 0.058][i] }));
const FACE_Z = 0.013;
const FLIP_SECONDS = 0.42;
/** 左の札から順に裏返す */
const FLIP_STAGGER = 0.09;

const createFace = () => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(WIDTH * PIXELS_PER_METER);
  canvas.height = Math.round(HEIGHT * PIXELS_PER_METER);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  return { canvas, texture, material, mesh: new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), material) };
};

const paintBase = (canvas: HTMLCanvasElement, from: string, to: string) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const { width, height } = canvas;
  const fill = ctx.createLinearGradient(0, 0, 0, height);
  fill.addColorStop(0, from);
  fill.addColorStop(1, to);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);
  return { ctx, width, height };
};

const paintUnknown = (canvas: HTMLCanvasElement) => {
  const { ctx, width, height } = paintBase(canvas, "#7d1a8f", "#3a0a63");
  drawLabel(
    ctx,
    "?",
    { x: 0, y: -height * 0.04, width, height: height * 1.08 },
    { color: "#ffd23f", outline: "#2a0640", weight: 800 }
  );
};

/** 札は小さいので 2 行まで。入りきらない人数は more で書く */
const paintCard = (
  canvas: HTMLCanvasElement,
  { names, total, note, badge }: PocketCard,
  more: (count: number) => string
) => {
  const { ctx, width, height } = paintBase(canvas, "#fffdf4", "#ffe6b8");
  const rows = names.slice(0, total > 2 ? 1 : 2);
  const footer = total > 2 ? more(total - 1) : total === 0 ? note : null;
  const badgeHeight = badge ? height * 0.3 : 0;
  const count = rows.length + (footer ? (rows.length > 0 ? 0.62 : 1) : 0);
  const row = (height - badgeHeight) / Math.max(1, count);
  rows.forEach(({ label, color }, i) => {
    const y = i * row;
    ctx.fillStyle = color;
    ctx.fillRect(0, y, width * 0.045, row - 2);
    drawLabel(
      ctx,
      label,
      { x: width * 0.055, y, width: width * 0.94, height: row },
      { color: "#2a0a3c", weight: 800, minFontRatio: 0.34, maxLines: rows.length === 1 && !footer ? 2 : 1 }
    );
  });
  if (footer) {
    const y = rows.length * row;
    drawLabel(
      ctx,
      footer,
      { x: 0, y, width, height: height - badgeHeight - y },
      {
        color: "#8a1260",
        weight: 700,
        maxLines: rows.length > 0 ? 1 : 2,
      }
    );
  }
  if (badge) {
    const y = height - badgeHeight;
    ctx.fillStyle = "#e0115f";
    ctx.fillRect(0, y, width, badgeHeight);
    drawLabel(ctx, badge, { x: 0, y, width, height: badgeHeight }, { color: "#fff6c9", weight: 800 });
  }
};

export class PocketSigns {
  readonly object = new THREE.Group();
  private readonly plates;
  private readonly glow = new GlowPoints(POCKETS.length);
  private readonly gold = new THREE.Color("#ffb52e");
  private open = false;
  private elapsed = Infinity;
  private lit: number | null = null;
  private litTime = 0;
  private time = 0;

  constructor(private readonly reducedMotion: boolean) {
    const frame = new THREE.BoxGeometry(WIDTH + 0.0045, HEIGHT + 0.0045, DEPTH);
    const metal = new THREE.MeshStandardMaterial({ color: "#f7c65a", metalness: 1, roughness: 0.24 });
    this.plates = PLACES.map(({ x, y }, i) => {
      const plate = new THREE.Group();
      const closed = createFace();
      const opened = createFace();
      paintUnknown(closed.canvas);
      closed.mesh.position.z = DEPTH / 2 + 0.0002;
      opened.mesh.position.z = -DEPTH / 2 - 0.0002;
      opened.mesh.rotation.x = Math.PI;
      const box = new THREE.Mesh(frame, metal);
      box.castShadow = true;
      plate.add(box, closed.mesh, opened.mesh);
      plate.position.set(x, y, FACE_Z);
      this.object.add(plate);
      this.glow.setPosition(i, { x: POCKETS[i].x, y: POCKETS[i].y - 0.004, z: 0.009 });
      return { plate, closed, opened };
    });
    this.object.add(this.glow.object);
  }

  /** 札を裏返して名前を出す */
  reveal(cards: readonly PocketCard[], more: (count: number) => string) {
    this.plates.forEach(({ opened }, i) => {
      paintCard(opened.canvas, cards[i], more);
      opened.texture.needsUpdate = true;
    });
    this.open = true;
    this.elapsed = 0;
  }

  /** 「?」に戻す */
  close(animate = true) {
    if (!this.open) return;
    this.open = false;
    this.lit = null;
    this.elapsed = animate ? 0 : Infinity;
  }

  /** 入賞した口の札だけを明るくし、ほかを暗くする */
  light(pocket: number) {
    this.lit = pocket;
    this.litTime = 0;
  }

  update(delta: number) {
    this.time += delta;
    this.elapsed += delta;
    this.litTime += delta;
    // 球が口を抜けてから灯す。先に光ると、通っていく球が見えない
    const flare = Math.min(1, Math.max(0, (this.litTime - 0.12) / 0.25));
    this.plates.forEach(({ plate, closed, opened }, i) => {
      const u = Math.min(1, Math.max(0, (this.elapsed - (this.open ? i * FLIP_STAGGER : 0)) / FLIP_SECONDS));
      // 行き過ぎてから戻る、ばね仕掛けの札
      const eased = this.reducedMotion ? Math.round(u) : 1 - (1 - u) ** 2 * (1 - 2.2 * u);
      plate.rotation.x = Math.PI * (this.open ? eased : 1 - eased);
      const dimmed = this.lit !== null && this.lit !== i;
      const goal = dimmed ? 0.24 : 1;
      const shade = opened.material.color.r + (goal - opened.material.color.r) * (1 - Math.exp(-delta * 9));
      opened.material.color.setScalar(shade);
      closed.material.color.setScalar(shade);
      const scale =
        plate.scale.x + ((this.lit === i ? 1 + 0.16 * flare : 1) - plate.scale.x) * (1 - Math.exp(-delta * 9));
      plate.scale.setScalar(scale);
      const pulse = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 3.4 - i * 0.9);
      const level = this.lit === null ? 0.16 + 0.16 * pulse : dimmed ? 0.02 : 0.1 + 0.7 * flare;
      this.glow.setLook(i, this.gold, level, this.lit === i ? 0.07 + 0.06 * flare : 0.07);
    });
  }
}
