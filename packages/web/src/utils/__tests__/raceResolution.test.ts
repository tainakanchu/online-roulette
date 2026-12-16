import { describe, expect, it } from "vitest";
import { liveResolution } from "../raceResolution";

describe("race camera output", () => {
  it("keeps a dense desktop image and does not multiply the MSAA footprint at 4K", () => {
    const embedded = liveResolution(606, 379, 1, false, 8192);
    expect(embedded).toEqual({ pixelRatio: 1.5, samples: 4 });
    expect(liveResolution(606, 379, 2, false, 8192).pixelRatio).toBe(2);
    expect(liveResolution(606, 379, 3, false, 8192).pixelRatio).toBe(2);
    expect(liveResolution(1920, 1080, 1, false, 8192)).toEqual({ pixelRatio: 1.2, samples: 4 });
    expect(liveResolution(1920, 1080, 2, false, 8192)).toEqual({ pixelRatio: 2, samples: 0 });
    expect(liveResolution(380, 240, 3, true, 4096).pixelRatio).toBe(1.5);
    expect(liveResolution(9000, 256, 1, false, 8192).pixelRatio * 9000).toBeLessThanOrEqual(8192);
  });
});
