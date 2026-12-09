import { FINISH_S, NAKAYAMA_DIRT, NAKAYAMA_INNER, NAKAYAMA_OUTER, racePathFor } from "../../utils/trackPath";
import type { TrackSurface } from "../../utils/raceCourse";

type Point = { x: number; y: number };
const FONT = 'system-ui, -apple-system, "Hiragino Sans", sans-serif';

export function courseGraphic(surface: TrackSurface, distance: number) {
  const course = racePathFor(surface, distance);
  const loops = surface === "dirt" ? [NAKAYAMA_DIRT] : [NAKAYAMA_INNER, NAKAYAMA_OUTER];
  const samples = loops.map(loop => Array.from({ length: 129 }, (_, i) =>
    loop.pointAt(FINISH_S + i / 128 * loop.circumference)));
  const all = samples.flat();
  const minX = Math.min(...all.map(p => p.x)), maxX = Math.max(...all.map(p => p.x));
  const minZ = Math.min(...all.map(p => p.z)), maxZ = Math.max(...all.map(p => p.z));
  const project = (p: { x: number; z: number }) => ({
    x: (maxX - p.x) / (maxX - minX), y: (maxZ - p.z) / (maxZ - minZ),
  });
  return { lanes: samples.map(line => line.map(project)), finish: project(course.pointAt(FINISH_S)),
    at: (meters: number) => project(course.pointAt(FINISH_S - distance + meters)) };
}

export interface BroadcastFrame {
  title: string;
  course: string;
  clock: string;
  status: string;
  speed: number;
  caption: string;
  map: ReturnType<typeof courseGraphic>;
  runners: Array<{ number: number; color: string; name: string; dot: Point }>;
}

function numberInk(hex: string) {
  const rgb = Number.parseInt(hex.slice(1), 16);
  return (((rgb >> 16) & 255) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114) > 147 ? "#112019" : "#fff";
}

/** One broadcast graphic for the DOM player and the exported recording. */
export function drawBroadcast(ctx: CanvasRenderingContext2D, width: number, height: number, frame: BroadcastFrame) {
  const scale = Math.max(0.70, Math.min(height / 515, width / 745));
  const w = width / scale, h = height / scale;
  const pad = 14;
  const compact = w < 640;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const label = (text: string, x: number, y: number, px: number, color = "#fff", weight = 650, max?: number) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.fillText(text, x, y, max);
  };
  const headerW = Math.min(compact ? 237 : 300, w * 0.58);
  const shade = ctx.createLinearGradient(pad, 0, pad + headerW, 0);
  shade.addColorStop(0, "rgba(9,23,26,.9)");
  shade.addColorStop(0.85, "rgba(9,23,26,.81)");
  shade.addColorStop(1, "rgba(9,23,26,0)");
  ctx.fillStyle = shade; ctx.fillRect(pad, pad, headerW, 44);
  ctx.fillStyle = "#92e3b2"; ctx.fillRect(pad, pad, 2.4, 44);
  label(frame.title, pad + 10, pad + 11, 11, "#c0edd0", 750, headerW * .54);
  label(frame.course, pad + headerW * .58, pad + 11, 10, "#e7eee8", 580, headerW * .35);
  label(frame.clock, pad + 9, pad + 31, 19, "#fff", 750);
  label(frame.status, pad + 77, pad + 32, 12, "#fff", 670);
  if (headerW > 226) label(`${frame.speed.toFixed(1)} km/h`, pad + 152, pad + 32, 11, "#b6ddcd");

  const captionH = frame.caption ? 20 : 0;
  const rankY = h - pad - captionH - 13;
  const mapW = compact ? 61 : 86, mapH = mapW * 0.46;
  const mapX = pad + 3, mapY = rankY - mapH + 8;
  const bottom = ctx.createLinearGradient(0, mapY - 21, 0, h);
  bottom.addColorStop(0, "rgba(4,13,13,0)");
  bottom.addColorStop(.53, "rgba(4,13,13,.58)");
  bottom.addColorStop(1, "rgba(4,13,13,.83)");
  ctx.fillStyle = bottom; ctx.fillRect(0, mapY - 21, w, h - mapY + 21);
  const at = (p: Point) => ({ x: mapX + p.x * mapW, y: mapY + p.y * mapH });
  ctx.lineJoin = "round";
  for (const line of frame.map.lanes) {
    ctx.beginPath();
    line.forEach((p, i) => { const q = at(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.strokeStyle = "#19332b"; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = "#cde0ca"; ctx.lineWidth = 2.5; ctx.stroke();
  }
  const post = at(frame.map.finish);
  ctx.fillStyle = "#fff"; ctx.fillRect(post.x - 1, post.y - 3.5, 2, 7);
  for (let i = frame.runners.length - 1; i >= 0; i--) {
    const q = at(frame.runners[i].dot);
    ctx.beginPath(); ctx.arc(q.x, q.y, i === 0 ? 3.8 : 1.9, 0, 2 * Math.PI);
    ctx.fillStyle = i === 0 ? "#ffd776" : frame.runners[i].color; ctx.fill();
    if (i === 0) { ctx.strokeStyle = "#24352c"; ctx.lineWidth = 1.2; ctx.stroke(); }
  }
  const rankX = mapX + mapW + 15;
  const available = w - rankX - pad;
  const pitch = Math.min(compact ? 92 : 144, available / Math.max(1, Math.min(3, frame.runners.length)));
  frame.runners.slice(0, 3).forEach((runner, i) => {
    const x = rankX + i * pitch;
    ctx.fillStyle = runner.color; ctx.fillRect(x, rankY - 9, 20, 18);
    ctx.textAlign = "center"; label(String(runner.number), x + 10, rankY, 13, numberInk(runner.color), 800);
    ctx.textAlign = "left"; label(runner.name, x + 25, rankY, 13, "#fff", 720, pitch - 31);
  });
  if (frame.runners.length > 3) {
    const smallPitch = Math.min(17, available / frame.runners.length);
    frame.runners.forEach((runner, i) => {
      const x = rankX + smallPitch * i;
      ctx.fillStyle = runner.color; ctx.fillRect(x, rankY - 24, smallPitch - 2, 11);
      ctx.textAlign = "center"; label(String(runner.number), x + (smallPitch - 2) / 2, rankY - 18.2, 9, numberInk(runner.color), 760);
    });
    ctx.textAlign = "left";
  }
  if (frame.caption) label(frame.caption, pad, h - pad + 1, compact ? 12 : 13, "#f4f5f2", 580, w - 2 * pad);
  ctx.restore();
}
