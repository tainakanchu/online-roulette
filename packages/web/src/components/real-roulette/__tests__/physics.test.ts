// 球の種類と重力で、動きが見て分かるほど変わり、どの組み合わせでも最後まで決着することを確かめる
import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { SAMPLE_STRIDE } from "../../../physics/types";
import { BALL_KINDS, GRAVITY_KINDS } from "../../ball-game/tuning";
import { createWheelGeometry } from "../geometry";
import { pocketUnder, simulateSpin, type SpinPhysics, type SpinResult } from "../simulate";

const geometry = createWheelGeometry(36);
const spins = (count: number, physics: SpinPhysics) =>
  Array.from({ length: count }, (_, i) =>
    simulateSpin({ geometry, power: i / (count - 1), quickMode: true, rng: createSeededRng(i), ...physics })
  );
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const hops = ({ trajectory }: SpinResult) => trajectory.events.filter(e => e.type === "leave").length;

describe("ball and gravity", () => {
  it("makes the super ball hop much more than steel, and the heavy one much less", () => {
    const [steel, rubber, heavy] = BALL_KINDS.map(ball => mean(spins(100, { ball, gravity: "earth" }).map(hops)));
    expect(rubber).toBeGreaterThan(steel * 1.5);
    expect(heavy).toBeLessThan(steel * 0.65);
  });

  it("takes longer to settle the weaker the gravity is", () => {
    const [mars, earth, jupiter] = GRAVITY_KINDS.map(gravity =>
      mean(spins(15, { ball: "steel", gravity }).map(r => r.captureTime))
    );
    expect(mars).toBeGreaterThan(earth * 1.5);
    expect(jupiter).toBeLessThan(earth * 0.7);
  });

  it.each(BALL_KINDS.flatMap(ball => GRAVITY_KINDS.map(gravity => ({ ball, gravity }))))(
    "ends at rest in the reported pocket ($ball, $gravity)",
    physics => {
      for (const spin of spins(12, physics)) {
        expect(spin).toMatchObject(physics);
        const { trajectory, slot, captureTime, dropTime, rotorTime } = spin;
        const { samples: s, sampleCount, sampleDt } = trajectory;
        expect(dropTime).toBeGreaterThan(0);
        expect(rotorTime).toBeGreaterThan(dropTime);
        expect(captureTime).toBeGreaterThanOrEqual(rotorTime);
        for (let i = Math.ceil(captureTime / sampleDt); i < sampleCount; i++) {
          const o = i * SAMPLE_STRIDE;
          expect(pocketUnder(s[o], s[o + 2], s[o + 7], geometry.pockets)).toBe(slot);
        }
        const end = s[(sampleCount - 1) * SAMPLE_STRIDE + 1];
        expect(end).toBeLessThan(geometry.ballRadius - geometry.pocketDepth + 0.0025);
      }
    }
  );
});
