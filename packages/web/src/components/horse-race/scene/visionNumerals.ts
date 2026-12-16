// Single-stroke figures on a 64 × 100 unit grid. Wide counters stay
// open through the board's LED diffusion and the camera's downsampling.
const figures: Record<string, string> = {
  "0": "M8 31 Q8 8 31 8 Q54 8 54 31 V69 Q54 92 31 92 Q8 92 8 69 Z",
  "1": "M12 26 L35 8 H37 V92",
  "2": "M8 24 Q11 8 31 8 Q54 8 54 29 Q54 40 44 51 L8 89 V92 H54",
  "3": "M10 8 H52 V12 L27 45 H33 Q54 45 54 67 V71 Q54 92 31 92 Q13 92 8 77",
  "4": "M35 8 L8 65 V68 H57 M46 43 V92",
  "5": "M52 8 H12 L10 48 Q20 41 32 41 Q54 41 54 63 V70 Q54 92 31 92 Q13 92 8 77",
  "6": "M43 8 L15 47 Q8 57 8 68 Q8 92 31 92 Q54 92 54 68 Q54 44 31 44 Q23 44 16 48",
  "7": "M8 20 V8 H54 V12 L23 92",
  "8": "M31 48 Q10 48 10 28 Q10 8 31 8 Q52 8 52 28 Q52 48 31 48 Q54 48 54 70 Q54 92 31 92 Q8 92 8 70 Q8 48 31 48",
  "9": "M19 92 L47 53 Q54 43 54 32 Q54 8 31 8 Q8 8 8 32 Q8 56 31 56 Q39 56 46 52",
  ":": "M9 29 V34 M9 81 V86",
  ".": "M9 87 V92",
};

const paths = new Map<string, Path2D>();

/** Keep the tenths, punctuation and minutes in their own columns even
 * when the winning time changes. All measurements are board units. */
export function numeralRun(value: string, height: number, width: number) {
  if (!/^[0-9]+(?::[0-9]+)?(?:\.[0-9]+)?$/.test(value)) return null;
  let x = 0;
  const cells = Array.from(value, char => {
    const cell = { char, x };
    x += (char === ":" || char === "." ? 18 : 64) + 15;
    return cell;
  });
  const units = x - 15;
  const scale = Math.min(height / 100, width / units);
  return { cells, scale, width: units * scale };
}

export function drawNumerals(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  height: number,
  width: number,
  color: string,
  align: "center" | "right" = "center"
) {
  const run = numeralRun(value, height, width);
  if (!run || typeof Path2D === "undefined") return false;
  ctx.save();
  ctx.translate(x - run.width * (align === "right" ? 1 : 0.5), y - 50 * run.scale);
  ctx.scale(run.scale, run.scale);
  ctx.lineCap = "square";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  // 1 と 7 の上端、6 と 8 の内側がつぶれないよう、大きく映る馬番の線幅を抑える。
  ctx.lineWidth = height >= 50 ? 12.5 : 13.5;
  let at = 0;
  for (const { char, x } of run.cells) {
    if (!paths.has(char)) paths.set(char, new Path2D(figures[char]));
    ctx.translate(x - at, 0);
    ctx.stroke(paths.get(char)!);
    at = x;
  }
  ctx.restore();
  return true;
}
