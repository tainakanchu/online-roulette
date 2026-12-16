import { expect, it } from "vitest";
import { assignRaceLooks, gestures, sampleRaceViewer, spaceReaders, type Gesture } from "../spectatorMotion";

const palette = Array.from({ length: 28 }, (_, i) => "#" + (i * 0x090909).toString(16).padStart(6, "0"));

it("同じ列で髪型が似た観客に白とアイボリーの上着が重ならない", () => {
  const people = [0, 0.6, 1.2, 1.8].map(x => ({
    x,
    z: -17,
    gesture: "coat" as const,
    energy: 0.4,
    phase: 0,
    yaw: 0,
    throwAt: 1000,
  }));
  const colours = ["#e1d4bf", "#e1d8d0", "#444446", "#9f4b56", "#224560", "#3d6754"];
  const picks = [...assignRaceLooks(people, colours, () => 0).values()];
  expect(picks[0]).toEqual({ face: 1, coat: 0 });
  expect(picks[3].face).toBe(4); // 1番と同じ髪型
  expect(picks.slice(1).every(v => v.coat > 1)).toBe(true);
});

it("separates matching papers across rows without displacing ticket throwers or duplicating phones", () => {
  const paper = { gesture: "paper" as const, x: 0, z: -17, energy: 0.4, phase: 0.5, yaw: 0, throwAt: 1000 };
  const people = [
    { ...paper, x: 0.6, z: -18.5 },
    paper,
    { ...paper, x: 3.5 },
    { ...paper, x: 1.3, gesture: "cheer" as const, throwAt: 0.9 },
    { ...paper, x: 0.1, z: -19.9, gesture: "coat" as const },
  ];
  const spaced = spaceReaders(people);
  expect(spaced[0]).toEqual({ ...people[0], gesture: "camera" });
  expect(people[0].gesture).toBe("paper");
  expect(spaced.slice(1)).toEqual(people.slice(1));
  expect(spaceReaders(people)).toEqual(spaced);
});

it("separates matching facial expressions even when the faces are from different sheets", () => {
  const cheering = { gesture: "cheer" as const, x: 0, z: -17, energy: 0.8, phase: 0, yaw: 0, throwAt: 1000 };
  const draws = [0, 0, 0.51, 0];
  const people = [cheering, { ...cheering, x: 0.3, z: -18.4 }];
  const picks = [...assignRaceLooks(people, palette, () => draws.shift()!).values()];
  expect(picks[0].face).toBe(7);
  expect([7, 10]).not.toContain(picks[1].face % 16);
});

it("avoids repeating faces and jackets across rows even when the random choices coincide", () => {
  const people = Array.from({ length: 12 }, (_, i) => ({
    x: 0.7 * (i % 4),
    z: Math.floor(i / 4) * 1.4,
    gesture: "camera" as const,
    energy: 0.3,
    phase: 0,
    yaw: 0,
    throwAt: 1000,
  }));
  const looks = [...assignRaceLooks(people, palette, () => 0).values()];
  expect(new Set(looks.map(v => v.face)).size).toBe(12);
  expect(new Set(looks.map(v => v.coat)).size).toBe(12);
});

it("reuses the most distant face after exhausting a limited portrait set", () => {
  const people = Array.from({ length: 13 }, (_, i) => ({
    x: 0.7 * i,
    z: 0,
    gesture: "coat" as const,
    energy: 0.3,
    phase: 0,
    yaw: 0,
    throwAt: 1000,
  }));
  const faces = [...assignRaceLooks(people, palette, () => 0).values()].map(v => v.face);
  expect(new Set(faces.slice(0, 10)).size).toBe(10);
  expect(faces.slice(10)).toEqual(faces.slice(0, 3));
});

it("mixes both portrait sheets across three rows within the same telephoto view", () => {
  const people = Array.from({ length: 24 }, (_, i) => ({
    x: (i % 8) * 0.6,
    z: Math.floor(i / 8) * 1.4,
    gesture: "paper" as const,
    energy: 0.3,
    phase: 0,
    yaw: 0,
    throwAt: 1000,
  }));
  const faces = [...assignRaceLooks(people, palette, () => 0.81).values()].map(v => v.face);
  expect(new Set(faces).size).toBe(24);
  expect(faces.filter(n => n >= 16 && n < 32)).toHaveLength(12);
});

function sample(gesture: Gesture, time: number, x: number, finish = -100, phase = 0, energy = 0.5) {
  const pose = new Float32Array(4),
    expression = new Float32Array(4);
  sampleRaceViewer(
    { gesture, phase, x: 260, z: -17, energy, yaw: 0.13, throwAt: 1.3 },
    time,
    x,
    9,
    1,
    finish,
    pose,
    expression,
    0
  );
  return { pose, expression };
}

it("raises a camera before a phone and pans past the winning line", () => {
  expect(sample("camera", 6, 178).pose[2]).toBeGreaterThan(sample("cap", 6, 178).pose[2]);
  expect(sample("camera", 6, 237).pose[0]).toBeLessThan(-0.5);
  expect(sample("camera", 7, 293).pose[0]).toBeGreaterThan(0.5);
});

it("tracks the home straight from across the infield without turning to the back straight", () => {
  function fromLawn(leadX: number, leadZ: number, yaw = 0) {
    const pose = new Float32Array(4);
    sampleRaceViewer(
      {
        gesture: "camera",
        x: 240,
        z: 120,
        infield: true,
        phase: 0,
        energy: 0.8,
        yaw: Math.PI + yaw,
        throwAt: 1000,
      },
      7,
      leadX,
      leadZ,
      1,
      -100,
      pose,
      new Float32Array(4),
      0
    );
    return pose;
  }
  expect(fromLawn(215, 10)[0]).toBeCloseTo(Math.atan2(25, 110), 2);
  expect(fromLawn(240, 10, 0.3)[0]).toBeCloseTo(-0.3);
  expect(fromLawn(265, 10)[0]).toBeLessThan(-0.2);
  for (const z of [10, 45]) expect(fromLawn(240, z)[2]).toBe(1);
  expect(fromLawn(240, 390)[2]).toBeLessThan(0.2);
});

it("braces for a burst and lets some photographers review it while others keep panning", () => {
  const pose = (x: number, energy: number) => sample("camera", 7, x, -100, 0, energy).pose;
  expect(pose(260, 0.2)[2]).toBe(1);
  expect(pose(260, 0.9)[3]).toBeGreaterThan(pose(80, 0.9)[3] + 0.2);
  expect(pose(270, 0.2)[2]).toBeGreaterThan(0);
  expect(pose(270, 0.2)[2]).toBeLessThan(1);
  expect(pose(288, 0.2)[2]).toBe(0);
  expect(pose(288, 0.2)[1]).toBeGreaterThan(pose(288, 0.9)[1] + 0.3);
  expect(pose(288, 0.9)[2]).toBe(1);
});

it("aims the gaze lower when using the phone at chest height", () => {
  const high = sample("coat", 7, 260, -100, 0.5).pose;
  const low = sample("coat", 7, 260, -100, 1.4).pose;
  expect(high[2] - low[2]).toBeGreaterThan(0.4);
  expect(low[1]).toBeGreaterThan(high[1]);
});

it("lets a reader look up and lower the paper as the field approaches", () => {
  const early = sample("paper", 5, 65).pose,
    close = sample("paper", 16, 260).pose;
  expect(early[1]).toBeGreaterThan(close[1] + 0.3);
  expect(close[2]).toBeGreaterThan(early[2] + 0.8);
  expect(sample("paper", 16, 260, -100, 0.5).pose[2] - sample("paper", 16, 260, -100, 1.4).pose[2]).toBeGreaterThan(
    0.2
  );
});

it("keeps an upset ticket gesture synchronized and alters expressions independently", () => {
  expect(sample("cheer", 6, 425, 1.3).pose[2]).toBe(1);
  expect(sample("cheer", 6, 425, 2.2).pose[2]).toBe(0);
  const still = sample("cheer", 0.094, 260);
  expect(still.expression[0]).toBe(1);
  expect(sample("cheer", 0.094, 260, -100, 2).expression[0]).toBe(0);
  expect(still.expression[1]).toBeGreaterThan(sample("camera", 0.094, 260).expression[1]);
});

it("lets an early supporter fall quiet while a late one cheers the following horse", () => {
  const peak = (phase: number, x: number) => {
    let highest = 0;
    for (let frame = 0; frame < 180; frame++) {
      const { pose, expression } = sample("cheer", frame / 60, x, -100, phase, 0.67);
      highest = Math.max(highest, pose[2], expression[3]);
    }
    return highest;
  };
  expect(peak(3, 232)).toBeGreaterThan(0.6);
  expect(peak(2.4, 232)).toBe(0);
  expect(peak(3, 295)).toBeLessThan(0.1);
  expect(peak(2.4, 295)).toBeGreaterThan(0.6);
  expect(peak(2.4, 320)).toBe(0);
});

it("separates the arm beats of equally excited neighbours without delaying their ticket releases", () => {
  const arms = (x: number, time: number, finish: number) => {
    const pose = new Float32Array(4),
      mood = new Float32Array(4);
    sampleRaceViewer(
      { gesture: "cheer", x, z: -17, phase: 0, energy: 0.67, yaw: 0.14, throwAt: 1.3 },
      time,
      263,
      9,
      1,
      finish,
      pose,
      mood,
      0
    );
    return Math.max(pose[2], mood[3]);
  };
  const first = (x: number) =>
    Array.from({ length: 120 }, (_, i) => arms(x, i / 60, -100)).findIndex(lift => lift > 0.73);
  const a = first(260),
    b = first(260.71);
  expect(Math.min(a, b)).toBeGreaterThanOrEqual(0);
  expect(Math.abs(a - b)).toBeGreaterThan(10);
  for (const x of [260, 260.71]) expect(arms(x, 1.5, 1.3)).toBe(1);
});

it("closes the lid faster than it opens and holds it shut across a frame", () => {
  const lid = (time: number) => sample("clap", time, 260).expression[0];
  expect(lid(0)).toBe(0);
  expect(lid(0.072)).toBe(1);
  expect(lid(0.106)).toBe(1);
  expect(lid(0.14)).toBeGreaterThan(lid(0.04));
  expect(lid(0.27)).toBe(0);
});

it.each(gestures)("keeps %s gestures bounded and repeatable across a replay seek", gesture => {
  const first = sample(gesture, 2, 251);
  let low = 1,
    high = 0;
  for (let i = 0; i <= 180; i++) {
    const { pose, expression } = sample(gesture, i / 60, 234 + i * 0.29);
    low = Math.min(low, pose[2]);
    high = Math.max(high, pose[2]);
    if (![...pose, ...expression].every(Number.isFinite)) throw new Error("Invalid pose");
  }
  expect(low).toBeGreaterThanOrEqual(0);
  expect(high).toBeLessThanOrEqual(1);
  if (gesture === "clap") expect(high - low).toBeGreaterThan(0.95);
  expect(sample(gesture, 2, 251)).toEqual(first);
});
