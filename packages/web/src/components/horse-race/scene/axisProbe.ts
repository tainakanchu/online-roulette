import { Ray, Vector3, type BufferGeometry } from "three";

/**
 * Finds where a ray along an axis first meets any of the surfaces, with the
 * result of a Raycaster on double-sided meshes. The tack is cut with hundreds
 * of such rays, and each of them passes by all but a few of the triangles.
 * Rule those out by their extent across the ray, on plain numbers.
 */
export function createAxisProbe(surfaces: BufferGeometry[], direction: Vector3) {
  const [u, v] = [0, 1, 2].filter(axis => !direction.getComponent(axis));
  const corners: Vector3[] = [];
  for (const { index, attributes } of surfaces) {
    const { position } = attributes;
    for (let i = 0; i < (index?.count ?? position.count); i++) {
      corners.push(new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i));
    }
  }
  const extents = new Float64Array((corners.length / 3) * 4);
  for (let i = 0; i < corners.length; i += 3) {
    [u, v].forEach((axis, k) => {
      const across = [corners[i], corners[i + 1], corners[i + 2]].map(corner => corner.getComponent(axis));
      extents[(i / 3) * 4 + 2 * k] = Math.min(...across);
      extents[(i / 3) * 4 + 2 * k + 1] = Math.max(...across);
    });
  }
  const ray = new Ray(new Vector3(), direction);
  const hit = new Vector3(),
    nearest = new Vector3();
  /** The point of the first hit, or undefined if the ray misses. The next call overwrites it. */
  return (x: number, y: number, z: number) => {
    ray.origin.set(x, y, z);
    const atU = ray.origin.getComponent(u),
      atV = ray.origin.getComponent(v);
    let distance = Infinity;
    for (let i = 0; i < extents.length; i += 4) {
      if (atU < extents[i] || atU > extents[i + 1] || atV < extents[i + 2] || atV > extents[i + 3]) continue;
      const first = (i / 4) * 3;
      if (!ray.intersectTriangle(corners[first], corners[first + 1], corners[first + 2], false, hit)) continue;
      const reach = ray.origin.distanceTo(hit);
      if (reach >= distance) continue;
      distance = reach;
      nearest.copy(hit);
    }
    return distance < Infinity ? nearest : undefined;
  };
}
