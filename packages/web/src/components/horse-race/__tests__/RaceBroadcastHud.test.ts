// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { broadcastBoxes, drawBroadcast, type BroadcastFrame } from "../broadcastGraphics";
import { RaceBroadcastHud } from "../RaceBroadcastHud";

vi.mock("../broadcastGraphics", async importOriginal => ({
  ...(await importOriginal<typeof import("../broadcastGraphics")>()),
  // The numbers stay on the move, so the band asks for the next picture.
  drawBroadcast: vi.fn((...[, , , , , layer]: Parameters<typeof drawBroadcast>) => layer === "band"),
}));

const frameAt = (clock: string) => ({ clock, speed: 60, runners: [] }) as unknown as BroadcastFrame;
const layers = () => vi.mocked(drawBroadcast).mock.calls.map(([, , , frame, , layer]) => `${layer} ${frame.clock}`);
const contexts = new Map<HTMLCanvasElement, { setTransform: ReturnType<typeof vi.fn> }>();
let nextPicture: () => void;
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(606);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(379);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const context = { canvas: this, setTransform: vi.fn(), clearRect: () => {} };
    contexts.set(this, context);
    return context as unknown as null;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("devicePixelRatio", 2);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    nextPicture = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  contexts.clear();
  vi.mocked(drawBroadcast).mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const show = (clock: string) =>
  act(() => root.render(createElement(RaceBroadcastHud, { frame: frameAt(clock), direction: 1 })));

it("repaints the clock and the lower third for new data only, and the numbers for every picture", () => {
  show("0:10.0");
  expect(layers()).toEqual(["clock 0:10.0", "lowerThird 0:10.0", "band 0:10.0"]);
  nextPicture();
  nextPicture();
  expect(layers().slice(3)).toEqual(["band 0:10.0", "band 0:10.0"]);
  show("0:10.1");
  expect(layers().slice(5)).toEqual(["clock 0:10.1", "lowerThird 0:10.1", "band 0:10.1"]);
});

it("lays every canvas over the share of the stage that it draws", () => {
  show("0:10.0");
  const boxes = Object.values(broadcastBoxes(606, 379, 1212, 758));
  expect(boxes).toHaveLength(3);
  host.querySelectorAll("canvas").forEach((canvas, i) => {
    const { x, y, width, height } = boxes[i];
    expect(canvas).toMatchObject({ width, height });
    expect(canvas.style).toMatchObject({
      right: `${(100 * (1212 - x - width)) / 1212}%`,
      bottom: `${(100 * (758 - y - height)) / 758}%`,
      width: `${(100 * width) / 1212}%`,
      height: `${(100 * height) / 758}%`,
    });
    expect(contexts.get(canvas)?.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, -x, -y);
  });
});

it("reaches the edges of a stage that is a fraction of a pixel larger than its rounded size", () => {
  // A phone at 3x: the stage is 353.33 x 300.33, and clientWidth and clientHeight say 353 x 300.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(353);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  vi.stubGlobal("devicePixelRatio", 3);
  show("0:10.0");
  const [, lowerThird] = host.querySelectorAll("canvas");
  expect(lowerThird.style).toMatchObject({ right: "0%", bottom: "0%", width: "100%" });
});
