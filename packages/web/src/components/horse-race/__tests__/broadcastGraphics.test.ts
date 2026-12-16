// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { FieldTurn } from "../broadcastLayout";
import { courseGraphic, drawBroadcast, packPositions, type BroadcastFrame } from "../broadcastGraphics";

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
