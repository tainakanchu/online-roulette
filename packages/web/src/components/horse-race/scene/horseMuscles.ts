import * as THREE from "three";
import { NECK_ANGLE, NECK_ROOT } from "./horseAnatomy";
import { fitCoronet } from "./hoofSupport";

// The authored GLB, its low LOD and the temporary skin share one bind pose.
// Each relief is an oblique elliptical section through a muscle, in metres.
// Positive values lift the belly of a muscle, negatives separate it from
// the next. Keep the girth, saddle blanket and mane attachment undisturbed.
type Relief = [x: number, y: number, width: number, height: number, slope: number, depth: number];
const contours: Relief[] = [
  // Gluteus medius, biceps femoris and the channel beside the hamstrings.
  [-0.734, 1.675, 0.186, 0.128, 0.53, 0.022],
  [-0.771, 1.574, 0.106, 0.127, 0.86, -0.009],
  [-0.625, 1.434, 0.124, 0.2, 0.41, 0.026],
  [-0.761, 1.378, 0.099, 0.209, -0.41, -0.01],
  [-0.852, 1.387, 0.129, 0.238, -0.39, 0.015],
  // The lower head of the biceps turns towards the patella, with a
  // shallower groove running down to the head of the gastrocnemius.
  [-0.588, 1.248, 0.103, 0.14, -0.72, 0.01],
  [-0.648, 1.178, 0.084, 0.13, -0.62, -0.006],
  [-0.538, 1.168, 0.132, 0.197, -0.46, 0.016],
  [-0.427, 1.317, 0.086, 0.13, -0.58, -0.013],
  [-0.562, 1.041, 0.071, 0.143, 0.45, 0.014],
  [-0.715, 0.994, 0.087, 0.213, -0.1, 0.019],
  [-0.65, 0.953, 0.048, 0.148, -0.08, -0.008],
  [-0.571, 0.965, 0.043, 0.146, 0.38, 0.009],
  [-0.618, 0.916, 0.034, 0.133, 0.26, -0.007],
  // Serratus meeting the last ribs, above the abdominal tuck.
  [-0.402, 1.205, 0.065, 0.114, -0.3, 0.018],
  [-0.343, 1.226, 0.033, 0.087, -0.44, -0.008],
  [-0.334, 1.16, 0.109, 0.049, -0.73, 0.012],
  // The barrel already includes the bulk of the scapula. Round its
  // leading edge into the neck, keeping the hollow behind it shallow.
  [0.608, 1.621, 0.129, 0.222, -0.61, 0.02],
  [0.476, 1.533, 0.084, 0.154, -0.4, -0.011],
  [0.492, 1.319, 0.11, 0.191, 0.28, 0.029],
  // The deltoid crosses the blade towards the upper arm. A diagonal
  // valley separates it from the triceps and narrows into the elbow.
  [0.598, 1.291, 0.064, 0.151, -0.25, -0.023],
  [0.692, 1.331, 0.094, 0.157, -0.31, 0.02],
  [0.633, 1.103, 0.14, 0.066, 0.68, -0.013],
  [0.743, 1.233, 0.066, 0.145, 0.59, 0.013],
  [0.748, 1.607, 0.093, 0.204, -0.57, -0.009],
  [0.838, 1.352, 0.091, 0.134, -0.32, 0.017],
  [0.672, 0.999, 0.061, 0.174, 0.24, 0.028],
  [0.606, 0.978, 0.031, 0.157, 0.12, -0.014],
  [0.551, 1.021, 0.065, 0.178, -0.29, 0.02],
  // The brachiocephalicus runs diagonally from the upper arm up to
  // the throat. Its belly fans over the point of the shoulder.
  [0.891, 1.608, 0.119, 0.242, 0.83, 0.018],
  [0.97, 1.584, 0.078, 0.154, 0.86, -0.008],
  // Splenius and jugular groove, tapering off under the jaw.
  [1.027, 1.926, 0.092, 0.18, 0.83, 0.008],
  [1.083, 1.921, 0.056, 0.148, 0.96, -0.005],
  [1.204, 2.118, 0.082, 0.138, 0.95, 0.009],
  [0.84, 1.712, 0.099, 0.119, 0.8, 0.01],
  [0.98, 1.96, 0.13, 0.21, 0.81, 0.015],
  // Between the brachiocephalicus and sternocephalicus the jugular
  // groove rises towards the cheek. Keep the lower belly off the
  // midline, where the neck rounds into the windpipe.
  // https://pressbooks.umn.edu/largeanimalanatomy/chapter/thorax/
  [1.12, 1.905, 0.08, 0.219, 0.904, 0.017],
  [1.205, 1.907, 0.045, 0.223, 0.807, -0.019],
  [1.255, 1.889, 0.056, 0.22, 0.794, 0.026],
  [1.033, 1.793, 0.071, 0.178, 0.93, -0.007],
  [0.929, 1.834, 0.07, 0.189, 0.31, 0.014],
];

// A loaded triceps broadens behind the shoulder. The upper hindquarter
// contracts over the stifle and draws in below the point of the hip.
// The same four targets also drive the normal and shadow passes.
const forequarter: Relief[] = [
  [0.51, 1.29, 0.097, 0.173, 0.43, 0.026],
  [0.422, 1.272, 0.058, 0.169, 0.34, -0.013],
  [0.612, 1.25, 0.059, 0.17, -0.32, -0.012],
  [0.734, 1.235, 0.081, 0.16, 0.59, 0.019],
  [0.66, 1.035, 0.09, 0.117, -0.27, 0.012],
  // Carry the load into the same side of the neck. The crest and poll
  // stay still as the base widens just above the working shoulder.
  [0.618, 1.526, 0.123, 0.181, -0.54, 0.013],
  [0.806, 1.506, 0.104, 0.144, 0.69, 0.009],
  [0.91, 1.764, 0.121, 0.116, 0.4, 0.013],
  [1.067, 1.9, 0.092, 0.115, 0.81, 0.014],
  [1.158, 1.87, 0.056, 0.14, 0.916, -0.006],
  [1.218, 1.848, 0.063, 0.135, 0.778, 0.009],
];
const hindquarter: Relief[] = [
  [-0.713, 1.595, 0.155, 0.153, 0.52, 0.026],
  [-0.581, 1.296, 0.108, 0.192, -0.43, 0.018],
  [-0.67, 1.254, 0.077, 0.171, -0.32, -0.01],
  [-0.801, 1.231, 0.085, 0.194, -0.41, 0.017],
  [-0.733, 1.025, 0.056, 0.112, 0.48, -0.011],
];

// Start and span along the neck, then displacement below it in metres.
// Each smooth transition contributes both height and normal to the skin.
const throatProfile = [
  // Lift the hollow between the chest and the jaw. The two rises
  // still add up to 128 mm at 0.924 m, inside the moving cheek.
  [0.22, 0.27, 0.006], // chest
  [0.55, 0.374, 0.122], // flare into the jaw
  [0.83, 0.23, -0.054], // taper inside the cheek
] as const;

/** Pre-activate in late swing, brace through support and unload as
 * the heel rises. In particular, a hind hoof trailing well behind the
 * hip is no longer driving. The gait solver supplies the contact pulse.
 * https://pmc.ncbi.nlm.nih.gov/articles/PMC10252091/ */
export function muscleTension(front: boolean, sweep: number, bend: number, load: number) {
  const { smoothstep } = THREE.MathUtils;
  const advance = front ? smoothstep(sweep, -0.5, 0.59) : smoothstep(sweep, -0.98, 0.17);
  const brace = front ? 0.19 + 0.18 * advance : 0.09 + 0.44 * advance;
  const folded = smoothstep(Math.abs(bend), front ? 0.28 : 0.6, front ? 1.46 : 1.52);
  return (brace + load * (1 - brace)) * (1 - folded);
}

// While the cannon folds under the belly, the patella comes forward
// and the back of the thigh spreads over the upper end of the tibia.
function stifleFold(sweep: number, bend: number) {
  const { smoothstep } = THREE.MathUtils;
  return smoothstep(bend, 0.86, 1.63) * smoothstep(sweep, -0.88, -0.24) * (1 - smoothstep(sweep, -0.16, 0.19));
}

/** The upper IK link spans two anatomical segments. Pivot the surface
 * about the carpus or hock to let the elbow or stifle slide separately
 * under the trunk. This child bone carries skin only. */
export function rollUpperLeg(
  bone: THREE.Bone,
  length: number,
  front: boolean,
  sweep: number,
  gallop: number,
  bend = 0
) {
  const { smoothstep } = THREE.MathUtils;
  // The stifle folds with the hock as the trailing limb starts recovery.
  // Release the extra lift as the hock passes under the body.
  const recovery = front ? 0 : smoothstep(bend, 0.35, 1.24) * smoothstep(-sweep, 0.22, 0.91);
  // As the hock comes beneath the pelvis, carry the head of the
  // tibia forward with the patella. Keep the shaft behind it.
  const gather = front ? 0 : stifleFold(sweep, bend);
  // The radius starts opening before the folded cannon clears the
  // chest. Don't pull its skin back through the flexor tendons.
  const fold = front ? smoothstep(-bend, 1.61, 2.2) * smoothstep(sweep, 0.42, 0.94) : 0;
  // While the hoof is sweeping back towards the belly the elbow still
  // trails the breast. Let the radius tip forward about the fixed carpus,
  // releasing the extra roll as the blade starts to slide forward.
  const tuck = front ? smoothstep(-bend, 0.48, 1.6) * (1 - smoothstep(sweep, 0.04, 0.88)) : 0;
  const roll =
    gallop *
    (front
      ? 0.333 * smoothstep(sweep, 0.24, 1.11) +
        0.047 * smoothstep(sweep, 0.89, 1.24) -
        0.093 * fold -
        0.096 * smoothstep(-sweep, 0.05, 0.36) +
        0.228 * tuck
      : 0.142 * smoothstep(sweep, 0.25, 0.94) -
        0.116 * smoothstep(-sweep, 0.08, 0.73) +
        0.079 * recovery -
        0.081 * gather);
  bone.rotation.z = roll;
  // T(0,-length) R(roll) T(0,length) keeps the joint centre fixed.
  bone.position.set(-length * Math.sin(roll), length * (Math.cos(roll) - 1), 0);
  return roll;
}

/** The same forearm angle occurs twice in swing. On the way up the
 * folded knee lifts the shoulder point while the elbow trails. As the
 * leg opens the shoulder advances, then the ribs settle between the
 * blades on landing. Only move the skin carrier after solving the foot. */
export function poseScapula(
  shoulder: THREE.Group,
  hipX: number,
  hipY: number,
  bend: number,
  load: number,
  gallop: number
) {
  const { smoothstep } = THREE.MathUtils;
  const sweep = shoulder.rotation.z;
  const advance = smoothstep(sweep, 0.42, 1.23);
  const folded = smoothstep(-bend, 0.34, 1.85);
  const recovery = folded * (1 - advance);
  shoulder.position.x +=
    gallop * (0.5 * (hipX - shoulder.position.x) + 0.19 * advance - 0.03 * recovery - 0.014 * load);
  shoulder.position.y +=
    gallop * (0.76 * (hipY - shoulder.position.y) + 0.164 * advance + 0.038 * folded + 0.028 * load);
  shoulder.rotation.z += gallop * (-0.67 * sweep + 0.058 * recovery - 0.037 * load);
}

/** Let the hide slide back over the advancing shoulder blade. The neck
 * and chest stay anchored while the lower end travels with the elbow. */
export function glideShoulder(bone: THREE.Bone, sweep: number, gallop: number) {
  const extension = gallop * THREE.MathUtils.smoothstep(sweep, 0.38, 1.05);
  bone.position.x = -0.08 * extension;
  bone.rotation.z = 0.116 * extension;
  return gallop * THREE.MathUtils.smoothstep(sweep, 0.4, 1.16);
}

/** As the tibia trails the body, the skin over the hamstrings glides
 * towards the pelvis instead of rolling backwards with the femur. */
export function glideThigh(bone: THREE.Bone, sweep: number, gallop: number) {
  const extension = gallop * THREE.MathUtils.smoothstep(-sweep, 0.07, 0.725);
  bone.rotation.z = 0.225 * extension;
  bone.position.set(0.042 * extension, 0.018 * extension, 0);
}

/** The stifle swings forward while the hock is still high behind the
 * rump. Carry the back of the thigh towards the raised tendon, leaving
 * the stifle free to advance. This child of the thigh carries skin only. */
export function gatherHamstring(bone: THREE.Bone, sweep: number, bend: number, gallop: number) {
  const { smoothstep } = THREE.MathUtils;
  const recovery = gallop * smoothstep(-sweep, 0.12, 0.84) * smoothstep(bend, 0.15, 1.1);
  // On forward reach the lower end of the hamstring travels with the
  // stifle. Lift the fold under the buttock as the hock opens again.
  const reach = gallop * smoothstep(sweep, -0.28, 0.48) * (1 - smoothstep(bend, 0.48, 1.03));
  const gather = gallop * stifleFold(sweep, bend);
  bone.rotation.z = -0.303 * recovery - 0.064 * reach - 0.16 * gather;
  bone.position.set(
    -0.057 * recovery + 0.068 * reach - 0.047 * gather,
    0.008 * recovery + 0.042 * reach - 0.031 * gather,
    0
  );
}

/** The folded shafts squeeze the skin on the inside of the hinge.
 * Carry it along the bisector to avoid a notch through the cannon.
 * Outside, the point of the hock turns a little farther with the
 * metatarsus, stretching the tendon behind the lower leg. */
export function rollLimbJoint(
  cap: THREE.Bone,
  crease: THREE.Bone,
  length: number,
  front: boolean,
  roll: number,
  bend: number
) {
  const half = (bend + roll) * 0.5;
  const arc = 1 - Math.cos(half - roll);
  const dx = Math.cos(half) * arc,
    dy = Math.sin(half) * arc;
  const outer = front ? 0.017 : -0.016;
  // The inside guide is shared with the shafts. Its maximum influence
  // is 32% at the carpus and 24% at the hock. Let the compressed skin
  // slide towards the forearm rather than folding over the tendon.
  const inner = front ? -0.215 : 0.134;
  const slide = front ? 0.073 : 0;
  cap.rotation.z = front ? half : half + (bend - roll) * 0.062;
  cap.position.set(outer * dx, -length + outer * dy, 0);
  crease.rotation.z = half;
  crease.position.set(inner * dx - slide * dy, -length + inner * dy + slide * dx, 0);
}

/** Give the close-up skin extra samples across the turning surfaces.
 * The bind mesh can span half a fetlock with one edge. Split it before
 * assigning the hinge weights so the new samples follow the arc too. */
export function refineLimbJoints(geometry: THREE.BufferGeometry) {
  const index = geometry.index;
  if (!index) return;
  const p = geometry.getAttribute("position"),
    n = geometry.getAttribute("normal");
  const edges = new Map<number, number>();
  const pairs: number[] = [],
    triangles: number[] = [];
  const split = (a: number, b: number) => {
    const y = (p.getY(a) + p.getY(b)) / 2;
    if (y < 0.078 || y > 0.74) return -1;
    const across = Math.abs(p.getX(a) - p.getX(b));
    // Some triangles bridge the entire groove alongside the flexors.
    // Split across the shaft only. Lengthwise edges follow the fibres.
    if (y > 0.217 && y < 0.51) {
      if (across < 0.016) return -1;
    } else if (Math.abs(p.getY(a) - p.getY(b)) < 0.012 && (y <= 0.217 || across < 0.023)) return -1;
    const key = Math.min(a, b) * p.count + Math.max(a, b);
    const existing = edges.get(key);
    if (existing !== undefined) return existing;
    const id = p.count + pairs.length / 2;
    pairs.push(a, b);
    edges.set(key, id);
    return id;
  };
  // Both triangles along a boundary use the same midpoint. Rotate the
  // boundary triangle so its split edges come first, retaining winding.
  for (let i = 0; i < index.count; i += 3) {
    let a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    let u = split(a, b),
      v = split(b, c),
      w = split(c, a);
    if (u < 0 && v < 0 && w < 0) triangles.push(a, b, c);
    else if (u >= 0 && v >= 0 && w >= 0) triangles.push(a, u, w, u, b, v, w, v, c, u, v, w);
    else {
      while (u < 0 || w >= 0) {
        [a, b, c] = [b, c, a];
        [u, v, w] = [v, w, u];
      }
      triangles.push(a, u, c);
      if (v < 0) triangles.push(u, b, c);
      else triangles.push(u, b, v, u, v, c);
    }
  }
  const count = p.count + pairs.length / 2;
  const position = new THREE.Float32BufferAttribute(count * 3, 3);
  const normal = new THREE.Float32BufferAttribute(count * 3, 3);
  const ids = new THREE.Uint8BufferAttribute(count * 4, 4);
  const weights = new THREE.Uint8BufferAttribute(count * 4, 4, true);
  position.array.set(p.array);
  normal.array.set(n.array);
  ids.array.set(geometry.getAttribute("skinIndex").array);
  weights.array.set(geometry.getAttribute("skinWeight").array);
  const na = new THREE.Vector3(),
    nb = new THREE.Vector3(),
    m = new THREE.Vector3(),
    d = new THREE.Vector3();
  for (let i = p.count; i < count; i++) {
    const k = (i - p.count) * 2,
      a = pairs[k],
      b = pairs[k + 1];
    na.fromBufferAttribute(n, a);
    nb.fromBufferAttribute(n, b);
    d.fromBufferAttribute(p, b).sub(m.fromBufferAttribute(p, a));
    // Cubic Hermite midpoint with the edge tangent projected onto
    // the tangent plane at each end. A linear midpoint stays faceted.
    m.addScaledVector(d, 0.5)
      .addScaledVector(na, -d.dot(na) / 8)
      .addScaledVector(nb, d.dot(nb) / 8);
    na.add(nb).normalize();
    position.setXYZ(i, m.x, m.y, m.z);
    normal.setXYZ(i, na.x, na.y, na.z);
    const hip = 2 + (m.x > 0 ? 6 : 0) + (m.z > 0 ? 3 : 0);
    const upper = THREE.MathUtils.smoothstep(m.y, 0.54, 0.73);
    const foot = 1 - THREE.MathUtils.smoothstep(m.y, 0.09, 0.19);
    ids.setXYZW(i, 0, hip, hip + 1, hip + 2);
    weights.setXYZW(i, 0, upper, 1 - upper - foot, foot);
  }
  geometry
    .setIndex(triangles)
    .setAttribute("position", position)
    .setAttribute("normal", normal)
    .setAttribute("skinIndex", ids)
    .setAttribute("skinWeight", weights);
}

/** At maximum reach the forearm turns almost horizontal and the outside
 * of the elbow folds through the chest. Relax that patch in the flexed
 * pose, then pull the correction back into bind space. Bake once per LOD,
 * so each horse only needs two independent morph weights while running. */
function sculptElbows(
  geometry: THREE.BufferGeometry,
  offsets: THREE.BufferAttribute[],
  turns: THREE.BufferAttribute[]
) {
  const index = geometry.index;
  if (!index) return;
  const p = geometry.getAttribute("position"),
    n = geometry.getAttribute("normal");
  const w = geometry.getAttribute("skinWeight"),
    joints = geometry.getAttribute("skinIndex");
  const { smoothstep } = THREE.MathUtils;
  // Reference pose at peak protraction. Work in mirrored coordinates so
  // both sides use the same carpus and scapula landmarks, in metres.
  const arm = new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(0.156, 0, 1.58))
    .setPosition(1.38, 1.2, 0.19)
    .multiply(new THREE.Matrix4().makeTranslation(-0.62, -0.625, -0.225));
  const blade = new THREE.Matrix4()
    .makeRotationZ(0.535)
    .setPosition(0.805, 1.47, 0.225)
    .multiply(new THREE.Matrix4().makeTranslation(-0.62, -1.265, -0.225));
  const identity = new THREE.Matrix4();
  const points: THREE.Vector3[] = [],
    normals: THREE.Vector3[] = [];
  const inverse: THREE.Matrix4[] = [],
    neighbours: number[][] = [],
    patch: number[] = [];
  const influence = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = Math.abs(p.getZ(i));
    if (x < 0.22 || y < 0.7 || y > 1.45 || z < 0.02) continue;
    const upper = joints.getY(i) >= 8 ? w.getY(i) : 0,
      shoulder = w.getW(i);
    const pose = new THREE.Matrix4();
    for (let j = 0; j < 16; j++) {
      pose.elements[j] =
        upper * arm.elements[j] + shoulder * blade.elements[j] + (1 - upper - shoulder) * identity.elements[j];
    }
    points[i] = new THREE.Vector3(x, y, z).applyMatrix4(pose);
    normals[i] = new THREE.Vector3();
    neighbours[i] = [];
    influence[i] =
      smoothstep(x, 0.33, 0.58) *
      (1 - smoothstep(x, 0.86, 1.12)) *
      smoothstep(y, 0.78, 0.89) *
      (1 - smoothstep(y, 1.16, 1.36)) *
      smoothstep(z, 0.055, 0.157);
    if (influence[i] > 0) {
      inverse[i] = pose.invert();
      patch.push(i);
    }
  }
  const triangles: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    if (!points[a] || !points[b] || !points[c]) continue;
    // Reverse the mirrored triangles to keep their winding.
    if (p.getZ(a) < 0) triangles.push(a, c, b);
    else triangles.push(a, b, c);
    neighbours[a].push(b, c);
    neighbours[b].push(c, a);
    neighbours[c].push(a, b);
  }
  // Each vertex's one-ring centroid smooths the fold. Taper to the
  // unmodified sternum, ribs and distal limb, including at lower LODs.
  const passes = p.count > 12000 ? 14 : 4;
  for (let pass = 0; pass < passes; pass++) {
    for (const i of patch) {
      const sum = normals[i].set(0, 0, 0);
      for (const j of neighbours[i]) sum.add(points[j]);
    }
    for (const i of patch) {
      if (neighbours[i].length)
        points[i].lerp(normals[i].multiplyScalar(1 / neighbours[i].length), 0.58 * influence[i]);
      normals[i].set(0, 0, 0);
    }
  }
  // Irregular marching-cubes spacing lets adjacent points slide by
  // different amounts under the armpit. Average the *offset* in bind
  // space, so the edge also stays smooth when the arm opens part-way.
  const v = new THREE.Vector3(),
    other = new THREE.Vector3(),
    forward = new THREE.Matrix4();
  for (const i of patch) {
    v.fromBufferAttribute(p, i);
    v.z = Math.abs(v.z);
    normals[i].copy(points[i]).applyMatrix4(inverse[i]).sub(v);
  }
  for (const i of patch) {
    const weight = influence[i] * (1 - smoothstep(p.getX(i), 0.55, 0.68)) * (1 - smoothstep(p.getY(i), 0.97, 1.12));
    if (!weight || !neighbours[i].length) continue;
    v.set(0, 0, 0);
    for (const j of neighbours[i]) v.add(normals[j]);
    v.multiplyScalar(1 / neighbours[i].length);
    other.copy(normals[i]).lerp(v, weight);
    v.set(p.getX(i), p.getY(i), Math.abs(p.getZ(i)));
    points[i].addVectors(v, other).applyMatrix4(forward.copy(inverse[i]).invert());
  }
  for (const i of patch) normals[i].set(0, 0, 0);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2];
    v.subVectors(points[b], points[a]).cross(other.subVectors(points[c], points[a]));
    normals[a].add(v);
    normals[b].add(v);
    normals[c].add(v);
  }
  // Smooth the normals over one ring to avoid small facets in the hide
  // where marching cubes creates very narrow triangles.
  for (const i of patch) {
    const side = Math.sign(p.getZ(i)),
      target = side < 0 ? 4 : 5;
    v.copy(points[i]).applyMatrix4(inverse[i]);
    offsets[target].setXYZ(i, v.x - p.getX(i), v.y - p.getY(i), side * v.z - p.getZ(i));
    // Three.js transforms normals with the same bone blend as positions.
    other.copy(normals[i]).multiplyScalar(neighbours[i].length * 0.5);
    for (const j of neighbours[i]) other.add(normals[j]);
    other.transformDirection(inverse[i]);
    other.z *= side;
    v.fromBufferAttribute(n, i)
      .lerp(other, 0.78 * influence[i])
      .normalize();
    turns[target].setXYZ(i, v.x - n.getX(i), v.y - n.getY(i), v.z - n.getZ(i));
  }
}

// The outside of the knee rolls forward while the wrist folds. The
// extensor mass continues up the radius, separated from the flexors by
// a shallow furrow. Leave the compressed inside of the hinge alone.
// Each row gives centre, radii and displacement in the sagittal plane.
const carpalProfile = [
  [0.677, 0.623, 0.049, 0.076, 0.006],
  [0.669, 0.764, 0.054, 0.095, 0.013],
  [0.571, 0.797, 0.048, 0.08, -0.011],
  // In deep flexion the flexor line bridges the folded carpus and
  // the straight cannon, rather than dipping into the bone blend.
  [0.556, 0.553, 0.061, 0.069, -0.01],
  [0.56, 0.447, 0.052, 0.082, 0.009],
] as const;

// Both sides of the forearm taper onto the carpus. Follow the tendons
// across the joint instead of widening the entire wrist during recovery.
// The third coordinate measures distance from each leg's own centreline.
// https://pressbooks.umn.edu/largeanimalanatomy/chapter/distal-limb/
const carpalTendons: Fibre[] = [
  // Roll the flexors around the accessory bone into the back of the cannon.
  [0.58, 0.617, 0.047, 0.032, 0.169, 0.047, 0.12, -0.002, 0, 0.0048],
  [0.604, 0.635, 0.054, 0.027, 0.174, 0.054, 0.09, 0, 0, -0.0043],
  // A flatter outside face between the extensor tendons. The broad
  // tendon in front carries the highlight down from the radius.
  [0.627, 0.656, 0.058, 0.03, 0.153, 0.058, 0.13, 0, 0, 0.0025],
  [0.65, 0.687, 0.052, 0.03, 0.122, 0.052, 0.15, 0, 0, -0.0025],
  [0.668, 0.682, 0.033, 0.027, 0.128, 0.033, 0.14, 0.002, 0, 0.0016],
];

function sculptCarpi(geometry: THREE.BufferGeometry, offsets: THREE.BufferAttribute[], turns: THREE.BufferAttribute[]) {
  const { position: p, normal: n } = geometry.attributes;
  const direction = new THREE.Vector3(),
    point = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i),
      z = p.getZ(i);
    const y = p.getY(i);
    if (x < 0.42 || x > 0.84 || y < 0.246 || y > 0.985) continue;
    const target = z < 0 ? 6 : 7;
    const centre = Math.sign(z) * 0.225;
    point.set(x, y, z - centre);
    direction.fromBufferAttribute(n, i);
    if (contractFibre(point, direction, carpalTendons)) {
      x = point.x;
      z = point.z + centre;
      p.setXYZ(i, x, y, z);
      direction.normalize();
      n.setXYZ(i, direction.x, direction.y, direction.z);
    }
    let shift = 0,
      dx = 0,
      dy = 0;
    for (const [cx, cy, width, height, amount] of carpalProfile) {
      const u = (x - cx) / width,
        v = (y - cy) / height;
      const d = amount * Math.exp(-u * u - v * v);
      shift += d;
      dx -= (2 * u * d) / width;
      dy -= (2 * v * d) / height;
    }
    const t = (x - 0.625) / 0.082,
      h = (y - 0.637) / 0.059;
    const rise = 0.034 * Math.exp(-t * t - h * h);
    const flare = rise * (z - centre);
    offsets[target].setXYZ(i, shift, 0, flare);
    // Transform the normal with the inverse transpose of the profile.
    const nz = n.getZ(i) / (1 + rise);
    const nx = (n.getX(i) + (2 * t * flare * nz) / 0.082) / (1 + dx);
    direction.set(nx, n.getY(i) - nx * dy + (2 * h * flare * nz) / 0.059, nz).normalize();
    turns[target].setXYZ(i, direction.x - n.getX(i), direction.y - n.getY(i), direction.z - n.getZ(i));
  }
}

// Each muscle shortens along its own line of action. Restrict movement to
// an oblique ellipsoid around the working side, clear of strap and spine.
type Fibre = [
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  slope: number,
  dx: number,
  dy: number,
  dz: number,
];
const hockProfile: Fibre[] = [
  // Rear projection of the calcaneus, the hollow under its point,
  // then the flat side between the insertion and the tibial malleolus.
  [-0.763, 0.667, 0.23, 0.07, 0.064, 0.108, -0.16, -0.011, 0.011, 0],
  [-0.718, 0.568, 0.23, 0.061, 0.058, 0.122, -0.18, 0.003, -0.002, 0],
  // Carry the side of the heel down toward the metatarsus, set back
  // from the malleolus. This hollow stays visible on the folded leg.
  [-0.732, 0.626, 0.259, 0.045, 0.09, 0.061, -0.48, -0.006, 0, 0.006],
  [-0.684, 0.603, 0.275, 0.042, 0.082, 0.062, -0.41, 0, 0, -0.006],
  [-0.694, 0.689, 0.276, 0.041, 0.118, 0.065, -0.28, 0.002, 0.001, -0.012],
  [-0.642, 0.644, 0.281, 0.056, 0.06, 0.066, -0.26, 0.003, 0.006, 0.008],
  [-0.602, 0.581, 0.237, 0.067, 0.068, 0.095, 0.2, -0.009, 0.005, 0],
];
// Relative to each cannon's centreline. Both sides of a single leg
// carry a suspensory branch which runs back to a proximal sesamoid.
// Below it the narrower pastern inclines towards the front of the hoof.
// https://open.lib.umn.edu/largeanimalsurgery/chapter/tendon-anatomy/
const fetlockProfile: Fibre[] = [
  // Continue the flat dorsal face down across the rounded joint.
  [0.056, 0.136, 0, 0.052, 0.082, 0.093, -0.24, -0.011, 0, 0],
  [0.022, 0.138, 0.054, 0.029, 0.041, 0.042, -0.2, 0.0015, -0.0015, 0.0035],
  // The flexor lies over the paired sesamoids, following a continuous
  // curve down the back rather than dipping between joint and tendon.
  [-0.064, 0.132, 0, 0.054, 0.044, 0.077, 0.14, 0.002, 0.001, 0],
  [-0.053, 0.181, 0, 0.047, 0.055, 0.065, 0.23, -0.006, 0, 0],
  [-0.043, 0.142, 0.041, 0.036, 0.047, 0.04, 0.23, -0.002, 0, 0.006],
  [-0.02, 0.183, 0.043, 0.026, 0.068, 0.031, 0.14, 0, 0, -0.005],
  // The flexor turns under the sesamoids. Pull the pastern in on
  // either side, ending above the point where the shoe takes over.
  [-0.044, 0.087, 0, 0.044, 0.033, 0.081, -0.61, 0.008, 0, 0],
  [0.074, 0.087, 0, 0.046, 0.037, 0.085, -0.64, -0.005, 0, 0],
  [0.013, 0.088, 0.045, 0.075, 0.037, 0.044, -0.56, 0, 0, -0.0045],
];
const braceHock: Fibre[] = [
  // The flexors run behind the hock. Tighten the span below its bony
  // point, keeping the tip fixed as the leg takes weight.
  [-0.707, 0.548, 0.242, 0.044, 0.112, 0.067, -0.14, -0.006, 0, 0],
  [-0.685, 0.547, 0.265, 0.034, 0.113, 0.046, -0.24, -0.002, 0, 0.0045],
];
const braceFetlock: Fibre[] = [
  // The taut flexors run down the back of the cannon. Pull the skin
  // into the channel beside them and let the suspensory branches spread
  // over the sesamoids as the fetlock sinks. All four shafts use the
  // same local frame, mirrored either side of the leg.
  [-0.042, 0.383, 0.029, 0.026, 0.185, 0.035, -0.058, -0.001, 0, 0.0028],
  [-0.017, 0.382, 0.035, 0.023, 0.179, 0.032, -0.05, 0, 0, -0.0019],
  [-0.054, 0.209, 0, 0.039, 0.115, 0.065, 0.04, -0.006, 0, 0],
  [-0.037, 0.199, 0.034, 0.029, 0.116, 0.033, 0.11, -0.001, 0, 0.006],
  [-0.029, 0.146, 0.047, 0.039, 0.053, 0.039, 0.25, -0.003, -0.003, 0.005],
  [-0.013, 0.113, 0.047, 0.046, 0.042, 0.033, -1.33, 0, 0, 0.003],
];
// Follow the paired descending pectorals around the underside of the
// breast. Their lower margins turn in towards the medial forearm, with
// a shallow hollow on either side of the sternum behind the attachment.
// https://pressbooks.umn.edu/largeanimalanatomy/chapter/thoracic-limb-forelimb/
const breastProfile: Fibre[] = [
  [0.828, 1.101, 0.12, 0.185, 0.17, 0.111, 0.75, 0.008, -0.023, 0],
  [0.765, 1.084, 0.216, 0.148, 0.128, 0.086, 0.46, -0.013, 0.012, 0],
  [0.606, 0.993, 0.107, 0.19, 0.127, 0.099, 0.56, -0.008, 0.029, 0],
  // Recess the midline over the breastbone and under its lower turn.
  // On each side the descending sheet runs obliquely into the arm.
  // Keep the hollow continuous around the turn, away from the girth.
  [0.922, 1.171, 0, 0.195, 0.171, 0.138, 0.87, -0.021, 0.009, 0],
  [0.802, 1.092, 0, 0.172, 0.117, 0.084, 0.88, -0.009, 0.01, 0],
  [0.956, 1.247, 0.171, 0.147, 0.168, 0.119, 0.4, 0.01, -0.005, 0],
  [0.883, 1.181, 0.198, 0.153, 0.106, 0.102, 0.75, 0.013, -0.002, 0],
  [0.897, 1.279, 0.24, 0.153, 0.114, 0.121, 0.38, -0.009, 0.006, 0],
];
const braceChest: Fibre[] = [
  // The descending pectoral rolls forward beside the sternum while
  // the triceps draws up behind the point of the shoulder.
  [0.928, 1.188, 0.145, 0.196, 0.151, 0.112, 0.13, 0.023, 0.012, 0.011],
  [0.842, 1.246, 0.235, 0.156, 0.138, 0.105, -0.25, -0.012, 0.003, -0.009],
  // Carry the lower edge around to the arm. The transverse part fans
  // out below the descending part, leaving the sternum between them.
  [0.782, 1.162, 0.283, 0.157, 0.122, 0.118, 0.58, 0.007, 0.009, 0.013],
  [0.797, 1.065, 0.125, 0.155, 0.112, 0.091, 0.65, 0.014, -0.004, -0.006],
  [0.532, 1.282, 0.332, 0.158, 0.249, 0.172, 0.27, -0.015, 0.025, 0.004],
  [0.687, 1.237, 0.307, 0.112, 0.178, 0.124, -0.35, 0.009, 0.016, 0.007],
  [0.538, 1.128, 0.32, 0.119, 0.224, 0.138, -0.13, -0.011, 0.008, 0.014],
  [0.499, 0.962, 0.219, 0.11, 0.124, 0.136, -0.24, -0.012, 0.015, -0.003],
  // The trunk settles between the two blades during support. Raise
  // the spine of the loaded blade and release the hollow behind it.
  [0.586, 1.548, 0.37, 0.144, 0.244, 0.192, -0.54, -0.01, 0.016, 0.004],
  [0.473, 1.472, 0.365, 0.106, 0.161, 0.157, -0.36, -0.009, 0.006, -0.012],
];
// As the hind leg comes under the flank the oblique sheet running
// back from the last ribs tightens. The outer edge rolls in while the
// underside draws up. Stop below the cloth and short of the girth.
const braceFlank: Fibre[] = [
  [-0.139, 1.145, 0.233, 0.218, 0.131, 0.15, 1.39, -0.008, 0.014, -0.004],
  [-0.205, 1.22, 0.24, 0.192, 0.114, 0.143, 1.21, 0, 0.005, -0.004],
];
// Tuck the underside between the two legs. The tail root stays on
// the midline above the cleft, with a hamstring column on either side.
const rumpProfile: Fibre[] = [
  [-0.927, 1.177, 0, 0.255, 0.292, 0.146, -0.42, 0.06, 0.038, 0],
  [-0.745, 1.057, 0, 0.247, 0.206, 0.173, -0.39, 0.053, 0.065, 0],
  [-0.951, 1.329, 0.193, 0.208, 0.274, 0.151, -0.34, -0.031, 0.011, 0],
  [-0.831, 1.109, 0.22, 0.163, 0.217, 0.145, -0.41, 0.004, 0.02, 0],
  [-0.803, 1.117, 0.227, 0.148, 0.206, 0.144, -0.16, -0.024, -0.026, 0],
  [-0.485, 1.122, 0.249, 0.136, 0.207, 0.145, 0.22, 0.022, 0.008, 0],
];
const driveHip: Fibre[] = [
  // Draw the outer thigh up and back while the forward head pulls
  // towards the stifle. Leave the root of the tail stationary.
  [-0.677, 1.482, 0.342, 0.192, 0.24, 0.163, 0.16, -0.014, 0.019, 0.009],
  [-0.861, 1.277, 0.25, 0.191, 0.281, 0.178, -0.36, -0.022, 0.024, 0.011],
  // Continue the separation of biceps and semitendinosus towards
  // the gluteal mass. The widest point sits high on the outer thigh.
  [-0.716, 1.294, 0.381, 0.136, 0.263, 0.145, -0.34, 0.003, 0.015, -0.006],
  [-0.535, 1.205, 0.332, 0.152, 0.201, 0.158, -0.46, 0.024, 0.018, 0.01],
  // Keep the patella ahead of the upper tibia. The calf widens
  // behind it and thins into the tendon above the point of the hock.
  [-0.497, 1.043, 0.25, 0.126, 0.197, 0.153, 0.29, 0.025, 0.004, 0.008],
  [-0.763, 1.024, 0.247, 0.12, 0.226, 0.153, -0.13, -0.023, -0.006, 0.009],
  [-0.676, 0.922, 0.312, 0.084, 0.179, 0.108, 0.17, -0.004, 0.006, 0.012],
  // Tension behind the gaskin continues down to the point of the hock.
  [-0.756, 0.802, 0.23, 0.059, 0.152, 0.088, -0.04, -0.011, 0.004, 0],
  [-0.7, 0.789, 0.279, 0.037, 0.154, 0.07, -0.12, 0.002, 0.006, -0.009],
];
const reachFore: Fibre[] = [
  // Draw the descending pectoral up and forward with the humerus.
  // Its lower end narrows, while the long head of the triceps above
  // the elbow starts bracing before hoof strike.
  // https://pmc.ncbi.nlm.nih.gov/articles/PMC10218737/
  [0.878, 1.17, 0.183, 0.191, 0.168, 0.143, 0.61, 0.019, 0.024, -0.01],
  // Lift the transverse fibres over the reaching arm. Keep the fold
  // under the rib cage clear of the advancing elbow on this side.
  [0.65, 1.026, 0.116, 0.179, 0.141, 0.086, 0.63, -0.01, 0.021, 0.009],
  [0.442, 0.988, 0.194, 0.141, 0.143, 0.149, -0.25, 0.038, 0.037, -0.013],
  [0.769, 1.081, 0.268, 0.173, 0.226, 0.132, 0.4, 0.026, 0.008, 0.018],
  [0.507, 1.267, 0.389, 0.145, 0.172, 0.124, 0.35, -0.009, 0.006, 0.01],
  // Spread the upper attachment against the sternum as the shoulder
  // advances, keeping the leading edge flush with the base of the neck.
  [0.991, 1.214, 0.137, 0.169, 0.162, 0.106, 0.6, -0.021, 0.007, 0.004],
  // With the foreleg reaching, draw the lower end of the blade
  // forward and tighten the long band along the side of the neck.
  // Keep this pull out of the saddle, withers and opposite shoulder.
  [0.737, 1.338, 0.352, 0.135, 0.138, 0.159, -0.24, 0.015, 0.008, -0.009],
  [0.855, 1.52, 0.294, 0.126, 0.218, 0.135, 0.64, 0.014, 0.016, 0.014],
  // Rotate the upper end back as the humerus comes forward. The
  // leading edge rises into the base of the neck above the collar.
  [0.544, 1.674, 0.319, 0.173, 0.185, 0.178, -0.51, -0.031, 0.009, 0.015],
  [0.71, 1.583, 0.327, 0.113, 0.188, 0.173, -0.55, 0.013, 0.011, 0.019],
  // Lift the skin behind the elbow, but keep the point of the elbow
  // below the fold, carrying the long head down towards the radius.
  [0.465, 1.008, 0.231, 0.13, 0.176, 0.152, -0.22, 0.032, 0.027, -0.008],
  [0.541, 1.112, 0.313, 0.121, 0.253, 0.146, -0.23, -0.009, -0.008, 0.022],
  [0.528, 1.225, 0.312, 0.168, 0.207, 0.16, 0.36, 0.014, 0.004, -0.018],
  [0.636, 1.136, 0.333, 0.137, 0.212, 0.166, 0.16, 0.01, 0.008, 0.02],
  [0.668, 0.978, 0.302, 0.091, 0.166, 0.14, 0.18, 0.011, 0.001, 0.018],
  [0.597, 0.997, 0.313, 0.059, 0.181, 0.133, -0.07, 0.004, 0.003, -0.017],
  [0.55, 0.957, 0.227, 0.112, 0.213, 0.127, -0.17, -0.031, 0.009, 0.009],
  [0.691, 0.893, 0.224, 0.092, 0.19, 0.114, 0.13, 0.01, 0.002, 0.005],
];
const foldFore: Fibre[] = [
  // The upper arm rolls back over the rib cage on recovery. Let the
  // chest broaden on that side, clear of the breast collar and midline.
  [0.884, 1.167, 0.174, 0.198, 0.171, 0.134, 0.53, -0.009, -0.012, 0.017],
  [0.743, 1.047, 0.139, 0.179, 0.123, 0.108, 0.61, -0.016, -0.006, 0.01],
  [0.803, 1.184, 0.287, 0.161, 0.194, 0.135, 0.42, 0.01, 0.002, 0.021],
  // The elbow draws back as the knee closes. Carry that tension up
  // the back of the blade, flattening the leading head of the deltoid.
  [0.501, 1.376, 0.392, 0.155, 0.244, 0.143, 0.07, -0.019, 0.012, 0.018],
  [0.714, 1.407, 0.386, 0.129, 0.196, 0.142, -0.43, -0.013, -0.008, -0.015],
  [0.582, 1.64, 0.332, 0.176, 0.192, 0.171, -0.58, 0.025, -0.009, 0.011],
  // The flexor mass hangs behind the radius, broad at the elbow and
  // running out above the small accessory bone behind the carpus.
  [0.524, 0.919, 0.226, 0.114, 0.212, 0.143, -0.25, -0.019, 0.008, 0.004],
  [0.679, 0.864, 0.23, 0.086, 0.17, 0.115, 0.14, 0.015, 0.004, 0.01],
  [0.626, 0.877, 0.307, 0.048, 0.161, 0.093, 0.1, 0.002, 0, -0.01],
  [0.55, 1.019, 0.312, 0.119, 0.224, 0.115, -0.31, -0.009, 0.016, 0.02],
];

/** Add longitudinal displacement to the same targets as the existing
 * lateral bulge. Apply the inverse transpose of each displacement field
 * to the loaded normal so highlights travel with the contracting belly. */
function contractFibre(point: THREE.Vector3, normal: THREE.Vector3, profile: Fibre[]) {
  const side = Math.sign(point.z);
  let changed = false;
  for (const [x, y, z, rx, ry, rz, slope, dx, dy, dz] of profile) {
    const v = (point.y - y) / ry;
    if (Math.abs(v) >= 1) continue;
    const u = (point.x - x - slope * (point.y - y)) / rx;
    const w = (side * point.z - z) / rz;
    const r = 1 - u * u - v * v - w * w;
    if (r <= 0) continue;
    changed = true;
    const gx = (-4 * r * u) / rx,
      gy = (-4 * r * v) / ry - slope * gx,
      gz = (-4 * r * w) / rz;
    const k = (normal.x * dx + normal.y * dy + side * normal.z * dz) / (1 + gx * dx + gy * dy + gz * dz);
    normal.set(normal.x - gx * k, normal.y - gy * k, normal.z - side * gz * k);
    point.set(point.x + dx * r * r, point.y + dy * r * r, point.z + side * dz * r * r);
  }
  return changed;
}

function sculptContractions(
  geometry: THREE.BufferGeometry,
  offsets: THREE.BufferAttribute[],
  turns: THREE.BufferAttribute[]
) {
  const { position, normal } = geometry.attributes;
  const point = new THREE.Vector3(),
    direction = new THREE.Vector3();
  const apply = (i: number, target: number, profile: Fibre[], centreX = 0, centreZ = 0) => {
    const offset = offsets[target],
      tilt = turns[target];
    const x = position.getX(i) - centreX,
      y = position.getY(i),
      z = position.getZ(i) - centreZ;
    point.set(x + offset.getX(i), y + offset.getY(i), z + offset.getZ(i));
    direction.set(normal.getX(i) + tilt.getX(i), normal.getY(i) + tilt.getY(i), normal.getZ(i) + tilt.getZ(i));
    if (!contractFibre(point, direction, profile)) return;
    direction.normalize();
    offset.setXYZ(i, point.x - x, point.y - y, point.z - z);
    tilt.setXYZ(i, direction.x - normal.getX(i), direction.y - normal.getY(i), direction.z - normal.getZ(i));
  };
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    const side = z > 0 ? 1 : 0;
    if (y > 0.07 && y < 0.568) {
      const fore = x > 0;
      apply(i, side + (fore ? 2 : 0), braceFetlock, fore ? 0.62 : -0.64, Math.sign(z) * (fore ? 0.225 : 0.23));
    }
    if (x < 0 && y > 0.43 && y < 0.66) apply(i, side, braceHock);
    // The abdominal wall crosses x=0. Keep its support tied to the
    // hind leg on that side even on the last ribs ahead of the origin.
    if (x > -0.5 && x < 0.16 && y > 1.01 && y < 1.34 && Math.abs(z) > 0.07) apply(i, side, braceFlank);
    if (y < (x < 0 ? 0.63 : 0.69) || y > (x < 0 ? 1.74 : 1.86) || Math.abs(z) < 0.03 || Math.abs(x) < 0.26) continue;
    if (x < 0) apply(i, side, driveHip);
    else {
      apply(i, side + 2, braceChest);
      apply(i, side + 4, reachFore);
      apply(i, side + 6, foldFore);
    }
  }
}

/** Sculpt once on the shared mesh, preserving its smooth marching-cubes
 * normals by applying the inverse transpose of each local deformation. */
export function shapeRacehorse(geometry: THREE.BufferGeometry) {
  const p = geometry.getAttribute("position"),
    n = geometry.getAttribute("normal");
  const indices = geometry.getAttribute("skinIndex"),
    weights = geometry.getAttribute("skinWeight");
  const normal = new THREE.Vector3();
  const jointPoint = new THREE.Vector3();
  // Four load targets, two elbow extensions and two carpal flexions.
  const target = () => Array.from({ length: 8 }, () => new THREE.Float32BufferAttribute(p.count * 3, 3));
  const bulge = target(),
    turn = target();
  const cos = Math.cos(NECK_ANGLE),
    sin = Math.sin(NECK_ANGLE);
  // The GLB has UNORM8 weights, the procedural LOD uses Float32.
  const pack = (v: number) => (weights.normalized ? Math.round(v * 255) / 255 : v);
  const { smoothstep } = THREE.MathUtils;
  // Blend the arm and thigh into their shafts over the same 15 cm on
  // both axes, including the gradients used to transform the normals.
  const taperHeight = 0.15;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    const y = p.getY(i);
    const restZ = p.getZ(i);
    let z = restZ;
    // Taper the gaskin towards the reciprocal tendons above the hock.
    // Keep the stifle, midline and point of the hock out of the taper.
    if (x < -0.22 && x > -1.06 && y > 0.68 && y < 1.24) {
      const u = (x + 0.64) / 0.42,
        v = (y - 0.96) / 0.28;
      const a = 1 - u * u,
        b = 1 - v * v;
      const t = THREE.MathUtils.clamp((Math.abs(z) - 0.02) / 0.15, 0, 1);
      const side = t * t * (3 - 2 * t),
        strength = 0.157;
      const shrink = strength * a * a * b * b * side;
      const dx = (-4 * strength * a * u * b * b * side) / 0.42;
      const dy = (-4 * strength * a * a * b * v * side) / 0.28;
      const dz = (6 * strength * a * a * b * b * Math.sign(z) * t * (1 - t)) / 0.15;
      const ax = x + 0.665,
        az = z - Math.sign(z) * 0.23;
      x -= ax * shrink;
      z -= az * shrink;
      p.setX(i, x);
      p.setZ(i, z);
      // Inverse transpose of the radial squeeze, including its gradient.
      const nx = n.getX(i),
        nz = n.getZ(i);
      const slope = (nx * ax + nz * az) / (1 - shrink - dx * ax - dz * az);
      normal.set(nx + dx * slope, (n.getY(i) + dy * slope) * (1 - shrink), nz + dz * slope).normalize();
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    // The common calcaneal tendon continues up the rear edge of the
    // gaskin. Carry it past the narrowing above the point of the hock.
    if (x < -0.64 && x > -0.9 && y > 0.675 && y < 1.065) {
      const u = (x + 0.77) / 0.13,
        v = (y - 0.87) / 0.195;
      const a = 1 - u * u,
        b = 1 - v * v;
      const depth = 0.012 * a * a * b * b;
      const dx = (-4 * 0.012 * a * u * b * b) / 0.13;
      const dy = (-4 * 0.012 * a * a * b * v) / 0.195;
      x -= depth;
      p.setX(i, x);
      const nx = n.getX(i) / (1 - dx);
      normal.set(nx, n.getY(i) + nx * dy, n.getZ(i)).normalize();
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    // The extensor and flexor masses taper from the elbow to the carpus.
    // Widen both faces of each forearm, preserving the midline and leaving
    // the narrow section above the fetlock clear of this deformation.
    if (x > 0.28 && y > 0.49 && y < 1.28) {
      const u = (x - 0.618) / 0.171,
        v = (y - 0.887) / 0.155;
      const lateral = Math.abs(z) - 0.225,
        w = lateral / 0.15;
      const t = THREE.MathUtils.clamp((Math.abs(z) - 0.055) / 0.092, 0, 1);
      const span = 0.49 * Math.exp(-u * u - v * v - w * w);
      const factor = span * t * t * (3 - 2 * t);
      const dz = factor * (1 - 2 * w * w) + (lateral * span * 6 * t * (1 - t)) / 0.092;
      const shift = Math.sign(z) * factor * lateral;
      const nz = n.getZ(i) / (1 + dz);
      normal.set(n.getX(i) + (nz * shift * 2 * u) / 0.171, n.getY(i) + (nz * shift * 2 * v) / 0.155, nz).normalize();
      z += shift;
      p.setZ(i, z);
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    // Lift the shallow arch between the forelimbs. The two bellies of
    // the descending pectorals continue down either side of the sternum.
    if (x > 0.2 && x < 1.18 && y > 0.53 && y < 1.38) {
      const u = (x - 0.768) / 0.224,
        v = (y - 0.99) / 0.176,
        w = z / 0.161;
      const rise = 0.089 * Math.exp(-u * u - v * v - w * w);
      p.setY(i, y + rise);
      const ny = n.getY(i) / (1 - (2 * rise * v) / 0.176);
      normal.set(n.getX(i) + (ny * 2 * rise * u) / 0.224, ny, n.getZ(i) + (ny * 2 * rise * w) / 0.161).normalize();
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    if (y < 0.81) {
      // The foreleg already has a broad carpus and fetlock in the rest
      // mesh. Flatten the two caps, preserving the deeper hind hock.
      const fore = x > 0;
      const leg = (fore ? 2 : 0) + (z > 0 ? 1 : 0);
      const centreX = fore ? 0.62 : -0.64;
      const centreZ = Math.sign(z) * (fore ? 0.225 : 0.23);
      const kneeSpan = fore ? 0.068 : 0.098;
      const knee = (y - 0.616) / kneeSpan,
        fetlock = (y - 0.151) / 0.054;
      const swell = (fore ? -0.132 : -0.023) * Math.exp(-knee * knee);
      const joint = (fore ? -0.024 : 0.052) * Math.exp(-fetlock * fetlock);
      const shaft = (y - 0.364) / 0.118,
        waist = (fore ? 0.016 : 0.071) * Math.exp(-shaft * shaft);
      const width = 1 + swell + joint - waist;
      const gradient = -2 * ((knee * swell) / kneeSpan + (fetlock * joint) / 0.054 - (shaft * waist) / 0.118);
      const localX = x - centreX,
        localZ = z - centreZ;
      // Calcaneal tuber just above the hind hinge, accessory carpal bone
      // behind the fore knee. Both lie on the caudal edge of the joint.
      const rear = THREE.MathUtils.clamp(-localX / 0.063, 0, 1);
      const ridge = (y - (fore ? 0.646 : 0.666)) / 0.062;
      const point = (fore ? 0.007 : 0.019) * Math.exp(-ridge * ridge);
      // The tendon continues down the back of the cannon beyond the
      // projection of the joint, especially below the calcaneus.
      const run = (y - 0.537) / 0.092;
      const tendon = (fore ? 0.002 : 0.01) * Math.exp(-run * run);
      const depth = point + tendon;
      const profile = rear * rear * (3 - 2 * rear);
      const offsetX = depth * profile;
      // Linear blending collapses the outside of a folded joint by
      // cos(bend/2). Share that contour with the bisector bone. The skin
      // inside the fold must still compress, particularly behind the knee.
      const offset = y - 0.625;
      const face = localX * Math.sign(x);
      if (Math.abs(offset) < 0.152) {
        // The skin follows a longer arc over the joint than the tendon
        // on the inside. Spread compression over the two adjacent shafts
        // so the inner surface never folds into a single edge.
        const outside = smoothstep(face, 0, 0.041);
        // Use a separate guide inside the fold. Both guides have zero
        // weight where they meet on the flat side of the joint.
        const tuck = (fore ? 0.32 : 0.24) * smoothstep(-face, 0, 0.056);
        const arc = 1 - smoothstep(Math.abs(offset), 0, fore ? 0.152 - 0.052 * outside : 0.152);
        const crease = 1 - smoothstep(Math.abs(offset), 0.012, fore ? 0.152 : 0.143);
        const cap = pack(0.96 * outside * arc + tuck * crease);
        const fold = smoothstep(-face, 0, 0.036);
        const share = THREE.MathUtils.lerp(weights.getY(i), smoothstep(offset, -0.15, 0.15), fold);
        const upper = pack((1 - cap) * share);
        indices.setXYZW(i, (face < 0 ? 26 : 18) + leg, 2 + 3 * leg, 3 + 3 * leg, 0);
        weights.setXYZW(i, cap, upper, Math.max(0, 1 - cap - upper), 0);
      } else if (y < 0.246) {
        // The dorsal skin ends on the rising rim of the rigid hoof. If
        // it follows the pastern all the way down, the side of the toe
        // breaks through the wall as the fetlock sinks. Let the heel
        // bulbs compress independently behind the turn of the coronet.
        const toe = smoothstep(localX, -0.031, 0.08);
        const forward = Math.max(0, localX);
        const height = y - 0.4 * forward;
        const rim = pack(toe * (1 - smoothstep(height, 0.016, 0.058 + 0.2 * forward)));
        // Centre the roll on the sesamoids. The tendon just above
        // them stays with the cannon as the pastern folds back.
        if (rim > 0 || y > 0.079) {
          const distance = y - 0.137;
          const cap = pack((1 - rim) * 0.69 * (1 - smoothstep(Math.abs(distance), 0, distance < 0 ? 0.058 : 0.072)));
          const lower = pack((1 - rim - cap) * smoothstep(y, 0.084, 0.211));
          indices.setXYZW(i, 22 + leg, 3 + 3 * leg, 4 + 3 * leg, 32 + leg);
          weights.setXYZW(i, cap, lower, Math.max(0, 1 - rim - cap - lower), rim);
        }
      }
      let length = width,
        breadth = width,
        crossSlope = 0;
      if (y < 0.068) length *= fitCoronet(y, localX);
      let slopeX = gradient * localX + 2 * profile * ((ridge * point) / 0.062 + (run * tendon) / 0.092);
      let slopeZ = gradient * localZ;
      if (y > 0.112 && y < 0.68) {
        // A flat dorsal face, a shallow channel, then the pair of flexor
        // tendons on the back edge. Fade into the joints with zero slope.
        const h = (y - 0.396) / 0.284;
        const span = 1 - 0.28 * h ** 2 - 0.72 * h ** 4;
        const blend = span * span,
          falloff = (-2 * (0.56 * h + 2.88 * h ** 3) * span) / 0.284;
        // The rear edge retreats toward the carpus in the bind pose.
        const axis = localX + 0.012 * h;
        const a = (axis + 0.038) / 0.018,
          b = (axis + 0.017) / 0.014,
          c = (axis - 0.009) / 0.02;
        const flexor = 0.145 * Math.exp(-a * a),
          groove = -0.108 * Math.exp(-b * b),
          bone = 0.059 * Math.exp(-c * c);
        // Give the hind cannon a deeper section between the joints.
        // This span ends above the pastern, leaving the hoof fit intact.
        const hind = fore ? 0 : 0.021;
        const relief = flexor + groove + bone + hind;
        const extension = 0.13 + hind;
        length += extension * blend;
        breadth += relief * blend;
        slopeX += localX * extension * falloff;
        crossSlope = -2 * localZ * blend * ((a * flexor) / 0.018 + (b * groove) / 0.014 + (c * bone) / 0.02);
        slopeZ += localZ * relief * falloff + (crossSlope * 0.012) / 0.284;
      }
      p.setX(i, centreX + localX * length - offsetX);
      p.setZ(i, centreZ + localZ * breadth);
      const nz = n.getZ(i) / breadth;
      const nx = (n.getX(i) - nz * crossSlope) / (length + (6 * rear * (1 - rear) * depth) / 0.063);
      normal.set(nx, n.getY(i) - nx * slopeX - nz * slopeZ, nz).normalize();
      if (y < 0.251) {
        jointPoint.set(p.getX(i) - centreX, y, p.getZ(i) - centreZ);
        if (contractFibre(jointPoint, normal, fetlockProfile)) {
          p.setXYZ(i, jointPoint.x + centreX, jointPoint.y, jointPoint.z + centreZ);
          normal.normalize();
        }
      } else if (!fore && y > 0.51) {
        jointPoint.fromBufferAttribute(p, i);
        if (contractFibre(jointPoint, normal, hockProfile)) {
          p.setXYZ(i, jointPoint.x, jointPoint.y, jointPoint.z);
          normal.normalize();
        }
      }
      n.setXYZ(i, normal.x, normal.y, normal.z);
      // As the fetlock takes weight, the flexor tendons stand out along
      // the back of the cannon. Leave both ends and the bony face fixed.
      const h = (y - 0.378) / 0.154;
      const t = THREE.MathUtils.clamp((centreX - p.getX(i) - 0.014) / 0.041, 0, 1);
      if (Math.abs(h) < 1 && t > 0) {
        const curve = 1 - h * h,
          span = 0.0034 * curve * curve;
        const flexor = t * t * (3 - 2 * t);
        bulge[leg].setX(i, -span * flexor);
        const tx = normal.x / (1 + (6 * span * t * (1 - t)) / 0.041);
        const ty = normal.y - (tx * 4 * 0.0034 * flexor * h * curve) / 0.154;
        const magnitude = Math.hypot(tx, ty, normal.z) || 1;
        turn[leg].setXYZ(i, tx / magnitude - normal.x, ty / magnitude - normal.y, normal.z / magnitude - normal.z);
      }
      continue;
    }

    // The baked arm weights stop at 1.52 m. Continue the oblique
    // blade over the ribs and into the neck, using the same guide as
    // the elbow. A squared falloff keeps the withers and sternum still.
    const across = (x - 0.63 + 0.54 * (y - 1.434)) / 0.28;
    const blade = Math.max(0, 1 - across * across - ((y - 1.434) / 0.328) ** 2);
    const glide = 0.186 * blade * blade * smoothstep(y, 1.26, 1.48) * smoothstep(Math.abs(restZ), 0.132, 0.3);
    const baked = indices.getY(i);
    if (baked >= 2 || glide > 0) {
      const joint = baked >= 2 ? baked : restZ < 0 ? 8 : 11;
      // Anchor the underside to the barrel, gradually handing off
      // to the swinging limb on each side and to the neck above.
      // Spread the forearm's pull across the lower breast so a
      // raised knee cannot pinch the skin against the sternum.
      const span = x > 0 ? 0.236 - 0.088 * smoothstep(y, 1.13, 1.37) : 0.222;
      const spread = smoothstep(Math.abs(restZ), 0.009, span);
      const chest = smoothstep(y, 0.82, 0.94);
      const girth = smoothstep(Math.abs(x), 0.16, 0.605);
      // The semitendinosus runs up the back of the thigh to the pelvis.
      // Carry its contour with the extending hind limb, tapering the
      // influence out well below the tail and across the midline.
      const hamstring = smoothstep(-x, 0.6, 0.806) * (1 - smoothstep(y, 1.012, 1.52));
      // Carry each descending pectoral forward with its own shoulder.
      // The breastbone stays fixed and the pull dies out at the collar.
      const breast =
        x > 0.66
          ? 0.5 *
            smoothstep(x, 0.66, 0.91) *
            (1 - smoothstep(x, 0.96, 1.27)) *
            (1 - smoothstep(y, 1.1, 1.49)) *
            smoothstep(y, 0.86, 1.02)
          : 0;
      // Let the skin slide up the front of the breast instead of
      // bunching at the short forward edge of the baked leg weights.
      let attachment = baked >= 2 ? weights.getY(i) : 0;
      if (x > 0.53 && y < 1.37) {
        const lowerChest = (1 - smoothstep(y, 0.92, 1.52)) * (1 - smoothstep(x, 0.705, 1.228));
        const fan = smoothstep(x, 0.53, 0.68) * (1 - smoothstep(y, 1.13, 1.37));
        attachment = THREE.MathUtils.lerp(attachment, lowerChest, fan);
      }
      const base = Math.max(attachment, hamstring, breast) * THREE.MathUtils.lerp(1, spread * girth, chest);
      const limb = pack(base + (1 - base) * glide);
      const alongNeck = (x - NECK_ROOT[0]) * cos + (y - NECK_ROOT[1]) * sin;
      const neck = pack(smoothstep(alongNeck, -0.04, 0.4) * (1 - limb));
      // The shoulder bones follow scapular glide and pelvis rotation
      // without pulling the whole shoulder around the knee's pivot.
      const pectoral = THREE.MathUtils.lerp(1, smoothstep(x, 0.58, 0.85), smoothstep(Math.abs(restZ), 0.02, 0.24));
      // The distal skin ends at 0.81 m. Start the thigh at zero weight
      // there so the Achilles contour stays continuous in full flexion.
      const proximal =
        x < 0
          ? smoothstep(y, 0.81, 1.22 - 0.064 * hamstring)
          : smoothstep(y, 0.961 - 0.225 * pectoral, 1.265 - 0.22 * pectoral);
      const shoulder = pack(limb * proximal);
      const leg = (joint - 2) / 3;
      // The two hind limbs have no neck influence. Reuse that weight
      // for the skin over the common tendon, tapering into the croup.
      const rear =
        leg < 2 && x < -0.62 ? pack(shoulder * smoothstep(-x, 0.62, 0.766) * (1 - smoothstep(y, 0.994, 1.235))) : 0;
      indices.setXYZW(i, 0, joint, rear > 0 ? 30 + leg : 1, 14 + leg);
      weights.setXYZW(i, Math.max(0, 1 - limb - neck), limb - shoulder, neck + rear, shoulder - rear);
    }

    // Flare the forearm into the elbow.
    // Ease out above the tendon so the shaft stays narrow under load.
    if (x > 0.26 && x < 0.98 && y < 1.29) {
      const width = 0.154,
        height = 0.164;
      const u = (x - 0.62) / width;
      const v = (y - 0.941) / height;
      const t = THREE.MathUtils.clamp((y - 0.81) / taperHeight, 0, 1);
      const volume = 0.057 * Math.exp(-u * u - v * v);
      const amount = volume * t * t * (3 - 2 * t);
      const dx = (amount * (1 - 2 * u * u)) / width;
      const dy = u * ((6 * volume * t * (1 - t)) / taperHeight - (2 * amount * v) / height);
      p.setX(i, x + u * amount);
      const nx = n.getX(i) / (1 + dx);
      normal.set(nx, n.getY(i) - nx * dy, n.getZ(i)).normalize();
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    let reliefX = x,
      reliefY = y;
    if (x < -0.3 && y < 1.61) {
      jointPoint.set(x, y, z);
      normal.fromBufferAttribute(n, i);
      if (contractFibre(jointPoint, normal, rumpProfile)) {
        reliefX = jointPoint.x;
        reliefY = jointPoint.y;
        p.setXY(i, reliefX, reliefY);
        normal.normalize();
        n.setXYZ(i, normal.x, normal.y, normal.z);
      }
    }

    // Fill the throat up to the masseter. Work below the crest in neck
    // coordinates so all three skins still meet the same mane and poll.
    const along = (x - NECK_ROOT[0]) * cos + (y - NECK_ROOT[1]) * sin;
    const height = (y - NECK_ROOT[1]) * cos - (x - NECK_ROOT[0]) * sin;
    if (along > throatProfile[0][0] && height < 0.118) {
      let throat = 0,
        slope = 0;
      for (const [start, span, depth] of throatProfile) {
        const u = THREE.MathUtils.clamp((along - start) / span, 0, 1);
        throat += depth * u * u * (3 - 2 * u);
        slope += (depth * 6 * u * (1 - u)) / span;
      }
      const v = THREE.MathUtils.clamp((0.118 - height) / 0.27, 0, 1);
      const lower = v * v * (3 - 2 * v);
      const drop = throat * lower;
      // Sample the side muscles in the same frame as the new normal.
      // Otherwise a highlight cuts across the groove where the jaw turns.
      reliefX += sin * drop;
      reliefY -= cos * drop;
      p.setXY(i, reliefX, reliefY);
      const tangent = n.getX(i) * cos + n.getY(i) * sin;
      const up = (n.getY(i) * cos - n.getX(i) * sin) / (1 + (throat * 6 * v * (1 - v)) / 0.27);
      const forward = tangent + up * slope * lower;
      normal.set(forward * cos - up * sin, forward * sin + up * cos, n.getZ(i)).normalize();
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }

    // Paired pectorals flank a shallow groove on the front of the chest.
    if (x > 0.73 && y < 1.88) {
      const front = THREE.MathUtils.clamp((p.getX(i) - 0.73) / 0.19, 0, 1);
      const fade = front * front * (3 - 2 * front);
      const height = p.getY(i);
      const h = (height - 1.237) / 0.17;
      // Splay the fibres towards the inside of the forearms. Recess
      // their outer edge so the shoulder point rolls over the chest.
      // Round the transition across the sternum so the opposing
      // slopes meet with a common tangent even at the lowest LOD.
      const radius = Math.sqrt(z * z + 0.022 ** 2);
      const lateral = radius - 0.135 + 0.335 * (height - 1.237);
      const side = lateral / 0.089,
        edge = (lateral - 0.104) / 0.054;
      const pec = 0.044 * Math.exp(-side * side - h * h);
      const crease = -0.015 * Math.exp(-edge * edge - h * h);
      const groove = -0.022 * Math.exp(-((z / 0.064) ** 2) - h * h);
      // Fill out the hollow above the pectorals so the underside of
      // the neck meets the chest without a step at the breast collar.
      const join = 0.016 * Math.exp(-(((height - 1.415) / 0.146) ** 2) - (z / 0.18) ** 2);
      let lift = pec + groove + crease + join;
      const slope = (side * pec) / 0.089 + (edge * crease) / 0.054;
      let dy = -2 * ((h * (pec + groove + crease)) / 0.17 + 0.335 * slope + (join * (height - 1.415)) / 0.146 ** 2);
      let dz = -2 * ((z / radius) * slope + (z * groove) / 0.064 ** 2 + (z * join) / 0.18 ** 2);
      // The neck's round base in the bind mesh protrudes between
      // the pectorals. Compress only the excess on the front of the
      // sternum. The quadratic join keeps the tangent continuous.
      const depth = height - 1.22;
      const sternum = 0.971 + 0.638 * depth - 0.83 * depth * depth - 0.53 * z * z;
      const dist = p.getX(i) - sternum;
      const blend = THREE.MathUtils.clamp((dist + 0.03) / 0.06, 0, 1);
      const excess = dist > 0.03 ? dist : 0.03 * blend * blend;
      const span = THREE.MathUtils.clamp((0.23 - Math.abs(z)) / 0.118, 0, 1);
      const top = THREE.MathUtils.clamp((0.26 - Math.abs(height - 1.23)) / 0.13, 0, 1);
      const width = 0.92 * span * span * (3 - 2 * span);
      const extent = top * top * (3 - 2 * top);
      const compress = extent * width;
      lift -= compress * excess;
      dy +=
        compress * blend * (0.638 - 1.66 * depth) +
        (width * excess * 6 * top * (1 - top) * Math.sign(height - 1.23)) / 0.13;
      dz += -compress * blend * 1.06 * z + (0.92 * extent * excess * 6 * span * (1 - span) * Math.sign(z)) / 0.118;
      p.setX(i, p.getX(i) + fade * lift);
      const dx = 1 + (6 * front * (1 - front) * lift) / 0.19 - fade * compress * blend;
      const nx = n.getX(i);
      normal.set(nx, n.getY(i) * dx - nx * fade * dy, n.getZ(i) * dx - nx * fade * dz).normalize();
      n.setXYZ(i, normal.x, normal.y, normal.z);
    }
    if (x > 0.38 && y < 1.45 && Math.abs(z) < 0.37) {
      jointPoint.fromBufferAttribute(p, i);
      normal.fromBufferAttribute(n, i);
      if (contractFibre(jointPoint, normal, breastProfile)) {
        p.setXY(i, jointPoint.x, jointPoint.y);
        normal.normalize();
        n.setXYZ(i, normal.x, normal.y, normal.z);
      }
    }
    if (Math.abs(z) < 0.04 || Math.abs(x) < 0.26) continue;
    const t = THREE.MathUtils.clamp((Math.abs(z) - 0.04) / 0.174, 0, 1);
    const side = t * t * (3 - 2 * t) * Math.sign(z);
    // Ease into the ribs and the tendons instead of stepping across a
    // vertex row at the edge of the muscle. Keep the gradient continuous.
    const a = THREE.MathUtils.clamp((Math.abs(x) - 0.26) / 0.133, 0, 1);
    const b = THREE.MathUtils.clamp((y - 0.81) / taperHeight, 0, 1);
    const sx = a * a * (3 - 2 * a),
      sy = b * b * (3 - 2 * b);
    const scale = side * sx * sy;
    const gx = (side * sy * 6 * a * (1 - a) * Math.sign(x)) / 0.133;
    const gy = (side * sx * 6 * b * (1 - b)) / taperHeight;
    const gz = (sx * sy * 6 * t * (1 - t)) / 0.174;
    const leg = (x > 0 ? 2 : 0) + (z > 0 ? 1 : 0);
    const nx = n.getX(i),
      ny = n.getY(i),
      nz = n.getZ(i);
    let lift = 0,
      restLift = 0,
      dx = 0,
      dy = 0;
    // Release the shoulder's pull before it reaches the throatlash.
    // The distance along the neck is unchanged by the drop above.
    const release = THREE.MathUtils.clamp((along - 0.6) / 0.22, 0, 1);
    const tension = 1 - release * release * (3 - 2 * release);
    const falloff = (-6 * release * (1 - release)) / 0.22;
    // Integrate the active fibres on top of the resting contour. Write
    // only the delta to this leg's target so its opposite stays still.
    for (let pose = 0; pose < 2; pose++) {
      const shapes = pose === 0 ? contours : x > 0 ? forequarter : hindquarter;
      for (const [cx, cy, width, height, slope, depth] of shapes) {
        const v = (reliefY - cy) / height;
        if (Math.abs(v) > 3) continue;
        const u = (reliefX - cx - slope * (reliefY - cy)) / width;
        if (Math.abs(u) > 3) continue;
        let value = depth * Math.exp(-u * u - v * v);
        if (pose === 1 && release > 0) {
          dx += value * falloff * cos;
          dy += value * falloff * sin;
          value *= tension;
        }
        lift += value;
        dx -= (2 * value * u) / width;
        dy -= 2 * value * (v / height - (slope * u) / width);
      }
      const up = nz / (1 + gz * lift);
      normal.set(nx - up * (scale * dx + lift * gx), ny - up * (scale * dy + lift * gy), up).normalize();
      if (pose === 0) {
        restLift = lift;
        p.setZ(i, z + lift * scale);
        n.setXYZ(i, normal.x, normal.y, normal.z);
      } else {
        // Subtract before the Float32 position rounds the resting shape.
        bulge[leg].setZ(i, (lift - restLift) * scale);
        turn[leg].setXYZ(i, normal.x - n.getX(i), normal.y - n.getY(i), normal.z - n.getZ(i));
      }
    }
  }
  sculptElbows(geometry, bulge, turn);
  sculptCarpi(geometry, bulge, turn);
  sculptContractions(geometry, bulge, turn);
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = bulge;
  geometry.morphAttributes.normal = turn;
  return geometry;
}
