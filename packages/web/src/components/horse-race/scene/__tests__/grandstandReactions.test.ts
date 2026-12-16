import { expect, it } from "vitest";
import { apronSpot, sampleRaceViewer, type RaceViewer } from "../spectatorMotion";

it("柵際の3列に人だまりを作りながら、両隣の肩や前列の足元と重ならない", () => {
  let nearest = Infinity,
    widest = 0,
    previousRow = 1.25;
  for (const line of [0, 1, 2]) {
    let back = Infinity,
      front = -Infinity;
    for (let x = 63; x < 308; x += 0.71) {
      const a = apronSpot(x, line, 1, 0);
      const b = apronSpot(x + 0.71, line, 0, 1);
      nearest = Math.min(nearest, b.x - a.x);
      widest = Math.max(widest, b.x - a.x);
      back = Math.min(back, a.z);
      front = Math.max(front, b.z);
    }
    expect(back - previousRow).toBeGreaterThan(0.58);
    previousRow = front;
  }
  expect(6.35 - previousRow).toBeGreaterThan(0.44);
  expect(nearest).toBeGreaterThan(0.48);
  expect(widest - nearest).toBeGreaterThan(0.23);
});

function reaction(overrides: Partial<RaceViewer>, leadX: number, upsetTime = -100) {
  const viewer: RaceViewer = {
    gesture: "clap",
    x: 260,
    z: -17,
    phase: 1.9,
    energy: 0.45,
    yaw: 0.32,
    throwAt: 1.3,
    ...overrides,
  };
  const pose = new Float32Array(4),
    mood = new Float32Array(4);
  sampleRaceViewer(viewer, 74.2, leadX, 9, 1, upsetTime, pose, mood, 0);
  return { pose, mood };
}

it("同じ高さにレンズを構えても、膝を曲げて構える人と立ったまま撮る人がいる", () => {
  const camera = { gesture: "camera", phase: 0.5, energy: 0.1 } as const;
  const low = reaction(camera, 252),
    tall = reaction({ ...camera, phase: 1.4 }, 252);
  expect(low.pose[2]).toBe(1);
  expect(tall.pose[2]).toBe(1);
  expect(low.mood[3]).toBeGreaterThan(0.7);
  expect(tall.mood[3]).toBe(0);
  expect(reaction(camera, 60).mood[3]).toBe(0);
  expect(reaction(camera, 302).mood[3]).toBe(0);
});

it("opens the clapping hands for a ticket throw only at that bettor's release", () => {
  const resting = reaction({}, 260);
  const release = reaction({}, 260, 1.3);
  expect(resting.mood[3]).toBe(0);
  expect(release.pose[2]).toBe(0);
  expect(release.mood[3]).toBe(1);
  expect(reaction({ throwAt: 2 }, 260, 1.3).mood[3]).toBe(0);
  expect(reaction({}, 260, 2.2)).toEqual(resting);
});

it("keeps an idle pair of hands close and parts the palms before the next clap", () => {
  const waiting = reaction({}, 60).pose[2];
  expect(waiting).toBeGreaterThan(0.6);
  expect(waiting).toBeLessThan(1);
  const clap = (phase: number) => reaction({ phase, energy: 0.75 }, 260).pose[2];
  const samples = Array.from({ length: 80 }, (_, i) => clap(i * 0.075));
  expect(Math.min(...samples)).toBeLessThan(0.06);
  expect(Math.max(...samples)).toBe(1);
});

it("lets either arm lead the cheer without moving a ticket release to the other hand", () => {
  for (const phase of [0, 0.82]) {
    const viewer: RaceViewer = {
      x: 260,
      z: -17,
      phase,
      energy: 0.67,
      yaw: 0.14,
      throwAt: 1.3,
      gesture: "cheer",
    };
    const pose = new Float32Array(4),
      mood = new Float32Array(4);
    const right: number[] = [],
      left: number[] = [];
    for (let frame = 0; frame < 180; frame++) {
      sampleRaceViewer(viewer, frame / 60, 263, 9, 1, -100, pose, mood, 0);
      right.push(pose[2]);
      left.push(mood[3]);
    }
    expect(Math.max(...right) > Math.max(...left)).toBe(phase === 0);
    for (const arm of [left, right]) {
      expect(Math.max(...arm)).toBeGreaterThan(0.22);
      expect(Math.min(...arm)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...arm)).toBeLessThanOrEqual(1);
    }
    expect(right.indexOf(Math.max(...right))).not.toBe(left.indexOf(Math.max(...left)));
    expect(reaction(viewer, 263, 1.3).pose[2]).toBe(1);
  }
});

it("lets some phone users look down after the field passes while others keep recording", () => {
  const phone = { gesture: "cap", energy: 0.12 } as const;
  const approaching = reaction(phone, 255).pose;
  const passed = reaction(phone, 300).pose;
  const recorder = { ...phone, energy: 0.95 };
  const filming = reaction(recorder, 300).pose;
  // Phone height varies with the viewer's framing. Following the field
  // should preserve that height, even for someone filming below eye level.
  expect(approaching[2]).toBeGreaterThan(0.4);
  expect(approaching[2]).toBeLessThan(1);
  expect(passed[2]).toBe(0);
  expect(passed[1]).toBeGreaterThan(filming[1] + 0.3);
  expect(filming[2]).toBeGreaterThan(0.4);
  expect(filming[2]).toBe(reaction(recorder, 255).pose[2]);
});
