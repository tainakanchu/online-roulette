// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { readInitialWheelStyle, WHEEL_STYLE_STORAGE_KEY, wheelStyleQuery } from "../wheelStyle";

const open = (search: string) => window.history.replaceState(null, "", `/${search}`);

describe("wheelStyle", () => {
  beforeEach(() => {
    window.localStorage.clear();
    open("");
  });

  it("defaults to simple, then uses the stored style", () => {
    expect(readInitialWheelStyle()).toBe("simple");
    window.localStorage.setItem(WHEEL_STYLE_STORAGE_KEY, "real");
    expect(readInitialWheelStyle()).toBe("real");
  });

  it("prefers the URL and ignores unknown values", () => {
    window.localStorage.setItem(WHEEL_STYLE_STORAGE_KEY, "real");
    open("?wheel=simple");
    expect(readInitialWheelStyle()).toBe("simple");
    open("?wheel=unknown");
    expect(readInitialWheelStyle()).toBe("real");
  });

  it("opens a shared roulette URL without a wheel as simple, whatever was used last", () => {
    window.localStorage.setItem(WHEEL_STYLE_STORAGE_KEY, "real");
    open("?mode=roulette&options=a,b");
    expect(readInitialWheelStyle()).toBe("simple");
    open("?mode=roulette&wheel=real");
    expect(readInitialWheelStyle()).toBe("real");
    open("?mode=pachinko");
    expect(readInitialWheelStyle()).toBe("real");
  });

  it("only puts the real wheel of the roulette mode in the URL", () => {
    expect(wheelStyleQuery(true, "real")).toBe("real");
    expect(wheelStyleQuery(true, "simple")).toBeNull();
    expect(wheelStyleQuery(false, "real")).toBeNull();
  });
});
