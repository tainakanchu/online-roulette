import { courseGraphic, distancePosts, fieldMarkers, turnMarker, type FieldTurn, type Point } from "./broadcastLayout";

export { courseGraphic };
interface BroadcastRunner {
  number: number;
  name: string;
  odds: number;
  colors: { bg: string; fg: string };
  meters: number;
  laneFraction: number;
  silkAtlas: HTMLCanvasElement;
}

export interface BroadcastFrame {
  raceNumber: number;
  turn: FieldTurn;
  distance: number;
  leaderMeters: () => number;
  course: string;
  clock: string;
  status: string;
  speed: number;
  caption: string;
  map: ReturnType<typeof courseGraphic>;
  runners: BroadcastRunner[];
}

type Brush = CanvasRenderingContext2D;
const SANS = '"Arial Narrow", "Helvetica Neue", Arial, "Hiragino Sans", sans-serif';
const SERIF = 'Georgia, "Hiragino Mincho ProN", serif';
const TAU = Math.PI * 2;

function text(ctx: Brush, value: string, x: number, y: number, font: string, color = "#fff", max?: number) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y, max);
}

function line(ctx: Brush, points: Point[]) {
  ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
}

function drawVenue(ctx: Brush, x: number, y: number, raceNumber: number) {
  ctx.save();
  ctx.translate(x, y);
  // An open horseshoe with nail heads, next to the venue's Japanese name.
  ctx.beginPath();
  ctx.ellipse(9, 0, 8, 9, 0, -Math.PI * 0.28, Math.PI * 1.28);
  ctx.strokeStyle = "#fff"; ctx.lineWidth = 3.5; ctx.stroke();
  for (const angle of [0, 0.65, 2.49, Math.PI]) {
    ctx.beginPath(); ctx.arc(9 + 8 * Math.cos(angle), 9 * Math.sin(angle), 0.75, 0, TAU);
    ctx.fillStyle = "#484640"; ctx.fill();
  }
  text(ctx, "中山", 24, 0, `700 19px ${SERIF}`);
  text(ctx, "Nakayama", 1, 21, `italic 15px ${SERIF}`);
  ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.fillRect(1, 34, 55, 0.8);
  text(ctx, `Race ${raceNumber}`, 1, 47, `600 16px ${SERIF}`);
  ctx.restore();
}

function drawSilks(ctx: Brush, atlas: HTMLCanvasElement, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  const shape = new Path2D("M-3 -9 L-7 -7 L-12 4 L-9 6 L-5 0 L-5 10 L5 10 L5 0 L9 6 L12 4 L7 -7 L3 -9 Z");
  ctx.strokeStyle = "#25282a"; ctx.lineWidth = 2.2; ctx.lineJoin = "round";
  ctx.stroke(shape); ctx.clip(shape);
  // Sample the same UV panels as the 3D jacket, including its sleeve hoops and trim.
  ctx.drawImage(atlas, 0, 309, 512, 203, -12, -9, 24, 16);
  ctx.drawImage(atlas, 128, 0, 256, 309, -5.5, -9, 11, 20);
  ctx.beginPath(); ctx.moveTo(-2.7, -9); ctx.lineTo(0, -6); ctx.lineTo(2.7, -9);
  ctx.strokeStyle = "#eee9df"; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

function drawLeaders(ctx: Brush, runners: BroadcastRunner[], x: number, top: number, step: number) {
  runners.slice(0, 3).forEach((runner, i) => {
    const y = top + step * i;
    ctx.fillStyle = "#262626"; ctx.fillRect(x - 0.8, y - 9.3, 23.6, 18.6);
    ctx.fillStyle = runner.colors.bg; ctx.fillRect(x, y - 8.5, 22, 17);
    ctx.textAlign = "center";
    text(ctx, String(runner.number), x + 11, y + 0.5, `bold 15px ${SANS}`, runner.colors.fg);
    drawSilks(ctx, runner.silkAtlas, x + 39, y);
    ctx.textAlign = "left";
    text(ctx, runner.odds.toFixed(1), x + 55, y, `500 16px ${SANS}`);
  });
}

function drawDirectionLight(ctx: Brush, x: number, y: number, direction: -1 | 1, brightness: number, size: number) {
  if (brightness <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(direction * size, size);
  ctx.globalAlpha = brightness;
  const light = ctx.createLinearGradient(-0.94, 0, 0.82, 0);
  light.addColorStop(0, "rgba(255,255,255,.16)");
  light.addColorStop(0.57, "rgba(255,255,255,.85)");
  light.addColorStop(1, "#fff");
  ctx.strokeStyle = light;
  ctx.shadowColor = "rgba(255,255,255,.65)";
  ctx.shadowBlur = 2;
  ctx.lineWidth = 0.16;
  ctx.lineJoin = ctx.lineCap = "round";
  for (const tip of [0.32, 0.82]) {
    ctx.beginPath();
    ctx.moveTo(tip - 1.25, -0.82);
    ctx.lineTo(tip, 0);
    ctx.lineTo(tip - 1.25, 0.82);
    ctx.stroke();
  }
  ctx.restore();
}

function drawDistancePosts(ctx: Brush, posts: ReturnType<typeof distancePosts>, width: number, height: number, turn: number) {
  const heading = Math.cos(turn * Math.PI);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
  ctx.globalAlpha = Math.abs(heading) ** 3;
  const stroke = ctx.createLinearGradient(0, 0, 0, height);
  stroke.addColorStop(0, "rgba(255,255,255,.04)");
  stroke.addColorStop(0.18, "rgba(255,255,255,.78)");
  stroke.addColorStop(0.82, "rgba(255,255,255,.78)");
  stroke.addColorStop(1, "rgba(255,255,255,.04)");
  ctx.strokeStyle = stroke; ctx.lineWidth = 1.15;
  ctx.textAlign = "center";
  for (const post of posts) {
    const x = width / 2 + (post.x - width / 2) * heading;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    ctx.save();
    // 左向きの参考映像では縦線が文字の右にある。右向きでは文字ごと回して下線を左へ移す。
    ctx.translate(x + 8 * heading, height / 2);
    ctx.rotate(heading * Math.PI / 2);
    text(ctx, `${post.remaining}m`, 0, 0, `500 15px ${SANS}`, "#fff", height - 6);
    ctx.restore();
  }
  ctx.restore();
}

function drawField(ctx: Brush, frame: BroadcastFrame, x: number, y: number, width: number, height: number, maxRadius: number, turn: number) {
  const runners = frame.runners;
  const gutter = 2.2 * maxRadius, packWidth = width - 2 * gutter;
  const { radius: baseRadius, points } = fieldMarkers(runners, packWidth, height, maxRadius);
  ctx.save();
  ctx.translate(x, y);
  const leftLight = Math.min(1, Math.max(0, (turn - 0.52) / 0.44));
  const rightLight = Math.min(1, Math.max(0, (0.48 - turn) / 0.44));
  drawDirectionLight(ctx, gutter / 2, height / 2, -1, leftLight, maxRadius);
  drawDirectionLight(ctx, width - gutter / 2, height / 2, 1, rightLight, maxRadius);
  ctx.translate(gutter, 0);
  const posts = distancePosts(runners, points, packWidth, frame.distance, frame.leaderMeters());
  drawDistancePosts(ctx, posts, packWidth, height, turn);
  ctx.textAlign = "center";
  for (let i = runners.length - 1; i >= 0; i--) {
    const p = turnMarker(points[i], packWidth, height, baseRadius, turn);
    const { colors, number } = runners[i], { radius, heading } = p;
    const direction = Math.sign(heading);
    ctx.save(); ctx.translate(p.x, p.y);
    ctx.beginPath(); ctx.moveTo(direction * radius * 0.75, -radius * 0.42);
    ctx.lineTo(direction * radius * (0.90 + 0.48 * Math.abs(heading)), 0); ctx.lineTo(direction * radius * 0.75, radius * 0.42); ctx.closePath();
    ctx.fillStyle = colors.bg; ctx.strokeStyle = "#262421"; ctx.lineWidth = 1.1; ctx.stroke(); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, radius, radius * 0.88, 0, 0, TAU);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, radius - 1.9, radius * 0.88 - 1.7, 0, 0, TAU);
    ctx.strokeStyle = colors.fg; ctx.lineWidth = 0.75; ctx.stroke();
    text(ctx, String(number), 0, 0.7, `700 ${radius * 1.26}px ${SANS}`, colors.fg);
    ctx.restore();
  }
  ctx.restore();
  return posts.length > 0;
}

function drawMap(ctx: Brush, frame: BroadcastFrame, x: number, y: number, width: number, height: number) {
  const { map } = frame;
  const at = (p: Point) => ({ x: x + p.x * width, y: y + p.y * height });
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  const outline = (lineWidth: number, color: string) => {
    ctx.strokeStyle = color; ctx.lineWidth = lineWidth; ctx.stroke();
  };
  ctx.beginPath();
  for (const loop of map.loops) {
    loop.forEach((p, i) => { const q = at(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
  }
  ctx.save();
  ctx.shadowColor = "#20201ddd"; ctx.shadowOffsetY = 2; ctx.shadowBlur = 1;
  outline(8.5, "#20241c");
  ctx.restore();
  outline(7, "#9eae72");
  line(ctx, map.route.map(at)); outline(4.2, "#30312d"); outline(2.4, "#e1d9b0");
  const meters = frame.runners[0]?.meters ?? 0;
  const trail = Array.from({ length: 13 }, (_, i) => at(map.at(meters - (12 - i) * 9)));
  line(ctx, trail); outline(2.5, "#f26059");
  const post = at(map.finish);
  ctx.fillStyle = "#fff"; ctx.fillRect(post.x - 0.7, post.y - 3.2, 1.4, 6.4);
  const dot = trail[trail.length - 1];
  ctx.beginPath(); ctx.arc(dot.x, dot.y, 3.4, 0, TAU); ctx.fillStyle = "#f54f50"; ctx.fill();
  ctx.beginPath(); ctx.arc(dot.x, dot.y, 1.5, 0, TAU); ctx.fillStyle = "#fff7e8"; ctx.fill();
  ctx.restore();
}

function drawCourse(ctx: Brush, frame: BroadcastFrame, x: number, y: number, width: number, compact: boolean) {
  const mapH = compact ? 26 : 43;
  drawMap(ctx, frame, x + 7, y, width - 14, mapH);
  ctx.textAlign = "right";
  text(ctx, frame.course, x + width, y + mapH + 13, `600 14px ${SANS}`);
  ctx.fillStyle = "rgba(245,240,223,.5)"; ctx.fillRect(x, y + mapH + 24, width, 0.8);
  const grade = frame.map.gradeAt(frame.runners[0]?.meters ?? 0);
  const baseline = y + mapH + 38;
  ctx.textAlign = "left";
  ctx.strokeStyle = "#f7f7f0"; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(x, baseline + 3); ctx.lineTo(x + 10, baseline - 4);
  ctx.lineTo(x + 10, baseline + 3); ctx.closePath(); ctx.stroke();
  text(ctx, `${grade > 0 ? "+" : ""}${grade}%`, x + 14, baseline, `500 13px ${SANS}`);
  const speed = frame.speed.toFixed(1);
  const speedFont = `600 17px ${SANS}`;
  ctx.font = speedFont;
  const speedX = x + width - 25 - ctx.measureText(speed).width;
  ctx.beginPath(); ctx.arc(speedX - 10, baseline + 2, 5, Math.PI, 0);
  ctx.moveTo(speedX - 10, baseline + 2); ctx.lineTo(speedX - 7, baseline - 2); ctx.stroke();
  text(ctx, speed, speedX, baseline, speedFont);
  text(ctx, "km/h", x + width - 23, baseline + 1.5, `11px ${SANS}`);
}

/** The player and the recording use the same layout in logical pixels. */
export function drawBroadcast(ctx: Brush, width: number, height: number, frame: BroadcastFrame, now = performance.now()) {
  const scale = Math.min(Math.max(0.78, width / 940), height / 280);
  const w = width / scale, h = height / scale;
  const compact = w < 625, pad = compact ? 11 : 20;
  const bandH = compact ? 142 : 102;
  const bandTop = h - bandH;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const shade = ctx.createLinearGradient(0, bandTop - 18, 0, h);
  shade.addColorStop(0, "rgba(20,20,19,0)"); shade.addColorStop(0.32, "rgba(32,32,30,.64)");
  shade.addColorStop(1, "rgba(26,26,25,.9)");
  ctx.fillStyle = shade; ctx.fillRect(0, bandTop - 18, w, bandH + 18);
  const mapW = compact ? 123 : 137;
  const mapX = w - pad - mapW;
  const infoY = compact ? h - 57 : bandTop + 29;
  drawVenue(ctx, pad, infoY, frame.raceNumber);
  const leaderX = compact ? (w - 78 - mapW) / 2 + 32 : w * 0.142;
  drawLeaders(ctx, frame.runners, leaderX, infoY - 2, compact ? 20 : 24);
  const packX = compact ? pad : leaderX + 102, packEnd = compact ? w - pad : mapX - 22;
  const passingPost = drawField(ctx, frame, packX, bandTop + 8, packEnd - packX, compact ? 54 : 80, compact ? 10.8 : 12, frame.turn.sample(now));
  drawCourse(ctx, frame, mapX, compact ? h - 72 : bandTop + 8, mapW, compact);

  ctx.shadowColor = "rgba(0,0,0,.95)"; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
  text(ctx, `${frame.clock}  ·  ${frame.status}`, pad, 18, `650 14px ${SANS}`, "#fff", w - 145);
  if (frame.caption) text(ctx, frame.caption, pad, 39, `600 13px ${SANS}`, "#fff", w - 145);
  ctx.restore();
  return passingPost || frame.turn.active(now);
}
