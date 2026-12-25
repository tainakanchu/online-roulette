// 球の種類 × 重力の組み合わせごとの公平性の検証。長くなるので、球の種類ごと、時間のかかる火星は別のファイルから呼んで並列に動かす。
// 考え方・棄却の基準は fairness.test.ts と同じ。
import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { SAMPLE_STRIDE } from "../../../physics/types";
import type { BallKind, GravityKind } from "../../ball-game/tuning";
import { createWheelGeometry, POCKET_OUTER } from "../geometry";
import { createWheelLayout } from "../layout";
import { drawSpinStart, pocketUnder, runSpin } from "../simulate";
import { chiSquare, criticalValue, optionNames, runSlots } from "./fairnessTools";

const TAU = Math.PI * 2;
/** 軽い重力ほど 1 回が長く、計算に時間がかかる */
const COUNT = { mars: 200, earth: 300, jupiter: 600 } as const;

export const describePhysicsFairness = (ball: BallKind, gravities: readonly GravityKind[], seed: number) =>
  describe.each(gravities)(`${ball} ball, %s gravity`, gravity => {
    const physics = { ball, gravity };

    it("only shifts the pocket numbers when the wheel starts k pockets further round", () => {
      const pockets = 37;
      const geometry = createWheelGeometry(pockets);
      let compared = 0;
      for (let i = 0; i < 8; i++) {
        const start = drawSpinStart({ power: i / 7, quickMode: true, rng: createSeededRng(seed + i) });
        const k = 1 + ((i * 11) % 36);
        const base = runSpin(geometry, start, physics);
        const shifted = runSpin(geometry, { ...start, rotorAngle: start.rotorAngle + k * geometry.pitch }, physics);
        // 台の外へ飛び出した回は、ずらしても飛び出す
        expect(shifted === null).toBe(base === null);
        if (!base || !shifted) continue;
        const a = base.trajectory;
        const b = shifted.trajectory;
        // 重い重力では数字の帯を長く転がってから落ちるので、初めてポケットに入ってから 0.1 秒後まで比べる
        const entered = a.events.find(e => e.type === "enter")?.time ?? 0;
        const end = Math.min(a.sampleCount, b.sampleCount, Math.floor((entered + 0.1) / a.sampleDt));
        for (let sample = 0; sample < end; sample++) {
          const o = sample * SAMPLE_STRIDE;
          const [xa, ya, za] = a.samples.subarray(o, o + 3);
          const [xb, yb, zb] = b.samples.subarray(o, o + 3);
          expect(Math.hypot(xa - xb, ya - yb, za - zb)).toBeLessThan(1e-4);
          // 仕切りの真上では、誤差でどちらのポケットにも見えるので除く
          const turns = ((Math.atan2(za, xa) - a.samples[o + 7]) / TAU) * pockets;
          if (Math.abs(turns - Math.round(turns)) < 0.02) continue;
          const slot = pocketUnder(xb, zb, b.samples[o + 7], pockets);
          expect((slot + k) % pockets).toBe(pocketUnder(xa, za, a.samples[o + 7], pockets));
          if (Math.hypot(xa, za) < POCKET_OUTER) compared += 1;
        }
      }
      expect(compared).toBeGreaterThan(50);
    });

    it("wins are uniform, and few runs are discarded", () => {
      const count = COUNT[gravity];
      const { slots, discarded } = runSlots(36, count, true, "mixed", seed, physics);
      const winners = (owners: readonly number[]) => slots.map(slot => owners[slot]);
      for (const n of [2, 3, 6, 12, 36]) {
        const { pocketOptions } = createWheelLayout(optionNames(n));
        expect(chiSquare(winners(pocketOptions), n)).toBeLessThan(criticalValue(n - 1));
      }
      expect(discarded).toBeLessThanOrEqual(count * 0.01);

      // 同じ結果でも、2 択の片方が 36 個中 27 個のポケットを持つ盤なら偏りを検出できる
      const { pocketOptions } = createWheelLayout(optionNames(4));
      const unfair = pocketOptions.map(option => Math.min(option, 1));
      expect(chiSquare(winners(unfair), 2)).toBeGreaterThan(criticalValue(1));
    });
  });
