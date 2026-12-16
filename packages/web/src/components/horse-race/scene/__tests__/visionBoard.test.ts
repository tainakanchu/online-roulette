import { expect, it } from "vitest";
import type { VisionInfo, VisionState } from "../turfVision";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  drawVisionBoard,
  finishFrameScale,
  photoTags,
  VIDEO_WIDTH,
  visionRows,
} from "../visionBoard";
import { BOARD_CAMERA, boardFrame, VISION_HEIGHT, VISION_VIDEO_WIDTH, VISION_WIDTH } from "../visionDimensions";
import { PerspectiveCamera, Vector3 } from "three";
import { numeralRun } from "../visionNumerals";

const info: VisionInfo = {
  raceNumber: 11,
  title: "中山記念",
  surface: "芝",
  distanceMeters: 1800,
  going: "良",
  labels: {
    racePrefix: "第",
    raceSuffix: "レース",
    time: "タイム",
    going: "馬場",
    official: "確定",
    photo: "写真",
    photoFinish: "写真判定",
    live: "実況",
    head: "アタマ",
    nose: "ハナ",
    neck: "クビ",
    distance: "大差",
  },
  entries: [3, 6, 11, 2, 7, 18].map(number => ({ number, name: `出走馬${number}`, color: "#cc2550" })),
};
const result: VisionState = {
  mode: "result",
  placings: [5, 0, 4, 2, 3, 1],
  margins: ["ハナ", "クビ", "1 1/4", "2", "大差"],
  times: ["1:45.8", "1:45.9", "1:46.0", "1:46.2", "1:46.5", "1:49.5"],
  finalTime: "1:45.9",
  clock: "",
  liveOrder: [],
  photo: false,
  confirmed: true,
};

it("keeps clock columns aligned and fits double-digit runner numbers in their own cells", () => {
  const first = numeralRun("1:11.1", 44, 216)!;
  const last = numeralRun("3:58.8", 44, 216)!;
  expect(first.cells.map(cell => cell.x)).toEqual(last.cells.map(cell => cell.x));
  expect(first.width).toBe(last.width);
  expect(first.cells.map(cell => cell.char).join("")).toBe("1:11.1");
  expect(first.width).toBeLessThanOrEqual(216);
  const pair = numeralRun("18", 63, 154)!;
  expect(pair.width).toBeLessThanOrEqual(154);
  expect(pair.scale).toBe(numeralRun("7", 63, 154)!.scale);
  expect(numeralRun("10:00.0", 44, 120)!.width).toBeCloseTo(120);
  expect(numeralRun("アタマ", 45, 272)).toBeNull();
  expect(numeralRun("", 45, 272)).toBeNull();
});

it("pairs each program number with the correct runner, time and gap to the next visible finisher", () => {
  expect(visionRows(info, result).map(({ entry, time, margin }) => [entry.number, time, margin])).toEqual([
    [18, "1:45.9", "ハナ"],
    [3, "1:45.9", "クビ"],
    [7, "1:46.0", "1 1/4"],
    [11, "1:46.2", "2"],
    [2, "1:46.5", undefined],
  ]);
  const partial = visionRows(info, { ...result, placings: [5, 0] });
  expect(partial[1].margin).toBeUndefined();
  expect(partial[2].entry).toBeUndefined();
  expect(partial[2].time).toBeUndefined();
});

it("switches the lamp only at confirmation and shows the actual surface, distance and winner", () => {
  function displayed(state: VisionState) {
    const lines: string[] = [];
    const ctx = {
      fillText: (text: string) => lines.push(text),
      fillRect() {},
      translate() {},
      save() {},
      restore() {},
      beginPath() {},
      arc() {},
      fill() {},
    } as unknown as CanvasRenderingContext2D;
    drawVisionBoard(ctx, info, state);
    return lines;
  }
  const photo = displayed({ ...result, mode: "photo", photo: true, confirmed: false });
  expect(photo).toContain("写真判定");
  expect(photo).not.toContain("確定");
  const lines = displayed(result);
  expect(lines).toEqual(expect.arrayContaining(["確定", "出走馬18", "18", "芝", "1,800m", "良", "1:45.9"]));
  expect(lines).not.toContain("写真判定");
  expect(lines).not.toContain("出走馬6");
  expect(lines).not.toContain("大差");
});

it("keeps both parts of a fractional margin between the corresponding runners", () => {
  const marks: { text: string; y: number }[] = [];
  const ctx = {
    fillText: (text: string, _x: number, y: number) => marks.push({ text, y }),
    fillRect() {},
    translate() {},
    save() {},
    restore() {},
    beginPath() {},
    arc() {},
    fill() {},
  } as unknown as CanvasRenderingContext2D;
  drawVisionBoard(ctx, info, result);
  const y = (label: string) => marks.find(mark => mark.text === label)!.y;
  const slash = marks.findIndex(mark => mark.text === "⁄");
  const gap = marks.slice(slash - 2, slash + 2);
  expect(gap.map(mark => mark.text)).toEqual(["1", "1", "⁄", "4"]);
  expect(gap[1].y).toBeGreaterThan(y("Ⅲ"));
  expect(gap[1].y).toBeLessThan(gap[0].y);
  expect(gap[3].y).toBeGreaterThan(gap[0].y);
  expect(gap[3].y).toBeLessThan(y("Ⅳ"));
});

it("fits all 18 photo tags even in a tight finish without moving the nose positions", () => {
  const marks = Array.from({ length: 18 }, (_, i) => ({ index: i, x: 0.99 - i * 0.0001 }));
  const tags = photoTags(marks);
  expect(tags).toHaveLength(18);
  for (const [i, tag] of tags.entries()) {
    expect(tag.nose).toBe(marks[tag.index].x * VIDEO_WIDTH);
    expect(tag.center).toBeGreaterThanOrEqual(25);
    expect(tag.center).toBeLessThanOrEqual(VIDEO_WIDTH - 25);
    if (i) expect(tag.center - tags[i - 1].center).toBeGreaterThanOrEqual(50);
  }
});

it("keeps the image undistorted on the physical screen in landscape and portrait", () => {
  expect(VISION_WIDTH / VISION_HEIGHT).toBeCloseTo(BOARD_WIDTH / BOARD_HEIGHT);
  for (const [w, h] of [
    [1920, 1080],
    [2560, 1080],
    [768, 1024],
  ]) {
    const { x, y } = finishFrameScale(w, h);
    expect(Math.max(x, y)).toBe(1);
    expect((w * x) / (h * y)).toBeCloseTo(VIDEO_WIDTH / BOARD_HEIGHT);
  }
});

it.each([
  [390, 844],
  [580, 306],
  [1280, 720],
  [1920, 480],
])(
  "keeps the finish photo until confirmation and both edges of the results during the oblique zoom at %i×%i",
  (width, pixelsHigh) => {
    expect(VISION_VIDEO_WIDTH / VISION_WIDTH).toBeCloseTo(VIDEO_WIDTH / BOARD_WIDTH);
    const aspect = width / pixelsHigh;
    const depth = 92.5;
    const camera = new PerspectiveCamera(25, aspect);
    camera.position.set(-BOARD_CAMERA.right, BOARD_CAMERA.y, -depth);
    const full = boardFrame(aspect, width, 2, 0, depth);
    for (let i = 0; i <= 30; i++) {
      const { shift, height } = boardFrame(aspect, width, 2 + i / 10, i / 10, depth);
      const target = new Vector3(-shift, BOARD_CAMERA.aimY, 0);
      camera.lookAt(target);
      camera.fov = (360 / Math.PI) * Math.atan2(height / 2, camera.position.distanceTo(target));
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const left = VISION_WIDTH / 2 - (i > 0 && width < 620 ? VISION_VIDEO_WIDTH : 0);
      for (const x of [-VISION_WIDTH / 2, left]) {
        for (const y of [2.55, 2.55 + VISION_HEIGHT]) {
          const ndc = new Vector3(x, y, 0).project(camera);
          expect(Math.abs(ndc.x)).toBeLessThan(0.97);
          expect(Math.abs(ndc.y)).toBeLessThan(0.97);
        }
      }
    }
    const end = boardFrame(aspect, width, 5, 3, depth);
    if (width < 620) expect(end.height).toBeLessThan(full.height * 0.7);
    else expect(end.shift).toBe(full.shift);
  }
);
