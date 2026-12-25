import { describe, expect, it } from "vitest";
import { fitText } from "../stageKit";

/** 全角 1em、半角 0.55em とみなす */
const measure = (text: string) =>
  Array.from(text).reduce((width, letter) => width + (letter.charCodeAt(0) < 256 ? 0.55 : 1), 0);
const box = { width: 320, height: 80, minFontSize: 30 };

describe("fitText", () => {
  it("fills the height with short names and shrinks longer ones", () => {
    expect(fitText("田中", box, measure).fontSize).toBeCloseTo(80 / 1.12);
    const longer = fitText("ラーメン二郎三田本店", box, measure);
    expect(longer).toEqual({ lines: ["ラーメン二郎三田本店"], fontSize: 32 });
  });

  it("ellipsizes only when the minimum size does not fit", () => {
    const { lines, fontSize } = fitText("とても長い選択肢の名前なので一行には入りきらない", box, measure);
    expect(fontSize).toBe(30);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^とても長い.*…$/);
    expect(measure(lines[0]) * fontSize).toBeLessThanOrEqual(320);
  });

  it("breaks into two lines at a space when that makes the text larger", () => {
    const { lines } = fitText("Strawberry Cheesecake", { ...box, minFontSize: 20, maxLines: 2 }, measure);
    expect(lines).toEqual(["Strawberry", "Cheesecake"]);
    const long = fitText("長".repeat(60), { ...box, maxLines: 2 }, measure);
    expect(long.lines).toHaveLength(2);
    expect(long.lines[1]).toMatch(/…$/);
    for (const line of long.lines) expect(measure(line) * long.fontSize).toBeLessThanOrEqual(320);
  });

  it("does not break inside a Latin word unless there is no other way", () => {
    expect(fitText("Gado-gado", { ...box, maxLines: 2 }, measure).lines).toEqual(["Gado-gado"]);
    const { lines } = fitText("Chocolate fudge brownie ice cream", { ...box, maxLines: 2 }, measure);
    expect(lines[0]).toBe("Chocolate fudge");
    expect(lines[1]).toMatch(/^brownie/);
    expect(fitText("a".repeat(40), { ...box, maxLines: 2 }, measure).lines).toHaveLength(2);
  });

  it("never splits a grapheme and copes with empty names", () => {
    const { lines } = fitText("👨‍👩‍👧‍👦".repeat(20), box, text => text.length * 0.2);
    expect(lines[0].replace("…", "").replaceAll("👨‍👩‍👧‍👦", "")).toBe("");
    expect(fitText("  ", box, measure).lines).toEqual([""]);
  });
});
