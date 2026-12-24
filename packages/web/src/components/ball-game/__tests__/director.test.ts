import { describe, expect, it } from "vitest";
import { createEventCursor, createPlayback } from "../director";

describe("createPlayback", () => {
  it("plays in real time without slow zones", () => {
    const playback = createPlayback(3);
    expect(playback.wallDuration).toBeCloseTo(3, 9);
    expect(playback.simTimeAt(1.234)).toBeCloseTo(1.234, 9);
  });

  it("stretches a zone by its scale and leaves the rest alone", () => {
    const playback = createPlayback(10, [{ from: 4, to: 6, scale: 0.25, ramp: 0 }]);
    expect(playback.wallDuration).toBeCloseTo(8 + 2 / 0.25, 1);
    expect(playback.scaleAt(3.99)).toBe(1);
    expect(playback.scaleAt(5)).toBe(0.25);
    expect(playback.simTimeAt(4 + 4)).toBeCloseTo(5, 2);
  });

  it("is continuous, monotonic and invertible, also with overlapping ramps", () => {
    const playback = createPlayback(12, [
      { from: 3, to: 5, scale: 0.3, ramp: 0.8 },
      { from: 4.5, to: 7, scale: 0.1, ramp: 0.5 },
      { from: 11.5, to: 14, scale: 0.2, ramp: 1 },
    ]);
    const frame = 1 / 60;
    let previous = 0;
    for (let wall = frame; wall <= playback.wallDuration; wall += frame) {
      const simTime = playback.simTimeAt(wall);
      expect(simTime).toBeGreaterThan(previous);
      expect(simTime - previous).toBeLessThanOrEqual(frame + 1e-9);
      expect(playback.wallTimeAt(simTime)).toBeCloseTo(wall, 6);
      previous = simTime;
    }
    expect(playback.simTimeAt(playback.wallDuration)).toBe(12);
    let scale = playback.scaleAt(0);
    for (let simTime = 0; simTime <= 12; simTime += 0.001) {
      const next = playback.scaleAt(simTime);
      expect(Math.abs(next - scale)).toBeLessThan(0.01);
      scale = next;
    }
  });

  it("takes the slowest of overlapping zones regardless of order", () => {
    const zones = [
      { from: 1, to: 4, scale: 0.5, ramp: 0 },
      { from: 2, to: 3, scale: 0.1, ramp: 0 },
    ];
    for (const plan of [zones, [...zones].reverse()]) {
      expect(createPlayback(5, plan).scaleAt(2.5)).toBe(0.1);
      expect(createPlayback(5, plan).scaleAt(1.5)).toBe(0.5);
    }
  });

  it("clamps out-of-range input and survives degenerate plans", () => {
    const playback = createPlayback(2, [
      { from: 1, to: 1, scale: 0, ramp: 0.2 },
      { from: 3, to: 1, scale: 0.1, ramp: 0 },
      { from: NaN, to: 1, scale: 0.1, ramp: 0 },
    ]);
    expect(Number.isFinite(playback.wallDuration)).toBe(true);
    expect(playback.simTimeAt(-1)).toBe(0);
    expect(playback.simTimeAt(NaN)).toBe(0);
    expect(playback.simTimeAt(1e9)).toBe(2);
    expect(playback.scaleAt(1.5)).toBe(1);
    const empty = createPlayback(0);
    expect(empty.wallDuration).toBe(0);
    expect(empty.simTimeAt(1)).toBe(0);
  });
});

describe("createEventCursor", () => {
  const events = [{ time: 2 }, { time: 0 }, { time: 1 }, { time: 2 }];

  it("returns each passed event exactly once in time order", () => {
    const cursor = createEventCursor(events);
    expect(cursor.advance(0).map(event => event.time)).toEqual([0]);
    expect(cursor.advance(0.5)).toEqual([]);
    expect(cursor.advance(2).map(event => event.time)).toEqual([1, 2, 2]);
    expect(cursor.advance(99)).toEqual([]);
  });

  it("does not repeat events when time goes back, until reset", () => {
    const cursor = createEventCursor(events);
    cursor.advance(2);
    expect(cursor.advance(1)).toEqual([]);
    cursor.reset(1);
    expect(cursor.advance(2).map(event => event.time)).toEqual([1, 2, 2]);
    cursor.reset();
    expect(cursor.advance(9)).toHaveLength(4);
  });
});
