import * as THREE from "three";
import { spectatorGeometry } from "./paddockSpectators";
import type { Gesture } from "./spectatorMotion";
import { computeVertexNormals } from "./vertexNormals";

// Same offsets for the vertex shader and for the two contact patches
// placed at setup. The feet stay put even while the hips follow the race.
export const stance = { spread: 0.128, stagger: 0.376, splay: 0.032 };

/**
 * Estimate the solid angle covered by the sleeves and held items at each
 * coat vertex. Do this on the shared gesture mesh, once for each arm pose.
 * The jacket only uses surface.z for the hem, leaving xy for the two poses.
 */
function bakeCoatShade(geometry: THREE.BufferGeometry) {
  const { position, surface, normal, lift } = geometry.attributes;
  const triangles = geometry.getIndex()!;
  const jacket: number[] = [];
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) === 1) jacket.push(i);
  }
  const shaded = new Float32Array(jacket.length);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
  const offset = new THREE.Vector3(),
    center = new THREE.Vector3();
  const patch = new THREE.Vector3();
  for (const pose of [0, 1]) {
    const sample = (point: THREE.Vector3, vertex: number) =>
      point.fromBufferAttribute(position, vertex).addScaledVector(offset.fromBufferAttribute(lift, vertex), pose);
    shaded.fill(0);
    for (let i = 0; i < triangles.count; i += 3) {
      const first = triangles.getX(i);
      // Ignore the many small finger and lens details inside the silhouette.
      const part = surface.getW(first);
      if (part !== 7 && part !== 8 && part !== 10 && part !== 11 && part !== 15) continue;
      sample(a, first);
      sample(b, triangles.getX(i + 1));
      sample(c, triangles.getX(i + 2));
      center
        .copy(a)
        .add(b)
        .add(c)
        .multiplyScalar(1 / 3);
      patch.crossVectors(b.sub(a), c.sub(a)).multiplyScalar(0.5 / Math.PI);
      // Approximate each triangle as a disk. Its finite area softens
      // the contact where the inner sleeve almost touches the jacket.
      const area = patch.length();
      for (let j = 0; j < jacket.length; j++) {
        const v = jacket[j];
        const x = center.x - position.getX(v),
          y = center.y - position.getY(v),
          z = center.z - position.getZ(v);
        const d2 = x * x + y * y + z * z;
        if (d2 > 0.25) continue;
        const facing = -(x * patch.x + y * patch.y + z * patch.z);
        if (facing <= 0) continue;
        const incidence = x * normal.getX(v) + y * normal.getY(v) + z * normal.getZ(v);
        if (incidence > 0) shaded[j] += (incidence * facing * (1 - 4 * d2)) / ((d2 + 0.0004) * (d2 + area));
      }
    }
    jacket.forEach((v, i) => {
      const light = Math.max(0.32, 1 / (1 + 1.9 * shaded[i]));
      surface.setComponent(v, pose, light);
    });
  }
}

export function viewerFoot(gesture: Gesture, detailed: boolean, build: number, stride: number) {
  const width = (gesture === "coat" ? 0.079 : 0.118) + build * stance.spread - 0.018;
  const step = (gesture === "camera" ? 0.107 : 0.053) + stride * stance.stagger - 0.245;
  const toe = 0.009 + stance.splay * build;
  return { x: width + (detailed ? 0.009 : 0), z: step, yaw: Math.atan2(toe, 0.132) };
}

/** The trackside camera sees the face in profile as it pans past the post.
 * Move both the nose and its portrait sample down from the cheekbones,
 * recess the eye sockets, and round the transition from the chin to the ears. */
export function raceViewerShape(gesture: Gesture, detailed: boolean) {
  const geometry = spectatorGeometry(gesture, detailed, "race");
  const position = geometry.getAttribute("position");
  const surface = geometry.getAttribute("surface");
  const lift = geometry.getAttribute("lift");
  // The head is farther forward on a photographer or newspaper reader.
  const isEar = (i: number) => surface.getW(i) === 0 && position.getY(i) > 1.51 && Math.abs(position.getX(i)) > 0.075;
  let ear = -Infinity;
  for (let i = 0; i < position.count; i++) {
    if (isEar(i)) ear = Math.max(ear, position.getZ(i));
  }
  const headZ = ear - 0.013;
  const pivotZ = headZ - 0.023;
  for (let i = 0; i < position.count; i++) {
    const part = surface.getW(i);
    if (part === 0 && position.getY(i) < 0.14) {
      // Keep the outsole flat under the ball of the foot, with a
      // raised toe and narrower heel. The collar sits beneath the cuff.
      const y = position.getY(i),
        front = surface.getZ(i);
      const sole = 1 - THREE.MathUtils.smoothstep(y, 0.03, 0.087);
      const toe = THREE.MathUtils.smoothstep(front, 0.62, 1);
      const heel = 1 - THREE.MathUtils.smoothstep(front, -1, 0.39);
      position.setY(i, y + 0.009 * sole * toe);
      position.setX(i, position.getX(i) + surface.getX(i) * (0.006 * toe - 0.008 * heel));
    }
    if (part === 3 || part === 4 || part === 6 || part === 12 || part === 13 || isEar(i)) {
      // The head never uses the arm pose. Reuse that channel for the
      // turning axis through the nape, including the cap and loose locks.
      lift.setX(i, pivotZ);
    }
    if (part === 12) {
      // Fan out over the clavicles, narrow under the jaw and meet the
      // base of the skull behind the ears. The last ring sits inside it.
      const y = position.getY(i),
        front = surface.getZ(i);
      const base = 1 - THREE.MathUtils.smoothstep(y, 1.36, 1.46);
      const skull = THREE.MathUtils.smoothstep(y, 1.448, 1.523);
      const width = 0.056 + 0.027 * base + 0.009 * skull;
      const depth = 0.062 + 0.017 * base - 0.004 * skull;
      const throat = THREE.MathUtils.smoothstep(front, 0.51, 1) * (1 - base);
      const taper = THREE.MathUtils.smoothstep(y, 1.439, 1.495);
      position.setXYZ(
        i,
        surface.getX(i) * width,
        y - 0.012 * skull * front,
        pivotZ - 0.029 * base + 0.006 * skull + depth * front + 0.006 * throat - 0.006 * taper
      );
    }
    // The head centre depends on the wearer's pose. Preserve the crown
    // angle for the short cut and give the locks a shared head space.
    if (part === 4 || part === 13) {
      surface.setY(i, headZ);
    }
    if (isEar(i)) {
      surface.setY(i, (position.getY(i) - 1.573) / 0.028);
      surface.setZ(i, (position.getZ(i) - ear + 0.017) / 0.017);
      // Unlike the radial normals, the portrait coordinates of the ear
      // depend on which side of the head it sits on.
      surface.setX(i, Math.sign(position.getX(i)));
      const lobe = 1 - THREE.MathUtils.smoothstep(position.getY(i), 1.544, 1.567);
      position.setX(
        i,
        position.getX(i) * (0.957 - 0.07 * lobe) -
          0.004 * surface.getX(i) * THREE.MathUtils.smoothstep(Math.abs(position.getX(i)), 0.1, 0.104)
      );
      position.setZ(i, position.getZ(i) + 0.005 * lobe - 0.002 * surface.getY(i));
      position.setY(i, position.getY(i) + 0.004 * lobe * Math.abs(surface.getZ(i)));
    }
    if (part !== 3) continue;
    const side = Math.abs(surface.getX(i)),
      y = position.getY(i),
      front = surface.getZ(i);
    const face = THREE.MathUtils.smoothstep(front, 0.25, 0.75);
    const tip =
      face * (1 - THREE.MathUtils.smoothstep(side, 0.02, 0.33)) * Math.max(0, 1 - Math.abs(y - 1.563) / 0.028);
    const eye =
      face *
      THREE.MathUtils.smoothstep(side, 0, 0.28) *
      (1 - THREE.MathUtils.smoothstep(side, 0.59, 0.91)) *
      Math.max(0, 1 - Math.abs(y - 1.596) / 0.027);
    const jaw = (1 - front) * (1 - THREE.MathUtils.smoothstep(y, 1.49, 1.56));
    // Raise the mandibular angle under the ear, rounding the short
    // transition into the chin. Fill the cheek below the eye socket.
    const angle =
      (1 - THREE.MathUtils.smoothstep(front, 0, 0.85)) * side * (1 - THREE.MathUtils.smoothstep(y, 1.5, 1.56));
    const cheek = face * THREE.MathUtils.smoothstep(side, 0.13, 0.57) * Math.max(0, 1 - Math.abs(y - 1.575) / 0.028);
    const lip = THREE.MathUtils.smoothstep(front, 0.65, 1) * Math.max(0, 1 - Math.abs(y - 1.524) / 0.019);
    // Tuck the skull into the hair at the temples. A broad head with a
    // close crop can otherwise break through the outer shell above the ear.
    const temple = THREE.MathUtils.smoothstep(y, 1.594, 1.65) * (1 - THREE.MathUtils.smoothstep(front, 0.12, 0.78));
    // Taper the underside of the jaw into the neck. The back of this
    // ring must be inside the nape even with a close crop above it.
    const behindEar = 1 - THREE.MathUtils.smoothstep(front, -0.78, 0.06);
    const mandible = THREE.MathUtils.smoothstep(y, 1.488, 1.507) * (1 - THREE.MathUtils.smoothstep(y, 1.516, 1.552));
    // Roll the submental surface back to the throat. The underside of
    // the last ring must not read as a flat disk when the chin lifts.
    const chin = 1 - THREE.MathUtils.smoothstep(y, 1.488, 1.505);
    const height = y + 0.004 * jaw + 0.003 * angle - 0.008 * tip - chin * (0.003 + 0.005 * (1 - front));
    position.setX(
      i,
      position.getX(i) * (1 - 0.02 * angle + 0.019 * cheek - 0.105 * temple - 0.22 * chin + 0.067 * mandible)
    );
    position.setY(i, height);
    position.setZ(
      i,
      position.getZ(i) +
        (detailed ? 0.009 : 0.002) * tip +
        0.006 * lip -
        0.005 * eye -
        0.002 * jaw +
        0.005 * cheek -
        0.012 * chin -
        (position.getZ(i) - headZ) * 0.105 * temple +
        0.014 * behindEar * mandible
    );
    surface.setY(i, (1.595 - height) / 0.101);
  }
  // The sleeve changes orientation as hands clap or reach overhead. Bake
  // its second set of normals into the unused sleeve UVs instead of using
  // another shader attribute or recalculating every person's mesh on the CPU.
  const rest = position.clone();
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) === 7)
      position.setXYZ(i, rest.getX(i) + lift.getX(i), rest.getY(i) + lift.getY(i), rest.getZ(i) + lift.getZ(i));
  }
  computeVertexNormals(geometry);
  const normal = geometry.getAttribute("normal");
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) === 7) surface.setXYZ(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  }
  geometry.setAttribute("position", rest);
  computeVertexNormals(geometry);
  bakeCoatShade(geometry);
  return geometry;
}
