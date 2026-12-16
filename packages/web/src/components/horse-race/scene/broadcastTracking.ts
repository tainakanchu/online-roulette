import type { Vector3 } from "three";

// 従来の60fpsでの追従遅れを保つ。ズームはパンより緩やかに追う。
const PAN_SECONDS = 0.04;
const ZOOM_SECONDS = 0.117;

// A second tripod is already following the field when it goes on air.
// Start one interval back, at the steady-state lag of each lens control.
// The ordinary integrator then advances it once, including on the cut.
export function primeBroadcast(
  lookAt: Vector3,
  previousAim: Vector3,
  aim: Vector3,
  previousFov: number,
  fov: number,
  dt: number
) {
  if (dt < 0.001 || dt > 0.065 || previousAim.distanceToSquared(aim) > (40 * dt) ** 2) return;
  lookAt
    .subVectors(previousAim, aim)
    .multiplyScalar(PAN_SECONDS / dt)
    .add(previousAim);
  // A horse entering the framing margin can change the target zoom abruptly.
  const offset = ((previousFov - fov) * ZOOM_SECONDS) / dt;
  const limit = previousFov * 0.04;
  return previousFov + Math.max(-limit, Math.min(limit, offset));
}

// フレーム内で狙いが等速移動するとして、一次遅れを積分する。
// 終点を固定して lerp すると、描画間隔が長いほど馬に追いつき過ぎる。
function lagSeconds(dt: number, tau: number, blend: number) {
  return tau * blend - dt * (1 - blend);
}

export function panBroadcast(lookAt: Vector3, aim: Vector3, aimVelocity: Vector3, dt: number) {
  if (dt <= 0) return;
  const blend = -Math.expm1(-dt / PAN_SECONDS);
  lookAt.lerp(aim, blend).addScaledVector(aimVelocity, -lagSeconds(dt, PAN_SECONDS, blend));
}

export function zoomBroadcast(current: number, previousTarget: number, target: number, dt: number) {
  if (dt <= 0) return current;
  const blend = -Math.expm1(-dt / ZOOM_SECONDS);
  const velocity = (target - previousTarget) / dt;
  return current + (target - current) * blend - velocity * lagSeconds(dt, ZOOM_SECONDS, blend);
}
