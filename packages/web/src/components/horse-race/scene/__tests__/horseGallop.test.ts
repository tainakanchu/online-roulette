import { expect, it } from "vitest";
import { Group, Vector3 } from "three";
import { gallopCadence, gallopElevation, gallopPhase, gallopPitch } from "../horseGait";
import {
  articulateHoof,
  GallopContacts,
  gallopBeat,
  gallopContactTime,
  GallopLeg,
  gallopRoll,
  gallopStance,
  hockBend,
  poseThigh,
} from "../horseGallop";
import { SOLE_CENTER, SOLE_DEPTH, supportHoof, TOE } from "../hoofSupport";

const speed = 17;
const cadence = gallopCadence(speed / 16, 211);
const tau = Math.PI * 2;

it("入線後も減速中は蹄の接地を追い、常歩に移った時点で足場を引き継がない", () => {
  expect(gallopContactTime(0, 0, 0)).toBe(0);
  expect(gallopContactTime(69.98, 69.98, 17)).toBe(69.98);
  expect(gallopContactTime(undefined, 70, 17)).toBe(70);
  expect(gallopContactTime(undefined, 75, 6)).toBe(75);
  expect(gallopContactTime(undefined, 76, 3)).toBe(-1);
  expect(gallopContactTime(undefined, undefined, 17)).toBe(-1);
});

it.each([8, 17, 21])("folds the leading forefoot higher and later in swing at %d m/s", velocity => {
  const gait = new GallopLeg(),
    rate = gallopCadence(velocity / 16, 211);
  const stance = gallopStance(true, velocity);
  const peak = (leading: boolean) => {
    let height = 0,
      time = 0;
    for (let i = 0; i <= 400; i++) {
      const t = i / 400;
      gait.sample(true, leading, stance + t * (1 - stance), velocity, rate, 0);
      if (gait.target.y > height) {
        height = gait.target.y;
        time = t;
      }
    }
    return { height, time };
  };
  const first = peak(false),
    lead = peak(true);
  expect(first.time).toBeGreaterThan(0.39);
  expect(lead.time).toBeLessThan(0.51);
  expect(lead.time - first.time).toBeGreaterThan(0.02);
  expect(lead.height - first.height).toBeGreaterThan(0.04);
  expect(lead.height - first.height).toBeLessThan(0.09);
});

it("straightens the carpus at reach and under load, without a snap at either end of stance", () => {
  const gait = new GallopLeg(),
    stance = gallopStance(true, speed);
  const angle = (cycle: number) => {
    gait.sample(true, true, (cycle + 1) % 1, speed, cadence, 0);
    return gait.carpalBend;
  };
  const reach = angle(stance + (1 - stance) * 0.78);
  const loaded = angle(stance * 0.3);
  expect(loaded).toBeGreaterThan(0);
  expect(loaded).toBeLessThan(reach);
  expect(reach).toBeLessThan(angle(0));
  expect(loaded).toBeLessThan(angle(stance));
  for (const cycle of [0, stance]) {
    const step = 1e-6;
    const left = (angle(cycle) - angle(cycle - step)) / step;
    const right = (angle(cycle + step) - angle(cycle)) / step;
    expect(Math.abs(left - right)).toBeLessThan(0.001);
  }
});

it("keeps the hind hoof low behind the body and folds it higher on recovery", () => {
  const gait = new GallopLeg();
  const stance = gallopStance(false, speed);
  for (const leading of [false, true]) {
    const sample = (t: number) => {
      gait.sample(false, leading, stance + t * (1 - stance), speed, cadence, 0);
      return { toe: gait.toeX, height: gait.target.y, ankle: gait.target.x };
    };
    const push = sample(0),
      trail = sample(0.22),
      fold = sample(0.56);
    const stanceLength = (speed * stance) / cadence;
    const reach = (push.toe - trail.toe) / stanceLength;
    expect(reach).toBeGreaterThan(0.28);
    expect(reach).toBeLessThan(0.35);
    expect(trail.height).toBeGreaterThan(0.18);
    expect(trail.height).toBeLessThan(fold.height - 0.1);
    expect(Math.abs(fold.ankle)).toBeLessThan(0.16);
  }
});

it("踏み込む後肢の飛節には曲げを残し、蹴り出した後だけ大きく伸びる", () => {
  const vertical = hockBend(0, 0, 0, 0);
  const reach = hockBend(0.93, 0, 0.92, 0);
  expect(reach - vertical).toBeGreaterThan(0.12);
  expect(reach).toBeLessThan(0.6);
  expect(hockBend(0, 0, 0, 1)).toBeGreaterThan(vertical);
  expect(hockBend(-1.2, 1, 0, 0)).toBe(vertical);
  expect(hockBend(-1.2, 1, 0.2, 0)).toBeLessThan(vertical - 0.16);
});

it("飛節に合わせて膝を畳み、足先の位置を変えずに太ももを骨盤の周りで回す", () => {
  const upper = new Group(),
    hock = new Group(),
    thigh = new Group();
  upper.position.set(-0.78, 1.27, 0.23);
  upper.rotation.z = -0.84;
  hock.position.y = -0.64;
  upper.add(hock);
  const ankle = new Vector3(0, -0.485, 0);
  const pose = (bend: number, weight: number) => {
    hock.rotation.z = bend;
    thigh.position.copy(upper.position);
    thigh.rotation.copy(upper.rotation);
    const before = hock.localToWorld(ankle.clone());
    poseThigh(thigh, upper, hock, -0.64, 1.265, weight);
    expect(hock.localToWorld(ankle.clone())).toEqual(before);
    return thigh.localToWorld(new Vector3(0.05, -0.24, 0)).x;
  };
  pose(1.32, 0);
  expect(thigh.position).toEqual(upper.position);
  expect(thigh.rotation.z).toBe(upper.rotation.z);
  const extended = pose(0.36, 1);
  const bent = pose(1.48, 1);
  expect(bent).toBeGreaterThan(extended + 0.12);
  expect(pose(0.36, 1)).toBeCloseTo(extended, 7);
});

it("transfers weight across the stride without a lateral bias on a straight", () => {
  const cycle = Array.from({ length: 200 }, (_, i) => gallopRoll((tau * i) / 200));
  expect(cycle.reduce((sum, value) => sum + value, 0)).toBeCloseTo(0, 10);
  expect(cycle[21]).toBeLessThan(-0.005);
  expect(cycle[117]).toBeGreaterThan(0.005);
  expect(Math.max(...cycle.map(Math.abs))).toBeLessThan(0.014);
  expect(gallopRoll(tau)).toBeCloseTo(cycle[0], 10);
});

it("reconstructs the same stride at a replay cut, including a changing pace", () => {
  for (const seed of [1, 78, 12345]) {
    let phase = gallopPhase(0, 0, seed),
      distance = 0;
    for (let frame = 0; frame < 600; frame++) {
      const speed = Math.min(19, frame / 10);
      distance += speed / 60;
      phase += (tau * gallopCadence(speed / 16, seed)) / 60;
    }
    expect(gallopPhase(10, distance, seed)).toBeCloseTo(phase, 8);
  }
  // Previously identical: both the starting phase and cadence repeated every 77 seeds.
  expect(gallopCadence(1, 1)).not.toBe(gallopCadence(1, 78));
});

it("raises the forehand on the hind push and lifts the barrel in suspension", () => {
  expect(gallopPitch(0.15 * tau, 1)).toBeGreaterThan(0.06);
  expect(gallopPitch(0.58 * tau, 1)).toBeLessThan(-0.055);
  expect(gallopElevation(0.84 * tau, 1)).toBeGreaterThan(gallopElevation(0.34 * tau, 1));
});

it("速度が上がるほど胴の上下幅は小さく、前後の傾きは大きくなる", () => {
  const range = (sample: typeof gallopPitch, speed: number) => {
    const data = Array.from({ length: 200 }, (_, i) => sample((tau * i) / 200, speed / 16));
    return Math.max(...data) - Math.min(...data);
  };
  // Pfau et al. (2006), Fig. 8. Estimated vertical CoM excursion at 17 m/s.
  const fast = range(gallopElevation, 17);
  expect(fast).toBeGreaterThanOrEqual(0.075);
  expect(fast).toBeLessThanOrEqual(0.091);
  expect(range(gallopElevation, 12)).toBeGreaterThan(fast);
  expect(range(gallopPitch, 12)).toBeLessThan(range(gallopPitch, 17));
});

it.each([12, 17, 20])("最後の前蹄が離れてから後蹄が着くまで重力だけで落下する（%i m/s）", velocity => {
  const takeoff = gallopBeat(true, 1) + gallopStance(true, velocity);
  const fraction = velocity / 16;
  for (const seed of [1, 504321, 3303216448]) {
    const interval = 1 / 240;
    const step = tau * interval * gallopCadence(fraction, seed);
    const y = (p: number) => gallopElevation(p, fraction, seed);
    for (let t = 0.1; t < 1; t += 0.2) {
      const p = tau * (takeoff + t * (1 - takeoff));
      expect((y(p + step) + y(p - step) - 2 * y(p)) / (interval * interval)).toBeCloseTo(-9.81, 6);
      expect(y(p + 137 * tau)).toBeCloseTo(y(p), 10);
      expect(gallopPitch(p + 137 * tau, fraction, seed)).toBeCloseTo(gallopPitch(p, fraction, seed), 10);
    }
  }
});

it("四肢の接地と離地、歩の境目で胴の速度が飛ばない", () => {
  for (const front of [false, true])
    for (const lead of [0, 1]) {
      const strike = gallopBeat(front, lead);
      for (const beat of [strike, strike + gallopStance(front, speed)]) {
        const p = tau * beat;
        for (const sample of [gallopElevation, gallopPitch]) {
          const h = 1e-5;
          const value = (phase: number) => sample(phase, speed / 16, 211);
          expect((value(p) - value(p - h)) / h).toBeCloseTo((value(p + h) - value(p)) / h, 5);
        }
      }
    }
});

it("球節は接地の中ほどで一度だけ沈み、後肢は蹴り出しまで力を残す", () => {
  const gait = new GallopLeg();
  const support = (front: boolean, leading: boolean) => {
    const stance = gallopStance(front, speed);
    const flexion = Array.from({ length: 101 }, (_, i) => {
      gait.sample(front, leading, stance * (i / 100), speed, cadence, 0);
      return gait.flexion;
    });
    const max = Math.max(...flexion),
      peak = flexion.indexOf(max);
    expect(peak).toBeGreaterThan(42);
    expect(peak).toBeLessThan(50);
    expect(flexion[0]).toBe(0);
    expect(flexion[100]).toBeCloseTo(0, 10);
    for (let i = 1; i <= 100; ++i) {
      const direction = i <= peak ? 1 : -1;
      expect(direction * (flexion[i] - flexion[i - 1])).toBeGreaterThan(0);
    }
    return { max, push: flexion[85] };
  };
  const first = support(true, false);
  const last = support(true, true);
  expect(last.max).toBeGreaterThan(first.max);
  for (const leading of [false, true]) {
    const hind = support(false, leading);
    expect(hind.push).toBeGreaterThan(last.push);
    expect(hind.push).toBeLessThan(hind.max * 0.3);
  }
});

it.each([true, false])("locks the toe on a slope as the fetlock descends and rebounds (front = %s)", front => {
  const gait = new GallopLeg();
  const stance = gallopStance(front, speed);
  expect(stance).toBe(front ? 0.19 : 0.21);
  for (const grade of [-0.023, 0, 0.021]) {
    const sample = (fraction: number) => {
      const cycle = stance * fraction;
      gait.sample(front, true, cycle, speed, cadence, grade);
      const { x, y, z } = gait.target;
      const { ankleY, pitch } = supportHoof(x, y, z, grade, { ankleY: 0, pitch: 0 });
      const delta = articulateHoof(gait.flexion, new Vector3());
      const pastern = pitch + gait.flexion;
      const joint = ankleY - Math.sin(pastern) * delta.x - Math.cos(pastern) * delta.y;
      const toe = x + TOE * Math.cos(pitch) + SOLE_DEPTH * Math.sin(pitch);
      return { x: toe + (cycle * speed) / cadence, joint: joint - grade * x };
    };
    const land = sample(0);
    for (let i = 1; i <= 30; i++) expect(sample(i / 30).x).toBeCloseTo(land.x, 7);
    expect(sample(0.5).joint).toBeLessThan(land.joint - 0.04);
    expect(sample(1).joint).toBeGreaterThan(land.joint);
  }
});

it.each([true, false])("matches toe speed to the ground across release and touchdown (front = %s)", front => {
  const gait = new GallopLeg(),
    step = 1e-6;
  const point = (cycle: number) => {
    gait.sample(front, false, (cycle + 1) % 1, speed, cadence, 0);
    return gait.target.clone();
  };
  for (const time of [0, gallopStance(front, speed)]) {
    const a = point(time - step),
      b = point(time),
      c = point(time + step);
    const v0 = b.clone().sub(a).divideScalar(step);
    const v1 = c.clone().sub(b).divideScalar(step);
    expect(v1.distanceTo(v0)).toBeLessThan(0.004);
    // The fetlock rotates around the toe during release. Check the
    // velocity of the shoe's contact point on both sides of the boundary.
    const toe = (p: Vector3) => p.x + TOE * Math.cos(p.z) + SOLE_DEPTH * Math.sin(p.z);
    expect(((toe(b) - toe(a)) / step) * cadence).toBeCloseTo(-speed, 2);
    expect(((toe(c) - toe(b)) / step) * cadence).toBeCloseTo(-speed, 2);
    if (time > 0) expect(v1.z * cadence).toBeLessThan(-30);
  }
  for (let i = 0; i < 200; i++) expect(point(i / 200).y).toBeGreaterThanOrEqual(0);
});

it.each([true, false])("rolls from heel lift through vertical faster at race speed (front = %s)", front => {
  const gait = new GallopLeg();
  const duration = (leading: boolean, velocity: number) => {
    const rate = gallopCadence(velocity / 16, 211),
      stance = gallopStance(front, velocity);
    let start = NaN,
      pitch = 0;
    for (let tick = -250; tick < 500; tick++) {
      const cycle = stance + (tick * rate) / 10000;
      gait.sample(front, leading, cycle, velocity, rate, 0);
      expect(gait.target.z).toBeLessThanOrEqual(pitch);
      pitch = gait.target.z;
      if (pitch < 0 && Number.isNaN(start)) start = tick;
      if (pitch <= -Math.PI / 2) {
        expect(start).toBeLessThan(0);
        expect(tick).toBeGreaterThan(0);
        return (tick - start) / 10;
      }
    }
    throw new Error("hoof never turned through 90 degrees");
  };
  const slow = duration(false, 8),
    mean = duration(false, 40 / 3.6),
    fast = duration(false, 17);
  expect(mean).toBeGreaterThan(27);
  expect(mean).toBeLessThan(31);
  expect(slow).toBeGreaterThan(mean);
  expect(fast).toBeLessThan(mean);
  expect(duration(true, 17)).toBeLessThan(fast);
});

it.each([true, false])("離地後に蹄が返っても球節が再び沈み込まない (front = %s)", front => {
  const gait = new GallopLeg(),
    out = { ankleY: 0, pitch: 0 };
  for (const velocity of [8, 17, 21]) {
    const rate = gallopCadence(velocity / 16, 211);
    for (const grade of [-0.02, 0, 0.02]) {
      let peak = 0,
        dip = 0;
      for (let ms = 0; ms <= 55; ms++) {
        const cycle = gallopStance(front, velocity) + (rate * ms) / 1000;
        gait.sample(front, true, cycle, velocity, rate, grade);
        const { x, y, z } = gait.target;
        const at = x + (front ? 0.62 : -0.64);
        const height = supportHoof(at, y, z, grade, out).ankleY - grade * at;
        peak = Math.max(height, peak);
        dip = Math.max(dip, peak - height);
      }
      expect(dip).toBeLessThan(0.002);
    }
  }
});

it.each([30, 60, 120])("holds each planted toe on the actual curved path at %d fps", fps => {
  const prints = new GallopContacts(),
    gait = new GallopLeg();
  const track = new Vector3(),
    toe = new Vector3(),
    pivot = new Vector3(),
    up = new Vector3(0, 1, 0);
  const grade = 0.015;
  // A lane whose ground distance differs from advancement on the reference line.
  for (let frame = 0; frame < fps * 0.35; frame++) {
    const time = frame / fps,
      yaw = time * 0.16,
      cycle = time * cadence;
    track.set(93 * Math.sin(yaw), 0, 93 * (Math.cos(yaw) - 1));
    prints.advance(track, yaw, frame ? speed / fps : 0);
    const stance = gait.sample(false, true, cycle, speed, cadence, grade);
    const x = gait.target.x,
      legZ = 0.23 + gait.lateral;
    const dz = prints.correct(0, -0.64, legZ, gait);
    if (cycle <= stance) {
      const pitch = gait.target.z + Math.atan(grade);
      toe.set(-0.64 + gait.target.x + TOE * Math.cos(pitch) + SOLE_DEPTH * Math.sin(pitch), 0, legZ + dz);
      toe.applyAxisAngle(up, yaw).add(track);
      if (!frame) pivot.copy(toe);
      expect(toe.distanceTo(pivot)).toBeLessThan(1e-8);
    } else if (gait.swing > 0.34) {
      expect(gait.target.x).toBe(x);
      expect(Math.abs(dz)).toBe(0);
    }
  }
});

it.each([30, 60, 120])("蹴り出しを描くフレームでも砂は踏み込んだ位置から飛ぶ (%d fps)", fps => {
  const prints = new GallopContacts(),
    gait = new GallopLeg(),
    track = new Vector3();
  const step = 1 / fps,
    yaw = 0.38,
    up = new Vector3(0, 1, 0),
    mark = new Vector3();
  const stance = gallopStance(false, speed);
  const frame = (time: number) => {
    track.set(speed * time, 0, 0).applyAxisAngle(up, yaw);
    prints.advance(track, yaw, speed * step);
    gait.sample(false, true, time * cadence, speed, cadence, 0);
    prints.correct(0, -0.64, -0.14, gait);
    return prints.footprint(0, mark)?.applyAxisAngle(up, yaw).add(track);
  };
  frame(0);
  const planted = frame(step)!.clone();
  const release = Math.ceil((stance / cadence) * fps);
  for (let i = 2; i <= release; i++) expect(frame(i * step)!.distanceTo(planted)).toBeLessThan(1e-8);
  expect(gait.target.y).toBeGreaterThan(0);
  expect(frame(0.33)).toBeUndefined();
});

it("detects one landing per hoof without firing on replay cuts or during stance", () => {
  const contacts = new GallopContacts(),
    gait = new GallopLeg();
  const track = new Vector3();
  const step = (cycles: number[], travel = speed / 60) => {
    track.x += travel;
    contacts.advance(track, 0, speed / 60);
    cycles.forEach((cycle, index) => {
      gait.sample(index >= 2, index % 2 === 1, cycle, speed, cadence, 0);
      contacts.correct(index, index >= 2 ? 0.64 : -0.64, 0.23, gait);
    });
    return contacts.landings;
  };
  expect(step([0.8, 0.9, 0.7, 0.6])).toBe(0);
  expect(step([0.01, 0.02, 0.94, 0.9])).toBe(0b0011);
  expect(step([0.05, 0.06, 0.01, 0.94])).toBe(0b0100);
  expect(step([0.09, 0.1, 0.05, 0.02])).toBe(0b1000);
  expect(step([0.13, 0.14, 0.09, 0.06])).toBe(0);
  expect(step([0.8, 0.8, 0.9, 0.9])).toBe(0);
  expect(step([0, 0, 0, 0], 30)).toBe(0);
});

it("discards the previous print on a replay seek into the same stance", () => {
  const prints = new GallopContacts(),
    gait = new GallopLeg();
  const track = new Vector3();
  for (const cycle of [0, 0.05, 0.1]) {
    gait.sample(false, true, cycle, speed, cadence, 0);
    const fresh = gait.target.x;
    prints.advance(track.set(112 * cycle, 0, 94 * cycle), 0, speed / 60);
    expect(prints.correct(0, -0.64, 0.23, gait)).toBe(0);
    expect(gait.target.x).toBe(fresh);
  }
});

it("keeps the first push anchored across a stride boundary until the hoof lifts", () => {
  const prints = new GallopContacts(),
    gait = new GallopLeg();
  const track = new Vector3(),
    key = new Vector3();
  let pivot = 0;
  for (let frame = 0; frame <= 16; frame++) {
    const t = frame / 16;
    const cycle = (0.82 + 0.48 * t) % 1;
    const lift = frame > 12 ? (frame - 12) * 0.08 : 0;
    const pitch = -0.12 * t;
    gait.sample(false, false, cycle, 4, cadence, 0);
    gait.blendLaunch(key.set(0.16 - 0.74 * t, lift, pitch), 1, 0);
    prints.advance(track.set(0.15 * t * t, 0, 0), 0, frame ? 0.01 : 0, true);
    prints.correct(0, -0.64, -0.23, gait);
    const toe = track.x - 0.64 + gait.target.x + TOE * Math.cos(pitch) + SOLE_DEPTH * Math.sin(pitch);
    if (!frame) pivot = toe;
    if (!lift) expect(toe).toBeCloseTo(pivot, 8);
    if (lift >= 0.24) expect(gait.target.x).toBeCloseTo(key.x, 8);
  }
});

it.each([8, 12, 17, 21])("separates the hind hoof from the folded fore hoof at %d m/s", velocity => {
  const gait = new GallopLeg(),
    rate = gallopCadence(velocity / 16, 211);
  const sole = (front: boolean, cycle: number) => {
    gait.sample(front, true, cycle, velocity, rate, 0);
    const { x, y, z } = gait.target;
    const support = supportHoof(x, y, z, 0, { ankleY: 0, pitch: 0 });
    return new Vector3(
      (front ? 0.62 : -0.64) + x + SOLE_CENTER * Math.cos(z) + SOLE_DEPTH * Math.sin(z),
      support.ankleY + SOLE_CENTER * Math.sin(z) - SOLE_DEPTH * Math.cos(z),
      (front ? 0.225 : 0.23) + gait.lateral
    );
  };
  let closest = Infinity;
  const frontPrint = sole(true, 0),
    hindPrint = sole(false, 0);
  expect(frontPrint.z).toBeGreaterThan(0.09);
  expect(frontPrint.z).toBeLessThan(hindPrint.z);
  expect(hindPrint.z).toBeLessThan(0.15);
  for (let i = 0; i < 300; i++) {
    const phase = i / 300;
    closest = Math.min(closest, sole(false, phase).distanceTo(sole(true, (phase + 1 - 0.34) % 1)));
  }
  expect(closest).toBeGreaterThan(0.132);
});
