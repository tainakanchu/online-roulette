import { describe, expect, it } from "vitest";
import {
  BallWorld,
  type BallWorldOptions,
  Capsules,
  type Collider,
  createDeflectorRing,
  HoledDish,
  type Material,
  PinField,
  Plane,
  type Point2,
  RadialFrets,
  RevolutionSurface,
  RotorFrame,
  Spindles,
  WallArc,
  WallChain,
  Windmill,
} from "../ball";
import { createSeededRng, randomAngle, randomRange } from "../rng";

const STEEL: Material = { restitution: 0.6, friction: 0.2, rolling: 0.002, spin: 0.002 };
const LOSSLESS: Material = { restitution: 1, friction: 0, rolling: 0, spin: 0 };
const GRIPPY: Material = { restitution: 0, friction: 1, rolling: 0, spin: 0 };
const G = 9.81;
const R = 0.008;

const world = (colliders: Collider[], options: Partial<BallWorldOptions> = {}) =>
  new BallWorld({ radius: R, colliders, ...options });

const floor = (material: Material) =>
  new Plane({ material, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } });

/** 半径 bowlR の球面の内側。最下点が y = 0 */
const bowlProfile = (bowlR: number, segments = 48, maxAngle = 1.35): Point2[] =>
  Array.from({ length: segments + 1 }, (_, i) => {
    const a = (i / segments) * maxAngle;
    return [bowlR * Math.sin(a), bowlR * (1 - Math.cos(a))];
  });

/** 実際のルーレットに近い一式 */
const wheelColliders = (frame: RotorFrame, pockets = 37): Collider[] => [
  new RevolutionSurface({
    surface: "track",
    material: STEEL,
    ballRadius: R,
    profile: [
      [0.21, 0.012],
      [0.33, 0.055],
      [0.345, 0.066],
      [0.352, 0.08],
      [0.352, 0.11],
      [0.34, 0.112],
    ],
  }),
  new Spindles({
    material: STEEL,
    items: createDeflectorRing({
      count: 8,
      at: [0.27, 0.0335],
      slope: 43 / 120,
      halfLength: 0.018,
      halfWidth: 0.006,
      height: 0.004,
    }),
  }),
  new RevolutionSurface({
    surface: "rotor",
    material: STEEL,
    ballRadius: R,
    frame,
    profile: [
      [0.03, 0.05],
      [0.13, 0.004],
      [0.135, -0.006],
      [0.168, -0.006],
      [0.17, 0.004],
      [0.208, 0.012],
    ],
  }),
  new RadialFrets({
    material: STEEL,
    frame,
    count: pockets,
    inner: [0.132, 0.003],
    outer: [0.17, 0.003],
    halfThickness: 0.0008,
  }),
];

describe("自由落下と反発", () => {
  it("放物運動が厳密解と一致する", () => {
    const w = world([]).setPosition(0, 1, 0).setVelocity(1.5, 2, -0.5);
    w.advance(0.4);
    expect(w.x).toBeCloseTo(0.6, 9);
    expect(w.y).toBeCloseTo(1 + 0.8 - 0.5 * G * 0.16, 9);
    expect(w.vy).toBeCloseTo(2 - G * 0.4, 9);
  });

  it("反発高さが e² h になり、最後は弾まずに止まる", () => {
    const w = world([floor({ ...LOSSLESS, restitution: 0.7 })]).setPosition(0, R + 0.5, 0);
    const peaks: number[] = [];
    let previous = 0;
    for (let i = 0; i < 6000; i++) {
      w.advance(1 / 1000);
      if (previous > 0 && w.vy <= 0) {
        peaks.push(w.y - R);
      }
      previous = w.vy;
    }
    expect(peaks[0]).toBeCloseTo(0.5 * 0.49, 3);
    expect(peaks[1]).toBeCloseTo(0.5 * 0.49 ** 2, 3);
    expect(w.y).toBeCloseTo(R, 6);
    expect(w.speed).toBeLessThan(1e-6);
  });

  it("完全弾性なら 10 秒弾み続けても高さが変わらない", () => {
    const w = world([floor(LOSSLESS)]).setPosition(0, R + 0.3, 0);
    const e0 = w.energy;
    w.advance(10);
    expect(Math.abs(w.energy / e0 - 1)).toBeLessThan(1e-4);
  });

  it("衝突は当たるたびに 1 回だけ記録し、置いてある間は記録しない", () => {
    const w = world([floor({ ...LOSSLESS, restitution: 0.5 })]).setPosition(0, R + 0.2, 0);
    w.advance(5);
    const v0 = Math.sqrt(2 * G * 0.2);
    expect(w.events[0]).toMatchObject({ type: "impact", surface: "wall" });
    expect(w.events[0].type === "impact" && w.events[0].speed).toBeCloseTo(v0, 3);
    expect(w.events[0].time).toBeCloseTo(v0 / G, 4);
    // 1.98 → 0.99 → … と半減し、しきい値 0.05 を下回るまで
    expect(w.events.length).toBeGreaterThanOrEqual(5);
    expect(w.events.length).toBeLessThanOrEqual(7);
  });
});

describe("転がりと摩擦", () => {
  const incline = (angle: number, material: Material) => {
    const n = { x: Math.sin(angle), y: Math.cos(angle), z: 0 };
    const plane = new Plane({ material, point: { x: 0, y: 0, z: 0 }, normal: n });
    return world([plane]).setPosition(n.x * R, n.y * R, 0);
  };

  it("滑らず転がる球の加速度は 5/7 g sinθ", () => {
    const angle = 0.3;
    const w = incline(angle, GRIPPY);
    w.advance(0.5);
    expect(w.speed / 0.5 / ((5 / 7) * G * Math.sin(angle))).toBeCloseTo(1, 5);
    expect(w.wz * R).toBeCloseTo(-w.speed, 6);
  });

  it("摩擦が足りない斜面では g (sinθ - μ cosθ) で滑る", () => {
    const angle = 0.9;
    const w = incline(angle, { ...GRIPPY, friction: 0.1 });
    w.advance(0.3);
    expect(w.speed / 0.3 / (G * (Math.sin(angle) - 0.1 * Math.cos(angle)))).toBeCloseTo(1, 5);
  });

  it("滑り出した球は初速の 5/7 で転がりに移る", () => {
    const w = world([floor({ ...GRIPPY, friction: 0.2 })])
      .setPosition(0, R, 0)
      .setVelocity(1, 0, 0);
    w.advance(1);
    expect(w.vx).toBeCloseTo(5 / 7, 6);
  });

  it("転がり抵抗で減速し、ゆるい斜面では完全に止まる", () => {
    const w = world([floor({ ...GRIPPY, rolling: 0.01 })])
      .setPosition(0, R, 0)
      .setVelocity(0.5, 0, 0)
      .setSpin(0, 0, -0.5 / R);
    w.advance(1);
    expect(w.vx).toBeCloseTo(0.5 - (5 / 7) * 0.01 * G, 4);

    const still = incline(0.005, { ...GRIPPY, rolling: 0.01 });
    const x0 = still.x;
    still.advance(5);
    expect(Math.abs(still.x - x0)).toBeLessThan(1e-7);
  });

  it("回る床に置いた球は床と一緒に運ばれる方向へ動き出す", () => {
    const frame = new RotorFrame({ angle: 0, omega: 2 });
    const disc = new RevolutionSurface({
      surface: "rotor",
      material: GRIPPY,
      ballRadius: R,
      frame,
      profile: [
        [0, 0],
        [0.3, 0],
      ],
    });
    const w = world([disc]).setPosition(0.1, R, 0);
    w.advance(0.05);
    // θ が増える向き = +z
    expect(w.vz).toBeGreaterThan(0.03);
  });
});

describe("エネルギー", () => {
  const scenes: Record<string, () => BallWorld> = {
    釘の間を落ちる: () => {
      const pins = Array.from({ length: 60 }, (_, i) => ({
        x: ((i % 10) - 4.5) * 0.02 + (Math.floor(i / 10) % 2) * 0.01,
        y: 0.1 + Math.floor(i / 10) * 0.02,
        radius: 0.0009,
      }));
      return world(
        [
          floor(STEEL),
          new PinField({ material: STEEL, pins, ballRadius: 0.0055 }),
          new Plane({ material: STEEL, point: { x: 0, y: 0, z: -0.007 }, normal: { x: 0, y: 0, z: 1 } }),
          new Plane({ material: STEEL, point: { x: 0, y: 0, z: 0.007 }, normal: { x: 0, y: 0, z: -1 } }),
        ],
        { radius: 0.0055 }
      )
        .setPosition(0.003, 0.4, 0)
        .setVelocity(0.4, 0, 0.3);
    },
    止まったルーレット: () =>
      world(wheelColliders(new RotorFrame({ angle: 0.2, omega: 0 })))
        .setPosition(0.32, 0.075, 0)
        .setVelocity(0, 0, 2.5),
    すり鉢: () =>
      world([new RevolutionSurface({ surface: "dish", material: STEEL, ballRadius: R, profile: bowlProfile(0.2) })])
        .setPosition(0.1, 0.1, 0)
        .setVelocity(0, 0, 1.2),
    V字の壁: () =>
      world([
        new WallChain({
          material: { ...STEEL, restitution: 0.9 },
          ballRadius: R,
          points: [
            [-0.1, 0.1],
            [0, 0],
            [0.1, 0.1],
          ],
        }),
      ])
        .setPosition(0.02, 0.2, 0)
        .setSpin(0, 0, 200),
  };

  for (const [name, create] of Object.entries(scenes)) {
    it(`動く面がなければ増えない: ${name}`, () => {
      const w = create();
      let previous = w.energy;
      let worst = 0;
      for (let i = 0; i < 20000; i++) {
        w.advance(1 / 4000);
        worst = Math.max(worst, w.energy - previous);
        previous = w.energy;
      }
      expect(w.finite).toBe(true);
      // 1 ステップあたり 1e-7 J/kg = 10 nm の持ち上がり相当
      expect(worst).toBeLessThan(1e-7);
      expect(w.events.length).toBeGreaterThan(name === "すり鉢" ? 0 : 3);
    });
  }
});

describe("回転面", () => {
  it("すり鉢の周回がなめらかで、余計な衝突も数値的な減速もない", () => {
    const bowlR = 0.3;
    const angle = 0.8;
    const rho = bowlR - R;
    const speed = Math.sqrt(G * rho * Math.sin(angle) * Math.tan(angle));
    const w = world([
      new RevolutionSurface({ surface: "track", material: LOSSLESS, ballRadius: R, profile: bowlProfile(bowlR, 200) }),
    ])
      .setPosition(rho * Math.sin(angle), bowlR - rho * Math.cos(angle), 0)
      .setVelocity(0, 0, speed);
    const e0 = w.energy;
    let minR = Infinity;
    let maxR = 0;
    for (let i = 0; i < 2400; i++) {
      w.advance(1 / 240);
      const r = Math.hypot(w.x, w.z);
      minR = Math.min(minR, r);
      maxR = Math.max(maxR, r);
    }
    expect(w.events).toHaveLength(0);
    expect(maxR - minR).toBeLessThan(0.003);
    expect(w.energy / e0).toBeGreaterThan(0.99);
    expect(w.energy).toBeLessThanOrEqual(e0 + 1e-9);
  });

  it("速い球も外周で弾まずに回る", () => {
    const w = world(wheelColliders(new RotorFrame({ angle: 0, omega: 0 })))
      .setPosition(0.352 - R, 0.085, 0)
      .setVelocity(0, 0, 5);
    w.advance(1);
    // 上下に落ち着くまでの小さな当たりだけ
    expect(w.events.filter(e => e.time > 0.4)).toHaveLength(0);
    expect(Math.hypot(w.x, w.z)).toBeGreaterThan(0.33);
  });

  it("凹んだ角では両方の面に触れて止まる", () => {
    const w = world([
      new WallChain({
        material: { ...STEEL, rolling: 0.05 },
        ballRadius: R,
        points: [
          [0, 0.1],
          [0, 0],
          [0.1, 0],
        ],
      }),
    ])
      .setPosition(0.02, 0.03, 0)
      .setVelocity(-0.5, 0, 0);
    w.advance(4);
    expect(w.y).toBeCloseTo(R, 5);
    expect(w.x).toBeGreaterThan(R - 1e-6);
  });
});

describe("すり抜け", () => {
  it("6 m/s の小さな球が 1.5 mm の釘・壁・仕切りを抜けない", () => {
    const radius = 0.005;
    const rng = createSeededRng(1);
    for (let i = 0; i < 300; i++) {
      const kind = i % 3;
      const target: Collider =
        kind === 0
          ? new PinField({ material: STEEL, pins: [{ x: 0, y: 0, radius: 0.00075 }], ballRadius: radius })
          : kind === 1
            ? new WallChain({
                material: STEEL,
                ballRadius: radius,
                points: [
                  [0, -0.02],
                  [0, 0.02],
                ],
              })
            : new Capsules({
                material: STEEL,
                items: [{ from: { x: 0, y: -0.02, z: 0 }, to: { x: 0, y: 0.02, z: 0 }, radius: 0.00075 }],
              });
      const w = world([target], { radius, gravity: 0 })
        .setPosition(-0.03 - randomRange(rng, 0, 0.002), randomRange(rng, -0.002, 0.002), 0)
        .setVelocity(6, 0, 0);
      let passed = false;
      for (let k = 0; k < 40; k++) {
        w.advance(1 / 4000);
        passed ||= w.x > 0 && Math.abs(w.y) < 0.005;
      }
      expect(passed).toBe(false);
      expect(w.events.length).toBe(1);
    }
  });

  it("盤と逆向きに 6 m/s で突っ込んでも仕切りを抜けず、床下へ落ちない", () => {
    const rng = createSeededRng(7);
    for (let i = 0; i < 40; i++) {
      const frame = new RotorFrame({ angle: randomAngle(rng), omega: -4 });
      const a = randomAngle(rng);
      const w = world(wheelColliders(frame), { radius: 0.0065 })
        .setPosition(0.15 * Math.cos(a), 0.03, 0.15 * Math.sin(a))
        .setVelocity(-6 * Math.sin(a), -1, 6 * Math.cos(a));
      let low = Infinity;
      for (let k = 0; k < 480; k++) {
        w.advance(1 / 240);
        if (Math.hypot(w.x, w.z) < 0.35) {
          low = Math.min(low, w.y);
        }
      }
      expect(low).toBeGreaterThan(-0.006 + 0.0065 - 1e-5);
    }
  });
});

describe("穴のある皿", () => {
  const HOLES = 5;
  const dish = (frame?: RotorFrame, ripple = 0.0015, rolling = 0.002) =>
    new HoledDish({
      surface: "dish",
      material: { ...STEEL, rolling },
      ballRadius: 0.0055,
      frame,
      profile: [
        [0, 0.006],
        [0.03, 0.003],
        [0.05, 0],
        [0.07, 0.004],
        [0.1, 0.018],
        [0.11, 0.04],
      ],
      holes: { count: HOLES, ringRadius: 0.05, radius: 0.0075 },
      ripple: ripple > 0 ? { height: ripple, ringRadius: 0.05, halfWidth: 0.018 } : undefined,
    });

  it("穴の中心の上に置くと抜け落ちる", () => {
    const d = dish();
    const w = world([d], { radius: 0.0055 }).setPosition(0.05, 0.02, 0);
    w.advance(0.3);
    expect(w.y).toBeLessThan(-0.1);
    expect(w.events).toHaveLength(0);
  });

  it("縁に支えられて傾き、縁を回り込んで落ちる", () => {
    const d = dish(undefined, 0);
    const w = world([d], { radius: 0.0055 }).setPosition(0.05, 0.0056, 0.0072);
    expect(d.nearestHole(w.x, w.z)).toBe(0);
    let rim = false;
    let y = Infinity;
    for (let i = 0; i < 400 && w.y > -0.02; i++) {
      w.advance(1 / 1000);
      rim ||= w.touching("rim");
      y = w.y;
    }
    expect(rim).toBe(true);
    expect(y).toBeLessThan(-0.01);
  });

  it("球より小さい穴なら縁の輪に乗って止まる", () => {
    const radius = 0.0055;
    const d = new HoledDish({
      surface: "dish",
      material: { ...STEEL, rolling: 0.02 },
      ballRadius: radius,
      profile: [
        [0, 0],
        [0.1, 0],
      ],
      holes: { count: 4, ringRadius: 0.05, radius: 0.004 },
    });
    const w = world([d], { radius }).setPosition(0.0505, 0.008, 0.0003);
    w.advance(3);
    expect(w.y).toBeCloseTo(Math.sqrt(radius ** 2 - 0.004 ** 2), 4);
    expect(d.distanceToHole(w.x, w.z)).toBeLessThan(1e-4);
  });

  it("面から縁へ移るとき、距離と法線が連続している", () => {
    const d = dish();
    const reach = 0.02;
    let dist = 0;
    let normal = [0, 0, 0];
    const sink = {
      add: (value: number, nx: number, ny: number, nz: number) => {
        if (value < dist) {
          dist = value;
          normal = [nx, ny, nz];
        }
      },
      attach: () => {},
      label: () => {},
    };
    const probe = (x: number, z: number) => {
      dist = Infinity;
      d.query(x, 0.0065, z, reach, sink);
      return { dist, normal };
    };
    let worstDist = 0;
    let worstNormal = 0;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      let previous = probe(0.05 + 0.001 * Math.cos(a), 0.001 * Math.sin(a));
      for (let s = 0.00102; s < 0.012; s += 0.00002) {
        const next = probe(0.05 + s * Math.cos(a), s * Math.sin(a));
        worstDist = Math.max(worstDist, Math.abs(next.dist - previous.dist));
        worstNormal = Math.max(worstNormal, Math.hypot(...next.normal.map((n, i) => n - previous.normal[i])));
        previous = next;
      }
    }
    expect(worstDist).toBeLessThan(5e-5);
    expect(worstNormal).toBeLessThan(0.05);
  });

  it("うねりがあれば穴の間で止まれず、必ずどこかの穴に落ちる", () => {
    const rng = createSeededRng(3);
    const counts = Array.from({ length: HOLES }, () => 0);
    for (let i = 0; i < 100; i++) {
      const d = dish(new RotorFrame({ angle: randomAngle(rng), omega: 0.6 }), 0.0015, 0.01);
      const w = world([d], { radius: 0.0055 })
        .setPosition(0.095, 0.03, 0)
        .setVelocity(randomRange(rng, -0.1, 0.1), 0, randomRange(rng, -0.9, -0.7));
      while (w.y > -0.01 && w.time < 40) {
        w.advance(1 / 240);
      }
      expect(w.time).toBeLessThan(40);
      counts[d.nearestHole(w.x, w.z)] += 1;
    }
    expect(Math.min(...counts)).toBeGreaterThan(5);
  });
});

describe("穴のまわりの座ぐり", () => {
  const RADIUS = 0.0055;
  const HOLE = { count: 5, ringRadius: 0.06, radius: 0.006 };
  const SINK = { radius: 0.022, depth: 0.004, flatness: 0.4 };
  const sunken = (material: Material, sink = SINK) =>
    new HoledDish({
      surface: "dish",
      material,
      ballRadius: RADIUS,
      profile: Array.from({ length: 101 }, (_, i): Point2 => [0.02 + i * 0.001, 5 * (0.02 + i * 0.001 - 0.068) ** 2]),
      holes: HOLE,
      ripple: { height: 0.0012, ringRadius: 0.068, halfWidth: 0.034 },
      countersink: sink,
    });
  const nearest = (d: HoledDish, x: number, y: number, z: number, reach = RADIUS * 1.05) => {
    let dist = Infinity;
    let normal = [0, 0, 0];
    d.query(x, y, z, reach, {
      add: (value, nx, ny, nz) => {
        if (value < dist) {
          dist = value;
          normal = [nx, ny, nz];
        }
      },
      attach: () => {},
      label: () => {},
    });
    return { dist, normal };
  };

  it("面までの距離が、総当たりで探した最近点と一致する", () => {
    const d = sunken(STEEL);
    const rng = createSeededRng(5);
    let checked = 0;
    for (let i = 0; i < 300; i++) {
      const a = randomAngle(rng);
      const offset = randomRange(rng, 0.001, 0.028);
      const x = HOLE.ringRadius + offset * Math.cos(a);
      const z = offset * Math.sin(a);
      const y = d.heightAt(Math.hypot(x, z), Math.atan2(z, x)) + randomRange(rng, 0.004, 0.006);
      let best = Infinity;
      let bx = x;
      let bz = z;
      for (let width = 0.006; width > 1e-6; width *= 0.35) {
        const [cx, cz] = [bx, bz];
        for (let p = -12; p <= 12; p++) {
          for (let q = -12; q <= 12; q++) {
            const px = cx + (p / 12) * width;
            const pz = cz + (q / 12) * width;
            if (Math.hypot(px - HOLE.ringRadius, pz) < HOLE.radius) continue;
            const value = Math.hypot(px - x, d.heightAt(Math.hypot(px, pz), Math.atan2(pz, px)) - y, pz - z);
            if (value < best) [best, bx, bz] = [value, px, pz];
          }
        }
      }
      if (best > RADIUS) continue;
      checked++;
      expect(Math.abs(nearest(d, x, y, z).dist - best)).toBeLessThan(2e-6);
    }
    expect(checked).toBeGreaterThan(100);
  });

  it("皿・座ぐり・穴の縁を通して、距離と法線が途切れない", () => {
    const d = sunken(STEEL);
    let worstDist = 0;
    let worstNormal = 0;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      // 面に触れて転がる球の中心がたどる高さに沿って、外から穴の上まで動かす
      let y = 0.02;
      let previous = { dist: 0, normal: [0, 0, 0] };
      for (let s = 0.026; s > 0.0015; s -= 0.00002) {
        const x = HOLE.ringRadius + s * Math.cos(a);
        const z = s * Math.sin(a);
        for (let it = 0; it < 8; it++) y -= Math.min(nearest(d, x, y, z, 0.007).dist, 0.0068) - RADIUS;
        const next = nearest(d, x, y, z, 0.007);
        if (s < 0.0259) {
          worstDist = Math.max(worstDist, Math.abs(next.dist - previous.dist));
          worstNormal = Math.max(worstNormal, Math.hypot(...next.normal.map((n, i) => n - previous.normal[i])));
        }
        previous = next;
      }
    }
    expect(worstDist).toBeLessThan(2e-5);
    expect(worstNormal).toBeLessThan(0.02);
  });

  it("止まった皿ではエネルギーが増えず、回りながら下りるだけなら衝突も起きない", () => {
    const d = sunken({ ...STEEL, restitution: 0.8, friction: 0.4, rolling: 0.01 });
    let longest = 0;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const s = 0.015;
      const x = HOLE.ringRadius + s * Math.cos(a);
      const z = s * Math.sin(a);
      let y = d.heightAt(Math.hypot(x, z), Math.atan2(z, x)) + RADIUS * 1.2;
      for (let it = 0; it < 30; it++) y -= Math.min(nearest(d, x, y, z, 0.007).dist, 0.0068) - RADIUS;
      // 円に近い軌道になる速さで、転がりの条件を満たして放す
      const speed = 0.17;
      const [vx, vz] = [-speed * Math.sin(a), speed * Math.cos(a)];
      const w = world([d], { radius: RADIUS, maxStep: 1 / 2400 })
        .setPosition(x, y, z)
        .setVelocity(vx, 0, vz)
        .setSpin(vz / RADIUS, 0, -vx / RADIUS);
      let energy = w.energy;
      let turned = 0;
      let previous = a;
      while (w.time < 6 && d.distanceToHole(w.x, w.z) > 0.0065) {
        w.advance(1 / 480);
        expect(w.energy).toBeLessThan(energy + 1e-6);
        energy = w.energy;
        const angle = Math.atan2(w.z, w.x - HOLE.ringRadius);
        turned += angle - previous - Math.round((angle - previous) / (Math.PI * 2)) * Math.PI * 2;
        previous = angle;
      }
      expect(w.time).toBeLessThan(6);
      expect(w.events).toHaveLength(0);
      longest = Math.max(longest, Math.abs(turned));
    }
    expect(longest).toBeGreaterThan(Math.PI * 2);
  });

  it("速い球でも面を突き抜けない", () => {
    const d = sunken({ ...STEEL, restitution: 0.8 });
    const rng = createSeededRng(6);
    for (let i = 0; i < 60; i++) {
      const a = randomAngle(rng);
      const s = randomRange(rng, 0.009, 0.02);
      const w = world([d], { radius: RADIUS, maxStep: 1 / 2400 })
        .setPosition(HOLE.ringRadius + s * Math.cos(a), 0.02, s * Math.sin(a))
        .setVelocity(randomRange(rng, -1, 1), -3, randomRange(rng, -1, 1));
      for (let k = 0; k < 200; k++) {
        w.advance(1 / 1000);
        const r = Math.hypot(w.x, w.z);
        if (r > 0.115 || r < 0.025 || d.distanceToHole(w.x, w.z) < HOLE.radius) break;
        expect(w.y - d.heightAt(r, Math.atan2(w.z, w.x))).toBeGreaterThan(RADIUS - 1e-4);
      }
    }
  });

  it("隣と重なる座ぐりや、球より急なくぼみは作れない", () => {
    expect(() => sunken(STEEL, { ...SINK, radius: 0.04 })).toThrow();
    expect(() => sunken(STEEL, { radius: 0.014, depth: 0.005, flatness: 1 })).toThrow();
  });
});

describe("回転対称性", () => {
  it("盤の初期位相を 1 ポケット分ずらすと、同じ軌跡で番号だけがずれる", () => {
    const P = 37;
    const run = (shift: number) => {
      const frame = new RotorFrame({ angle: 0.123 + (shift * Math.PI * 2) / P, omega: -3, decay: 0.05 });
      const colliders = wheelColliders(frame, P);
      const w = world(colliders).setPosition(0.2, 0.03, 0).setVelocity(-0.3, 0, 1.2);
      w.advance(0.5);
      const frets = colliders.find(c => c instanceof RadialFrets);
      return { w, slot: frets instanceof RadialFrets ? frets.slotAt(w.x, w.z) : -1 };
    };
    const base = run(0);
    const shifted = run(5);
    expect(base.w.events.length).toBeGreaterThan(2);
    expect(shifted.w.x).toBeCloseTo(base.w.x, 6);
    expect(shifted.w.z).toBeCloseTo(base.w.z, 6);
    expect((base.slot - shifted.slot + P) % P).toBe(5);
  });
});

describe("風車", () => {
  const options = {
    material: STEEL,
    center: [0, 0] as Point2,
    blades: 4,
    radius: 0.02,
    hubRadius: 0.004,
    halfThickness: 0.0008,
  };

  it("球に押されて回り、角運動量とエネルギーのつじつまが合う", () => {
    const mill = new Windmill({ ...options, inertia: 5e-7, angle: 0.4 });
    const w = world([mill], { radius: 0.0055, gravity: 0 }).setPosition(0.013, 0.04, 0).setVelocity(0, -1.5, 0);
    const angular = () => w.mass * (w.x * w.vy - w.y * w.vx + 0.4 * w.radius ** 2 * w.wz) + mill.inertia * mill.omega;
    const kinetic = () => w.mass * w.energy + 0.5 * mill.inertia * mill.omega ** 2;
    const l0 = angular();
    const e0 = kinetic();
    w.advance(0.06);
    expect(w.events.length).toBeGreaterThan(0);
    expect(mill.omega).toBeLessThan(-5);
    // 接触が続く間の力の作用点は 1 サブステップ分ずれるので、0.1% まで許す
    expect(Math.abs(angular() / l0 - 1)).toBeLessThan(1e-3);
    expect(kinetic()).toBeLessThan(e0);
  });

  it("一定の速さで回る風車は球を弾き飛ばす", () => {
    const mill = new Windmill({ ...options, omega: 30 });
    const w = world([mill], { radius: 0.0055 }).setPosition(0.012, 0.03, 0);
    w.advance(0.15);
    expect(mill.omega).toBe(30);
    expect(mill.angle).toBeCloseTo(4.5, 9);
    expect(w.events.length).toBeGreaterThan(0);
  });
});

describe("止まっている球", () => {
  it("壁に真横へ押し出されても壊れない", () => {
    const wall = new Plane({ material: STEEL, point: { x: 0, y: 0, z: 0 }, normal: { x: 1, y: 0, z: 0 } });
    const w = world([wall], { gravity: 0 }).setPosition(R * 0.99, 0, 0);
    w.advance(0.01);
    expect(w.finite).toBe(true);
    expect(w.x).toBeCloseTo(R, 6);
  });

  it("隅に落ちて動かなくなるまで壊れない", () => {
    const material: Material = { ...STEEL, rolling: 0 };
    const half = 0.012;
    const box = [floor(material)];
    for (const side of [-1, 1]) {
      box.push(
        new Plane({ material, point: { x: -side * half, y: 0, z: 0 }, normal: { x: side, y: 0, z: 0 } }),
        new Plane({ material, point: { x: 0, y: 0, z: -side * half }, normal: { x: 0, y: 0, z: side } })
      );
    }
    const rng = createSeededRng(17);
    for (let i = 0; i < 12; i++) {
      const w = world(box)
        .setPosition(randomRange(rng, -0.003, 0.003), 0.05, randomRange(rng, -0.003, 0.003))
        .setVelocity(randomRange(rng, -0.4, 0.4), 0, randomRange(rng, -0.4, 0.4));
      w.advance(4);
      expect(w.finite).toBe(true);
    }
  });
});

describe("円弧の壁", () => {
  it("内側を滑る球が弾まずにレールをたどる", () => {
    const arc = new WallArc({ material: { ...LOSSLESS }, center: [0, 0], radius: 0.2, from: 0, to: Math.PI });
    const w = world([arc], { radius: 0.0055 })
      .setPosition(0.2 - 0.0055, 0, 0)
      .setVelocity(0, 5, 0);
    const e0 = w.energy;
    w.advance(0.06);
    expect(Math.hypot(w.x, w.y)).toBeCloseTo(0.2 - 0.0055, 5);
    expect(w.events).toHaveLength(0);
    expect(w.energy / e0).toBeCloseTo(1, 6);
  });
});

describe("再現性と速さ", () => {
  const spin = (seed: number) => {
    const rng = createSeededRng(seed);
    const w = world(wheelColliders(new RotorFrame({ angle: randomAngle(rng), omega: -3, decay: 0.03 })), {
      drag: 0.02,
    })
      .setPosition(0.352 - R, 0.085, 0)
      .setVelocity(0, 0, randomRange(rng, 3, 4));
    for (let i = 0; i < 240 * 12; i++) {
      w.advance(1 / 240);
    }
    return w;
  };

  it("同じ種なら完全に同じ、違う種なら違う結果になる", () => {
    const a = spin(11);
    const b = spin(11);
    expect([a.x, a.y, a.z, a.qw]).toEqual([b.x, b.y, b.z, b.qw]);
    expect(a.events).toEqual(b.events);
    expect(spin(12).x).not.toBe(a.x);
  });

  it("ルーレット 1 回分の計算が十分速い", () => {
    spin(1);
    const start = performance.now();
    let substeps = 0;
    for (let i = 0; i < 10; i++) {
      substeps += spin(i).substeps;
    }
    const seconds = (performance.now() - start) / 1000;
    console.info(`${(substeps / seconds / 1e6).toFixed(2)}M substeps/s, ${(seconds * 100).toFixed(1)} ms/spin`);
    // 実測の目標は 1M/s。CI の混雑で落ちないよう、ここでは桁だけを見る
    expect(substeps / seconds).toBeGreaterThan(2e5);
  });
});
