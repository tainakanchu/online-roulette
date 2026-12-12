import * as THREE from "three";
import { MANE_LOCK_TILES } from "./maneAtlas";

// A section across the horse, running from tail to nose (+X). The two profile
// curves control the silhouette independently of the width of the rib cage.
type Section = [x: number, top: number, bottom: number, halfWidth: number];
type Flank = (x: number, y: number) => number;

function tangent(before: number, after: number) {
  return before * after > 0 ? (2 * before * after) / (before + after) : 0;
}

export function contour(sections: Section[], sides = 20, flank?: Flank) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const intervals = (sections.length - 1) * 3;
  for (let row = 0; row <= intervals; row++) {
    const i = Math.min(Math.floor(row / 3), sections.length - 2);
    const t = row / 3 - i;
    const a = sections[i], b = sections[i + 1];
    const prev = sections[Math.max(i - 1, 0)], next = sections[Math.min(i + 2, sections.length - 1)];
    const interpolate = (column: number) => {
      const d = b[column] - a[column];
      const m0 = tangent(a[column] - prev[column], d);
      const m1 = tangent(d, next[column] - b[column]);
      return a[column] + t * (m0 + t * (3 * d - 2 * m0 - m1 + t * (m0 + m1 - 2 * d)));
    };
    const x = THREE.MathUtils.lerp(a[0], b[0], t);
    const top = interpolate(1), bottom = interpolate(2), width = interpolate(3);
    for (let j = 0; j < sides; j++) {
      const angle = j * 2 * Math.PI / sides;
      const y = THREE.MathUtils.lerp(bottom, top, (1 + Math.cos(angle)) / 2);
      const z = Math.sin(angle) * (width + (flank?.(x, y) ?? 0));
      positions.push(x, y, z);
      uvs.push(row / intervals, j / sides);
      if (row < intervals) {
        const v = row * sides + j;
        const w = row * sides + (j + 1) % sides;
        indices.push(v, w, v + sides, w, w + sides, v + sides);
      }
    }
  }
  // These end caps lie inside the adjacent joint, except at the nose and toe.
  for (let j = 1; j + 1 < sides; j++) {
    indices.push(0, j + 1, j, intervals * sides, intervals * sides + j, intervals * sides + j + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function muscle(x: number, y: number, cx: number, cy: number, width: number, depth: number, slope: number) {
  return Math.exp(-(((x - cx) / width) ** 2 + ((y - cy - (x - cx) * slope) / depth) ** 2));
}

export const barrel = () => contour([
  [-1.04, 1.59, 1.43, 0.045], [-0.97, 1.7, 1.19, 0.24], [-0.81, 1.83, 1.01, 0.335],
  [-0.62, 1.88, 1.04, 0.345], [-0.43, 1.84, 1.12, 0.31], [-0.23, 1.80, 1.05, 0.305],
  [0.03, 1.80, 0.98, 0.345], [0.25, 1.83, 0.955, 0.36], [0.49, 1.93, 0.95, 0.332],
  [0.63, 1.94, 0.96, 0.315], [0.81, 1.82, 1.02, 0.285], [0.93, 1.62, 1.10, 0.21], [0.98, 1.48, 1.23, 0.08],
], 42, (x, y) =>
  0.07 * muscle(x, y, -0.73, 1.41, 0.23, 0.26, 0.55) + // gluteus
  0.035 * muscle(x, y, -0.83, 1.29, 0.13, 0.21, -1.5) + // thigh
  0.076 * muscle(x, y, 0.55, 1.53, 0.19, 0.16, -1.6) + // scapula
  0.048 * muscle(x, y, 0.63, 1.26, 0.19, 0.16, 0.62) -
  0.018 * muscle(x, y, -0.27, 1.34, 0.18, 0.12, 0.65));

export const NECK_SECTIONS: Section[] = [
  [-0.29, 0.205, -0.24, 0.205], [-0.12, 0.285, -0.34, 0.253], [0.12, 0.315, -0.29, 0.229],
  [0.38, 0.285, -0.225, 0.185], [0.66, 0.225, -0.142, 0.14], [0.84, 0.165, -0.11, 0.105],
  [0.99, 0.10, -0.083, 0.081],
];
export const neckShape = () => contour(NECK_SECTIONS, 30, (x, y) => 0.025 * muscle(x, y, 0.3, -0.035, 0.35, 0.05, 0.19));

export const HEAD_SECTIONS: Section[] = [
  [-0.14, 0.068, -0.057, 0.071], [-0.075, 0.145, -0.16, 0.125], [0.018, 0.164, -0.205, 0.15],
  [0.13, 0.158, -0.199, 0.151], [0.24, 0.14, -0.134, 0.121], [0.39, 0.107, -0.089, 0.095],
  [0.51, 0.084, -0.098, 0.106], [0.612, 0.082, -0.121, 0.128], [0.68, 0.061, -0.13, 0.116],
  [0.707, 0.042, -0.115, 0.092], [0.718, 0.010, -0.094, 0.058], [0.722, -0.027, -0.058, 0.017],
];
export const headShape = () => contour(HEAD_SECTIONS, 36, (x, y) => 0.021 * muscle(x, y, 0.095, -0.107, 0.12, 0.07, 0.42)
  - 0.030 * muscle(x, y, 0.621, 0.006, 0.04, 0.028, 0.30)
  + 0.014 * muscle(x, y, 0.17, 0.071, 0.078, 0.033, -0.18) - 0.012 * muscle(x, y, 0.27, 0.02, 0.078, 0.04, -0.3));

/** Limb stations are measured down the leg; their top/bottom values here
 * describe the forward and rear contour respectively before rotation. */
export function upperLeg(front: boolean) {
  const sections: Section[] = front ? [
    [-0.15, 0.11, -0.11, 0.10], [0.02, 0.155, -0.135, 0.13], [0.22, 0.095, -0.165, 0.093],
    [0.37, 0.088, -0.083, 0.069], [0.53, 0.061, -0.044, 0.050], [0.64, 0.06, -0.06, 0.056], [0.69, 0.04, -0.039, 0.042],
  ] : [
    [-0.18, 0.13, -0.165, 0.13], [0.02, 0.174, -0.167, 0.147], [0.18, 0.22, -0.13, 0.125],
    [0.30, 0.163, -0.142, 0.106], [0.45, 0.085, -0.122, 0.072], [0.59, 0.052, -0.105, 0.054],
    [0.645, 0.065, -0.09, 0.053], [0.69, 0.03, -0.044, 0.03],
  ];
  return contour(sections, 18).rotateZ(-Math.PI / 2);
}

export const cannon = () => contour([
  [-0.05, 0.044, -0.048, 0.044], [0.01, 0.059, -0.065, 0.057], [0.10, 0.038, -0.063, 0.041],
  [0.28, 0.032, -0.056, 0.034], [0.42, 0.040, -0.045, 0.040], [0.485, 0.053, -0.065, 0.054], [0.52, 0.033, -0.048, 0.04],
], 16).rotateZ(-Math.PI / 2);

export const pastern = () => contour([
  [-0.025, 0.045, -0.055, 0.045], [0.013, 0.055, -0.064, 0.051],
  [0.078, 0.082, -0.032, 0.043], [0.119, 0.098, -0.014, 0.049],
], 14).rotateZ(-Math.PI / 2);

export const hoof = () => contour([
  [0.079, 0.093, 0.001, 0.045], [0.10, 0.11, -0.009, 0.056],
  [0.145, 0.129, -0.018, 0.064], [0.167, 0.137, -0.017, 0.062], [0.173, 0.126, -0.012, 0.059],
], 18).rotateZ(-Math.PI / 2);

export function oval(x: number, y: number, z: number) {
  return new THREE.SphereGeometry(1, 20, 12).scale(x, y, z);
}

type Point = [x: number, y: number, z: number];
export function piping(points: Point[], radius: number, sides = 5) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(curve, points.length * 3, radius, sides, false);
}

export function drapedCloth(side: number) {
  const g = new THREE.PlaneGeometry(1, 1, 12, 8);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getY(i) + 0.5;
    const x = -0.235 + u * 0.78 * side + 0.045 * (1 - v);
    const profile = THREE.MathUtils.smoothstep(x, -0.48, 0.18);
    const mid = 1.439 - 0.045 * profile;
    const height = 1.836 - mid - 0.023 * Math.cos(u * 3);
    const radius = 0.333 + 0.035 * profile + 0.025 * Math.abs(u);
    const arc = (v * 1.29 - 0.04);
    const y = mid + height * Math.sin(arc);
    const width = radius * Math.cos(arc) + 0.01 + 0.006 * Math.sin(8 * u + 2 * v);
    p.setXYZ(i, x, y, side * width);
  }
  g.computeVertexNormals();
  return g;
}

/** The roots follow the dorsal crest. The layers share the same parting, but
 * the bulk falls to one side and a shorter fringe breaks the opposite edge. */
export function maneLocks(forelock = false, seed = 0) {
  const positions: number[] = [], uvs: number[] = [], atlasUvs: number[] = [], indices: number[] = [];
  const distantIndices: number[] = [];
  const strips: { first: number; across: number; undercoat: boolean; layer: number; side: number; distantColumns: number[] }[] = [];
  const mainSide = seed % 4 === 1 ? -1 : 1;
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }

  function neckSection(x: number) {
    const at = THREE.MathUtils.clamp(x, NECK_SECTIONS[0][0], NECK_SECTIONS[NECK_SECTIONS.length - 1][0]);
    const i = Math.max(1, NECK_SECTIONS.findIndex(s => s[0] >= at));
    const a = NECK_SECTIONS[i - 1], b = NECK_SECTIONS[i];
    const f = (at - a[0]) / (b[0] - a[0]);
    const top = THREE.MathUtils.lerp(a[1], b[1], f);
    const half = (top - THREE.MathUtils.lerp(a[2], b[2], f)) / 2;
    const radius = THREE.MathUtils.lerp(a[3], b[3], f);
    return { top, half, radius };
  }

  function neckPoint(u: number, t: number, side: number, reach: number, lift: number, sweep: number, wave: number, layer: number) {
    const withers = THREE.MathUtils.smoothstep(u, 0, 0.18);
    const endFade = (0.64 + 0.36 * Math.sin(Math.PI * u)) * (0.32 + 0.68 * withers);
    const pollTaper = 1 - 0.55 * THREE.MathUtils.smoothstep(u, 0.88, 1);
    const fall = reach * endFade * pollTaper * (side === mainSide ? 1 : 0.55) * (1 - 0.17 * layer);
    const arch = Math.sin(Math.PI * t);
    const x = -0.19 + 1.16 * u - sweep * endFade * t + wave;
    const { top, half, radius } = neckSection(x);
    // A lock keeps appreciable length near the poll, where the neck narrows.
    const arc = -0.12 + Math.min(1.98, fall / radius) * t;
    const loft = endFade * pollTaper * lift * (arch + 0.35 * t);
    const y = top + 0.009 + loft - half * (1 - Math.cos(arc));
    const z = side * ((radius + 0.018 + loft * 0.65) * Math.sin(arc) + 0.018 * t);
    positions.push(x, y, z);
  }

  function lockStrip(center: number, width: number, across: number, side: number,
    reach: number, lift: number, sweep: number, tile: number, layer = 0, distant = true) {
    const undercoat = tile < 0;
    const first = positions.length / 3, depth = 8;
    const distantColumns = Array.from({ length: across + 1 }, (_, i) => i)
      .filter(i => distant && (!undercoat || i % 4 === 0 || i === across));
    strips.push({ first, across, undercoat, layer, side, distantColumns });
    const curl = random() * 2 * Math.PI;
    for (let j = 0; j <= depth; j++) {
      const t = j / depth, arch = Math.sin(Math.PI * t);
      for (let k = 0; k <= across; k++) {
        const rib = 2 * k / across - 1;
        const taper = undercoat ? 1 : 1 - 0.46 * t * t;
        const u = THREE.MathUtils.clamp(center + rib * width * taper, 0, 1);
        const ridge = undercoat ? 0 : (1 - rib * rib) * 0.014;
        const wave = undercoat ? 0 : 0.012 * t * Math.sin(curl + 4 * t);
        if (forelock) {
          const spread = 2 * u - 1;
          const x = -0.079 + (0.22 + reach * 0.32 - 0.035 * spread ** 2) * t + wave;
          const z = spread * (0.038 + 0.064 * arch + 0.036 * t) + 0.039 * t;
          positions.push(x, 0.161 + (lift * 0.48 + ridge) * arch - 0.045 * t * t - 2.4 * z * z, z);
        } else {
          neckPoint(u, t, side, reach, lift + ridge, sweep, wave, layer);
        }
        uvs.push(u, 1 - t);
        const strandU = undercoat ? 0.001 + u * 0.498 : 0.5 + (tile + 0.5 + rib * 0.495) / (2 * MANE_LOCK_TILES);
        atlasUvs.push(strandU, 1 - t);
        if (j === depth || k === across) continue;
        const v = first + j * (across + 1) + k, next = v + across + 1;
        if (side === 1) indices.push(v, v + 1, next, v + 1, next + 1, next);
        else indices.push(v, next, v + 1, v + 1, next, next + 1);
      }
    }
    for (let row = 0; row < depth; row++) {
      for (let k = 1; k < distantColumns.length; k++) {
        const start = first + row * (across + 1);
        const a = start + distantColumns[k - 1], b = start + distantColumns[k];
        const c = a + across + 1, d = b + across + 1;
        if (side === 1) distantIndices.push(a, b, c, b, d, c);
        else distantIndices.push(a, c, b, b, c, d);
      }
    }
  }

  for (const side of forelock ? [1] : [mainSide, -mainSide]) {
    lockStrip(0.5, 0.5, forelock ? 14 : 40, side, 0.22, 0.056, 0.12, -1);
    // A dense skirt, overlapping middle locks and a shorter lifted crest.
    const layers = forelock ? [16, 14, 10] : (side === mainSide ? [60, 56, 40] : [34, 30, 24]);
    layers.forEach((count, layer) => {
      for (let lock = 0; lock < count; lock++) {
        const u = (lock + 0.15 + 0.7 * random()) / count;
        const wave = 0.5 + 0.5 * Math.sin(32 * u + (seed % 11));
        const reach = (0.27 + 0.075 * wave + 0.055 * random()) * (1 - 0.16 * layer);
        const crestLock = !forelock && layer === layers.length - 1;
        const lift = 0.06 + 0.027 * layer + 0.029 * random() + (crestLock ? 0.065 : 0.027) * wave;
        const sweep = 0.12 + 0.052 * layer + 0.082 * wave + 0.038 * random();
        const width = (1.5 + 0.7 * random()) / count;
        const half = MANE_LOCK_TILES / 2;
        const tile = Math.floor(random() * half) + (crestLock ? half : 0);
        lockStrip(u, width, 2, side, reach, lift, sweep, tile, layer, lock % 4 === 0);
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(atlasUvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.setIndex(indices.concat(distantIndices));
  geometry.setDrawRange(0, indices.length);
  return { geometry, strips, nearCount: indices.length, farCount: distantIndices.length };
}

/** Both pinnae have a pointed rim, a convex rear and a recessed front. */
export function earShell(coat: string) {
  const p: number[] = [], colors: number[] = [], uv: number[] = [], index: number[] = [];
  const base = new THREE.Color(coat), inner = new THREE.Color("#312526"), c = new THREE.Color();
  const rows = 12, cols = 8;
  for (const face of [0, 1]) for (let r = 0; r <= rows; r++) for (let col = 0; col <= cols; col++) {
    const t = r / rows, u = col / cols * 2 - 1;
    const arc = Math.sin(Math.PI * t) ** 0.77;
    const width = 0.052 * arc + (1 - t) * 0.021 + 0.001;
    const rim = 1 - u * u;
    const x = -0.016 * t + arc * (face ? 0.025 - 0.027 * rim : 0.020 - 0.062 * rim);
    p.push(x, 0.205 * t - 0.012, width * u); uv.push(col / cols, t);
    c.copy(base).lerp(inner, face ? 0.84 * rim * arc : 0); colors.push(c.r, c.g, c.b);
    if (r < rows && col < cols) {
      const a = (face * (rows + 1) + r) * (cols + 1) + col, b = a + cols + 1;
      if (face) index.push(a, b, a + 1, a + 1, b, b + 1); else index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(index); g.computeVertexNormals(); return g;
}

/** A varying elliptical section swept along a curved centreline. Used for
 * articulated clothing, where intersecting cylinders would leave hard seams. */
export function sweptForm(stations: [number, number, number, number, number][], sides = 14) {
  const path = new THREE.CatmullRomCurve3(stations.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const segments = (stations.length - 1) * 3;
  const vertices: number[] = [], uv: number[] = [], indices: number[] = [];
  const along = new THREE.Vector3(), normal = new THREE.Vector3(), across = new THREE.Vector3(), center = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    path.getPoint(t, center); path.getTangent(t, along);
    normal.set(-along.y, along.x, 0).normalize();
    across.crossVectors(along, normal).normalize();
    const j = Math.min(Math.floor(i / 3), stations.length - 2), f = i / 3 - j;
    const depth = THREE.MathUtils.lerp(stations[j][3], stations[j + 1][3], f);
    const width = THREE.MathUtils.lerp(stations[j][4], stations[j + 1][4], f);
    for (let k = 0; k < sides; k++) {
      const a = k * Math.PI * 2 / sides, u = depth * Math.cos(a), v = width * Math.sin(a);
      vertices.push(center.x + normal.x * u + across.x * v, center.y + normal.y * u + across.y * v, center.z + normal.z * u + across.z * v);
      uv.push(k / sides, 1 - t);
      if (i < segments) {
        const h = i * sides + k, next = i * sides + (k + 1) % sides;
        indices.push(h, next, h + sides, next, next + sides, h + sides);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}
