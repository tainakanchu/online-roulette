import { afterEach, beforeEach, expect, it, vi } from "vitest";

const reload = vi.fn();
let stored: Map<string, string>;

/** 読み直すとモジュールの状態は消え、タブの記録だけが残る */
const openPage = () => {
  vi.resetModules();
  return import("../preloadHorseRace");
};

beforeEach(() => {
  stored = new Map();
  reload.mockClear();
  vi.stubGlobal("window", { location: { reload } });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => vi.unstubAllGlobals());

it("reloads once, however many chunks are missing, and gives up if the next page misses them too", async () => {
  const page = await openPage();
  expect(page.reloadForStaleChunk()).toBe(true);
  expect(page.reloadForStaleChunk()).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);

  expect((await openPage()).reloadForStaleChunk()).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("reloads again for a later deploy once the chunks have arrived", async () => {
  (await openPage()).reloadForStaleChunk();
  (await openPage()).allowAnotherReload();
  expect((await openPage()).reloadForStaleChunk()).toBe(true);
  expect(reload).toHaveBeenCalledTimes(2);
});

it("does not reload offline or without a place to record the attempt", async () => {
  const { allowAnotherReload, reloadForStaleChunk } = await openPage();
  vi.stubGlobal("navigator", { onLine: false });
  expect(reloadForStaleChunk()).toBe(false);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("sessionStorage", undefined);
  expect(reloadForStaleChunk()).toBe(false);
  expect(allowAnotherReload).not.toThrow();
  expect(reload).not.toHaveBeenCalled();
});

it("leaves the network alone on intent when data saving is on", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("navigator", { connection: { saveData: true } });
  (await openPage()).preloadHorseRaceOnIntent();
  expect(fetch).not.toHaveBeenCalled();
});
