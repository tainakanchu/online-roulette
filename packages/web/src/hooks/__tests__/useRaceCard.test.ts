// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useRaceCard } from "../useRaceCard";
import { prepareOdds } from "../raceOddsWorker";
import { raceTarget } from "@tainakanchu/roulette-core";
import { getOwnValue, loadActivityCache, loadGitHubLogins, saveActivityCache } from "../../utils/horseRaceStorage";
import { fetchGitHubActivity } from "../../utils/githubActivity";

vi.mock("../raceOddsWorker", () => ({ prepareOdds: vi.fn() }));
vi.mock("../../utils/githubActivity", async importOriginal => ({
  ...(await importOriginal<typeof import("../../utils/githubActivity")>()),
  fetchGitHubActivity: vi.fn(),
}));

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const names = ["constructor", "toString", "__proto__", "hasOwnProperty"];

it.each(["ready", "outdated", "pending"] as const)("uses only matching predictions at confirmation (%s)", state => {
  window.localStorage.clear();
  const root = createRoot(document.createElement("div"));
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(names);
    return null;
  }
  const stop = vi.fn();
  const worker = vi.mocked(prepareOdds).mockReset().mockReturnValue(stop);
  const values = [0.123, 0.234, 0.321, 0.322];
  try {
    act(() => root.render(createElement(Harness)));
    const original = card!.entries;
    const record = { timestamp: 123, order: names, distance: card!.distance };
    act(() => card!.prepareNextRace(record.order));
    const [[strengths, styles, target, trials], resolve] = worker.mock.calls[0];
    expect(target).toBe(raceTarget(record.distance));
    expect(trials).toBe(900);
    if (state !== "pending") act(() => resolve(values));
    expect(card!.entries).toBe(original);
    expect(card!.history).toEqual([]);
    if (state === "outdated") act(() => card!.setDistance(record.distance === 1200 ? 2400 : 1200));
    act(() => card!.recordRace(record));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(card!.history).toEqual([record]);
    expect(card!.entries.map(e => e.strength)).toEqual(strengths);
    expect(card!.entries.map(e => e.style)).toEqual(styles);
    const actual = card!.entries.map(e => e.probability);
    if (state === "ready") expect(actual).toEqual(values);
    else expect(actual).not.toEqual(values);
    if (state === "pending") {
      act(() => resolve(values));
      expect(card!.entries.map(e => e.probability)).toEqual(actual);
    }
  } finally {
    act(() => root.unmount());
    window.localStorage.clear();
  }
});

it("handles prototype key horse names through rendering, fetching and login storage", async () => {
  window.localStorage.clear();
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(names);
    return createElement("div", null, card.entries.map(entry => entry.login).join(","));
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!.entries.map(entry => entry.login)).toEqual(names.map(() => ""));
    await act(async () => card!.fetchActivities());
    expect(fetchGitHubActivity).not.toHaveBeenCalled();
    for (const name of names) {
      act(() => card!.setLogin(name, "octocat"));
    }
    expect(card!.entries.map(entry => entry.login)).toEqual(names.map(() => "octocat"));
    expect(Object.entries(loadGitHubLogins())).toEqual(names.map(name => [name, "octocat"]));
    expect(JSON.parse(window.localStorage.getItem("roulette-horse-race-github-logins")!)).toEqual(
      Object.fromEntries(names.map(name => [name, "octocat"]))
    );
    const activity = { commits: 1, pullRequests: 2, reviews: 3, issues: 4 };
    vi.mocked(fetchGitHubActivity).mockResolvedValue(activity);
    act(() => card!.setLogin("constructor", "constructor"));
    await act(async () => card!.fetchActivities());
    expect(fetchGitHubActivity).toHaveBeenCalledTimes(2);
    expect(card!.entries.map(entry => entry.activity)).toEqual(names.map(() => activity));
    await act(async () => card!.fetchActivities());
    expect(fetchGitHubActivity).toHaveBeenCalledTimes(2);
    act(() => card!.setLogin("__proto__", ""));
    expect(card!.entries[2].login).toBe("");
    expect(Object.prototype.hasOwnProperty.call(loadGitHubLogins(), "__proto__")).toBe(false);
  } finally {
    act(() => root.unmount());
    window.localStorage.clear();
  }
});

it.each(names)("reads only own activity cache entries for %s", login => {
  window.localStorage.clear();
  expect(getOwnValue(loadActivityCache(), login)).toBeUndefined();
  const cached = {
    activity: { commits: 1, pullRequests: 2, reviews: 3, issues: 4 },
    fetchedAt: Date.now(),
  };
  saveActivityCache({ [login]: cached });
  expect(getOwnValue(loadActivityCache(), login)).toEqual(cached);
  window.localStorage.clear();
});

it("prefers URL query for distance and course, and syncs changes back to the URL", () => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/?mode=horseRace&distance=2400&surface=dirt&going=soft&wind=outward");
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(["A", "B"]);
    return null;
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!.distance).toBe(2400);
    expect(card!.surface).toBe("dirt");
    expect(card!.going).toBe("soft");
    expect(card!.wind).toEqual({ directionDeg: 270, speedMps: 6 });
    act(() => card!.setWindPreset("calm"));
    act(() => card!.setGoing("firm"));
    expect(card!.wind.speedMps).toBe(0);

    act(() => card!.setDistance(1200));
    act(() => card!.setSurface("turf"));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("distance")).toBe("1200");
    expect(params.get("surface")).toBe("turf");
    expect(params.get("going")).toBe("firm");
    expect(params.get("wind")).toBe("calm");
    act(() => card!.setWindPreset("auto"));
    expect(card!.wind.speedMps).toBeGreaterThan(0);
    expect(new URLSearchParams(window.location.search).has("wind")).toBe(false);
    act(() => card!.setWindPreset("head"));
  } finally {
    act(() => root.unmount());
  }
  // 競馬モードを離れたらコース系のクエリは消え、モードは残る
  const params = new URLSearchParams(window.location.search);
  expect(params.get("distance")).toBeNull();
  expect(params.get("wind")).toBeNull();
  expect(params.get("mode")).toBe("horseRace");
});

it("falls back to stored values when the URL query is invalid", () => {
  window.localStorage.clear();
  window.localStorage.setItem("roulette-horse-race-surface", "dirt");
  window.history.replaceState(null, "", "/?distance=abc&surface=sand");
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(["A"]);
    return null;
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!.distance).toBe(1600);
    expect(card!.surface).toBe("dirt");
  } finally {
    act(() => root.unmount());
  }
});

it("restores race name and grade from the URL query and syncs changes back", () => {
  window.localStorage.clear();
  window.localStorage.setItem("roulette-horse-race-name", "保存済みの名前");
  window.localStorage.setItem("roulette-horse-race-grade", "G1");
  window.history.replaceState(null, "", `/?raceName=${encodeURIComponent("有馬記念")}&grade=G2`);
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(["A"]);
    return null;
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!.raceName).toBe("有馬記念");
    expect(card!.raceGrade).toBe("G2");

    act(() => card!.setRaceName(""));
    act(() => card!.setRaceGrade(""));
    const params = new URLSearchParams(window.location.search);
    // 空のレース名も明示的に書き、格付けなしは none で表す
    expect(params.get("raceName")).toBe("");
    expect(params.get("grade")).toBe("none");
  } finally {
    act(() => root.unmount());
  }
  const params = new URLSearchParams(window.location.search);
  expect(params.get("raceName")).toBeNull();
  expect(params.get("grade")).toBeNull();
});

it("treats an empty race name and grade=none in the URL as explicit values", () => {
  window.localStorage.clear();
  window.localStorage.setItem("roulette-horse-race-name", "保存済みの名前");
  window.history.replaceState(null, "", "/?raceName=&grade=none");
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(["A"]);
    return null;
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!.raceName).toBe("");
    expect(card!.raceGrade).toBe("");
  } finally {
    act(() => root.unmount());
  }
});

it("falls back to the stored grade when the URL grade is invalid", () => {
  window.localStorage.clear();
  window.localStorage.setItem("roulette-horse-race-grade", "G3");
  window.history.replaceState(null, "", "/?grade=G9");
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(["A"]);
    return null;
  }
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!.raceGrade).toBe("G3");
  } finally {
    act(() => root.unmount());
  }
});

it.each([
  { raceName: "Shared", grade: "G2", raceGrade: "G2" },
  { raceName: "", grade: "none", raceGrade: "" },
])("retains URL settings after leaving and returning to horse mode: %j", settings => {
  window.localStorage.clear();
  for (const [key, value] of Object.entries({
    distance: "1600",
    surface: "turf",
    going: "firm",
    name: "Old",
    grade: "G1",
  })) {
    window.localStorage.setItem(`roulette-horse-race-${key}`, value);
  }
  window.history.replaceState(
    null,
    "",
    `/?mode=horseRace&distance=2400&surface=dirt&going=soft&raceName=${settings.raceName}&grade=${settings.grade}`
  );
  const container = document.createElement("div");
  const root = createRoot(container);
  let card: ReturnType<typeof useRaceCard>;
  function Harness() {
    card = useRaceCard(["A"]);
    return null;
  }
  const expected = {
    distance: 2400,
    surface: "dirt",
    going: "soft",
    raceName: settings.raceName,
    raceGrade: settings.raceGrade,
  };
  try {
    act(() => root.render(createElement(Harness)));
    expect(card!).toMatchObject(expected);
    act(() => root.render(null));
    expect(window.location.search).toBe("?mode=horseRace");
    act(() => root.render(createElement(Harness)));
    expect(card!).toMatchObject(expected);
  } finally {
    act(() => root.unmount());
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  }
});
