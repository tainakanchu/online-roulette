import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";

/** Sample the contoured cross sections (including their asymmetric muscles)
 * as an implicit solid, so the shoulder, barrel, neck and legs share one skin. */
export function volume(geometry: THREE.BufferGeometry, sides: number) {
  const pos = geometry.getAttribute("position");
  const rows = pos.count / sides;
  const profiles = Array.from({ length: rows }, (_, i) => {
    const n = i * sides;
    const top = pos.getY(n), bottom = pos.getY(n + sides / 2);
    const widths = Array.from({ length: sides / 2 + 1 }, (_, j) => {
      const at = Math.max(1, Math.min(sides / 2 - 1, j));
      return pos.getZ(n + at) / Math.sin(at * Math.PI * 2 / sides);
    });
    return { x: pos.getX(n), center: (top + bottom) / 2, height: (top - bottom) / 2, widths };
  });
  geometry.dispose();
  return (x: number, y: number, z: number) => {
    const first = profiles[0], last = profiles[rows - 1];
    const excess = Math.max(first.x - x, x - last.x, 0);
    if (excess > 0.13) return excess;
    let low = 0, high = rows - 1;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (x >= profiles[mid].x) low = mid; else high = mid;
    }
    const a = profiles[low], b = profiles[high];
    const t = THREE.MathUtils.clamp((x - a.x) / (b.x - a.x), 0, 1);
    const cy = THREE.MathUtils.lerp(a.center, b.center, t), ry = THREE.MathUtils.lerp(a.height, b.height, t);
    const ny = (y - cy) / ry;
    const sample = Math.acos(THREE.MathUtils.clamp(ny, -1, 1)) * sides / (2 * Math.PI);
    const j = Math.min(sides / 2 - 1, Math.floor(sample));
    const aw = THREE.MathUtils.lerp(a.widths[j], a.widths[j + 1], sample - j);
    const bw = THREE.MathUtils.lerp(b.widths[j], b.widths[j + 1], sample - j);
    const rz = Math.max(0.005, THREE.MathUtils.lerp(aw, bw, t));
    const radius = Math.hypot(ny, z / rz);
    const dist = (radius - 1) * Math.min(ry, rz);
    return excess > 0 ? Math.hypot(Math.max(0, dist), excess) : dist;
  };
}

export function blend(a: number, b: number, radius: number) {
  const h = Math.max(0, radius - Math.abs(a - b)) / radius;
  return Math.min(a, b) - h * h * radius * 0.25;
}

type Station = [x: number, y: number, z: number, depth: number, width: number];

// The sleeve and thigh follow bent axes, with separate depth and width at each station.
export function sweep(stations: Station[]) {
  const segments = stations.slice(1).map((b, i) => {
    const a = stations[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    return { a, b, dx, dy, dz, lengthSq: dx * dx + dy * dy + dz * dz };
  });
  return (x: number, y: number, z: number) => {
    let best = Infinity;
    for (const { a, b, dx, dy, dz, lengthSq } of segments) {
      const px = x - a[0], py = y - a[1], pz = z - a[2];
      const t = THREE.MathUtils.clamp((px * dx + py * dy + pz * dz) / lengthSq, 0, 1);
      const depth = THREE.MathUtils.lerp(a[3], b[3], t), width = THREE.MathUtils.lerp(a[4], b[4], t);
      const d = Math.hypot(px - dx * t, py - dy * t, (pz - dz * t) * depth / width) - depth;
      best = Math.min(best, d);
    }
    return best;
  };
}

export function surface(resolution: number, center: THREE.Vector3, size: THREE.Vector3,
  distance: (x: number, y: number, z: number) => number) {
  const material = new THREE.MeshBasicMaterial();
  const mc = new MarchingCubes(resolution, material, false, false, resolution * resolution * 12);
  mc.isolation = 0;
  for (let k = 0; k <= resolution / 2; k++) {
    const z = (1 - 2 * k / resolution) * size.z;
    for (let j = 0; j < resolution; j++) {
      const y = center.y + (2 * j / resolution - 1) * size.y;
      for (let i = 0; i < resolution; i++) {
        const value = -distance(center.x + (2 * i / resolution - 1) * size.x, y, z);
        mc.setCell(i, j, k, value);
        const mirror = k > 0 && k < resolution / 2;
        if (mirror) mc.setCell(i, j, resolution - k, value);
      }
    }
  }
  mc.update();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(mc.positionArray.slice(0, mc.count * 3), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(mc.normalArray.slice(0, mc.count * 3), 3));
  g.scale(size.x, size.y, size.z).translate(center.x, center.y, center.z);
  g.normalizeNormals();
  mc.geometry.dispose();
  material.dispose();
  return g;
}
