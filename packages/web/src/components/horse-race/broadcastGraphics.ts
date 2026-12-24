import { courseGraphic, distancePosts, turnMarker, type FieldTurn, type Point } from "./broadcastLayout";

export { courseGraphic };
const FONT = 'system-ui, -apple-system, "Hiragino Sans", sans-serif';
const SHADOW = "#10171b";

export interface BroadcastFrame {
  turn: FieldTurn;
  distance: number;
  leaderMeters: () => number;
  title: string;
  course: string;
  clock: string;
  status: string;
  speed: number;
  caption: string;
  finished: boolean;
  remaining: number | null;
  map: ReturnType<typeof courseGraphic>;
  runners: Array<{
    number: number;
    color: string;
    name: string;
    odds: number;
    silk?: HTMLCanvasElement;
    dot: Point;
    meters: number;
    lane: number;
  }>;
}

export function numberInk(hex: string) {
  const rgb = Number.parseInt(hex.slice(1), 16);
  return ((rgb >> 16) & 255) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 147 ? "#112019" : "#fff";
}

/** Place numbers by distance behind the leader and distance off the rail.
 * Pack intervals from the front so labels never overlap or reverse order.
 * Where the field stretches out, compress only the space between labels. */
export function packPositions(runners: readonly { meters: number; lane: number }[], width: number, height: number) {
  const n = runners.length;
  if (!n) return [];
  const pitch = Math.min(22, width / n, height);
  let inside = runners[0].lane,
    outside = inside;
  for (const r of runners) {
    inside = Math.max(inside, r.lane);
    outside = Math.min(outside, r.lane);
  }
  const slots: Point[] = [];
  const scale = (height - pitch) / Math.max(4, inside - outside);
  const center = (inside + outside) / 2;
  for (const runner of runners) {
    const y = height / 2 - (runner.lane - center) * scale;
    let x = slots.length ? slots[slots.length - 1].x : 0;
    for (const other of slots) {
      const dy = other.y - y;
      if (Math.abs(dy) < pitch) x = Math.max(x, other.x + Math.sqrt(pitch * pitch - dy * dy));
    }
    slots.push({ x, y });
  }
  const end = slots[n - 1].x;
  const span = Math.max(0, runners[0].meters - runners[n - 1].meters);
  const perMeter = Math.min(9.5, Math.max(0, width - pitch - end) / Math.max(1, span));
  const front = (width + end + perMeter * span) / 2;
  return slots.map(({ x, y }, i) => ({
    x: front - x - perMeter * (runners[0].meters - runners[i].meters),
    y,
    radius: pitch * 0.465,
  }));
}

/** Where everything sits, in design pixels. `scale` turns them into the pixels of the picture. */
function arrange(width: number, height: number) {
  // On a tall display give all 18 numbers a full-width row of their own.
  const portrait = height > 1.2 * width;
  const scale = portrait
    ? width / 482
    : Math.min(width / 596, height / 290, Math.max(0.54, Math.min(height / 615, width / 1030)));
  const w = width / scale,
    h = height / scale;
  const tight = w < 830 || h < 460;
  const safe = Math.min(38, w * 0.037);
  const baseline = h - (tight ? 14 : 21);
  const clockTop = Math.min(45, h * 0.085);
  const mapWidth = tight ? 101 : 122;
  const block = tight ? 158 : 202;
  const rankX = w - safe - block;
  const left = safe + mapWidth + 17;
  const span = portrait ? w - safe * 2 : Math.min(450, rankX - 17 - left);
  const start = portrait ? safe : Math.min(rankX - 17 - span, (w - span) / 2);
  const numbersBottom = baseline - 25;
  const base = numbersBottom - (portrait ? 74 : 0);
  return {
    scale,
    w,
    h,
    tight,
    safe,
    baseline,
    clockTop,
    base,
    numbersBottom,
    mapWidth,
    block,
    rankX,
    span,
    start,
  };
}
type Arrangement = ReturnType<typeof arrange>;

/** Bottom to top. The clock and the lower third wait for the next leaderboard update, while the band
 * of numbers across the lower third can move with every picture. */
export type BroadcastLayer = "clock" | "lowerThird" | "band";

/** Where each layer can leave a mark on a pixelWidth x pixelHeight picture. Everything else stays empty.
 * A post's label is centred on it and up to 42 wide, so it sticks out at both ends of the running order.
 * Edges on 16-pixel steps are whole screen pixels even where a 2x canvas is shown at 2.625x or 3x,
 * so a canvas per layer looks the same as one for the whole picture. */
export function broadcastBoxes(width: number, height: number, pixelWidth = width, pixelHeight = height) {
  const { scale, w, h, safe, clockTop, base, numbersBottom, span, start } = arrange(width, height);
  const kx = (scale * pixelWidth) / width,
    ky = (scale * pixelHeight) / height;
  const box = (left: number, top: number, right: number, bottom: number) => {
    const x = Math.max(0, 16 * Math.floor((kx * left) / 16)),
      y = Math.max(0, 16 * Math.floor((ky * top) / 16));
    return {
      x,
      y,
      width: Math.min(pixelWidth, 16 * Math.ceil((kx * right) / 16)) - x,
      height: Math.min(pixelHeight, 16 * Math.ceil((ky * bottom) / 16)) - y,
    };
  };
  return {
    clock: box(0, 0, safe + 174, clockTop + 45),
    lowerThird: box(0, base - 104, w, h),
    band: box(start - 24, numbersBottom - 90, start + span + 24, numbersBottom),
  };
}

function label(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  px: number,
  limit: number,
  color = "#fff"
) {
  ctx.font = `700 ${px}px "Helvetica Neue", Arial, ${FONT}`;
  ctx.lineWidth = Math.max(2.6, px * 0.16);
  ctx.strokeStyle = "rgba(4,10,15,.82)";
  ctx.strokeText(s, x, y + 0.67, limit);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y, limit);
}

/** The course, the speed and the leading three. */
function drawLowerThird(ctx: CanvasRenderingContext2D, place: Arrangement, frame: BroadcastFrame) {
  const { w, h, tight, safe, base, mapWidth, block, rankX } = place;
  const row = tight ? 22 : 24;
  const band = ctx.createLinearGradient(0, base - 3.8 * row, 0, h);
  band.addColorStop(0, "rgba(7,14,15,0)");
  band.addColorStop(0.66, "rgba(7,14,15,0.27)");
  band.addColorStop(1, "rgba(7,14,15,0.62)");
  ctx.fillStyle = band;
  ctx.fillRect(0, base - 3.8 * row, w, h - base + 3.8 * row);

  // Track, running speed and programme number. Draw both circuits over
  // their common shadow, so the shared straight has a continuous rail.
  const at = ({ x, y }: Point) => ({ x: safe + x * mapWidth, y: base - 64 + 37 * y - 5 * x });
  ctx.beginPath();
  for (const line of frame.map.loops) {
    line.forEach((p, i) => {
      const q = at(p);
      if (i) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    });
  }
  for (const [stroke, size] of [
    [SHADOW, 8],
    ["#e8ddad", 5.2],
    ["#77986a", 2.25],
  ] as const) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = size;
    ctx.stroke();
  }
  const post = at(frame.map.finish);
  ctx.fillStyle = "#fff";
  ctx.fillRect(post.x - 1.6, post.y - 6, 3.2, 12);
  for (let i = frame.runners.length - 1; i >= 0; i--) {
    const q = at(frame.runners[i].dot);
    ctx.beginPath();
    ctx.arc(q.x, q.y, i === 0 ? 4.6 : 2.2, 0, Math.PI * 2);
    ctx.fillStyle = i === 0 ? "#fff67b" : frame.runners[i].color;
    ctx.fill();
    if (i === 0) {
      ctx.strokeStyle = SHADOW;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }
  ctx.textAlign = "center";
  label(ctx, `${frame.speed.toFixed(1)} km/h`, safe + mapWidth / 2, base - 6, 16, mapWidth);
  // Keep all three names clear of the number graphic on very narrow stages.
  label(ctx, frame.course, safe + mapWidth / 2, base - 87, 15, mapWidth + 26, "#ffefbf");
  label(ctx, frame.title, rankX + block / 2, base - 87, 15, block, "#f5f6f5");
  frame.runners.slice(0, 3).forEach((runner, i) => {
    const y = base - (2 - i) * row - 9;
    ctx.fillStyle = "rgba(0,0,0,.62)";
    ctx.fillRect(rankX - 1, y - 10, 26, 21);
    ctx.fillStyle = runner.color;
    ctx.fillRect(rankX, y - 9, 24, 18);
    ctx.textAlign = "center";
    ctx.fillStyle = numberInk(runner.color);
    ctx.font = '800 16px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText(String(runner.number), rankX + 12, y + 1);
    if (runner.silk) ctx.drawImage(runner.silk, rankX + 27, y - 11, 22, 22);
    const offset = runner.silk ? 53 : 32;
    ctx.textAlign = "left";
    label(ctx, runner.name, rankX + offset, y, 16.5, block - offset);
  });
}

/** The running order and the distance posts it passes. True while they are on the move. */
function drawNumbers(ctx: CanvasRenderingContext2D, place: Arrangement, frame: BroadcastFrame, now: number) {
  const { numbersBottom, span, start } = place;
  const markers = packPositions(frame.runners, span, 68);
  const turn = frame.turn.sample(now);
  const posts = distancePosts(frame.runners, markers, span, frame.distance, frame.leaderMeters());
  ctx.textAlign = "center";
  for (const post of posts) {
    if (post.x < 0 || post.x > span) continue;
    const cx = start + post.x + turn * (span - 2 * post.x);
    ctx.fillStyle = "rgba(255,255,255,.52)";
    ctx.fillRect(cx, numbersBottom - 67, 1.3, 64);
    label(ctx, String(post.remaining), cx, numbersBottom - 76, 13, 42);
  }
  for (let i = markers.length - 1; i >= 0; i--) {
    const runner = frame.runners[i];
    const { x, y, radius } = turnMarker(markers[i], span, 68, markers[i].radius, turn);
    const cx = start + x,
      cy = numbersBottom - 70 + y;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = SHADOW;
    ctx.stroke();
    ctx.fillStyle = runner.color;
    ctx.fill();
    ctx.fillStyle = numberInk(runner.color);
    ctx.font = `800 ${radius * (runner.number >= 10 ? 1.24 : 1.48)}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText(String(runner.number), cx, cy + 0.75);
  }
  return frame.turn.active(now) || posts.length > 0;
}

/** The player and recorder use the same coordinates and type treatment.
 * Nothing in the lower third is drawn over the band, so the layers on top of each other give the whole picture.
 * True while the numbers are on the move. */
export function drawBroadcast(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: BroadcastFrame,
  now = performance.now(),
  layer?: BroadcastLayer
) {
  if (width <= 0 || height <= 0) return false;
  const place = arrange(width, height);
  const { scale, w, tight, safe, baseline, clockTop } = place;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  if (!layer || layer === "clock") {
    // The elapsed time stays at a fixed left edge, even at a minute boundary.
    ctx.textAlign = "left";
    label(ctx, frame.clock, safe, clockTop, tight ? 24 : 29, 143);
    label(ctx, frame.status, safe, clockTop + (tight ? 23 : 28), 17, 170, "#fff2ac");
  }
  // Clear the lower third as the camera tightens on the winning post.
  // The clock, distance and call stay at full contrast through the finish.
  const visibility = frame.finished
    ? 0
    : frame.remaining === null
      ? 1
      : Math.min(1, Math.max(0, (frame.remaining - 45) / 20));
  let moving = false;
  if (visibility) {
    ctx.save();
    ctx.globalAlpha *= visibility;
    if (!layer || layer === "lowerThird") drawLowerThird(ctx, place, frame);
    if (!layer || layer === "band") moving = drawNumbers(ctx, place, frame, now);
    ctx.restore();
  }
  if ((!layer || layer === "lowerThird") && frame.caption) {
    ctx.textAlign = "center";
    label(ctx, frame.caption, w / 2, baseline, tight ? 17 : 18, w - 2 * safe);
  }
  ctx.restore();
  return moving;
}
