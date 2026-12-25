import * as THREE from "three";
import type { JockeyPoseInput } from "./jockeyPose";
import { reinProfile } from "./neckSurface";

export const BIT_RING = { x: 0.533, y: -0.081, z: 0.124, radius: 0.027 } as const;
const REIN_ANCHOR = [
  BIT_RING.x - BIT_RING.radius * Math.SQRT1_2,
  BIT_RING.y - BIT_RING.radius * Math.SQRT1_2,
  BIT_RING.z,
];

// A shallow crown on each face catches a narrow reflection as the flat
// 16 mm strap rolls. The rubber near the hand is slightly thicker.
// Each entry holds the section position and corresponding outward normal.
const section = [
  [1, 0, 1, 0],
  [0.91, 0.84, 0.58, 0.815],
  [0.72, 1, 0.105, 0.9945],
  [0, 1.14, 0, 1],
  [-0.72, 1, -0.105, 0.9945],
  [-0.91, 0.84, -0.58, 0.815],
  [-1, 0, -1, 0],
  [-0.91, -0.84, -0.58, -0.815],
  [-0.72, -1, -0.105, -0.9945],
  [0, -1.14, 0, -1],
  [0.72, -1, 0.105, -0.9945],
  [0.91, -0.84, 0.58, -0.815],
];
// Keep the dense samples at the bit and glove. Subdivide the leather
// across the neck too: a long chord cuts back into the jugular ridge
// even when both its ends rest comfortably on the surface.
const fraction = Array.from({ length: 21 }, (_, i) => i)
  .flatMap(i => (i >= 4 && i < 11 ? [i, i + 1 / 3, i + 2 / 3] : [i]))
  .map(i => 0.5 * (1 - Math.cos((i * Math.PI) / 20)))
  // Support both lips of the moulded rubber socket even when the
  // hand is far forward and the leather runs almost edge-on.
  .concat(0.479, 0.481, 0.487, 0.489)
  .sort((a, b) => a - b);
const gripProfile = fraction.map(t => {
  // The turned lip stands a little proud of the stippled handle.
  if (t <= 0.479) return 1;
  if (t <= 0.487) return 1.68;
  return t <= 0.489 ? 0.47 : 0;
});
const spans = fraction.length - 1;
// Six centreline points per side cover the neck from the glove to the
// point where the leather leaves the hide on the way to the bit.
const shadowRows = [0, 0.14, 0.25, 0.34, 0.42, 0.58].map(t => fraction.findIndex(u => u >= t));
// Ease the rubber out from beneath the curled fingers over the first few cm.
const fingerCurve = fraction.map(t => 76 * t * Math.exp(-28 * t));
const fold = Array.from({ length: 8 }, (_, i) => {
  const a = (Math.min(i + 1, 6) * Math.PI) / 6;
  return {
    forward: i < 6 ? Math.sin(a) * 0.007 : i === 6 ? -0.022 : -0.07,
    out: i < 6 ? Math.cos(a) * 0.007 : -0.002,
    sin: Math.sin(a),
    cos: Math.cos(a),
  };
});
const strapRows = spans + 1 + fold.length;
const bridgeSpans = 8;
// A rolled keeper surrounds both layers of the return. Distances are
// measured on the last tangent, independent of how far the hand reaches.
// [axial offset, section scale, tilt of the normal toward the ring]
const keeper = [
  [-0.0044, 0.74, -1.45],
  [-0.0045, 0.93, -1.09],
  [-0.0035, 1, -0.24],
  [0.0035, 1, 0.24],
  [0.0045, 0.93, 1.09],
  [0.0044, 0.74, 1.45],
].map(([offset, scale, tilt]) => ({ offset, scale, sin: Math.sin(tilt), cos: Math.cos(tilt) }));
const keeperStart = strapRows + bridgeSpans + 1;
const rows = keeperStart + keeper.length;
const n = section.length;
const { lerp, smoothstep } = THREE.MathUtils;

/** Deform a pair of reins in the body frame. Both the slack and its travelling
 * ripple are functions of the current pose, including when scrubbing a replay. */
export class Reins {
  readonly mesh: THREE.Mesh;
  private readonly path = Array.from({ length: spans + 1 }, () => new THREE.Vector3());
  private readonly supports = new Uint8Array(spans + 1);
  private readonly heights = new Float64Array(spans + 1);
  private readonly tangent = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly centre = new THREE.Vector3();
  private readonly positions = new THREE.BufferAttribute(new Float32Array(2 * rows * n * 3), 3);
  private readonly normals = new THREE.BufferAttribute(new Float32Array(2 * rows * n * 3), 3);
  private grip?: Parameters<Reins["pose"]>;

  constructor(
    material: THREE.Material,
    private readonly skin?: THREE.SkinnedMesh,
    private readonly shadow?: THREE.Vector3[]
  ) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", this.positions.setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("normal", this.normals.setUsage(THREE.DynamicDrawUsage));
    const uv: number[] = [],
      indices: number[] = [];
    for (let side = 0; side < 2; side++) {
      for (let row = 0; row < rows; row++) {
        const start = (side * rows + row) * n;
        const distance =
          row >= keeperStart
            ? 1.61 + keeper[row - keeperStart].offset
            : row >= strapRows
              ? 1.23 + (0.24 * (row - strapRows)) / bridgeSpans
              : row <= spans
                ? 1.22 * (1 - fraction[row])
                : row <= spans + 6
                  ? (row - spans) * 0.0037
                  : 0.022 - fold[row - spans - 1].forward;
        for (let j = 0; j < n; j++) {
          const a = start + j,
            b = start + ((j + 1) % n);
          if (row + 1 !== strapRows && row + 1 !== keeperStart && row + 1 < rows) {
            indices.push(a, b, a + n, b, b + n, a + n);
          }
          uv.push(2 + distance, section[j][0]);
        }
      }
    }
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    this.mesh = new THREE.Mesh(g, material);
    // The straps stay between the hands and the nodding poll. A fixed bound
    // lets the renderer cull them without measuring every new pose.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.3, 1.86, 0), 1.5);
  }

  /** Remember the latest grip. The leather of a runner off camera can wait. */
  hold(...grip: Parameters<Reins["pose"]>) {
    this.grip = grip;
  }

  /** Deform the straps for the picture, if the grip has moved since the last one. */
  settle() {
    if (!this.grip) return;
    this.pose(...this.grip);
    this.grip = undefined;
  }

  // Every vertex moves in every pose. Write into the arrays directly, since
  // setXYZ and a destructured section per vertex took half of the time.
  private writeSection(row: number, grip: number) {
    const { centre, up, normal } = this;
    const positions = this.positions.array,
      normals = this.normals.array;
    const width = 0.008 + grip * 0.001,
      depth = 0.0018 + grip * 0.0013;
    for (let j = 0, k = 3 * row * n; j < n; j++, k += 3) {
      const s = section[j],
        y = s[0] * width,
        z = s[1] * depth;
      positions[k] = centre.x + up.x * y + normal.x * z;
      positions[k + 1] = centre.y + up.y * y + normal.y * z;
      positions[k + 2] = centre.z + up.z * y + normal.z * z;
      normals[k] = up.x * s[2] + normal.x * s[3];
      normals[k + 1] = up.y * s[2] + normal.y * s[3];
      normals[k + 2] = up.z * s[2] + normal.z * s[3];
    }
  }

  private wrapKeeper(start: number, side: number) {
    const { tangent, up, across, centre } = this;
    const positions = this.positions.array,
      normals = this.normals.array;
    for (let i = 0; i < keeper.length; i++) {
      const { offset, scale, sin, cos } = keeper[i];
      centre
        .copy(this.path[spans])
        .addScaledVector(tangent, offset - 0.055)
        .addScaledVector(across, side * 0.0017);
      for (let j = 0, k = 3 * (start + i) * n; j < n; j++, k += 3) {
        const s = section[j];
        const a = 0.00965 * scale * s[0],
          b = 0.00685 * scale * s[1];
        positions[k] = centre.x + a * up.x + b * across.x;
        positions[k + 1] = centre.y + a * up.y + b * across.y;
        positions[k + 2] = centre.z + a * up.z + b * across.z;
        const u = cos * s[2],
          v = cos * s[3];
        normals[k] = up.x * u + across.x * v + tangent.x * sin;
        normals[k + 1] = up.y * u + across.y * v + tangent.y * sin;
        normals[k + 2] = up.z * u + across.z * v + tangent.z * sin;
      }
    }
  }

  // In plan view a loaded rein follows the outer hull of the neck,
  // leaving the last point of contact on a tangent to the bit. The
  // same samples serve both as supports and as the final mesh path.
  private followNeck(side: number) {
    const { path, supports, heights } = this;
    let count = 0;
    for (let i = 0; i <= spans; i++) {
      while (count > 1) {
        const a = supports[count - 2],
          b = supports[count - 1];
        const turn =
          (path[i].z - path[b].z) * (fraction[b] - fraction[a]) - (path[b].z - path[a].z) * (fraction[i] - fraction[b]);
        if (side * turn < 0) break;
        count--;
      }
      supports[count++] = i;
    }
    // A taut string would kink at each support. Round the leather over
    // those points without ever shrinking its clearance. Measure outward
    // displacement from the straight line between the two fixed ends.
    const grip = path[0].z,
      bit = path[spans].z;
    // On the falling side the best contact lies behind the row being
    // written. Keep those support heights separate from the rounded path.
    for (let i = 1; i < count; i++) {
      const b = supports[i];
      heights[i] = side * (path[b].z - lerp(grip, bit, fraction[b]));
    }
    let row = 1,
      from = 0,
      height = 0;
    for (let i = 1; i < count; i++) {
      const b = supports[i],
        to = fraction[b];
      const end = heights[i];
      const slope = (end - height) / (to - from);
      for (; row < spans; row++) {
        const t = fraction[row];
        // Maximise hull(u) - (u-t)²/(2r). The candidate u=t guarantees
        // clearance. On a straight span the optimum is t + r*slope,
        // clamped to the corner when adjacent tangents straddle it.
        // Taper r to zero at the glove and bit so the finish stays taut.
        const r = 1.15 * t * (1 - t);
        const u = t + r * slope;
        if (u > to && b !== spans) break;
        const contact = THREE.MathUtils.clamp(u, from, to);
        const bow = height + slope * (contact - from) - (contact - t) ** 2 / (2 * r);
        path[row].z = lerp(grip, bit, t) + side * bow;
      }
      from = to;
      height = end;
    }
  }

  pose(
    neck: THREE.Group,
    head: THREE.Group,
    hands: readonly [THREE.Vector3, THREE.Vector3],
    motion?: Pick<JockeyPoseInput, "phase" | "speed" | "runOut" | "turnLean">
  ) {
    neck.updateMatrix();
    head.updateMatrix();
    const m = neck.matrix.elements;
    const contact = this.skin && reinProfile(this.skin.geometry);
    const volume = this.skin ? this.skin.morphTargetInfluences![this.skin.morphTargetDictionary!.volume] : 0;
    const frame = this.skin ? this.skin.morphTargetInfluences![this.skin.morphTargetDictionary!.frame] : 0;
    const { path, tangent, up, across, normal, centre } = this;
    const bit = path[spans];
    const running = smoothstep(motion?.speed ?? 0, 2, 15);
    const stride = motion?.phase ?? 0,
      runOut = motion?.runOut ?? 0;
    for (let k = 0; k < 2; k++) {
      const side = k * 2 - 1;
      bit
        .set(REIN_ANCHOR[0], REIN_ANCHOR[1], REIN_ANCHOR[2] * side)
        .applyMatrix4(head.matrix)
        .applyMatrix4(neck.matrix);
      const hand = hands[k];
      // The rider shortens the inside rein and sends one hand a little
      // ahead of the other. Only the unloaded side can carry a deep wave.
      const phase = stride - side * 0.63;
      const distance = hand.distanceTo(bit);
      const draw =
        distance -
        0.5 * (hand.x - hands[1 - k].x) +
        side * (0.19 * (motion?.turnLean ?? 0) + 0.036 * running * Math.sin(stride - 0.57));
      const give = 1 - smoothstep(draw, 0.965, 1.235);
      // For a shallow suspended arc, excess length is 8 * sag² / (3 * span).
      // Letting the horse run on pays out a little more, but sitting up
      // with the hands drawn back takes up that length again.
      const paidOut = runOut * (1 - 0.71 * smoothstep(draw, 1.12, 1.36));
      const excess = 0.00028 + 0.012 * give * give + 0.008 * paidOut * paidOut;
      const slack = Math.sqrt(0.375 * distance * excess);
      for (let row = 0; row < spans; row++) {
        const t = fraction[row],
          sag = 4 * t * (1 - t);
        const p = path[row].lerpVectors(hand, bit, t);
        p.y -= 0.009 * fingerCurve[row] + slack * sag * (1 + 0.18 * give * running * Math.sin(phase - 5.3 * t));

        // The base of the neck blends into the moving shoulder. Use
        // a broad envelope there, then follow the actual neck surface.
        const dx = p.x - m[12],
          dy = p.y - m[13];
        // Project the whole strap point into the nodding, yawing neck.
        // On a bend the cheek can move several centimetres sideways
        // even while the glove stays on the rider's line.
        const along = dx * m[0] + dy * m[1] + p.z * m[2];
        const above = dx * m[4] + dy * m[5] + p.z * m[6];
        const height = (above - 0.023) / Math.max(0.1, 0.373 - 0.246 * along);
        const base = (0.294 - 0.182 * along) * Math.sqrt(Math.max(0, 1 - height * height));
        const width = contact?.sample(along, above, volume, frame) ?? 0;
        // Reserve the half-width of the twisted grip and clearance
        // across the chord between consecutive strap sections.
        // Solve for a lateral offset in body space. The near and far
        // rein move together as the neck turns, without widening the grip.
        const clearance = (Math.max(base, width + 0.016) - side * (dx * m[8] + dy * m[9])) / m[10];
        const bow = 0.011 * fingerCurve[row] + slack * sag * (0.28 + 0.13 * running * Math.sin(phase - t * 3.6));
        const gap = clearance - side * p.z - bow;
        p.z += side * (bow + 0.5 * (gap + Math.sqrt(gap * gap + 0.0001)) * smoothstep(t, 0, 0.076));
      }
      this.followNeck(side);
      if (this.shadow) {
        for (let i = 0; i < shadowRows.length; ++i) this.shadow[k * shadowRows.length + i].copy(path[shadowRows[i]]);
      }
      for (let row = 0; row < strapRows; row++) {
        // An index below zero would be looked up by name, not by position.
        const roll = row > spans ? fold[row - spans - 1] : undefined;
        if (!roll) {
          const t = fraction[row];
          tangent.subVectors(path[Math.min(row + 1, spans)], path[Math.max(row - 1, 0)]).normalize();
          const twist = side * (1 - t) * (1.14 - t + (0.12 + 0.28 * give) * running * Math.sin(phase - 5.8 * t));
          up.set(-tangent.y, tangent.x, 0).normalize().applyAxisAngle(tangent, twist);
          across.crossVectors(tangent, up);
          normal.copy(across);
          centre.copy(path[row]).addScaledVector(across, side * 0.007 * smoothstep(t, 0.88, 1));
        } else {
          // Wrap through the ring and return beneath the load-bearing strap.
          centre
            .copy(bit)
            .addScaledVector(tangent, roll.forward)
            .addScaledVector(across, side * roll.out);
          normal
            .copy(across)
            .multiplyScalar(roll.cos)
            .addScaledVector(tangent, side * roll.sin);
        }
        this.writeSection(k * rows + row, gripProfile[row] ?? 0);
      }
      this.wrapKeeper(k * rows + keeperStart, side);
    }
    // Both reins pass through both hands. The overlapping bridge sits
    // under the thumbs, resting on the crest until the rider sits up.
    const [left, right] = hands;
    centre.lerpVectors(left, right, 0.5);
    const dx = centre.x - m[12],
      dy = centre.y - m[13];
    const crest = 0.33 - 0.2 * (dx * m[0] + dy * m[1]) - (dx * m[4] + dy * m[5]);
    const drop = 0.009 + 0.016 * runOut;
    const arch = 0.5 * (crest - drop + Math.hypot(crest + drop, 0.009));
    for (let i = 0; i <= bridgeSpans; i++) {
      const t = i / bridgeSpans;
      tangent.subVectors(right, left);
      tangent.y += arch * 4 * (1 - 2 * t);
      tangent.normalize();
      up.set(tangent.z, 0, -tangent.x).normalize();
      normal.crossVectors(tangent, up);
      for (let k = 0; k < 2; k++) {
        const side = k * 2 - 1;
        centre.lerpVectors(left, right, t);
        centre.x -= 0.01;
        centre.y += 0.017 + arch * 4 * t * (1 - t);
        centre.addScaledVector(up, side * 0.009 * (1 - 2 * t)).addScaledVector(normal, side * 0.0036);
        this.writeSection(k * rows + strapRows + i, 1);
      }
    }
    this.positions.needsUpdate = this.normals.needsUpdate = true;
  }
}
