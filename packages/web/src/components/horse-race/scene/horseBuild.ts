import { BufferAttribute, type BufferGeometry, type Group, MathUtils, Vector3 } from "three";
import { baseHorseWeight } from "../../../utils/paddock";
import { NECK_ANGLE, NECK_ROOT } from "./horseAnatomy";

// The weigh-in describes the same horse throughout the parade and the
// race. Frame and height persist between races. Only condition follows
// short-term changes in weight. The ranges are artistic, not predictions.
export function horseBuild(seed: number, weight: number) {
  const frame = ((seed >>> 13) % 127) / 63 - 1;
  const structure = (baseHorseWeight(seed) - 480) / 60;
  return {
    height: 0.03 * structure + 0.023 * frame,
    // A hard clamp would hide small weigh-in changes for the largest horses.
    volume: Math.tanh((weight - 480) / 52 - 0.18 * frame),
    frame,
  };
}

// In the gallop, forelimb loading compresses the thorax once per stride.
// At a walk use the same slow breath that opens the nostrils.
export function ribExpansion(phase: number, time: number, gallop: number) {
  return MathUtils.lerp(0.33 * Math.sin(time * 2), Math.cos(phase - 0.16), gallop);
}

// The ventral outline draws up as the poll reaches forward. Follow the
// actual nod, including individual carriage, without a second stride clock.
export function neckReach(gallop: number, pitch: number) {
  // Even a brisk walk can blend in a little gallop (up to 0.064).
  const running = MathUtils.smoothstep(gallop, 0.07, 1);
  return running * (0.4 + 0.6 * MathUtils.smoothstep(0.78 - pitch, 0, 0.44));
}

// Raise the trunk with the seat, bit and rider. Keep the four solved leg
// chains fixed in track space even during a bank. The skin blends the
// extra height into the muscular sling above the elbows and stifles.
export function adjustWithers(body: Group, legs: { upper: Group; shoulder: Group }[], height: number, up: Vector3) {
  body.position.y += height;
  const { x, y, z, w } = body.quaternion;
  up.set(2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w));
  for (const { upper, shoulder } of legs) {
    upper.position.addScaledVector(up, -height);
    shoulder.position.addScaledVector(up, -0.36 * height);
  }
}

// Smooth patches in the rest pose. Depth and length move the outline,
// width scales each flank about the midline. Keep the lower legs, the
// saddle tree and upper neck out of the deformation.
type Patch = readonly [cx: number, cy: number, rx: number, ry: number, dx: number, dy: number, width: number];

const volume: Patch[] = [
  [0.14, 0.986, 0.77, 0.45, 0, -0.058, 0.117], // ribs and sternum
  [-0.25, 1.088, 0.42, 0.33, 0, -0.021, 0.065], // hollow under the flank
  [0.765, 1.344, 0.441, 0.58, 0.038, -0.007, 0.102], // shoulder
  [1.106, 1.89, 0.375, 0.407, 0.017, -0.015, 0.105], // base of neck
  [-0.788, 1.321, 0.378, 0.565, -0.025, 0, 0.094], // thigh
  [-0.769, 1.755, 0.307, 0.393, -0.012, 0.034, 0.08], // croup
];

// Vary the balance between the shoulder and quarters independently of
// mass. A higher, rangier horse carries a more tucked-up underline.
const frame: Patch[] = [
  [-0.182, 1.037, 0.543, 0.361, 0.013, 0.029, -0.066],
  [-0.82, 1.453, 0.33, 0.531, -0.021, 0.012, 0.058],
  [0.726, 1.48, 0.399, 0.451, -0.012, 0.006, -0.062],
  [1.07, 1.868, 0.307, 0.35, -0.017, 0.008, -0.076],
];
const breath: Patch[] = [
  [-0.118, 1.079, 0.542, 0.351, -0.005, -0.013, 0.057],
  [0.246, 1.145, 0.358, 0.312, 0.003, -0.004, 0.022],
];

// In the neck's bind frame, lift the underside between the breast and
// throat latch. Taper beneath the jugular so the crest, rein contact and
// skin over the poll keep their existing fit to the mane and the jaw.
const reach: Patch[] = [
  [0.375, -0.264, 0.382, 0.238, 0, 0.054, -0.106],
  [0.57, -0.214, 0.245, 0.179, 0, 0.022, -0.06],
  // Keep the paired muscles either side of the windpipe rounding
  // out beneath the jugular groove as the centre draws upwards.
  [0.385, -0.146, 0.366, 0.09, 0, 0, 0.05],
];

/** Bake once per shared LOD. The same relative targets drive the shadow,
 * reflection and colour passes. Retain the smooth normals of the authored
 * skin by applying the first-order inverse transpose of each deformation. */
export function addBuildTargets(skin: BufferGeometry) {
  const p = skin.getAttribute("position"),
    n = skin.getAttribute("normal");
  const normal = new Vector3(),
    delta = new Vector3(),
    tilt = new Vector3();
  for (const [name, patches] of [
    ["volume", volume],
    ["frame", frame],
    ["breath", breath],
    ["neckReach", reach],
  ] as const) {
    const neck = name === "neckReach";
    const c = neck ? Math.cos(NECK_ANGLE) : 1,
      s = neck ? Math.sin(NECK_ANGLE) : 0;
    const floor = neck ? 1.4 : 0.76;
    const move = new BufferAttribute(new Float32Array(3 * p.count), 3);
    const turn = new BufferAttribute(new Float32Array(3 * p.count), 3);
    move.name = turn.name = name;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      if (y < floor) continue;
      const along = neck ? (x - NECK_ROOT[0]) * c + (y - NECK_ROOT[1]) * s : x;
      const height = neck ? (y - NECK_ROOT[1]) * c - (x - NECK_ROOT[0]) * s : y;
      const taper = MathUtils.clamp((y - floor) / 0.18, 0, 1);
      const support = taper * taper * (3 - 2 * taper);
      const gradient = (6 * taper * (1 - taper)) / 0.18;
      normal.fromBufferAttribute(n, i);
      delta.set(0, 0, 0);
      tilt.copy(normal);
      for (const [cx, cy, rx, ry, forward, up, width] of patches) {
        const u = (along - cx) / rx,
          v = (height - cy) / ry;
        const t = 1 - u * u - v * v;
        if (t <= 0) continue;
        const falloff = support * t * t * t,
          dz = z * width;
        const dx = c * forward - s * up,
          dy = s * forward + c * up;
        delta.x += falloff * dx;
        delta.y += falloff * dy;
        delta.z += falloff * dz;
        const projection = normal.x * dx + normal.y * dy + normal.z * dz;
        const slope = 6 * t * t * support * projection;
        tilt.x += slope * ((c * u) / rx - (s * v) / ry);
        tilt.y += slope * ((s * u) / rx + (c * v) / ry) - t * t * t * gradient * projection;
        tilt.z -= falloff * width * normal.z;
      }
      if (delta.lengthSq() === 0) continue;
      tilt.normalize().sub(normal);
      move.setXYZ(i, delta.x, delta.y, delta.z);
      turn.setXYZ(i, tilt.x, tilt.y, tilt.z);
    }
    skin.morphAttributes.position!.push(move);
    skin.morphAttributes.normal!.push(turn);
  }
  return skin;
}
