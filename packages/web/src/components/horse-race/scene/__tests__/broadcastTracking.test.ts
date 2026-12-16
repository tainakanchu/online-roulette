import { expect, it } from "vitest";
import { Vector3 } from "three";
import { panBroadcast, primeBroadcast, zoomBroadcast } from "../broadcastTracking";

it.each([30, 60, 120])("別の撮影台も最初のコマから馬群と同じ速さで追う（%i fps）", fps => {
  const dt = 1 / fps;
  const velocity = new Vector3(17, 0.2, -2);
  const look = new Vector3();
  const aim = new Vector3(190, 1.5, 9.7);
  const initial = primeBroadcast(look, aim, aim.clone().addScaledVector(velocity, dt), 6, 6 - dt, dt);
  expect(initial).toBeCloseTo(6.117, 8);
  let fov = initial!;
  for (let i = 0; i < 12; i++) {
    const prior = look.clone();
    aim.addScaledVector(velocity, dt);
    panBroadcast(look, aim, velocity, dt);
    expect(look.distanceTo(prior.addScaledVector(velocity, dt))).toBeLessThan(1e-10);
    expect(look.distanceTo(aim.clone().addScaledVector(velocity, -0.04))).toBeLessThan(1e-10);
    fov = zoomBroadcast(fov, 6 - i * dt, 6 - (i + 1) * dt, dt);
    expect(fov).toBeCloseTo(6.117 - (i + 1) * dt, 8);
  }
});

it("シークや長い中断を追走とみなさず、急なズームは抑える", () => {
  const aim = new Vector3(20, 2, 4),
    look = aim.clone();
  for (const dt of [0, 1 / 60, 0.25]) {
    const previous = dt === 1 / 60 ? new Vector3() : aim;
    expect(primeBroadcast(look, previous, aim, 2, 2, dt)).toBeUndefined();
    expect(look).toEqual(aim);
  }
  expect(primeBroadcast(look, aim, aim, 2, 3, 1 / 60)).toBeCloseTo(1.92);
});

// 同じ1秒間の馬群を、異なる描画間隔で追う。画角は毎秒0.25度だけ絞る。
function track(intervals: number[]) {
  const aim = new Vector3(20, 2, -3);
  const look = aim.clone();
  const velocity = new Vector3(17, 0.2, -2);
  let target = 2,
    fov = target;
  for (const dt of intervals) {
    aim.addScaledVector(velocity, dt);
    panBroadcast(look, aim, velocity, dt);
    const previous = target;
    target -= 0.25 * dt;
    fov = zoomBroadcast(fov, previous, target, dt);
  }
  return { look, fov };
}

it("描画間隔が変動しても60fpsのパンと望遠の構図を保つ", () => {
  const reference = track(Array(60).fill(1 / 60));
  expect(37 - reference.look.x).toBeCloseTo(0.68, 2);
  expect(reference.fov).toBeCloseTo(1.779, 3);
  for (const intervals of [
    Array(30).fill(1 / 30),
    Array(120).fill(1 / 120),
    [0.01, 0.03, 0.16, 0.01, 0.09, 0.3, 0, 0.4],
  ]) {
    const result = track(intervals);
    expect(result.look.distanceTo(reference.look)).toBeLessThan(1e-10);
    expect(result.fov).toBeCloseTo(reference.fov, 10);
  }
});

it("経過時間ゼロでは停止し、カット先から再開しても以前の動きを残さない", () => {
  const look = new Vector3(1, 2, 3);
  const aim = new Vector3(64, 2, 4);
  panBroadcast(look, aim, new Vector3(17, 0, 0), 0);
  expect(look).toEqual(new Vector3(1, 2, 3));
  expect(zoomBroadcast(3, 3, 7, 0)).toBe(3);
  look.copy(aim);
  panBroadcast(look, aim, new Vector3(), 1 / 30);
  expect(look).toEqual(aim);
  expect(zoomBroadcast(7, 7, 7, 1 / 30)).toBe(7);
});
