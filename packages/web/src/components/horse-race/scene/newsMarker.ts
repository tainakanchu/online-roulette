import { markerLetters } from "./newsMarkerLetters";

type Point = { x: number; y: number };
type Pen = CanvasRenderingContext2D;
type Random = () => number;

const strokes = new Map<string, Point[][]>();

// 中心線に沿ってペンの速度と向きを変える。回転させた同じ輪郭を
// 重ねるだけだと、かすれが紙の上で一方向にしか走らない。
function flatten(path: string) {
  const lines: Point[][] = [];
  const words = path.split(" ");
  let i = 0;
  const read = (): Point => ({ x: Number(words[i++]), y: Number(words[i++]) });
  let p = { x: 0, y: 0 };
  while (i < words.length) {
    const cmd = words[i++];
    const a = read();
    if (cmd === "M") {
      p = a;
      lines.push([a]);
      continue;
    }
    const b = cmd === "L" ? a : read();
    const c = cmd === "C" ? read() : b;
    const steps = Math.max(
      3,
      Math.ceil(
        (Math.hypot(a.x - p.x, a.y - p.y) + Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y)) / 2.1
      )
    );
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const s = 1 - t;
      const at = (start: number, u: number, v: number, end: number) =>
        cmd === "C"
          ? start * s * s * s + 3 * u * s * s * t + 3 * v * s * t * t + end * t * t * t
          : cmd === "Q"
            ? start * s * s + 2 * u * s * t + v * t * t
            : start * s + end * t;
      lines[lines.length - 1].push({ x: at(p.x, a.x, b.x, c.x), y: at(p.y, a.y, b.y, c.y) });
    }
    p = c;
  }
  return lines;
}

function trace(ctx: Pen, points: Point[], width: number, random: Random) {
  const last = points.length - 1;
  const angle = -0.86 + random() * 0.36;
  const size = width * (0.48 + random() * 0.07);
  const drag = 0.12 + 0.24 * random();
  const start = random() * Math.PI * 2;
  const edge = points.map((pt, i) => {
    const a = points[Math.max(0, i - 1)],
      b = points[Math.min(last, i + 1)];
    const direction = Math.atan2(b.y - a.y, b.x - a.x);
    const t = i / last;
    const nib = 0.68 + 0.42 * Math.abs(Math.sin(direction - angle));
    const pressure = 1.09 - 0.14 * t + 0.065 * Math.sin(6 * t + start) - drag * t ** 5;
    const r = size * nib * pressure * (0.96 + random() * 0.08);
    const wobble = Math.sin(t * 5 + start) * 0.83 + Math.sin(t * 13 + start) * 0.32;
    const tilt = 0.36 * Math.cos(2 * (direction - angle));
    return {
      x: pt.x + wobble,
      y: pt.y + wobble * 0.76,
      dx: (-Math.sin(direction) + tilt * Math.cos(direction)) * r,
      dy: (Math.cos(direction) + tilt * Math.sin(direction)) * r,
    };
  });
  const at = (i: number, across: number) => {
    const p = edge[i];
    ctx.lineTo(p.x + p.dx * across, p.y + p.dy * across);
  };
  // 斜めの平芯を一度だけ押し当てる。円形のキャップを重ねると両端が黒い点になる。
  ctx.beginPath();
  for (let i = 0; i <= last; i++) at(i, 1);
  // 平芯の角が少し擦り減った幅だけ両端を膨らませる。
  const tip = edge[last],
    root = edge[0];
  ctx.quadraticCurveTo(tip.x + tip.dy * 0.51, tip.y - tip.dx * 0.51, tip.x - tip.dx, tip.y - tip.dy);
  for (let i = last - 1; i >= 0; i--) at(i, -1);
  ctx.quadraticCurveTo(root.x - root.dy * 0.63, root.y + root.dx * 0.63, root.x + root.dx, root.y + root.dy);
  ctx.closePath();
  ctx.fillStyle = `rgba(11,10,14,${0.929 + 0.044 * random()})`;
  ctx.fill();
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(16,14,13,.51)";
  ctx.lineWidth = Math.min(1.13, width * 0.12);
  ctx.stroke();
  // 乾いたペンの繊維が紙目を飛び越した細い筋。重なった後の画は
  // 先の画の白い筋を覆うので、交点にはインクがたまる。
  const threads = Math.round(last * 0.46);
  for (let j = 0; j < threads; j++) {
    const from = Math.floor(random() * last);
    const to = Math.min(last, from + 1 + Math.floor(random() * Math.min(14, last * 0.3)));
    const side = (random() < 0.5 ? -1 : 1) * (0.92 - random() ** 2);
    const end = Math.min(last, to + Math.floor((to - from) * 0.7));
    ctx.beginPath();
    for (let i = from; i <= to; i++) {
      const t = (i - from) / (to - from);
      at(from + Math.round(t * (end - from)), side + (random() - 0.5) * 0.046);
    }
    ctx.lineWidth = 0.284 + random() * 0.645;
    const alpha = 0.039 + random() ** 3 * 0.29;
    ctx.strokeStyle = `rgba(238,233,220,${alpha})`;
    ctx.stroke();
  }
}

function letter(key: string) {
  const path = markerLetters[key];
  if (!path) return undefined;
  let lines = strokes.get(key);
  if (!lines) {
    lines = flatten(path);
    strokes.set(key, lines);
  }
  return lines;
}

const advance = (key: string) => {
  if (key === " ") return 38;
  if ("!！1".includes(key)) return 44;
  if (key === "I") return 55;
  if (/[A-Z0-9?]/.test(key)) return "MW".includes(key) ? 98 : 87;
  return 103;
};

export function drawMarkerLine(
  ctx: Pen,
  line: string,
  y: number,
  width: number,
  height: number,
  accent: boolean,
  random: Random
) {
  const keys = Array.from(line.normalize("NFC"));
  const length = keys.reduce((sum, key) => sum + advance(key), 0);
  if (!length) return;
  const size = Math.min(width / (length + 8), height / 120);
  const depth = Math.min(height / 120, size * 1.37);
  ctx.save();
  ctx.translate(ctx.canvas.width / 2, y - (accent ? depth * 4 : 0));
  ctx.rotate(-0.021 - random() * 0.025);
  ctx.scale(size, depth);
  let x = -length / 2;
  for (const key of keys) {
    const w = advance(key);
    const [base, mark] = key.normalize("NFD");
    const voiced = !markerLetters[key] && (mark === "\u3099" || mark === "\u309a");
    const lines = letter(voiced ? base : key);
    ctx.save();
    ctx.translate(x + w * 0.5, (random() - 0.5) * 9);
    ctx.rotate((random() - 0.5) * 0.14);
    ctx.transform(0.94 + random() * 0.08, 0, -0.012 - random() * 0.095, 0.93 + random() * 0.1, 0, 0);
    ctx.translate(-50, -50);
    if (lines) {
      const complex = lines.length > 7;
      const pressure = complex ? 1 : Math.max(0.77, Math.min(1.09, 1.12 - 0.2 * (size - 1)));
      const nib = Math.max(6.1, 14.1 - lines.length * 0.57) * pressure;
      if (voiced) {
        ctx.save();
        ctx.translate(-2, 9);
        ctx.scale(0.9, 0.9);
      }
      for (const [i, stroke] of lines.entries()) {
        const dots = (key === "で" || key === "ジ") && i >= lines.length - 2;
        trace(ctx, stroke, dots ? 8 : nib, random);
      }
      if (voiced) {
        ctx.restore();
        const accentMark =
          mark === "\u3099" ? "M 71 9 L 79 22 M 83 6 L 91 17" : "M 89 16 C 92 4 73 7 76 18 C 77 26 89 24 89 15";
        for (const stroke of flatten(accentMark)) trace(ctx, stroke, 6.7, random);
      }
    } else if (key !== " ") {
      // 入力欄で初めて指定された人名なども欠字にしない。
      ctx.font = '600 90px "Hiragino Sans", "Noto Sans CJK JP", system-ui, sans-serif';
      ctx.fillStyle = "rgba(14,13,18,0.95)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(key, 50, 55, 92);
    }
    ctx.restore();
    x += w;
  }
  ctx.restore();
  if (!accent) return;
  const half = length * size * 0.48;
  const base = y + 56 * depth;
  const arch = 3 + random() * 4;
  const points = Array.from({ length: 81 }, (_, i) => {
    const t = i / 80;
    return {
      x: ctx.canvas.width / 2 + half * (2 * t - 1),
      y: base + depth * (7 - 15 * t + arch * Math.sin(Math.PI * t) + Math.sin(8 * t)),
    };
  });
  trace(ctx, points, Math.min(14, depth * 7.9), random);
}
