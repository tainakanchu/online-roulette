// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useConfetti } from "../useConfetti";

let host: HTMLDivElement;
let root: Root;
let fire: () => void;

const Panel = () => {
  const confetti = useConfetti();
  useEffect(() => {
    fire = confetti.fire;
  }, [confetti.fire]);
  return createElement("canvas", { ref: confetti.canvasRef });
};

const enterFullscreen = (element: Element | null) =>
  Object.defineProperty(document, "fullscreenElement", { configurable: true, value: element });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(900);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as unknown as null);
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  host = document.createElement("div");
  root = createRoot(host);
  act(() => root.render(createElement(Panel)));
});

afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("パネルの大きさのキャンバスに噴き上げる", () => {
  fire();
  expect(host.querySelector("canvas")).toMatchObject({ width: 640, height: 900 });
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
});

it("全画面の要素に隠れている間は何も描かない", () => {
  enterFullscreen(document.createElement("div"));
  fire();
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  // 紙吹雪のキャンバスごと全画面なら見えるので、噴き上げる
  enterFullscreen(host);
  fire();
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
});
