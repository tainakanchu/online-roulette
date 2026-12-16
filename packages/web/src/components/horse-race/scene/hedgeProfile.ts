import * as THREE from "three";

// The six-metre model has a cross section every 30 cm. Low points
// between neighbouring crowns remain visible beneath the clipped top.
const crowns = [
  [0, 1, 0, 3, 6, 7, 5, 6, 3, 0, -6, -11, -10, -6, -2, -1, -3, 0, 2, 1, 0],
  [0, -3, -5, -10, -12, -9, -3, 0, 4, 5, 7, 4, 5, 2, -1, -6, -4, -1, 3, 2, 0],
];

/** Vary the distance between crowns without opening the row. Move each
 * shared boundary once, keeping the free ends beside access paths fixed.
 * The local X axis can point in either direction after a half-turn. */
export function staggerHedgeJoints(matrices: THREE.Matrix4[]) {
  const delta = new THREE.Vector3();
  const centers = matrices.map(({ elements: e }) => new THREE.Vector3(e[12], 0, e[14]));
  const end = (e: number[], sign: number) => new THREE.Vector3(e[12] + sign * 3 * e[0], 0, e[14] + sign * 3 * e[2]);
  // Scale around the free end, including when the previous join has
  // already moved. The leaves and projected shadows use the same basis.
  const move = (e: number[], sign: number, offset: number) => {
    e[0] += (sign * offset * delta.x) / 6;
    e[2] += (sign * offset * delta.z) / 6;
    e[12] += (offset * delta.x) / 2;
    e[14] += (offset * delta.z) / 2;
  };
  for (let i = 1; i < matrices.length; i++) {
    const a = matrices[i - 1].elements,
      b = matrices[i].elements;
    // Six metres on the racing line measure up to 7.27 m out at the
    // hedge. Use the surveyed centres, before staggering either end.
    delta.subVectors(centers[i], centers[i - 1]);
    const distance = delta.length();
    if (distance < 5.2 || distance > 7.5) continue;
    delta.divideScalar(distance);
    const alignA = delta.x * a[0] + delta.z * a[2],
      alignB = delta.x * b[0] + delta.z * b[2];
    if (Math.min(Math.abs(alignA), Math.abs(alignB)) < 0.8) continue;
    const signA = Math.sign(alignA),
      signB = -Math.sign(alignB);
    const gap = end(b, signB).sub(end(a, signA)).dot(delta);
    // Preserve existing overlaps on the inside of a bend. On the outside,
    // cover the wedge between the two 60 cm shoulders as well as the gap.
    const corner = 0.6 * Math.hypot(a[8] * signA + b[8] * signB, a[10] * signA + b[10] * signB);
    const reach = Math.max(0, gap + corner) * 0.5;
    const phase = 0.51 * a[12] + 0.36 * a[14];
    const shift = (0.64 * Math.sin(phase) + 0.29 * Math.cos(0.67 * a[14] - 0.32 * a[12])) * (1 - reach);
    move(a, signA, shift + reach);
    move(b, signB, shift - reach);
  }
}

/** Round the shoulders and let the exposed sides swell out under the new
 * growth. Matching end rings and roots keep the rows closed after rotation. */
export function clippedHedge(source: THREE.BufferGeometry, variant: number) {
  const bush = source.clone();
  const pos = bush.getAttribute("position");
  const tint = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    const section = Math.round((x + 3) / 0.3);
    const edge = THREE.MathUtils.smoothstep(3 - Math.abs(x), 0, 0.74);
    const side = THREE.MathUtils.smoothstep(Math.abs(z), 0.24, 0.62);
    const shoulder = edge * side;
    // Stagger the shoots on opposite faces so each low point does not
    // turn into a groove all the way across the top of the row.
    const reach = shoulder * Math.sin(3.2 * x + 4.1 * z + variant * 2.7);
    const height = (crowns[variant][section] ?? 0) * 0.015 + 0.063 * reach;
    // The two bevel rings used to occupy just the top 23 cm of a
    // 1.60 m hedge. Drop the outer one into the flank to model another
    // tier of branches without adding triangles. The base, end sections
    // and clipped upper edge still use the original profile.
    const radius = Math.abs(z);
    const flank = radius > 0.55;
    const bevel = !flank && radius > 0.36;
    const face = Math.sign(z);
    const turn = (2.48 - variant * 0.87) * x + face * (1.23 + variant * 2.91);
    const branch = edge * (0.65 * Math.sin(turn) + 0.35 * Math.cos(5.37 * x - turn * 0.24));
    const lower = flank ? 0.83 * branch : height * 2.7;
    if (y > 0) {
      // A single shearing pass spans several plants. Take most of the
      // 8 cm ripple out of the original model as well as the new growth.
      // Preserve irregularities lower down, where the blades stop.
      const cut = bevel ? 1.55 : 1.6;
      const top = cut + 0.29 * (y - cut) + height * (bevel ? 0.45 : 0.2);
      const level = flank
        ? y + 0.36 * height - edge * (0.52 - 0.14 * branch)
        : THREE.MathUtils.lerp(y, top, edge) - (bevel ? 0.082 * edge : 0);
      const spread = flank ? 0.017 + 0.097 * branch : bevel ? 0.045 + 0.28 * height : 0.048 * reach;
      // Branches lean out from the stem rather than straight up. Leave
      // the end rings aligned and keep every section in the same order.
      pos.setX(i, x + 0.15 * edge * Math.sin(turn + y * 2.3));
      pos.setY(i, level);
      pos.setZ(i, z + face * edge * spread);
    }
    // The underside of one tier is lit by the ground, the next catches
    // the sky. Don't continue each bright crown down as a vertical stripe.
    const exposure = y > 0 ? lower : -0.54;
    const light = 1 + Math.min(0, exposure) * 0.53 + Math.max(0, exposure) * 0.36;
    tint.setXYZ(i, light * (1 + exposure * 0.16), light, 0.34 + light * 0.66);
  }
  bush.setAttribute("color", tint);
  setHedgeNormals(bush, false);
  bush.computeBoundingBox();
  bush.computeBoundingSphere();
  return bush;
}

type ShadePatch = (
  matrix: THREE.Matrix4,
  center: THREE.Vector3,
  length: number,
  width: number,
  strength: number,
  steps: number
) => void;

/** The six-metre jumps run across the course. Shear the shadow of the
 * upright brush onto the ground and seat the four ends of its white rails. */
export function jumpShade(matrix: THREE.Matrix4, sun: THREE.Vector3, bamboo: boolean, patch: ShadePatch) {
  const e = matrix.elements;
  const half = bamboo ? 0.64 : 0.96;
  const center = new THREE.Vector3();
  patch(matrix, center, 2.7 + half, 8.8, 0.76, 5);
  const height = ((bamboo ? 1.8 : 1.9) * e[5]) / Math.max(0.15, sun.y);
  const x = -sun.x * height,
    z = -sun.z * height;
  // Keep the projected face winding upwards, even when the sun moves
  // to the other side of the obstacle on the opposite bend.
  const side = x * e[0] + z * e[2] < 0 ? -1 : 1;
  const projected = matrix.clone();
  projected.elements[0] = side * x + 1.7 * half * e[0];
  projected.elements[2] = side * z + 1.7 * half * e[2];
  projected.elements[12] += x * 0.5;
  projected.elements[14] += z * 0.5;
  patch(projected, center, 1.22, 8.2, bamboo ? 0.51 : 0.61, 6);
  for (const offset of [-2.84, 2.84]) {
    patch(matrix, new THREE.Vector3(0, 0, offset), 3.2, 1.25, 0.42, 2);
    for (const rail of [-half, half]) patch(matrix, new THREE.Vector3(rail, 0, offset), 0.83, 0.88, 0.73, 2);
  }
}

/** Project the shoulders of a clipped row onto the existing terrain pass.
 * The local axes may be reversed on either side of a join. A world-space
 * sun must still cast all three lobes towards the same side of the row. */
export function hedgeShade(matrix: THREE.Matrix4, sun: THREE.Vector3, patch: ShadePatch) {
  const e = matrix.elements;
  const dx = -(sun.x * e[0] + sun.z * e[2]) / (Math.max(0.15, sun.y) * (e[0] ** 2 + e[2] ** 2));
  const dz = -(sun.x * e[8] + sun.z * e[10]) / Math.max(0.15, sun.y);
  // The leafy skirt hides the innermost 80–100 cm at grazing angles.
  // Leave a soft penumbra on the grass on the sun-facing side too.
  const skirt = Math.sin(0.36 * e[12] + 0.69 * e[14]);
  patch(matrix, new THREE.Vector3(), 7.96, 3.61 + 0.31 * skirt, 0.66, 3);
  for (const x of [-2, 0, 2]) {
    const age = Math.sin(1.42 * (e[12] + x * e[0]) + 0.83 * (e[14] + x * e[2]));
    const h = (1.37 + 0.16 * age) * e[5];
    const center = new THREE.Vector3(x + 0.62 * h * dx, 0, 0.62 * h * dz);
    patch(matrix, center, 3.18 + h * Math.abs(dx), 2.2 + h * Math.abs(dz), 0.42 + 0.07 * age, 2);
  }
}

/** Apply the same bend to the brush fence and its cutout leaves. Work in
 * metres along the obstacle, with a little more growth down either side.
 * Leave the footing in place and keep the sprays inside both white rails. */
export function roundBrushFence(geometry: THREE.BufferGeometry) {
  const pos = geometry.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    if (y <= 0) continue;
    const edge = THREE.MathUtils.smoothstep(Math.abs(z), 2.54, 3.08);
    const flank = THREE.MathUtils.smoothstep(Math.abs(x), 0.3, 0.78);
    const up = THREE.MathUtils.smoothstep(y, 0.16, 1.83);
    const shoot = 0.051 * Math.sin(3.7 * z - 1.3 * x) + 0.029 * Math.cos(7.6 * z + 3.5 * x);
    const spread = 0.044 + 0.36 * shoot - edge * 0.19;
    pos.setXYZ(
      i,
      THREE.MathUtils.clamp(x * (1 + spread * up), -0.86, 0.86),
      y + up * (shoot - 0.26 * flank - 0.2 * edge),
      z * (1 - 0.052 * edge * up * flank)
    );
  }
}

/** The bevels need a gradual lighting transition. Keep some outward normal
 * on the end caps to avoid interpolating through zero at their centres. */
export function setHedgeNormals(geometry: THREE.BufferGeometry, jump: boolean) {
  geometry.computeVertexNormals();
  const pos = geometry.getAttribute("position"),
    normals = geometry.getAttribute("normal");
  const n = new THREE.Vector3();
  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i);
    if (pos.getY(i) < 0.1) n.y = 0;
    if (jump) {
      // Shallow grazing views along the jump see the lit shoulders between
      // adjacent tiers. Blend the ridges into a common outward direction.
      if (Math.abs(pos.getZ(i)) < 2.7) n.z *= 0.46;
      n.y += 0.32 * THREE.MathUtils.smoothstep(pos.getY(i), 0.84, 1.65);
    } else {
      // End caps contribute much larger triangles than the 30 cm strips.
      // A weighted mesh normal there leaves a dark line every six metres.
      // Continue the same cross section on either side of the joint, even
      // when adjoining modules face in opposite directions.
      const x = pos.getX(i),
        z = pos.getZ(i);
      if (Math.abs(x) > 2.99) {
        const up = THREE.MathUtils.smoothstep(pos.getY(i), 1.24, 1.63);
        n.set(Math.sign(x) * 0.012, up, Math.sign(z) * (1 - up * 0.92));
      } else n.x *= 0.72;
    }
    if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
    n.normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
  }
}
