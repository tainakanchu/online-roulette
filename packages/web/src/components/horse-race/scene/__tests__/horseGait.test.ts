import { expect, it } from "vitest";
import { Object3D, Vector3 } from "three";
import { gallopEarTurn, HorseWalk, poseEar } from "../horseGait";
import { SOLE_CENTER, SOLE_DEPTH, supportHoof } from "../hoofSupport";

const TAU = Math.PI * 2;
const hipX = [-0.64, -0.64, 0.62, 0.62];
const hipZ = [-0.23, 0.23, -0.225, 0.225];

it("swivels each ear out from the poll without folding it across the forelock", () => {
  const ear = new Object3D(),
    tip = new Vector3();
  for (const seed of [0, 0xffffffff, 2475652791, 3303216448, 2799717662]) {
    for (const side of [-1, 1]) {
      for (const gallop of [0, 0.5, 1]) {
        for (let i = 0; i <= 10; i++) {
          poseEar(ear, seed, side, i / 10, gallop);
          tip.set(-0.017, 0.17, 0.008).applyMatrix4(ear.matrix);
          expect(tip.z * side).toBeGreaterThan(0.086);
          expect(tip.z * side).toBeLessThan(0.19);
        }
      }
    }
  }
});

it("turns each ear independently before the drive and releases it on run-out", () => {
  const turn = (side: number, effort: number, runOut: number) =>
    Array.from({ length: 240 }, (_, i) => gallopEarTurn((i * TAU) / 16, 213, side, effort, runOut));
  const left = turn(-1, 0.2, 0),
    right = turn(1, 0.2, 0);
  const drive = turn(-1, 1, 0),
    rest = turn(-1, 0, 1);
  expect(left.some((x, i) => Math.abs(x - right[i]) > 0.1)).toBe(true);
  expect(drive.every((x, i) => x > left[i] && x > rest[i])).toBe(true);
  expect(turn(-1, 0.2, 0)).toEqual(left);
});

it("walks in four beats with two or three supports and clears the same-side hind foot", () => {
  const contacts: number[] = [];
  let minDown = 4,
    maxDown = 0,
    minGap = Infinity,
    minHeight = Infinity;
  // The longest stride with a late forefoot lift is the tightest pass.
  for (const seed of [0, 47, 152]) {
    const walk = new HorseWalk(seed);
    const centers = hipX.map(() => ({ x: 0, y: 0 }));
    for (let step = 0; step < 400; step++) {
      let down = 0;
      for (let i = 0; i < 4; i++) {
        const foot = walk.foot(i, (TAU * step) / 400, hipX[i], hipZ[i]);
        if (foot.cycle < 0.0025 - 1e-9) contacts.push(i);
        const x = hipX[i] + foot.reach;
        const support = supportHoof(x, foot.lift, foot.pitch, 0, { ankleY: 0, pitch: 0 });
        const c = Math.cos(foot.pitch),
          s = Math.sin(foot.pitch);
        const height = support.ankleY - SOLE_DEPTH * c + (s < 0 ? 0.126 : -0.012) * s;
        if (height < 1e-6) down++;
        minHeight = Math.min(minHeight, height);
        centers[i].x = x + SOLE_CENTER * c + 0.136 * s;
        centers[i].y = support.ankleY + SOLE_CENTER * s - 0.136 * c;
      }
      for (const i of [0, 1]) {
        const a = centers[i],
          b = centers[i + 2];
        minGap = Math.min(minGap, Math.hypot(a.x - b.x, a.y - b.y));
      }
      minDown = Math.min(minDown, down);
      maxDown = Math.max(maxDown, down);
    }
  }
  expect(contacts).toEqual([0, 2, 1, 3, 0, 2, 1, 3, 0, 2, 1, 3]);
  expect([minDown, maxDown]).toEqual([2, 3]);
  expect(minHeight).toBeGreaterThan(-1e-6);
  expect(minGap).toBeGreaterThan(0.16);
});

it.each([0, 1 / 16])("rolls around a planted toe at curvature %s, including while speed changes", curvature => {
  const walk = new HorseWalk(17);
  const anchors = hipX.map(() => ({ x: 0, z: 0, down: false }));
  let distance = 0,
    phase = 0,
    slip = 0,
    pushes = 0;
  for (let i = 0; i < 240; i++) {
    // The actual ring speed can be different from the smoothed animation speed.
    distance += (i < 100 ? 1.47 : 1.69) / 60;
    const yaw = distance * curvature,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    const root = curvature ? { x: s / curvature, z: (c - 1) / curvature } : { x: distance, z: 0 };
    phase += walk.advance(1 / 60, 1.52, root, yaw);
    for (let j = 0; j < 4; j++) {
      const foot = walk.foot(j, phase, hipX[j], hipZ[j]);
      const x = hipX[j] + foot.reach + 0.126 * Math.cos(foot.pitch) + SOLE_DEPTH * Math.sin(foot.pitch);
      const z = hipZ[j] + foot.lateral;
      const worldX = root.x + x * c + z * s,
        worldZ = root.z + z * c - x * s;
      const anchor = anchors[j];
      const down = foot.lift === 0 && foot.pitch <= 0;
      if (down && anchor.down) {
        slip = Math.max(slip, Math.hypot(worldX - anchor.x, worldZ - anchor.z));
        if (foot.pitch < -0.2) pushes++;
      }
      anchor.down = down;
      anchor.x = worldX;
      anchor.z = worldZ;
    }
  }
  expect(pushes).toBeGreaterThan(12);
  expect(slip).toBeLessThan(curvature ? 0.0003 : 1e-6);
});

it("lowers the withers as the head rises, with separate ear movements that settle at rest", () => {
  const walk = new HorseWalk(37);
  const doubleSupport = TAU * (walk.foreBeat + 0.063);
  walk.pose(doubleSupport, 2);
  const high = walk.neckPitch + walk.pitch;
  expect(walk.pitch).toBeLessThan(0);
  walk.pose(doubleSupport + Math.PI / 2, 2.3);
  expect(walk.pitch).toBeGreaterThan(0);
  expect(high - walk.neckPitch - walk.pitch).toBeGreaterThan(0.15);
  let left = 0,
    right = 0;
  for (let i = 0; i < 180; i++) {
    walk.pose(i / 3, i / 15);
    const difference = walk.ears[0] - walk.ears[1];
    left = Math.max(left, difference);
    right = Math.max(right, -difference);
  }
  expect(Math.min(left, right)).toBeGreaterThan(0.9);
  walk.advance(1 / 60, 0.05, { x: 0, z: 0 }, 0);
  walk.pose(3, 12);
  expect(walk.ears).toEqual([0, 0]);
  expect(walk.neckYaw).toBeCloseTo(0);
  expect(walk.headPitch).toBeCloseTo(-1.65);
});

it("steps the feet into the standing pose instead of dragging all four across the ground", () => {
  const root = { x: 3, z: 1 };
  const walk = new HorseWalk(47);
  let phase = walk.advance(1 / 60, 1.52, root, 0);
  const anchors = hipX.map(() => ({ x: 0, down: false }));
  let slip = 0,
    fewest = 4;
  for (let frame = 0; frame < 34; frame++) {
    phase += walk.advance(1 / 60, 1.52 * Math.exp(-frame / 10), root, 0);
    let supports = 0;
    for (let i = 0; i < 4; i++) {
      const foot = walk.foot(i, phase, hipX[i], hipZ[i]);
      const anchor = anchors[i];
      if (foot.lift === 0) {
        supports++;
        if (anchor.down) slip = Math.max(slip, Math.abs(foot.reach - anchor.x));
      }
      anchor.down = foot.lift === 0;
      anchor.x = foot.reach;
    }
    fewest = Math.min(fewest, supports);
  }
  expect(slip).toBeLessThan(1e-6);
  expect(fewest).toBe(2);
  expect(anchors.every(a => a.down)).toBe(true);
  expect(anchors.map(a => a.x)).toEqual([-0.04, -0.04, 0.025, 0.025]);
});
