// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useMuted } from "../useMuted";

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

it("starts unmuted and remembers the choice across mounts", () => {
  window.localStorage.clear();
  let state: ReturnType<typeof useMuted>;
  const Harness = () => {
    state = useMuted();
    return null;
  };
  const mount = () => {
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Harness)));
    return root;
  };
  const first = mount();
  expect(state![0]).toBe(false);
  act(() => state[1](true));
  expect(state![0]).toBe(true);
  expect(window.localStorage.getItem("ball-game-muted")).toBe("true");
  act(() => first.unmount());
  const second = mount();
  expect(state![0]).toBe(true);
  act(() => second.unmount());
});
