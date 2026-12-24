// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { useSettledOptions } from "../useSettledOptions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useSettledOptions", () => {
  it("holds the previous options until a shuffle has finished", () => {
    const seen: string[] = [];
    const Probe = ({ options, isUnsettled }: { options: string[]; isUnsettled: boolean }) => {
      seen.push(useSettledOptions(options, isUnsettled).join(""));
      return null;
    };
    const root = createRoot(document.createElement("div"));
    const show = (options: string[], isUnsettled: boolean) => {
      act(() => root.render(createElement(Probe, { options, isUnsettled })));
      return seen[seen.length - 1];
    };
    expect(show(["a", "b"], false)).toBe("ab");
    expect(show(["b", "a"], true)).toBe("ab");
    expect(show(["c", "a"], true)).toBe("ab");
    expect(show(["c", "a"], false)).toBe("ca");
    act(() => root.unmount());
  });
});
