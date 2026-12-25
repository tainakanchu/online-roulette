import * as THREE from "three";
import { NECK_ANGLE, NECK_ROOT } from "./horseAnatomy";

const c = Math.cos(NECK_ANGLE),
  s = Math.sin(NECK_ANGLE);
type Sample = (pixel: number, z: number, a: number, b: number, d: number, u: number, v: number, w: number) => void;

/** Sample one side of the neck in its nodding plane. Retain barycentric
 * coordinates for the coat, poll normals and the shape of each runner. */
export function projectNeck(geometry: THREE.BufferGeometry, size: number, span: number, end: number, visit: Sample) {
  const p = geometry.getAttribute("position"),
    index = geometry.index;
  const step = size / span;
  const project = (i: number, v: THREE.Vector2) => {
    const x = p.getX(i) - NECK_ROOT[0],
      y = p.getY(i) - NECK_ROOT[1];
    v.set((x * c + y * s - end) * step + size - 0.5, (y * c - x * s) * step + size / 2 - 0.5);
  };
  const a = new THREE.Vector2(),
    b = new THREE.Vector2(),
    d = new THREE.Vector2();
  const count = index?.count ?? p.count;
  for (let i = 0; i < count; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1,
      id = index ? index.getX(i + 2) : i + 2;
    if (p.getZ(ia) <= 0 && p.getZ(ib) <= 0 && p.getZ(id) <= 0) continue;
    project(ia, a);
    project(ib, b);
    project(id, d);
    const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, d.x)));
    const x1 = Math.min(size - 1, Math.floor(Math.max(a.x, b.x, d.x)));
    const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, d.y)));
    const y1 = Math.min(size - 1, Math.floor(Math.max(a.y, b.y, d.y)));
    if (x0 > x1 || y0 > y1) continue;
    b.sub(a);
    d.sub(a);
    const det = b.cross(d);
    if (Math.abs(det) < 1e-6) continue;
    for (let y = y0; y <= y1; ++y) {
      for (let x = x0; x <= x1; ++x) {
        const v = ((x - a.x) * d.y - (y - a.y) * d.x) / det;
        const w = ((y - a.y) * b.x - (x - a.x) * b.y) / det;
        const u = 1 - v - w;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        const z = u * p.getZ(ia) + v * p.getZ(ib) + w * p.getZ(id);
        visit(y * size + x, z, ia, ib, id, u, v, w);
      }
    }
  }
}

// Width of the splenius and jugular ridge between the glove and the
// throat latch, in a grid shared by all horses using the same LOD.
const size = 96,
  span = 0.72,
  end = 0.86;
const profiles = new WeakMap<THREE.BufferGeometry, ReinProfile>();

/** The widths behind a rein profile. For the authored skin a worker measures them along with the sculpt. */
export function measureNeck(geometry: THREE.BufferGeometry) {
  const widths = new Float32Array(size * size * 3);
  const n = geometry.getAttribute("normal");
  const moves = geometry.morphAttributes.position!;
  const volume = moves.find(attr => attr.name === "volume")!;
  const frame = moves.find(attr => attr.name === "frame")!;
  // A lateral ray meets the displaced tangent plane at dot(N, dP)/Nz.
  // Limit the correction at grazing angles near the edge of the neck.
  const shift = (move: typeof volume, i: number) =>
    (n.getX(i) * move.getX(i) + n.getY(i) * move.getY(i) + n.getZ(i) * move.getZ(i)) / Math.max(0.45, n.getZ(i));
  projectNeck(geometry, size, span, end, (i, z, a, b, d, u, v, w) => {
    const j = i * 3;
    if (z <= widths[j]) return;
    widths[j] = z;
    widths[j + 1] = u * shift(volume, a) + v * shift(volume, b) + w * shift(volume, d);
    widths[j + 2] = u * shift(frame, a) + v * shift(frame, b) + w * shift(frame, d);
  });
  return widths;
}

class ReinProfile {
  constructor(private readonly widths: Float32Array) {}

  private width(i: number, volume: number, frame: number) {
    const data = this.widths;
    return data[i] + volume * data[i + 1] + frame * data[i + 2];
  }

  sample(along: number, height: number, volume: number, frame: number) {
    const u = (along - end) * (size / span) + size - 0.5;
    const v = height * (size / span) + size / 2 - 0.5;
    if (u < 0 || v < 0 || u >= size - 1 || v >= size - 1) return 0;
    const a = Math.floor(u),
      b = Math.floor(v);
    const i = (b * size + a) * 3,
      j = i + size * 3;
    const { lerp } = THREE.MathUtils;
    return lerp(
      lerp(this.width(i, volume, frame), this.width(i + 3, volume, frame), u - a),
      lerp(this.width(j, volume, frame), this.width(j + 3, volume, frame), u - a),
      v - b
    );
  }
}

export function reinProfile(geometry: THREE.BufferGeometry, widths?: Float32Array) {
  let profile = profiles.get(geometry);
  if (!profile) {
    profile = new ReinProfile(widths ?? measureNeck(geometry));
    profiles.set(geometry, profile);
  }
  return profile;
}
