// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import html from "../../../../../tools/news-review.html?raw";
import { gazeInspector } from "../../../../../tools/newsGazeView";

const field = (id: string) => document.getElementById(id) as HTMLInputElement;

beforeEach(() => {
  const preview = new DOMParser().parseFromString(html, "text/html");
  document.body.replaceChildren(preview.querySelector("form")!);
});

it("視線は指定時だけ自動の動作を上書きし、中央への固定と自動への復帰を区別する", () => {
  const head = { setGaze: vi.fn() };
  const controls = gazeInspector(new URLSearchParams(), vi.fn());
  controls.display(true);
  controls.apply(head);
  expect(head.setGaze).not.toHaveBeenCalled();
  field("gazeShow").click();
  expect(field("gazePanel").hidden).toBe(false);
  field("gazeX").value = "-80";
  field("gazeY").value = "55";
  field("gazeY").dispatchEvent(new Event("input", { bubbles: true }));
  controls.apply(head);
  expect(head.setGaze.mock.lastCall![0]).toBeLessThan(0);
  expect(head.setGaze.mock.lastCall![1]).toBeLessThan(0);
  field("gazeCenter").click();
  controls.apply(head);
  expect(head.setGaze.mock.lastCall!.every(n => n === 0)).toBe(true);
  field("gazeAuto").click();
  controls.apply(head);
  expect(head.setGaze).toHaveBeenCalledTimes(2);
});

it("URLの視線を左右上下の可動域に収め、番組のカメラでは操作を隠す", () => {
  const head = { setGaze: vi.fn() };
  const controls = gazeInspector(new URLSearchParams("gaze=1&gazeX=120&gazeY=-100"), vi.fn());
  controls.display(true);
  controls.apply(head);
  const [right, down] = head.setGaze.mock.lastCall!;
  expect(Math.hypot(right / 2.2, down / 1.4)).toBeCloseTo(1);
  expect(right).toBeGreaterThan(0);
  expect(down).toBeGreaterThan(0);
  field("gazeEyes").click();
  expect(field("crop").value).toBe("eyes");
  controls.display(false);
  expect(field("gazeShow").disabled).toBe(true);
  expect(field("gazePanel").hidden).toBe(true);
});
