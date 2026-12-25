// ガチルーレットの公平性の検証。本番と同じ layout.ts / geometry.ts / simulate.ts をそのまま動かす。
//
// 公平さの根拠は対称性にある。盤はポケット 1 つ分の回転で自分自身に重なり、初期位相は他と独立な
// [0, 2π) の一様乱数なので、投げ方やディフレクターがどう偏っていても、どのポケットも同じ確率になる。
// ここではその前提（構造・対称性）と、結果の統計の両方を確かめる。
import { describe, expect, it } from "vitest";
import { type ContactSink, RotorFrame } from "../../../physics/ball";
import { createSeededRng } from "../../../physics/rng";
import { SAMPLE_STRIDE } from "../../../physics/types";
import { createWheelColliders, createWheelGeometry, POCKET_INNER, POCKET_OUTER, RING_OUTER } from "../geometry";
import { createWheelLayout, MAX_REAL_OPTIONS } from "../layout";
import { BALL_KINDS } from "../../ball-game/tuning";
import { drawSpinStart, pocketUnder, runSpin } from "../simulate";
import { chiSquare, criticalValue, optionNames, runSlots, STANDARD } from "./fairnessTools";

const TAU = Math.PI * 2;

describe("structure", () => {
  it("gives every option exactly the same number of pockets for every supported count", () => {
    for (let n = 1; n <= MAX_REAL_OPTIONS; n++) {
      const { pocketOptions, pockets } = createWheelLayout(optionNames(n));
      const owned = Array.from({ length: n }, (_, option) => pocketOptions.filter(o => o === option).length);
      expect(new Set(owned)).toEqual(new Set([pockets / n]));
    }
  });

  it.each([25, 36, 37, 60])(
    "presents the same shape and material to the ball in every pocket (%i pockets)",
    pockets => {
      const geometry = createWheelGeometry(pockets);
      const frame = new RotorFrame({ angle: 0.3, omega: -3 });
      const rotating = createWheelColliders(geometry, frame, "steel").colliders.filter(c => c.mover === frame);
      expect(rotating).toHaveLength(2);
      const reach = geometry.ballRadius + 1e-5;
      // 1 つのポケットの上に格子状に置いた球の、接触の距離と法線（盤と一緒に回した座標で）
      const contacts = (pocket: number) => {
        const found: number[] = [];
        const angle0 = frame.angle + pocket * geometry.pitch;
        for (let a = 0; a < 5; a++) {
          for (let b = 0; b <= 6; b++) {
            for (let c = 0; c < 3; c++) {
              const angle = angle0 + ((a + 0.5) / 5) * geometry.pitch;
              const r = POCKET_INNER + ((b + 0.25) / 7) * (RING_OUTER - POCKET_INNER);
              const y = geometry.ballRadius - geometry.pocketDepth * 0.9 + c * 0.004;
              const sink: ContactSink = {
                add: (dist, nx, ny, nz) =>
                  found.push(
                    dist,
                    nx * Math.cos(angle) + nz * Math.sin(angle),
                    ny,
                    nz * Math.cos(angle) - nx * Math.sin(angle)
                  ),
                attach: () => {},
                label: () => {},
              };
              for (const collider of rotating) {
                collider.query(r * Math.cos(angle), y, r * Math.sin(angle), reach, sink);
              }
            }
          }
        }
        return found;
      };
      const first = contacts(0);
      expect(first.length).toBeGreaterThan(40);
      for (let pocket = 1; pocket < pockets; pocket++) {
        const other = contacts(pocket);
        expect(other).toHaveLength(first.length);
        other.forEach((value, i) => expect(Math.abs(value - first[i])).toBeLessThan(1e-9));
      }
    }
  );
});

describe("materials", () => {
  // 当たり判定は回転盤全体で 1 つ、仕切り全体で 1 つ。素材もそれぞれ 1 つだけなので、ポケットごとの差は作れない
  it.each(BALL_KINDS)("gives every pocket and every fret one shared material that never adds energy (%s)", ball => {
    const geometry = createWheelGeometry(36);
    const frame = new RotorFrame({ angle: 0, omega: -3 });
    const { colliders } = createWheelColliders(geometry, frame, ball);
    expect(colliders.filter(c => c.mover === frame).map(c => c.surface)).toEqual(["rotor", "fret"]);
    for (const { material } of colliders) {
      expect(material.restitution).toBeGreaterThan(0);
      expect(material.restitution).toBeLessThanOrEqual(0.95);
      expect(Math.min(material.friction, material.rolling, material.spin)).toBeGreaterThan(0);
    }
  });
});

describe("symmetry", () => {
  // 盤をポケット k 個分ずらすと、球はまったく同じ動きをして、当たるポケットの番号だけが k ずれる。
  // 跳ねるたびに丸め誤差が何倍にもなるので、最後の番号ではなく、回転盤に触れてから 0.35 秒間の動きで比べる。
  it("only shifts the pocket numbers when the wheel starts k pockets further round", () => {
    const pockets = 37;
    const geometry = createWheelGeometry(pockets);
    let compared = 0;
    for (let seed = 0; seed < 25; seed++) {
      const start = drawSpinStart({ power: 0.5, quickMode: true, rng: createSeededRng(seed) });
      const k = 1 + (seed % 36);
      const base = runSpin(geometry, start, STANDARD);
      const shifted = runSpin(geometry, { ...start, rotorAngle: start.rotorAngle + k * geometry.pitch }, STANDARD);
      expect(base && shifted).toBeTruthy();
      if (!base || !shifted) continue;
      const a = base.trajectory;
      const b = shifted.trajectory;
      const end = Math.min(a.sampleCount, b.sampleCount, Math.floor((base.rotorTime + 0.35) / a.sampleDt));
      for (let i = 0; i < end; i++) {
        const o = i * SAMPLE_STRIDE;
        const [xa, ya, za] = a.samples.subarray(o, o + 3);
        const [xb, yb, zb] = b.samples.subarray(o, o + 3);
        expect(Math.hypot(xa - xb, ya - yb, za - zb)).toBeLessThan(1e-4);
        // 仕切りの真上では、誤差でどちらのポケットにも見えるので除く
        const turns = ((Math.atan2(za, xa) - a.samples[o + 7]) / TAU) * pockets;
        if (Math.abs(turns - Math.round(turns)) < 0.02) continue;
        const slotA = pocketUnder(xa, za, a.samples[o + 7], pockets);
        const slotB = pocketUnder(xb, zb, b.samples[o + 7], pockets);
        expect((slotB + k) % pockets).toBe(slotA);
        if (Math.hypot(xa, za) < POCKET_OUTER) compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(300);
  });

  it("draws the starting phase uniformly, before and apart from everything else", () => {
    const rng = createSeededRng(77);
    const phases = Array.from(
      { length: 3600 },
      () => drawSpinStart({ power: rng(), quickMode: false, rng }).rotorAngle
    );
    const bins = phases.map(phase => Math.floor((phase / TAU) * 36));
    expect(chiSquare(bins, 36)).toBeLessThan(criticalValue(35));
    // 位相は 1 つ目の乱数だけで決まり、残りの初期条件は 1 つ目に左右されない
    const from = (first: number) => {
      const values = [first, 0.3, 0.6, 0.9];
      return drawSpinStart({ power: 0.4, quickMode: false, rng: () => values.shift() ?? 0 });
    };
    const { rotorAngle: low, ...lowRest } = from(0);
    const { rotorAngle: high, ...highRest } = from(0.75);
    expect([low, high]).toEqual([0, 0.75 * TAU]);
    expect(lowRest).toEqual(highRest);
  });
});

// 乱数の種を固定しているので、結果は毎回同じになる（たまたま失敗することはない）。
// 棄却の基準は上側 0.1%。検出できる偏りの目安（検出力 80%）は、必要な非心度をおよそ 20（自由度 1）〜45（自由度 35）と
// して n Σ(p-p0)²/p0 から求めた値で、1 つの選択肢の当選確率のずれに直すと次のようになる。
//   クイック 1000 回: 2 択で 50% ± 6.5 ポイント、12 択で 8.3% ± 4.7 ポイント
//   通常 240 回:      2 択で 50% ± 13 ポイント
// これより小さい偏りは統計では見えないので、上の構造と対称性のテストで否定する。
describe("statistics", { timeout: 60_000 }, () => {
  const quick = runSlots(36, 1000, true, "mixed", 20240);

  it.each([2, 3, 4, 6, 9, 12, 18, 36])("wins are uniform over %i options (quick, mixed power, n = 1000)", n => {
    const { pocketOptions, pockets } = createWheelLayout(optionNames(n));
    expect(pockets).toBe(36);
    expect(
      chiSquare(
        quick.slots.map(slot => pocketOptions[slot]),
        n
      )
    ).toBeLessThan(criticalValue(n - 1));
  });

  it.each(["min", "max"] as const)("wins are uniform at %s power (n = 240)", launch => {
    const { slots } = runSlots(36, 240, true, launch, launch === "min" ? 31 : 32);
    for (const n of [2, 6, 12]) {
      const { pocketOptions } = createWheelLayout(optionNames(n));
      expect(
        chiSquare(
          slots.map(slot => pocketOptions[slot]),
          n
        )
      ).toBeLessThan(criticalValue(n - 1));
    }
  });

  it("discards at most 1% of the runs", () => {
    // 捨てた回は、球の位置を見ずに乱数から引き直している（simulate.test.ts で確認）
    expect(quick.discarded).toBeLessThanOrEqual(10);
  });

  it("would catch one option owning extra pockets", () => {
    // 12 択（各 3 個）で、1 番が 2 番のポケットを 1 つ奪った盤: 8.3% → 11.1% / 5.6%
    const unfair = [...createWheelLayout(optionNames(12)).pocketOptions];
    unfair[unfair.indexOf(1)] = 0;
    expect(
      chiSquare(
        quick.slots.map(slot => unfair[slot]),
        12
      )
    ).toBeGreaterThan(criticalValue(11));
  });

  it("would catch a wheel that always starts in the same place", () => {
    // 位相を固定し、投げ方のばらつきも小さくした盤。どちらも本番と同じ runSpin で計算する
    const geometry = createWheelGeometry(36);
    const rng = createSeededRng(61);
    const slots = Array.from({ length: 200 }, () => {
      const start = drawSpinStart({ power: 0, quickMode: true, rng });
      const fixed = { rotorAngle: 1, rotorOmega: -3.9, ballAngle: 0, ballSpeed: 1.5 + start.ballAngle * 0.01 };
      return runSpin(geometry, fixed, STANDARD)?.slot ?? 0;
    });
    expect(chiSquare(slots, 36)).toBeGreaterThan(criticalValue(35));
    // 同じ狭い投げ方でも、位相さえ一様に引けば公平になる
    const fair = Array.from({ length: 200 }, () => {
      const start = drawSpinStart({ power: 0, quickMode: true, rng });
      return (
        runSpin(
          geometry,
          { ...start, rotorOmega: -3.9, ballAngle: 0, ballSpeed: 1.5 + start.ballAngle * 0.01 },
          STANDARD
        )?.slot ?? 0
      );
    });
    expect(chiSquare(fair, 36)).toBeLessThan(criticalValue(35));
  });
});
