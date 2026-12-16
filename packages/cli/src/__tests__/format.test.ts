import { describe, expect, it } from "vitest";
import { displayWidth, formatPercent, ordinal, padEndDisplay, padStartDisplay, renderBar } from "../lib/text.js";
import { colorForIndex, toTerminalColor } from "../lib/color.js";
import { formatGroups } from "../lib/group.js";
import { parseItemLines } from "../lib/input.js";

describe("text helpers", () => {
  it("pads by display width (full-width characters count as 2)", () => {
    expect(displayWidth("ディープ")).toBe(8);
    expect(padEndDisplay("ディープ", 10)).toBe("ディープ  ");
    expect(padEndDisplay("abc", 5)).toBe("abc  ");
    expect(padStartDisplay("7", 3)).toBe("  7");
    expect(padEndDisplay("toolong", 3)).toBe("toolong");
  });

  it("renders bars with 1/8 resolution", () => {
    expect(renderBar(10, 10, 4)).toBe("████");
    expect(renderBar(5, 10, 4)).toBe("██");
    expect(renderBar(1, 16, 2)).toBe("▏");
    expect(renderBar(0, 10, 4)).toBe("");
    // 少しでも値があれば細い棒を出す
    expect(renderBar(1, 1_000_000, 10)).toBe("▏");
  });

  it("formats percentages and ordinals", () => {
    expect(formatPercent(1, 3)).toBe("33.3%");
    expect(formatPercent(0, 0)).toBe("0.0%");
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "101st",
    ]);
  });
});

describe("colors", () => {
  it("maps palette colors to basic terminal colors", () => {
    expect(toTerminalColor("#FF6B6B")).toBe("red");
    expect(toTerminalColor("#4169E1")).toBe("blue");
    expect(toTerminalColor("#2E8B57")).toBe("green");
    expect(toTerminalColor("#FFE5D9")).toBe("yellow");
    expect(colorForIndex(0)).toBe("red");
  });
});

describe("formatGroups", () => {
  it("lists each group with its members", () => {
    const text = formatGroups([
      { label: "Group 1", color: "#FF6B6B", items: ["A", "C"] },
      { label: "Group 2", color: "#4169E1", items: ["B"] },
    ]);
    expect(text).toBe("Group 1 (2)\n  - A\n  - C\n\nGroup 2 (1)\n  - B");
  });
});

describe("parseItemLines", () => {
  it("splits lines and drops blanks", () => {
    expect(parseItemLines(" A \r\nB\n\n C\rD\n")).toEqual(["A", "B", "C", "D"]);
    expect(parseItemLines("\n\n")).toEqual([]);
  });
});
