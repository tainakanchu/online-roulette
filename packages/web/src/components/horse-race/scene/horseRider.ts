import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { contour, oval, piping, sweptForm } from "./horseAnatomy";
import { JockeyArticulation, type JockeyPoseInput, type JockeySide } from "./jockeyPose";

type Point = [x: number, y: number, z: number];
type Materials = Record<"silk" | "trim" | "cap" | "breeches" | "boot" | "skin" | "face" | "lens", THREE.Material>;
type MeshFactory = (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh;

export interface JockeyRig {
  torso: THREE.Mesh;
  /** Actual left/right rein grips in the horse-body frame. */
  hands: readonly [THREE.Vector3, THREE.Vector3];
  pose(input: JockeyPoseInput): void;
  dispose(): void;
}

type CrossSection = { centre: THREE.Vector3; depth: number; width: number; distal: number };

function section(a: THREE.Vector3, b: THREE.Vector3, t: number, depth: number, width: number, distal = 0): CrossSection {
  return { centre: new THREE.Vector3().lerpVectors(a, b, t), depth, width, distal };
}

/** One sewn shell spans a hinge. Weights change through the elbow or knee fold,
 * so the two segments stay joined even in the tightest part of the stride. */
function articulatedCloth(stations: CrossSection[], proximal: number, distal: number, sleeve = false) {
  const g = sweptForm(stations.map(({centre, depth, width}) => [centre.x, centre.y, centre.z, depth, width]), 20);
  const indices: number[] = [], weights: number[] = [];
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) {
    const t = (1 - uv.getY(i)) * (stations.length - 1);
    const row = Math.max(0, Math.min(stations.length - 2, Math.floor(t)));
    const blend = THREE.MathUtils.lerp(stations[row].distal, stations[row + 1].distal, t - row);
    indices.push(proximal, distal, 0, 0);
    weights.push(1 - blend, blend, 0, 0);
    if (sleeve) uv.setY(i, 0.004 + 0.386 * uv.getY(i));
  }
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(indices, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  return g;
}

/** The two leg openings meet at the crotch and share a waistband. Shape this
 * seam in the pelvis frame before blending into the independently moving thighs. */
function sewBreeches(geometry: THREE.BufferGeometry, rig: JockeyArticulation, limb: JockeySide) {
  const {side} = limb, hip = rig.hips.position;
  const pos = geometry.getAttribute("position"), indices = geometry.getAttribute("skinIndex");
  const weights = geometry.getAttribute("skinWeight");
  const sides = 20, lastRow = 7;
  const top = new THREE.Vector3(), lower = new THREE.Vector3(), crotch = new THREE.Vector3();
  const pelvisBone = rig.bones.indexOf(rig.hips), chestBone = rig.bones.indexOf(rig.chest);
  const thighBone = rig.bones.indexOf(limb.hip);
  for (let i = 0; i < sides; i++) {
    const angle = i * Math.PI * 2 / sides, c = Math.cos(angle), arc = Math.sin(angle) * side;
    const outer = Math.max(0, arc);
    const inseam = Math.max(0, -arc);
    top.set(0.071 * c, 0.030, side * 0.109 * outer).applyQuaternion(rig.chest.quaternion).add(hip);
    crotch.set(hip.x - 0.027 + 0.065 * c, hip.y - 0.107, hip.z);
    top.lerp(crotch, inseam);
    lower.fromBufferAttribute(pos, lastRow * sides + i);
    for (let row = 0; row < lastRow; row++) {
      const t = row / lastRow, curve = Math.sin(Math.PI * t);
      const index = row * sides + i;
      const back = (1 - c) / 2;
      pos.setXYZ(index, THREE.MathUtils.lerp(top.x, lower.x, t) - curve * (0.017 + 0.113 * back),
        THREE.MathUtils.lerp(top.y, lower.y, t) + 0.009 * curve,
        THREE.MathUtils.lerp(top.z, lower.z, t) + side * outer * 0.034 * curve);
      // The waistband tucks under the actual jacket as the rider folds forward.
      const jacket = (1 - t) ** 3 * (1 - inseam);
      indices.setXYZW(index, chestBone, pelvisBone, thighBone, 0);
      weights.setXYZW(index, jacket, 1 - t - jacket, t, 0);
    }
  }
  const faces = Array.from(geometry.getIndex()!.array);
  const first = side > 0 ? 0 : sides / 2;
  for (let i = 1; i < sides / 2 - 1; i++) {
    faces.push(first, (first + i + 1) % sides, (first + i) % sides);
  }
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
}

function fitClothes(rig: JockeyArticulation, limb: JockeySide) {
  const {hip, knee, ankle, shoulder, elbow, wrist} = limb;
  const h = hip.position, k = knee.position, a = ankle.position;
  const s = shoulder.position, e = elbow.position;
  const thigh = articulatedCloth([
    section(h, k, -0.055, 0.072, 0.083), section(h, k, 0.075, 0.104, 0.103),
    section(h, k, 0.28, 0.107, 0.092), section(h, k, 0.53, 0.092, 0.080),
    section(h, k, 0.79, 0.073, 0.067, 0.04), section(h, k, 0.91, 0.072, 0.066, 0.18),
    section(h, k, 0.99, 0.069, 0.064, 0.47), section(k, a, 0.075, 0.062, 0.062, 0.81),
    section(k, a, 0.17, 0.055, 0.057, 1), section(k, a, 0.24, 0.051, 0.050, 1),
  ], rig.bones.indexOf(hip), rig.bones.indexOf(knee));
  sewBreeches(thigh, rig, limb);
  const shaft = articulatedCloth([
    section(k, a, 0.151, 0.063, 0.065), section(k, a, 0.165, 0.070, 0.069),
    section(k, a, 0.193, 0.068, 0.067), section(k, a, 0.225, 0.064, 0.065),
    section(k, a, 0.38, 0.073, 0.069), section(k, a, 0.56, 0.063, 0.058),
    section(k, a, 0.78, 0.047, 0.048), section(k, a, 0.91, 0.045, 0.048, 0.10),
    section(k, a, 1, 0.046, 0.051, 0.75), section(k, a, 1.07, 0.041, 0.046, 1),
  ], rig.bones.indexOf(knee), rig.bones.indexOf(ankle));
  const arm = articulatedCloth([
    section(s, e, -0.11, 0.054, 0.049), section(s, e, 0.09, 0.078, 0.075),
    section(s, e, 0.24, 0.069, 0.060), section(s, e, 0.59, 0.058, 0.052),
    section(s, e, 0.82, 0.057, 0.053, 0.04), section(s, e, 0.96, 0.053, 0.053, 0.32),
    section(e, wrist, 0.03, 0.053, 0.054, 0.63), section(e, wrist, 0.17, 0.055, 0.052, 1),
    section(e, wrist, 0.39, 0.048, 0.046, 1), section(e, wrist, 0.66, 0.044, 0.041, 1),
    section(e, wrist, 0.90, 0.036, 0.035, 1), section(e, wrist, 1.03, 0.032, 0.033, 1),
  ], rig.bones.indexOf(shoulder), rig.bones.indexOf(elbow), true);
  return {thigh, shaft, arm};
}

function fitBootAndGlove(limb: JockeySide, mat: Materials, mesh: MeshFactory) {
  const {tread, grip, side} = limb;
  // The ball of the foot is (0,0,0). The sole is tangent to the top of the
  // iron there; flexion takes place about this point, including at the break.
  const boot = contour([
    [-0.225, 0.092, 0.018, 0.034], [-0.21, 0.113, 0.003, 0.051],
    [-0.168, 0.126, 0.002, 0.056], [-0.12, 0.110, 0.015, 0.052],
    [-0.075, 0.077, 0.014, 0.057], [-0.028, 0.064, 0.001, 0.058],
    [0, 0.054, 0, 0.054], [0.055, 0.044, 0.006, 0.047],
    [0.088, 0.034, 0.011, 0.031], [0.104, 0.025, 0.015, 0.013],
  ], 20);
  tread.add(mesh(boot, mat.boot));
  const s = (x: number, y: number, z: number): Point => [x, y, z * side];
  const glove = sweptForm([
    [-0.079, 0.014, 0, 0.033, 0.035], [-0.055, 0.011, 0, 0.032, 0.032],
    [-0.028, 0.016, 0, 0.032, 0.040], [0.003, 0.017, 0, 0.026, 0.039],
    [0.018, 0.006, 0, 0.020, 0.036],
  ]);
  grip.add(mesh(glove, mat.boot));
  grip.add(mesh(sweptForm([[-0.080, 0.015, 0, 0.035, 0.035], [-0.063, 0.013, 0, 0.036, 0.036]]), mat.trim));
  for (let i = 0; i < 4; i++) {
    const z = -0.025 + 0.014 * i;
    grip.add(mesh(piping([s(0.002, 0.020, z), s(0.022, 0.011, z), s(0.023, -0.006, z),
      s(0.012, -0.016, z), s(-0.006, -0.011, z)], 0.0072), mat.boot));
  }
  grip.add(mesh(piping([s(-0.037, 0.023, -0.027), s(-0.014, 0.030, -0.042),
    s(0.004, 0.017, -0.031), s(0.009, 0.008, -0.023)], 0.010), mat.boot));
}

function makeJacket(rig: JockeyArticulation, mat: Materials, mesh: MeshFactory) {
  const torso = mesh(contour([
    [-0.24, 0.076, -0.073, 0.108], [-0.19, 0.102, -0.084, 0.138],
    [-0.13, 0.107, -0.098, 0.134], [-0.045, 0.134, -0.110, 0.144],
    [0.065, 0.151, -0.117, 0.163], [0.15, 0.134, -0.111, 0.174], [0.19, 0.108, -0.097, 0.156],
    [0.235, 0.059, -0.068, 0.072],
  ], 28).rotateZ(Math.PI / 2), mat.silk);
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  rig.chest.add(torso);
  const pos = torso.geometry.getAttribute("position"), normals = torso.geometry.getAttribute("normal");
  const atlas = torso.geometry.getAttribute("uv");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const around = THREE.MathUtils.euclideanModulo(Math.atan2(z, -x) / (2 * Math.PI), 1);
    atlas.setXY(i, around, 0.405 + 0.59 * THREE.MathUtils.clamp((y + 0.24) / 0.475, 0, 1));
    const waist = Math.exp(-(((y + 0.135) / 0.064) ** 2));
    const crease = Math.sin(y * 103 + z * 30 + x * 15) * (0.002 + 0.005 * waist);
    pos.setXYZ(i, x + normals.getX(i) * crease, y + normals.getY(i) * crease, z + normals.getZ(i) * crease);
  }
  torso.geometry.computeVertexNormals();
  const collar = mesh(contour([
    [-0.033, 0.071, -0.067, 0.084], [0.005, 0.075, -0.066, 0.078], [0.027, 0.067, -0.058, 0.069],
  ], 22).rotateZ(Math.PI / 2), mat.trim);
  collar.position.set(0.005, 0.544, 0); rig.chest.add(collar);
  rig.chest.add(mesh(piping([[0.088, 0.536, 0], [0.112, 0.49, 0], [0.117, 0.441, 0]], 0.0044), mat.trim));
  return torso;
}

function fitHead(rig: JockeyArticulation, mat: Materials, mesh: MeshFactory) {
  const head = new THREE.Group();
  head.position.set(-0.343, -0.425, 0);
  rig.head.add(head);
  const helmet = new THREE.Group();
  helmet.name = "rider-helmet"; helmet.position.set(0.076, 0.314, 0);
  rig.head.add(helmet);
  rig.head.add(mesh(sweptForm([
    [-0.024, -0.031, 0, 0.057, 0.060], [0.006, 0.001, 0, 0.067, 0.062],
    [0.048, 0.073, 0, 0.071, 0.066], [0.081, 0.112, 0, 0.053, 0.059],
  ]), mat.skin));
  function addShape(g: THREE.BufferGeometry, m: THREE.Material, position: Point) {
    const part = mesh(g, m); part.position.set(...position); head.add(part); return part;
  }
  const face = addShape(faceShape(), mat.face, [0.429, 0.54, 0]);
  face.rotation.z = -0.12;
  const helmetCenter: Point = [0.420, 0.600, 0];
  const cap = addShape(contour([
    [-0.130, 0.008, -0.025, 0.020], [-0.117, 0.057, -0.033, 0.055],
    [-0.085, 0.106, -0.035, 0.092], [-0.030, 0.139, -0.022, 0.112],
    [0.035, 0.137, 0.0, 0.110], [0.082, 0.109, 0.004, 0.095],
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
  const fittings: THREE.Object3D[] = [cap, visor,
    addShape(oval(0.016, 0.008, 0.015), mat.cap, [0.419, 0.739, 0])];
  for (const side of [-1, 1]) {
    for (const direction of [-1, 1]) {
      const stitch: Point[] = [];
      for (let i = 0; i <= 10; i++) {
        const angle = 1.42 * i / 10;
        stitch.push([0.42 + direction * 0.092 * Math.sin(angle),
          0.600 + 0.140 * Math.cos(angle), side * 0.077 * Math.sin(angle)]);
      }
      fittings.push(mesh(piping(stitch, 0.0014, 4), mat.cap));
    }
    fittings.push(mesh(piping([[0.300, 0.581, side*0.051], [0.329, 0.574, side*0.081],
      [0.404, 0.579, side*0.105], [0.49, 0.600, side*0.086]], 0.004), mat.boot));
  }
  for (const part of fittings) {
    part.position.add(head.position).sub(helmet.position);
    helmet.add(part);
  }
  for (const s of [-1, 1]) {
    const side = (x: number, y: number, z: number): Point => [x, y, s * z];
    const p = (points: Point[], radius: number, m: THREE.Material) => head.add(mesh(piping(points, radius), m));
    addShape(oval(0.021, 0.037, 0.014), mat.skin, side(0.404, 0.537, 0.083));
    const lens = addShape(oval(0.015, 0.028, 0.041), mat.lens, side(0.505, 0.563, 0.047));
    lens.rotation.y = -s * 0.50;
    lens.castShadow = false;
    p([side(0.521, 0.569, 0.013), side(0.515, 0.580, 0.035), side(0.500, 0.580, 0.069),
       side(0.485, 0.562, 0.079), side(0.505, 0.547, 0.062), side(0.517, 0.550, 0.028), side(0.521, 0.569, 0.013)], 0.0032, mat.boot);
    p([side(0.512, 0.588, 0.014), side(0.501, 0.589, 0.055), side(0.48, 0.575, 0.081)], 0.006, mat.boot);
    p([side(0.498, 0.566, 0.069), side(0.439, 0.566, 0.094), side(0.37, 0.574, 0.085)], 0.012, mat.boot);
    p([side(0.384, 0.592, 0.093), side(0.409, 0.509, 0.088), side(0.464, 0.448, 0.039)], 0.006, mat.boot);
  }
}

/** Four continuous limbs, driven by one palette per rider. Boots, helmet and
 * grip details are rigid at their actual contact joints. */
export function dressJockey(jockey: THREE.Group, mat: Materials, mesh: MeshFactory, seed = 0): JockeyRig {
  const rig = new JockeyArticulation(jockey, seed);
  const torso = makeJacket(rig, mat, mesh);
  fitHead(rig, mat, mesh);
  const clothes = rig.sides.map(limb => {
    fitBootAndGlove(limb, mat, mesh);
    return fitClothes(rig, limb);
  });
  jockey.updateWorldMatrix(true, true);
  const skeleton = new THREE.Skeleton(rig.bones);
  for (const [key, material] of [["thigh", mat.breeches], ["shaft", mat.boot], ["arm", mat.silk]] as const) {
    const halves = clothes.map(side => side[key]);
    const g = mergeGeometries(halves)!;
    halves.forEach(part => part.dispose());
    const skin = new THREE.SkinnedMesh(g, material);
    skin.castShadow = skin.receiveShadow = true;
    // A runner can be seeking directly into a different gait on the next frame.
    // Bound the garment to the full jockey instead of the bind-pose limb.
    skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.20, 2.12, 0), 1.05);
    jockey.add(skin);
    skin.bind(skeleton, jockey.matrixWorld);
  }
  return {torso, hands: rig.hands, pose: input => rig.pose(input), dispose: () => skeleton.dispose()};
}

/** Front relief and pigment on a single face keep the mouth, nostrils and eye
 * sockets attached to the skull even when viewed from the other rail. */
function faceShape() {
  const g = contour([
    [-0.113, -0.008, -0.054, 0.026], [-0.102, 0.045, -0.084, 0.051], [-0.08, 0.073, -0.087, 0.067],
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
    pos.setX(i, x + front * (0.038 * noseTip + 0.025 * bridge - 0.012 * socket + 0.012 * cheek + 0.009 * upperLip + 0.008 * lowerLip - 0.009 * mouth));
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
