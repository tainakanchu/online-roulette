import { expect, it } from "vitest";
import { Vector3 } from "three";
import { footCycle, HomeStraight } from "../gallopLead";
import { gallopCadence, gallopPhase } from "../horseGait";
import { GallopContacts, GallopLeg } from "../horseGallop";
import { SOLE_CENTER, SOLE_DEPTH, supportHoof } from "../hoofSupport";

const tau = 2 * Math.PI;

it("直線に入る前の歩調は保ち、直線の途中から再生しても同じ脚で踏み込む", () => {
  const time = 52,
    distance = 890,
    speed = 17;
  const changes = new Set<number>();
  for (const seed of [211, 167, 2771, 4281903319]) {
    const home = new HomeStraight();
    home.plan(seed, time, distance);
    const start = gallopPhase(time, distance, seed);
    changes.add(home.changeAt - Math.ceil(start / tau));
    expect(home.phase(start)).toBe(start);
    expect(home.rate(start)).toBe(1);
    expect(home.leftLead(start / tau, true)).toBe(0);
    expect(home.leftLead(start / tau, false)).toBe(0);
    const base = (t: number) => gallopPhase(time + t, distance + speed * t, seed);
    const later = home.phase(base(9));
    for (let i = 0; i < 160; i++) {
      const t = i / 10;
      const rate = home.rate(base(t));
      const delta = home.phase(base(t + 0.0001)) - home.phase(base(t - 0.0001));
      expect(delta / (0.0002 * tau)).toBeCloseTo(gallopCadence(speed / 16, seed) * rate, 6);
      expect(Math.abs(rate - 1)).toBeLessThan(0.027);
    }
    expect(home.phase(base(9))).toBe(later);
  }
  expect(changes.size).toBeGreaterThan(1);
});

it.each([30, 60, 120])("毎秒%iコマでも前脚、後脚の順に手前を替え、地面を蹴るのは各脚で一度ずつ", hz => {
  const home = new HomeStraight();
  home.plan(211, 50, 890);
  const speed = 17,
    cadence = gallopCadence(speed / 16, 211);
  const leg = new GallopLeg(),
    contacts = new GallopContacts(),
    root = new Vector3();
  const planted: (number | undefined)[] = [];
  const landings: number[] = [],
    releases: number[] = [];
  const previous = new Array<number>(4);
  for (let frame = 0; ; frame++) {
    const t = frame / hz;
    const stride = home.changeAt - 1.09 + t * cadence;
    if (stride > home.changeAt + 1.9) break;
    root.x = t * speed;
    contacts.advance(root, 0, speed / hz);
    for (let i = 0; i < 4; i++) {
      const front = i >= 2;
      const left = home.leftLead(stride, front);
      const lead = i % 2 === 0 ? left : 1 - left;
      const cycle = footCycle(stride, front, lead);
      const stance = leg.sample(front, lead, cycle - Math.floor(cycle), speed, cadence, 0);
      if (lead > 0 && lead < 1) expect(leg.swing).toBeGreaterThan(0);
      if (frame > 0) {
        expect(cycle).toBeGreaterThan(previous[i]);
        if (Math.floor(cycle - stance) > Math.floor(previous[i] - stance)) releases.push(i);
      }
      previous[i] = cycle;
      const hipX = front ? 0.62 : -0.64;
      contacts.correct(i, hipX, i % 2 ? 0.23 : -0.23, leg);
      if (contacts.landings & (1 << i)) landings.push(i);
      if (leg.swing === 0) {
        const x = root.x + hipX + leg.toeX;
        planted[i] ??= x;
        expect(x).toBeCloseTo(planted[i]!, 8);
      } else planted[i] = undefined;
    }
  }
  const order = [0, 1, 2, 3, 0, 1, 3, 2, 1, 0, 3, 2];
  expect(landings).toEqual(order);
  expect(releases).toEqual(order);
});

it.each([12, 17, 21])("手前替えでも蹄同士がぶつからず、振り出しの速度が急増しない（%i m/s）", speed => {
  const home = new HomeStraight();
  home.plan(211, 50, 890);
  const cadence = gallopCadence(speed / 16, 211);
  const leg = new GallopLeg();
  const sole = (stride: number, front: boolean, right: boolean) => {
    const left = home.leftLead(stride, front);
    const lead = right ? 1 - left : left;
    const cycle = footCycle(stride, front, lead);
    leg.sample(front, lead, cycle - Math.floor(cycle), speed, cadence, 0);
    const { x, y, z } = leg.target;
    const support = supportHoof(x, y, z, 0, { ankleY: 0, pitch: 0 });
    return new Vector3(
      (front ? 0.62 : -0.64) + x + SOLE_CENTER * Math.cos(z) + SOLE_DEPTH * Math.sin(z),
      support.ankleY + SOLE_CENTER * Math.sin(z) - SOLE_DEPTH * Math.cos(z),
      (front ? 0.225 : 0.23) + leg.lateral
    );
  };
  for (const right of [true, false]) {
    let closest = Infinity,
      normal = 0,
      exchange = 0;
    let previous = sole(home.changeAt - 1.5, false, right);
    for (let i = -1499; i <= 1100; i++) {
      const stride = home.changeAt + i / 1000;
      const hind = sole(stride, false, right);
      closest = Math.min(closest, hind.distanceTo(sole(stride, true, right)));
      const velocity = hind.distanceTo(previous) * 1000 * cadence;
      if (i <= -500) normal = Math.max(normal, velocity);
      else exchange = Math.max(exchange, velocity);
      previous = hind;
    }
    expect(closest).toBeGreaterThan(0.132);
    expect(exchange).toBeLessThan(normal * 1.3);
  }
});
