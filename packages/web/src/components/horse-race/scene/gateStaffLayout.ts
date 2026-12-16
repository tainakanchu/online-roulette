import * as THREE from "three";

export const attendantPhase = (index: number) => 0.58 + 2.4 * index;

/** Positions relative to the gate. Keep the wing staff first so they keep
 * the same build and stance when the field size changes. */
export function gateStaffLayout(lanes: number[], laneWidth: number, halfWidth: number) {
  const staff: THREE.Matrix4[] = [];
  if (!lanes.length) return staff;
  function stand(x: number, z: number, yaw: number, floor = 0) {
    staff.push(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, floor, z));
  }
  const left = lanes[0] + laneWidth / 2;
  const right = lanes[lanes.length - 1] - laneWidth / 2;
  // One official watches the starter. The others check the last stalls,
  // one from the non-slip deck at the rear of the frame.
  const clearance = halfWidth - Math.abs(left);
  // The near guide needs a view around the tyre. Leave room for both
  // shoulders on a narrow start. Stagger the far pair along the sill so
  // the radio operator can watch the starter clear of the rear guide.
  if (clearance > 1.95) stand(1.23, left + Math.min(1.875, clearance - 0.55), 1.2);
  if (halfWidth - Math.abs(left) > 1.49) stand(-3.42, left + 0.74, 1.27, 0.487);
  if (halfWidth - Math.abs(right) > 2.04) stand(1.19, right - 1.22, Math.PI - 1.43);
  if (halfWidth - Math.abs(right) > 2.19) stand(-0.96, right - 1.45, Math.PI - 1.98);

  // A handler per stall. Pairs stand off the partition, with a clear
  // path behind the wheel and the raised deck to move out together.
  for (const [i, lane] of lanes.entries()) {
    const pair = i % 2 === 0 ? 1 : -1;
    const yaw = Math.PI / 2 + 0.21 * Math.sin(attendantPhase(staff.length));
    stand(-4.45 + 0.31 * pair + 0.08 * Math.sin(i), lane - pair * 0.22 * laneWidth, yaw);
  }
  // On a short field there is room to marshal each file past the
  // outside wheel. Reserve the entire walk and a shoulder at the rail.
  if (halfWidth - Math.abs(left) > 3.46) stand(-4.72, left + 1.32, 1.28);
  if (halfWidth - Math.abs(right) > 3.46) stand(-4.57, right - 1.91, 1.8);
  return staff;
}
