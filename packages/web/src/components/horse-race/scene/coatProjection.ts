import * as THREE from "three";
import { NECK_ROOT, NECK_ANGLE, NECK_SECTIONS } from "./horseAnatomy";

// The plate is a 1536 × 1024 right-facing bare thoroughbred. Measurements
// in the bind pose pair landmarks on the sculpt with points on the plate.
// Each row: X, source column, topline Y, source row at topline,
// lowest usable Y, source row at that height.
const stations = [
  [-1.05, 87, 1.57, 360, 1.36, 478],
  [-0.97, 139, 1.7, 247, 1.14, 578],
  [-0.83, 226, 1.82, 199, 0.7, 914],
  [-0.65, 338, 1.88, 166, 0.61, 988],
  [-0.5, 432, 1.86, 167, 0.94, 637],
  [-0.38, 525, 1.83, 189, 1.13, 559],
  [-0.22, 643, 1.8, 216, 1.05, 656],
  [0.035, 820, 1.8, 238, 0.98, 719],
  [0.249, 976, 1.83, 234, 0.95, 744],
  [0.413, 1095, 1.91, 177, 0.95, 737],
  [0.52, 1176, 1.94, 156, 0.73, 878],
  [0.635, 1253, 1.95, 129, 0.59, 985],
  [0.74, 1329, 2.03, 99, 0.87, 753],
  [0.855, 1395, 2.13, 56, 1.07, 663],
  [0.975, 1440, 2.25, 19, 1.23, 592],
  [1.15, 1524, 2.3, 11, 1.73, 251],
];

/** Approximate the light lost in the folds between adjacent muscles.
 * Each occupied cell supplies one surface sample, independent of how
 * densely that part of the model was triangulated. Convex surfaces see
 * no neighbours above their tangent plane and stay fully exposed. Bake
 * once per shared skin, before the shoulder and elbow start moving. */
function coatExposure(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute("position"),
    n = geometry.getAttribute("normal");
  const open = new Float32Array(p.count).fill(1);
  if (!n || !p.count) return open;
  const cell = 0.085;
  const radius2 = (2 * cell) ** 2;
  // Use the rest pose alone. Morph targets span full gallop poses.
  const bounds = new THREE.Box3(),
    vertex = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) bounds.expandByPoint(vertex.fromBufferAttribute(p, i));
  const span = bounds.getSize(new THREE.Vector3());
  const width = Math.ceil(span.x / cell) + 5,
    height = Math.ceil(span.y / cell) + 5;
  const layer = width * height;
  const centres = new Float32Array(4 * layer * (Math.ceil(span.z / cell) + 5));
  const offset = (x: number, y: number, z: number) =>
    4 *
    (Math.floor((x - bounds.min.x) / cell) +
      2 +
      (Math.floor((y - bounds.min.y) / cell) + 2) * width +
      (Math.floor((z - bounds.min.z) / cell) + 2) * layer);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const k = offset(x, y, z);
    centres[k] += x;
    centres[k + 1] += y;
    centres[k + 2] += z;
    centres[k + 3]++;
  }
  for (let k = 0; k < centres.length; k += 4) {
    const count = centres[k + 3];
    if (!count) continue;
    centres[k] /= count;
    centres[k + 1] /= count;
    centres[k + 2] /= count;
  }
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    // The animated leg bones and the poll already cast their own shade.
    if (y <= 0.84 || y >= 2.29) continue;
    const nx = n.getX(i),
      ny = n.getY(i),
      nz = n.getZ(i);
    const origin = offset(x, y, z);
    let covered = 0,
      total = 0;
    for (let dz = -2; dz <= 2; ++dz)
      for (let dy = -2; dy <= 2; ++dy) {
        const line = origin + 4 * (dz * layer + dy * width);
        for (let k = line - 8; k <= line + 8; k += 4) {
          if (!centres[k + 3]) continue;
          const a = centres[k] - x,
            b = centres[k + 1] - y,
            c = centres[k + 2] - z;
          const distance2 = a * a + b * b + c * c;
          if (distance2 >= radius2) continue;
          const weight = 1 - distance2 / radius2;
          // Project the neighbour onto the local hemisphere and ignore
          // tiny offsets from averaging a curved surface.
          const rise = Math.max(0, a * nx + b * ny + c * nz - 0.0015);
          covered += (weight * rise) / Math.sqrt(distance2 + 0.00024);
          total += weight;
        }
      }
    const body = THREE.MathUtils.smoothstep(y, 0.84, 1.13) * (1 - THREE.MathUtils.smoothstep(y, 2.1, 2.29));
    open[i] = 1 - body * Math.min(0.61, (1.8 * covered) / Math.max(1, total));
  }
  return open;
}

/** Preserve the same landmarks as the skin switches LOD or folds under
 * the shoulder. The third coordinate fades around the jaw, belly and legs.
 * The fourth stores local exposure without consuming another attribute. */
export function fitCoatUV(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute("position");
  const projection = new THREE.Float32BufferAttribute(new Float32Array(p.count * 4), 4);
  const exposure = coatExposure(geometry);
  const neck = new THREE.Float32BufferAttribute(new Float32Array(p.count * 4), 4);
  const c = Math.cos(NECK_ANGLE),
    s = Math.sin(NECK_ANGLE);
  const { clamp, lerp, smoothstep } = THREE.MathUtils;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i);
    let j = 1;
    while (j < stations.length - 1 && stations[j][0] < x) j++;
    const a = stations[j - 1],
      b = stations[j];
    const t = clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
    // Interpolate around a common line through the great trochanter
    // and the shoulder. The tucked-up belly cannot pull the ribs down.
    const row = (s: number[]) => {
      const pivot = clamp(1.45, s[4] + 0.08, s[2] - 0.07);
      const mid = clamp(444, s[3] + 52, s[5] - 48);
      return y > pivot ? lerp(mid, s[3], (y - pivot) / (s[2] - pivot)) : lerp(mid, s[5], (pivot - y) / (pivot - s[4]));
    };
    const v = clamp(lerp(row(a), row(b), t), 0, 1024);
    const weight =
      smoothstep(x, -1.042, -0.955) *
      (1 - smoothstep(x, 0.94, 1.13)) *
      smoothstep(y - lerp(a[4], b[4], t), 0.006, 0.138) *
      smoothstep(lerp(a[2], b[2], t) - y, 0.0, 0.114) *
      smoothstep(Math.abs(p.getZ(i)), 0.06, 0.213);
    // Project the neck along its own axis. Attach the jugular groove to
    // the throat so hair follows the flexion even when the head is tucked.
    const dx = x - NECK_ROOT[0],
      dy = y - NECK_ROOT[1];
    const along = dx * c + dy * s,
      across = dy * c - dx * s;
    let k = 1;
    while (k < NECK_SECTIONS.length - 1 && NECK_SECTIONS[k][0] < along) k++;
    const from = NECK_SECTIONS[k - 1],
      to = NECK_SECTIONS[k];
    const f = clamp((along - from[0]) / (to[0] - from[0]), 0, 1);
    const top = lerp(from[1], to[1], f),
      bottom = lerp(from[2], to[2], f);
    const level = clamp((across - bottom) / (top - bottom), 0, 1);
    const u = clamp(0.196 + 0.765 * along - 0.086 * (level - 0.5), 0.04, 0.94);
    const crest = 0.63 + 0.35 * u;
    // Stay inside the rising lower edge of the neck photograph even
    // after the per-horse UV offset and the broad mip used for relief.
    // A sample of the pale backdrop produces a dark rim on both sides.
    const throat = 0.096 + 0.47 * smoothstep(u, 0.255, 0.855);
    const blend =
      smoothstep(along, -0.076, 0.25) *
      (1 - smoothstep(along, 0.76, 0.98)) *
      smoothstep(Math.abs(p.getZ(i)), 0.013, 0.114);
    // Short hairs fan out over the shoulder and quarters. Bake the amount
    // of angular spread into the spare channel beside the neck UVs so
    // both patches stretch with the moving muscle. The shorter spread
    // over the thigh leaves a glint on the smooth top of the croup.
    const front = x > 0;
    const width = front ? (x - 0.62 + 0.33 * (y - 1.45)) / 0.35 : (x + 0.7 + 0.06 * (y - 1.41)) / 0.32;
    const height = front ? (y - 1.45) / 0.46 : (y - 1.41) / 0.338;
    const nap =
      (1 - smoothstep(width * width + height * height, 0.21, 1.48)) *
      smoothstep(Math.abs(p.getZ(i)), 0.075, 0.212) *
      (front ? 1 : 0.56);
    // The plate is a profile. Let the procedural coat carry the throat
    // as it turns away, without revealing the barrel plate underneath.
    const side = blend * smoothstep(level, 0.012, 0.23);
    neck.setXYZW(i, u, lerp(throat, crest, level), side, nap);
    projection.setXYZW(i, lerp(a[1], b[1], t) / 1536, 1 - v / 1024, weight * (1 - blend), exposure[i]);
  }
  geometry.setAttribute("coatProjection", projection);
  geometry.setAttribute("neckProjection", neck);
  return geometry;
}
