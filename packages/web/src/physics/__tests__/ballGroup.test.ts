import { describe, expect, it } from "vitest";
import { BallWorld, type Collider, PinField, Plane, Windmill } from "../ball";
import { BallGroup } from "../ballGroup";
import { createSeededRng, randomRange } from "../rng";

const RADIUS = 0.0055;
const STEEL = { restitution: 0.7, friction: 0.08 };

const createWorld = (gravity: number, colliders: readonly Collider[] = []) =>
  new BallWorld({ radius: RADIUS, gravity, colliders, sharedMovers: true });

const sum = (balls: readonly BallWorld[], pick: (ball: BallWorld) => number) =>
  balls.reduce((total, ball) => total + pick(ball), 0);
const totalEnergy = (balls: readonly BallWorld[]) => sum(balls, ball => ball.energy);
const gapBetween = (a: BallWorld, b: BallWorld) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - 2 * RADIUS;

describe("BallGroup", () => {
  it("bounces a head-on hit with the given restitution", () => {
    const group = new BallGroup({ restitution: 0.7, friction: 0 });
    const a = createWorld(0).setPosition(0, 0, 0).setVelocity(1, 0, 0);
    const b = createWorld(0).setPosition(0.03, 0, 0);
    group.add(a);
    group.add(b);
    group.advance(0.1);
    // 運動量は保たれ、離れる速さは近づく速さの 0.7 倍
    expect(a.vx).toBeCloseTo(0.15, 9);
    expect(b.vx).toBeCloseTo(0.85, 9);
    expect(a.events.concat(b.events).filter(e => e.type === "impact" && e.surface === "ball")).toHaveLength(1);
  });

  it("conserves momentum and angular momentum and never gains energy", () => {
    const rng = createSeededRng(1);
    for (let trial = 0; trial < 200; trial++) {
      const group = new BallGroup(STEEL);
      const balls = [0, 1].map(i =>
        createWorld(0)
          .setPosition(i * 0.02, randomRange(rng, -0.008, 0.008), randomRange(rng, -0.004, 0.004))
          .setVelocity(randomRange(rng, 0.2, 1) * (i ? -1 : 1), randomRange(rng, -0.2, 0.2), 0)
          .setSpin(randomRange(rng, -80, 80), randomRange(rng, -80, 80), randomRange(rng, -80, 80))
      );
      balls.forEach(ball => group.add(ball));
      const momentum = () => [sum(balls, b => b.vx), sum(balls, b => b.vy), sum(balls, b => b.vz)];
      // 軌道の分と自転の分（質量は共通なので省く）。めり込みを戻す距離（1 刻みで進む分まで）だけずれる
      const angular = () => sum(balls, b => b.x * b.vy - b.y * b.vx + 0.4 * RADIUS * RADIUS * b.wz);
      const before = { momentum: momentum(), angular: angular(), energy: totalEnergy(balls) };
      group.advance(0.1);
      momentum().forEach((value, axis) => expect(value).toBeCloseTo(before.momentum[axis], 12));
      expect(Math.abs(angular() - before.angular)).toBeLessThan(6e-4);
      expect(totalEnergy(balls)).toBeLessThanOrEqual(before.energy + 1e-12);
    }
  });

  it("leaves no visible overlap and gains no energy in a crowd falling on nails", () => {
    const rng = createSeededRng(2);
    const pins = Array.from({ length: 5 }, (_, i) => ({ x: (i - 2) * 0.03, y: 0.03, radius: 0.0013 }));
    const colliders = [
      new Plane({
        material: { restitution: 0.4, friction: 0.1, rolling: 0, spin: 0 },
        point: { x: 0, y: 0, z: 0 },
        normal: { x: 0, y: 1, z: 0 },
      }),
      new PinField({ material: { restitution: 0.6, friction: 0.1, rolling: 0, spin: 0 }, pins, ballRadius: RADIUS }),
    ];
    const group = new BallGroup(STEEL);
    const balls = Array.from({ length: 8 }, (_, i) =>
      createWorld(3.4, colliders).setPosition(
        ((i % 4) - 1.5) * 0.013 + randomRange(rng, 0, 1e-3),
        0.07 + (i >> 2) * 0.013,
        0
      )
    );
    balls.forEach(ball => group.add(ball));
    let energy = totalEnergy(balls);
    let hits = 0;
    for (let k = 0; k < 480; k++) {
      group.advance(1 / 240);
      const next = totalEnergy(balls);
      expect(next).toBeLessThanOrEqual(energy + 1e-5);
      energy = next;
      balls.forEach((a, i) => {
        // 見てわかるほどは重ならない（球の直径の 3% 未満）
        for (const b of balls.slice(i + 1)) expect(gapBetween(a, b)).toBeGreaterThan(-3e-4);
        expect(a.y).toBeGreaterThan(RADIUS - 1e-4);
      });
    }
    hits = sum(balls, b => b.events.filter(e => e.type === "impact" && e.surface === "ball").length);
    expect(hits).toBeGreaterThan(5);
  });

  it("damps and turns a shared windmill once per step, however many balls share it", () => {
    const spin = (count: number) => {
      const windmill = new Windmill({
        material: { restitution: 0.4, friction: 0.1, rolling: 0, spin: 0 },
        center: [0, 0],
        blades: 4,
        radius: 0.0145,
        hubRadius: 0.004,
        halfThickness: 0.0009,
        omega: 10,
        inertia: 5e-7,
        damping: 0.6,
      });
      const group = new BallGroup({ ...STEEL, movers: [windmill] });
      // 風車には触れない遠くを漂わせる
      for (let i = 0; i < count; i++) group.add(createWorld(0, [windmill]).setPosition(1 + i, 1, 0));
      for (let k = 0; k < 240; k++) group.advance(1 / 240);
      return windmill;
    };
    const alone = spin(1);
    const crowd = spin(5);
    expect(crowd.omega).toBeCloseTo(alone.omega, 9);
    expect(crowd.angle).toBeCloseTo(alone.angle, 9);
    expect(alone.omega).toBeCloseTo(10 * Math.exp(-0.6), 2);
  });

  it("moves a single ball exactly like a world of its own steps", () => {
    const group = new BallGroup(STEEL);
    const ball = createWorld(9.81).setPosition(0, 1, 0).setVelocity(0.3, 0, 0);
    group.add(ball);
    group.advance(0.2);
    expect(ball.y).toBeCloseTo(1 - 0.5 * 9.81 * 0.04, 9);
    expect(ball.x).toBeCloseTo(0.06, 12);
    expect(ball.time).toBeCloseTo(0.2, 12);
  });

  it("puts a ball that joins late on the clock of the group", () => {
    const group = new BallGroup(STEEL);
    group.advance(0.5);
    const ball = createWorld(0);
    group.add(ball);
    expect(ball.time).toBeCloseTo(0.5, 12);
    group.remove(ball);
    expect(group.balls).toHaveLength(0);
    expect(() => {
      group.add(ball);
      group.add(new BallWorld({ radius: RADIUS * 2, colliders: [] }));
    }).toThrow();
  });
});
