import * as THREE from "three";
import { contour, oval, piping, sweptForm } from "./horseAnatomy";

import { fitJockeyClothes } from "./jockeySkin";

type Point = [x: number, y: number, z: number];
type Materials = Record<"silk" | "trim" | "cap" | "breeches" | "boot" | "skin" | "face" | "lens", THREE.Material>;

export function dressJockey(jockey: THREE.Group, upperBody: THREE.Group, mat: Materials, mesh: (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh) {
  let mount = jockey;
  function addShape(g: THREE.BufferGeometry, m: THREE.Material, position: Point) {
    const part = mesh(g, m);
    part.position.set(...position);
    mount.add(part);
    return part;
  }
  const clothes = fitJockeyClothes(jockey, upperBody, mat.silk, mat.breeches);
  // The head pivots at the base of the neck. Face, lenses and helmet share the
  // joint so their fit does not change as the rider sights down the straight.
  const head = new THREE.Group();
  head.position.set(0.31, 0.43, 0);
  upperBody.add(head);
  upperBody.add(mesh(sweptForm([
    [0.275, 0.398, 0, 0.063, 0.068], [0.31, 0.43, 0, 0.072, 0.072],
    [0.371, 0.475, 0, 0.061, 0.062], [0.4, 0.495, 0, 0.047, 0.055],
  ]), mat.skin));
  mount = head;
  const face = addShape(faceShape(), mat.face, [0.429, 0.54, 0]);
  face.rotation.z = -0.12;
  const helmetCenter: Point = [0.420, 0.599, 0];
  // The liner follows the temples down behind the goggles. A flat lower
  // edge exposes the untextured sides of the skull under the peak.
  addShape(contour([
    [-0.135, 0.003, -0.037, 0.024], [-0.115, 0.023, -0.055, 0.063],
    [-0.079, 0.040, -0.057, 0.093], [-0.025, 0.051, -0.045, 0.108],
    [0.036, 0.046, -0.023, 0.105], [0.085, 0.039, -0.006, 0.082],
    [0.113, 0.026, 0.001, 0.050], [0.130, 0.017, 0.007, 0.018],
  ], 30), mat.boot, helmetCenter);
  const cap = addShape(contour([
    [-0.139, 0.008, -0.037, 0.022], [-0.124, 0.055, -0.046, 0.065],
    [-0.085, 0.099, -0.054, 0.105], [-0.030, 0.123, -0.040, 0.117],
    [0.035, 0.120, -0.018, 0.115], [0.082, 0.101, -0.003, 0.098],
    [0.116, 0.070, 0.004, 0.067], [0.133, 0.030, 0.009, 0.035],
    [0.135, 0.020, 0.011, 0.010],
  ], 32), mat.cap, helmetCenter);
  const visor = addShape(contour([
    [0.034, 0.015, 0.002, 0.102], [0.084, 0.016, 0.001, 0.112],
    [0.133, 0.010, -0.002, 0.099], [0.166, 0.001, -0.008, 0.060],
    [0.177, -0.004, -0.010, 0.012],
  ], 24), mat.cap, helmetCenter);
  visor.rotation.z = cap.rotation.z = -0.015;
  // Woven panels meet at the covered button. The lining and piping remain
  // visible against light-coloured caps in a head-on camera.
  addShape(oval(0.016, 0.008, 0.015), mat.cap, [0.416, 0.722, 0]);
  for (const side of [-1, 1]) {
    for (const direction of [-1, 1]) {
      const stitch: Point[] = [];
      for (let i = 0; i <= 10; i++) {
        const angle = 1.42 * i / 10;
        stitch.push([0.42 + direction * 0.092 * Math.sin(angle),
          0.600 + 0.124 * Math.cos(angle), side * 0.077 * Math.sin(angle)]);
      }
      head.add(mesh(piping(stitch, 0.0014, 4), mat.cap));
    }
    head.add(mesh(piping([[0.300, 0.581, side*0.051], [0.329, 0.574, side*0.081],
      [0.404, 0.579, side*0.105], [0.49, 0.600, side*0.086]], 0.004), mat.boot));
  }
  mount = upperBody;
  const collar = addShape(contour([
    [-0.029, 0.070, -0.065, 0.082], [0.0, 0.075, -0.065, 0.076], [0.025, 0.067, -0.059, 0.063],
  ], 22).rotateZ(Math.PI / 2), mat.trim, [0.318, 0.426, 0]);
  collar.rotation.z = -0.8;
  const { shoulder: cropArm, elbow: forearm, forearmSpace } = clothes;
  const cropHand = new THREE.Group();
  cropHand.pivot = new THREE.Vector3(0.551, 0.158, 0.19);
  forearmSpace.add(cropHand);
  const crop = new THREE.Group();
  cropHand.add(crop);
  let shaftBend: number[] = [];
  const boots: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const side = (x: number, y: number, z: number): Point => [x, y, z * s];
    const p = (points: Point[], radius: number, m: THREE.Material) => mount.add(mesh(piping(points, radius), m));
    const boot = new THREE.Group();
    boot.pivot = new THREE.Vector3(0.306, -0.074, s * 0.393);
    boot.rotation.order = "ZXY";
    jockey.add(boot);
    boots.push(boot);
    mount = boot;
    // The breeches fold over the knee. The boot follows shin, ankle and toe
    // in one shell, with the foot placed in the iron beneath the saddle.
    const garment = (stations: [number, number, number, number, number][], m: THREE.Material) => {
      const shaped = stations.map(([x, y, z, r, w]): [number, number, number, number, number] => [x, y, z * s, r, w]);
      const geometry = sweptForm(shaped, 18);
      const part = mesh(geometry, m);
      mount.add(part);
      return part;
    };
    garment([[0.308, -0.074, 0.393, 0.070, 0.07], [0.284, -0.105, 0.4, 0.075, 0.070],
    [0.22, -0.168, 0.401, 0.065, 0.066], [0.15, -0.259, 0.411, 0.06, 0.058],
    [0.084, -0.354, 0.415, 0.045, 0.048], [0.076, -0.397, 0.416, 0.046, 0.049],
    [0.12, -0.415, 0.417, 0.040, 0.055], [0.194, -0.426, 0.418, 0.036, 0.055],
    [0.246, -0.438, 0.417, 0.024, 0.042], [0.257, -0.441, 0.416, 0.015, 0.02]], mat.boot);
    // A level tread rests on the iron, with a distinct heel behind it.
    addShape(contour([
      [-0.091, 0.013, -0.007, 0.032], [-0.081, 0.016, -0.016, 0.045],
      [-0.032, 0.013, -0.016, 0.049], [-0.023, 0.015, -0.003, 0.047],
      [0.025, 0.010, -0.004, 0.050], [0.073, 0.011, -0.006, 0.046], [0.096, 0.008, 0, 0.025],
    ], 12), mat.boot, side(0.158, -0.462, 0.417));
    garment([[0.306, -0.074, 0.393, 0.072, 0.072],
      [0.298, -0.086, 0.397, 0.077, 0.074], [0.288, -0.10, 0.400, 0.076, 0.071]], mat.boot);
    const holdsCrop = s === 1;
    mount = holdsCrop ? forearmSpace : clothes.left.forearmSpace;
    garment([[0.525, 0.157, 0.192, 0.037, 0.037], [0.554, 0.16, 0.19, 0.034, 0.035]], mat.trim);
    if (holdsCrop) mount = cropHand;
    garment([[0.548, 0.159, 0.193, 0.031, 0.033], [0.575, 0.162, 0.193, 0.034, 0.038],
      [0.600, 0.155, 0.189, 0.028, 0.032], [0.613, 0.144, 0.184, 0.014, 0.025]], mat.boot);
    for (let finger = 0; finger < 4; finger++) {
      const z = 0.169 + finger * 0.011;
      p([side(0.588, 0.166, z), side(0.605, 0.151, z), side(0.600, 0.136, z), side(0.585, 0.132, z)], 0.006, mat.boot);
    }
    p([side(0.559, 0.169, 0.165), side(0.578, 0.178, 0.160), side(0.598, 0.169, 0.167)], 0.009, mat.boot);
    if (holdsCrop) {
      mount = crop;
      const shaft = garment([[0.605, 0.153, 0.184, 0.014, 0.014], [0.485, 0.16, 0.216, 0.014, 0.014],
        [0.466, 0.161, 0.221, 0.008, 0.008], [0.12, 0.174, 0.313, 0.006, 0.006],
        [0.015, 0.174, 0.341, 0.006, 0.006], [-0.003, 0.173, 0.346, 0.009, 0.018],
        [-0.084, 0.167, 0.365, 0.008, 0.019], [-0.092, 0.166, 0.367, 0.005, 0.013]], mat.boot);
      const pos = shaft.geometry.getAttribute("position");
      const bend: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        const t = THREE.MathUtils.clamp((0.466 - pos.getX(i)) / 0.558, 0, 1);
        bend.push(0, 0.14 * t * t, 0);
      }
      shaft.geometry.morphTargetsRelative = true;
      shaft.geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(bend, 3)];
      shaft.updateMorphTargets();
      shaftBend = shaft.morphTargetInfluences!;
    }
    mount = head;
    addShape(oval(0.021, 0.033, 0.015), mat.skin, side(0.400, 0.537, 0.085));
    p([side(0.403, 0.553, 0.096), side(0.394, 0.555, 0.098),
       side(0.392, 0.542, 0.099), side(0.396, 0.528, 0.097)], 0.003, mat.skin);
    const lens = addShape(oval(0.017, 0.030, 0.049), mat.lens, side(0.518, 0.561, 0.048));
    lens.rotation.y = -s * 0.57;
    lens.castShadow = false;
    p([side(0.539, 0.562, 0.010), side(0.532, 0.583, 0.028), side(0.514, 0.590, 0.054),
       side(0.494, 0.566, 0.090), side(0.500, 0.547, 0.078), side(0.521, 0.534, 0.044),
       side(0.538, 0.545, 0.017), side(0.539, 0.562, 0.010)], 0.004, mat.boot);
    p([side(0.495, 0.564, 0.087), side(0.444, 0.568, 0.096), side(0.382, 0.571, 0.094),
       side(0.342, 0.568, 0.067)], 0.010, mat.boot);
    p([side(0.375, 0.579, 0.093), side(0.395, 0.541, 0.102), side(0.425, 0.494, 0.089),
       side(0.449, 0.456, 0.067), side(0.449, 0.434, 0.033), side(0.451, 0.431, 0)], 0.0055, mat.boot);
  }
  const placket = mesh(piping([[0.328, 0.404, 0], [0.307, 0.359, 0], [0.270, 0.316, 0]], 0.0045), mat.trim);
  upperBody.add(placket);
  // Geometry above uses saddle coordinates so matching landmarks on separate
  // pieces is easy. Rebase each piece once to rotate about the neck joint.
  for (const part of head.children) part.position.sub(head.position);
  const grip = cropHand.pivot;
  const restDirection = new THREE.Vector3(-0.092, 0.166, 0.367).sub(grip).normalize();
  const surface = new THREE.Vector3(-0.767, 1.613, 0.333);
  const aim = new THREE.Vector3(), direction = new THREE.Vector3();
  const toForearm = new THREE.Matrix4(), correction = new THREE.Quaternion(), neutral = new THREE.Quaternion();
  let resting = true;
  function poseCrop(remainingMeters: number, offset: number) {
    // Distance gives the broadcast and replay the same pose, even across camera cuts.
    const travel = 185 - offset - remainingMeters;
    const inDrive = travel >= 0 && travel < 3 * 54;
    const meters = inDrive ? travel % 54 : 0;
    const atRest = meters === 0 || meters >= 20;
    if (atRest && resting) return;
    resting = atRest;
    const ramp = THREE.MathUtils.smootherstep;
    const load = ramp(meters, 0, 7.4) * (1 - ramp(meters, 8, 10.6));
    const strike = ramp(meters, 8, 10.6) * (1 - ramp(meters, 11.4, 20));
    const lag = ramp(meters, 8, 9.8) * (1 - ramp(meters, 9.8, 10.9));
    const rebound = ramp(meters, 10.9, 12.4) * (1 - ramp(meters, 12.4, 15.5));
    cropArm.rotation.set(-0.20 * load - 0.40 * strike, -0.42 * load, 0.32 * load - 1.56 * strike);
    const bend = 0.82 * load - 0.51 * strike;
    forearm.rotation.z = bend;
    cropHand.rotation.set(0, 0, -2.05 * load + 2.28 * strike);
    shaftBend[0] = -0.32 * load + 0.95 * lag - 0.56 * rebound;
    const aiming = strike > 0;
    if (aiming) {
      // Aim in horse-body space: the saddle, the camera and the rider's leaning torso all have different origins.
      forearmSpace.updateWorldMatrix(true, false);
      toForearm.copy(forearmSpace.matrixWorld).invert().multiply(jockey.parent!.matrixWorld);
      aim.copy(surface).applyMatrix4(toForearm).sub(grip).normalize();
      direction.copy(restDirection).applyQuaternion(cropHand.quaternion);
      correction.setFromUnitVectors(direction, aim);
      cropHand.quaternion.premultiply(neutral.identity().slerp(correction, strike));
    }
  }
  function carryCrop(left: boolean) {
    const hand = left ? clothes.left.forearmSpace : cropHand;
    if (crop.parent === hand) return;
    hand.add(crop);
    crop.scale.z = left ? -1 : 1;
  }
  return { clothes, head, cropHand, poseCrop, carryCrop, boots };
}

/** Front relief and pigment on a single face keep the mouth, nostrils and eye
 * sockets attached to the skull even when viewed from the other rail. */
function faceShape() {
  const g = contour([
    [-0.113, -0.009, -0.050, 0.029], [-0.102, 0.043, -0.077, 0.053], [-0.08, 0.079, -0.087, 0.073],
    [-0.061, 0.09, -0.082, 0.079], [-0.046, 0.099, -0.093, 0.082], [-0.031, 0.101, -0.097, 0.086],
    [-0.016, 0.104, -0.094, 0.088], [0.001, 0.103, -0.089, 0.091], [0.017, 0.102, -0.088, 0.091],
    [0.032, 0.106, -0.087, 0.09], [0.05, 0.106, -0.09, 0.086], [0.073, 0.089, -0.088, 0.082], [0.10, 0.071, -0.068, 0.066],
  ], 58).rotateZ(Math.PI / 2);
  const pos = g.getAttribute("position"), colors: number[] = [];
  const color = new THREE.Color(), flesh = new THREE.Color("#c68f7e"), lips = new THREE.Color("#875149"), stubble = new THREE.Color("#997c73");
  const feature = (y: number, z: number, cy: number, cz: number, sy: number, sz: number) => Math.exp(-(((y - cy) / sy) ** 2 + ((z - cz) / sz) ** 2));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = Math.abs(pos.getZ(i));
    const front = THREE.MathUtils.smoothstep(x, 0.02, 0.083);
    const noseTip = feature(y, z, -0.012, 0, 0.020, 0.019), bridge = feature(y, z, 0.014, 0, 0.046, 0.014);
    const socket = feature(y, z, 0.026, 0.045, 0.014, 0.021), cheek = feature(y, z, -0.01, 0.056, 0.026, 0.023);
    const upperLip = feature(y, z, -0.049, 0.015, 0.005, 0.024), lowerLip = feature(y, z, -0.058, 0, 0.0055, 0.035);
    const mouth = feature(y, z, -0.054 + z * z * 2, 0, 0.0024, 0.037), nostril = feature(y, z, -0.021, 0.015, 0.0035, 0.007);
    pos.setX(i, x + front * (0.023 * noseTip + 0.018 * bridge - 0.010 * socket + 0.015 * cheek + 0.008 * upperLip + 0.008 * lowerLip - 0.006 * mouth));
    color.copy(flesh).lerp(stubble, front * THREE.MathUtils.smoothstep(-y, 0.042, 0.105) * 0.48);
    color.lerp(lips, front * Math.min(1, upperLip * 0.75 + lowerLip * 0.68 + mouth));
    color.multiplyScalar(1 - front * (0.15 * socket + nostril * 0.52 + mouth * 0.37)); colors.push(color.r, color.g, color.b);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3)); g.computeVertexNormals(); return g;
}

/** Filtered twill and folds read at paddock distance and average out in a wide shot. */
export function wovenFabric(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vClothPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vClothPoint = position;');
    shader.fragmentShader = 'varying vec3 vClothPoint;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 cp = vClothPoint;
      float wrinkles = cp.y * 85.0 + 5.0 * sin(cp.x * 8.0) + 2.1 * sin(cp.z * 15.0 + cp.x * 4.0);
      float fold = pow(0.5 + 0.5 * cos(wrinkles), 5.0) * (0.4 + 0.6 * pow(abs(sin(cp.x * 8.0 + cp.y * 3.0)), 2.0));
      float weave = (cp.x + cp.y * 0.4 + cp.z * 0.55) * 1350.0;
      float visibility = 1.0 - smoothstep(0.35, 2.8, fwidth(weave));
      diffuseColor.rgb *= 1.0 - 0.12 * fold + 0.04 * visibility * cos(weave);
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
      vec3 tx = cross(dy, normal), ty = cross(normal, dx);
      float det = dot(dx, tx);
      // Relief varies with the cut of the garment and fades to flat in a long shot.
      float height = 0.0019 * fold + 0.00011 * visibility * cos(weave);
      normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * (tx * dFdx(height) + ty * dFdy(height)));
    `);
  };
  return material;
}
