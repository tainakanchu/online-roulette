// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { FieldTurn } from "../broadcastLayout";
import {
  broadcastBoxes,
  courseGraphic,
  drawBroadcast,
  packPositions,
  type BroadcastFrame,
  type BroadcastLayer,
} from "../broadcastGraphics";

it.each([2, 8, 18])("keeps %i numbers ordered and readable on tight and wide pictures", count => {
  for (const width of [234, 450]) {
    for (const spread of [0, 0.1, 1, 300]) {
      for (const lanes of [1, 4, count]) {
        const field = Array.from({ length: count }, (_, i) => ({
          meters: 1200 - spread * i,
          lane: (i * 7) % lanes,
        }));
        const marks = packPositions(field, width, 68);
        expect(marks).toHaveLength(count);
        for (const [i, { x, y, radius }] of marks.entries()) {
          expect(x >= radius && x <= width - radius && y >= radius && y <= 68 - radius).toBe(true);
          for (const other of marks.slice(0, i)) {
            expect(x <= other.x && Math.hypot(x - other.x, y - other.y) > radius + other.radius).toBe(true);
          }
        }
      }
    }
  }
});

it("puts the inside runner above the rest, including a level break", () => {
  const pack = packPositions(
    [
      { meters: 0, lane: -2 },
      { meters: 0, lane: 4 },
    ],
    360,
    68
  );
  expect(pack[0].x).toEqual(pack[1].x);
  expect(pack[0].y).toBeGreaterThan(pack[1].y);
  expect(packPositions([], 200, 68)).toEqual([]);
});

it.each([
  [1280, 720],
  [390, 844],
])("shows the leading riders' silks and clears the finish at %ix%i", (width, height) => {
  const map = courseGraphic("turf", 1200);
  const riders = [4, 1, 3, 2].map((number, rank) => ({
    number,
    odds: 2 + rank,
    name: "馬" + number,
    color: "#173154",
    meters: 1100 - 2 * rank,
    lane: 1,
    dot: map.at(1100 - 2 * rank),
    silk: document.createElement("canvas"),
  }));
  const frame: BroadcastFrame = {
    turn: new FieldTurn(),
    distance: 1200,
    leaderMeters: () => 1100,
    map,
    runners: riders,
    clock: "1:01.3",
    remaining: 100,
    finished: false,
    caption: "",
    title: "NAKAYAMA · 1R",
    status: "残り100m",
    speed: 62.8,
    course: "芝 1,200m",
  };
  const drawImage = vi.fn(),
    fillText = vi.fn();
  const ctx = {
    drawImage,
    fillText,
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    strokeText: vi.fn(),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  } as unknown as CanvasRenderingContext2D;
  drawBroadcast(ctx, width, height, frame);
  expect(drawImage).toHaveBeenCalledTimes(3);
  drawImage.mock.calls.forEach(([silk], i) => expect(silk).toBe(riders[i].silk));
  drawImage.mockClear();
  fillText.mockClear();
  drawBroadcast(ctx, width, height, { ...frame, remaining: 41, status: "残り41m", caption: "先頭" });
  expect(drawImage).not.toHaveBeenCalled();
  expect(fillText.mock.calls.map(([text]) => text)).toEqual([frame.clock, "残り41m", "先頭"]);
});

const NOW = 5000;
const MAP = courseGraphic("turf", 1600);
/** A field on its way past the 800 m post, part of the way through a turn unless `turned` is 1. */
const passingPost = (count: number, turned: number): BroadcastFrame => {
  const turn = new FieldTurn();
  turn.face(1, 0);
  turn.face(-1, NOW - 720 * turned);
  return {
    turn,
    distance: 1600,
    leaderMeters: () => 803,
    map: MAP,
    runners: Array.from({ length: count }, (_, i) => {
      const meters = 801 - 6 * i;
      return { number: i + 1, odds: 2 + i, name: `馬${i}`, color: "#e8c020", meters, lane: i % 4, dot: MAP.at(meters) };
    }),
    clock: "0:48.2",
    remaining: 60,
    finished: false,
    caption: "先頭は馬0",
    title: "NAKAYAMA · 1R",
    status: "残り60m",
    speed: 62.8,
    course: "芝 1,600m",
  };
};

const GRADIENT = { addColorStop: () => {} };
const DEPENDS_ON: Record<string, string[]> = {
  fill: ["fillStyle"],
  fillRect: ["fillStyle"],
  stroke: ["strokeStyle", "lineWidth"],
  fillText: ["font", "textAlign", "fillStyle"],
  strokeText: ["font", "textAlign", "strokeStyle", "lineWidth"],
};
type Call = { name: string; args: unknown[]; settings: unknown[] };

/** Every call that leaves something on the canvas, with the settings it depends on. */
const draw = (width: number, height: number, frame: BroadcastFrame, layer?: BroadcastLayer) => {
  const calls: Call[] = [];
  const saved: Array<Record<string, unknown>> = [];
  let state: Record<string, unknown> = { globalAlpha: 1 },
    scale = 1;
  const call = (name: string, args: unknown[]) => {
    if (name === "createLinearGradient") return GRADIENT;
    if (name === "save") saved.push({ ...state });
    else if (name === "restore") state = saved.pop()!;
    else if (name === "scale") scale = args[0] as number;
    else calls.push({ name, args, settings: [...(DEPENDS_ON[name] ?? []), "globalAlpha"].map(key => state[key]) });
  };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_, key: string) => state[key] ?? ((...args: unknown[]) => call(key, args)),
    set: (_, key: string, value) => {
      state[key] = value;
      return true;
    },
  });
  const moving = drawBroadcast(ctx as unknown as CanvasRenderingContext2D, width, height, frame, NOW, layer);
  return { calls, scale, moving };
};

const STAGES = [
  [606, 379],
  [348, 296],
  [390, 844],
  [1920, 1080],
] as const;

it.each(STAGES)("splits into layers that add up to the whole picture at %ix%i", (width, height) => {
  const frame = passingPost(18, 0.4);
  const whole = draw(width, height, frame),
    clock = draw(width, height, frame, "clock"),
    lowerThird = draw(width, height, frame, "lowerThird"),
    band = draw(width, height, frame, "band");
  // Only the call is drawn after the numbers, and it sits below them.
  const caption = lowerThird.calls.findIndex(({ args }) => args[0] === frame.caption);
  expect(whole.calls).toEqual([
    ...clock.calls,
    ...lowerThird.calls.slice(0, caption),
    ...band.calls,
    ...lowerThird.calls.slice(caption),
  ]);
  expect([whole, clock, lowerThird, band].map(({ moving }) => moving)).toEqual([true, false, false, true]);

  const finish = { ...frame, remaining: 0, finished: true };
  expect(draw(width, height, finish, "band")).toMatchObject({ calls: [], moving: false });
});

it.each(STAGES)("keeps each layer inside its box at %ix%i", (width, height) => {
  // The box around a call. A label stays within its limit and an em of its middle; its outline adds up to 2.
  // A number without a limit sits inside the shape drawn under it.
  const extent = ({ name, args, settings }: Call) => {
    const [x, y, w, h] = args.filter(arg => typeof arg === "number");
    if (name === "fillRect" || name === "drawImage") return [x, y, x + w, y + h];
    if (name === "arc") return [x - w - 1, y - w - 1, x + w + 1, y + w + 1];
    if (name === "moveTo" || name === "lineTo") return [x - 4, y - 4, x + 4, y + 4];
    if (w === undefined) return [x, y, x, y];
    const em = Number(/([\d.]+)px/.exec(String(settings[0]))?.[1]);
    const left = settings[1] === "left" ? x : x - w / 2;
    return [left - 2, y - em, left + w + 2, y + em];
  };
  const boxes = broadcastBoxes(width, height);
  for (const layer of ["clock", "lowerThird", "band"] as const) {
    const { x, y, width: w, height: h } = boxes[layer];
    expect([x % 16, y % 16]).toEqual([0, 0]);
    for (const count of [2, 8, 18]) {
      for (const turned of [0.1, 0.5, 0.9, 1]) {
        const { calls, scale } = draw(width, height, passingPost(count, turned), layer);
        const outside = calls.filter(call => {
          if (!call.args.length) return false;
          const [left, top, right, bottom] = extent(call).map(value => value * scale);
          return Math.max(0, left) < x || top < y || Math.min(width, right) > x + w || Math.min(height, bottom) > y + h;
        });
        expect(outside).toEqual([]);
      }
    }
  }
});
