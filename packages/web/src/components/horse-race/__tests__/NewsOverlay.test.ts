// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NewsOverlay } from "../NewsOverlay";
import { drawNews, type RecorderNews } from "../recorderNews";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const cut: RecorderNews = {
  startedAt: 1000,
  seconds: 5,
  shot: "opening",
  isClosing: false,
  corner: "競馬",
  vtrMark: "VTR",
  telop: "アオバが優勝",
  caption: "ルーレット記念はアオバが優勝しました。",
  shoulder: null,
  raceTitle: "ルーレット記念",
  endCard: "次のレースもお楽しみに",
};

const measureText = vi.fn((text: string) => ({ width: 20 * text.length }));
const drawing: string[] = [];
const ctx = new Proxy({} as Record<string, unknown>, {
  get: (state, key: string) => {
    if (key === "measureText") return measureText;
    return (
      state[key] ??
      ((...args: unknown[]) => {
        drawing.push(`${key}(${args.join()})`);
        return { addColorStop: () => {} };
      })
    );
  },
  set: (state, key: string, value) => {
    state[key] = value;
    drawing.push(`${key} = ${value}`);
    return true;
  },
}) as unknown as CanvasRenderingContext2D;

let root: Root;
let width = 600;
let nextPicture: FrameRequestCallback;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 4, 15, 40));
  width = 600;
  vi.spyOn(performance, "now").mockReturnValue(cut.startedAt);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(380);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as null);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextPicture = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

/** from から to 秒まで 60Hz で進めて、描き直した回数を返す */
const play = (from: number, to: number) => {
  let pictures = 0;
  for (let t = from; t < to; t += 1 / 60) {
    drawing.length = 0;
    nextPicture(cut.startedAt + t * 1000);
    if (drawing.length) pictures += 1;
  }
  return pictures;
};

const show = (news: RecorderNews) => act(() => root.render(createElement(NewsOverlay, { news, onSkip: () => {} })));

it("カットの出だしだけ描き直し、静止したら大きさか時刻が変わるまで描かない", () => {
  show(cut);
  expect(play(0, 0.75)).toBeGreaterThan(15);
  expect(play(0.75, 4)).toBe(0);
  width = 640;
  expect(play(4, 4.2)).toBe(1);
  vi.setSystemTime(new Date(2026, 0, 4, 15, 41));
  expect(play(4.2, 5)).toBe(1);
});

it("締めのカットは、終わりの札と溶暗の間も描き直す", () => {
  show({ ...cut, shot: "closing", isClosing: true });
  play(0, 0.75);
  expect(play(0.75, 2.6)).toBe(0);
  expect(play(2.6, 3.25)).toBeGreaterThan(10);
  expect(play(3.25, 4.25)).toBe(0);
  expect(play(4.25, 5)).toBeGreaterThan(10);
});

it("ダンス中は締めの字幕も終わりの札も出さず、最後の2.35秒だけ札を出す", () => {
  const ending: RecorderNews = { ...cut, shot: "closing", isClosing: true, seconds: 33, telop: "" };
  const words = (t: number) => {
    drawing.length = 0;
    drawNews(ctx, ending, 960, 540, ending.startedAt + t * 1000);
    return drawing.filter(s => s.startsWith("fillText(")).join();
  };
  expect(words(1)).toContain(ending.caption);
  expect(words(4)).not.toContain(ending.caption);
  expect(words(22)).not.toContain(ending.endCard);
  expect(words(31)).toContain(ending.endCard);
});

it("字幕の折り返しは大きさごとに 1 度だけ測り、使い回しても同じ絵になる", () => {
  const picture = (w: number, h: number) => {
    drawing.length = 0;
    measureText.mockClear();
    drawNews(ctx, { ...cut, caption: "写真判定にもつれる大接戦を制しました。".repeat(3) }, w, h, 9000);
    return { calls: [...drawing], measured: measureText.mock.calls.length };
  };
  const first = picture(1920, 1080);
  picture(640, 400);
  const again = picture(1920, 1080);
  expect(first.measured).toBeGreaterThan(30);
  expect(again.measured).toBeLessThan(5);
  expect(again.calls.filter(call => !call.startsWith("font"))).toEqual(
    first.calls.filter(call => !call.startsWith("font"))
  );
});
