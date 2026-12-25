import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { contour, oval, piping, sweptForm } from "./horseAnatomy";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import type { CoatUniforms } from "./horseCoat";
import { NUMBER_CLOTH, shadeSaddle } from "./saddleFabric";
import { connectJaw, faceShape } from "./jockeyFace";
import { fitGloveCuff, racingGlove, reinRelease } from "./jockeyGlove";
import { gloveLeather } from "./jockeyGloveLeather";
import { shapeElbow } from "./jockeyElbow";
import { shadeClothes } from "./jockeyShade";
import {
  croppedHair,
  fitRiderContact,
  goggleBand,
  goggleStud,
  helmetCover,
  helmetElastic,
  poseRiderFace,
  racingGoggle,
  riderWebbing,
} from "./jockeyHeadgear";
import type { createRiderFace } from "./horsePortraits";
import { BREECHES_SIDES, breechesCut, easeKnee, makeBreeches } from "./jockeyBreeches";
import { cutJacket, fillJacket, gatherSleeve, sewSleeve, SLEEVE_SIDES } from "./jockeySilks";
import { centroidColors } from "./centroidColors";
import { markBootLeather } from "./horseTack";
import { JockeyArticulation, type JockeyPoseInput, type JockeySide } from "./jockeyPose";
import { computeVertexNormals } from "./vertexNormals";

type Point = [x: number, y: number, z: number];
type Materials = Record<"trim" | "cap" | "breeches" | "boot" | "shaft" | "skin" | "lens", THREE.Material> & {
  face: ReturnType<typeof createRiderFace>;
  silk: ReturnType<typeof wovenFabric>;
};
type MeshFactory = (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh;

export interface JockeyRig {
  readonly articulation: JockeyArticulation;
  torso: THREE.Mesh;
  readonly hips: THREE.Vector3;
  readonly head: THREE.Bone;
  readonly sides: readonly [JockeySide, JockeySide];
  /** Actual left/right rein grips in the horse-body frame. */
  hands: readonly [THREE.Vector3, THREE.Vector3];
  pose(input: JockeyPoseInput): void;
  applyWind(input: JockeyPoseInput, wind: THREE.Vector3, yaw: number): void;
  dispose(): void;
}

type CrossSection = { centre: THREE.Vector3; depth: number; width: number; distal: number };

function section(
  a: THREE.Vector3,
  b: THREE.Vector3,
  t: number,
  depth: number,
  width: number,
  distal = 0
): CrossSection {
  return { centre: new THREE.Vector3().lerpVectors(a, b, t), depth, width, distal };
}

/** Duplicate only the wrap column, after averaging the normals. Otherwise
 * the last triangle of each ring interpolates across the entire print.
 * Keep all original indices, especially the hem used to sew the trousers. */
function openPrintSeam(geometry: THREE.BufferGeometry, sides: number) {
  const rows = geometry.getAttribute("position").count / sides;
  const offset = rows * sides;
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    let wraps = false;
    for (let j = i; j < i + 3; j++) if (index.getX(j) % sides === sides - 1) wraps = true;
    if (!wraps) continue;
    for (let j = i; j < i + 3; j++) {
      const k = index.getX(j);
      if (k % sides === 0) index.setX(j, offset + k / sides);
    }
  }
  function duplicate(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, wrapUV = false) {
    const n = attribute.itemSize;
    const TypedArray = attribute.array instanceof Uint16Array ? Uint16Array : Float32Array;
    const array = new TypedArray((offset + rows) * n);
    array.set(attribute.array);
    for (let row = 0; row < rows; row++) {
      const first = n * row * sides;
      array.copyWithin((offset + row) * n, first, first + n);
      if (wrapUV) array[(offset + row) * n] = 1;
    }
    return new THREE.BufferAttribute(array, n);
  }
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    geometry.setAttribute(name, duplicate(attribute, name === "uv"));
  }
  for (const targets of Object.values(geometry.morphAttributes)) {
    for (let i = 0; i < targets.length; i++) targets[i] = duplicate(targets[i]);
  }
}

const LIMB_SIDES = 20;

/** One sewn shell spans a hinge. Weights change through the elbow or knee fold,
 * so the two segments stay joined even in the tightest part of the stride. */
function articulatedCloth(
  stations: CrossSection[],
  proximal: number,
  distal: number,
  cut: "sleeve" | "breeches" | "boot"
) {
  const sides = cut === "breeches" ? BREECHES_SIDES : cut === "sleeve" ? SLEEVE_SIDES : LIMB_SIDES;
  const hinge = cut === "sleeve" ? 0.49 : 0.77;
  const g = sweptForm(
    stations.map(({ centre, depth, width }) => [centre.x, centre.y, centre.z, depth, width]),
    sides
  );
  const indices: number[] = [],
    weights: number[] = [];
  const uv = g.getAttribute("uv");
  // Stations cluster around joints. Measure printed bands in metres so that
  // a hoop never collapses into a stripe when it crosses the bent elbow.
  const length = [0];
  for (let i = 1; i < stations.length; i++) {
    length.push(length[i - 1] + stations[i].centre.distanceTo(stations[i - 1].centre));
  }
  const positions = g.getAttribute("position"),
    normals = g.getAttribute("normal");
  for (let i = 0; i < uv.count; i++) {
    const t = (1 - uv.getY(i)) * (stations.length - 1);
    const row = Math.max(0, Math.min(stations.length - 2, Math.floor(t)));
    const blend = THREE.MathUtils.lerp(stations[row].distal, stations[row + 1].distal, t - row);
    indices.push(proximal, distal, 0, 0);
    weights.push(1 - blend, blend, 0, 0);
    // The sewn breeches get their folds in tailorBreeches. A wave
    // around this whole ring would buckle the front of the knee.
    if (cut === "breeches") continue;
    // Compression gathers material at the ankle and elbow. Preserve
    // the actual seam loops that are joined to the breeches and gloves.
    const a = uv.getX(i) * 2 * Math.PI;
    const f = t / (stations.length - 1);
    const compression = Math.exp(-(((f - hinge) / 0.19) ** 2));
    const wrinkle = Math.sin(t * 2.46 + 1.8 * Math.sin(a + 0.43 * t)) * compression;
    const turnback = Math.cos(t * 3.54 + 1.8 * Math.cos(a - 0.31 * t));
    const ridge = cut === "sleeve" ? 0.0022 : 0.0049;
    const calf = cut === "boot" ? Math.exp(-(((f - 0.38) / 0.15) ** 2)) : 0;
    const pleat =
      (ridge * (wrinkle + 0.45 * turnback * compression) + 0.0019 * Math.sin(a * 7 + 1.3 * t)) * Math.sin(f * Math.PI) -
      0.0081 * calf * Math.cos(a);
    positions.setXYZ(
      i,
      positions.getX(i) + normals.getX(i) * pleat,
      positions.getY(i) + normals.getY(i) * pleat,
      positions.getZ(i) + normals.getZ(i) * pleat
    );
    if (cut === "sleeve") {
      const distance = THREE.MathUtils.lerp(length[row], length[row + 1], t - row);
      uv.setY(i, 0.39 - (0.386 * distance) / length[length.length - 1]);
    }
  }
  // Sleeve normals are computed after fitting the cap to the jacket.
  if (cut !== "sleeve") computeVertexNormals(g);
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(indices, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  return g;
}

function fitClothes(rig: JockeyArticulation, limb: JockeySide, seed: number, torso: THREE.Mesh) {
  const { hip, knee, ankle, shoulder, elbow, wrist } = limb;
  const h = hip.position,
    k = knee.position,
    a = ankle.position;
  const s = shoulder.position,
    e = elbow.position;
  const cut = breechesCut(h, k, a);
  const thigh = articulatedCloth(cut, rig.bones.indexOf(hip), rig.bones.indexOf(knee), "breeches");
  // Three rows per interval, ending where the boot takes over.
  easeKnee(thigh, 2 * 3, (cut.length - 2) * 3);
  const shaft = articulatedCloth(
    [
      section(k, a, 0.151, 0.052, 0.051),
      section(k, a, 0.165, 0.068, 0.066),
      section(k, a, 0.18, 0.067, 0.065),
      section(k, a, 0.206, 0.063, 0.062),
      section(k, a, 0.335, 0.066, 0.062),
      section(k, a, 0.348, 0.067, 0.063),
      section(k, a, 0.365, 0.065, 0.061),
      section(k, a, 0.443, 0.064, 0.057),
      section(k, a, 0.56, 0.059, 0.052),
      section(k, a, 0.665, 0.051, 0.047),
      section(k, a, 0.735, 0.046, 0.043),
      section(k, a, 0.776, 0.047, 0.044),
      section(k, a, 0.805, 0.043, 0.04),
      section(k, a, 0.834, 0.046, 0.043),
      section(k, a, 0.872, 0.044, 0.042),
      section(k, a, 0.898, 0.048, 0.045, 0.08),
      section(k, a, 0.921, 0.046, 0.042, 0.18),
      section(k, a, 0.963, 0.051, 0.045, 0.44),
      section(k, a, 1, 0.047, 0.045, 0.75),
      section(k, a, 1.07, 0.037, 0.04, 1),
    ],
    rig.bones.indexOf(knee),
    rig.bones.indexOf(ankle),
    "boot"
  );
  // Stiffer cuff above the calf, then softer leather drawn into short
  // transverse folds at the ankle. The back seam follows the same skin.
  const shaftUv = shaft.getAttribute("uv");
  const shaftDye = new THREE.Color("#1b181a");
  const turnover = new THREE.Color(["#272224", "#562629", "#291e1e", "#151e31"][(seed >>> 9) & 3]);
  const dye = new THREE.Color(),
    welt = new THREE.Color("#897769"),
    pigment: number[] = [];
  for (let i = 0; i < shaftUv.count; i++) {
    const ring = Math.floor(i / LIMB_SIDES);
    const meridian = shaftUv.getX(i);
    dye.copy(ring < 16 ? turnover : shaftDye);
    if (ring === 3 || ring === 15) dye.lerp(welt, 0.27);
    if (ring === 5 || ring === 17 || meridian === 0.5) dye.multiplyScalar(0.49);
    if (ring === 36 || ring === 42 || ring === 48) dye.multiplyScalar(0.53);
    if (ring === 34 || ring === 39 || ring === 45) dye.lerp(welt, 0.042);
    if (ring > 16 && Math.abs(meridian - 0.5) < 0.06) dye.lerp(welt, 0.032);
    pigment.push(dye.r, dye.g, dye.b);
  }
  shaft.setAttribute("color", new THREE.Float32BufferAttribute(pigment, 3));
  markBootLeather(shaft, limb.side, true);
  // Measure the printed bands over the shoulder. The first four sections
  // are fitted to the actual armhole after setting the print coordinates.
  const yoke = (x: number, y: number, z: number, radius: number) => ({
    centre: new THREE.Vector3(x, y, limb.side * z).applyQuaternion(rig.chest.quaternion).add(rig.chest.position),
    depth: radius,
    width: radius * 0.92,
    distal: 0,
  });
  // Ease the fabric around the elbow. The inside of a sharp miter would
  // cross over itself as the rider follows the neck down the stretch.
  const turn = new THREE.QuadraticBezierCurve3(e.clone().lerp(s, 0.34), e, e.clone().lerp(wrist, 0.36));
  const fold = (t: number, radius: number): CrossSection => ({
    centre: turn.getPoint(t),
    depth: radius,
    width: radius,
    distal: THREE.MathUtils.smoothstep(t, -0.06, 1.06),
  });
  const arm = articulatedCloth(
    [
      yoke(-0.089, 0.439, 0.107, 0.034),
      yoke(-0.065, 0.464, 0.139, 0.064),
      yoke(-0.024, 0.475, 0.153, 0.077),
      section(s, e, 0.094, 0.076, 0.07),
      section(s, e, 0.29, 0.063, 0.058),
      section(s, e, 0.46, 0.058, 0.052),
      section(s, e, 0.59, 0.052, 0.046),
      fold(0, 0.048),
      fold(0.25, 0.046),
      fold(0.5, 0.046),
      fold(0.75, 0.048),
      fold(1, 0.049),
      section(e, wrist, 0.49, 0.047, 0.043, 1),
      section(e, wrist, 0.66, 0.041, 0.037, 1),
      section(e, wrist, 0.8, 0.038, 0.035, 1),
      section(e, wrist, 0.86, 0.039, 0.037, 1),
      section(e, wrist, 0.89, 0.036, 0.035, 1),
      section(e, wrist, 0.92, 0.037, 0.036, 1),
      section(e, wrist, 1.01, 0.035, 0.035, 1),
      section(e, wrist, 1.03, 0.033, 0.033, 1),
    ],
    rig.bones.indexOf(shoulder),
    rig.bones.indexOf(elbow),
    "sleeve"
  );
  fitGloveCuff(arm, SLEEVE_SIDES, limb.grip, rig.bones.indexOf(limb.grip));
  sewSleeve(torso, arm, rig.chest, limb.side, seed);
  const armIndex = arm.getAttribute("skinIndex"),
    armWeights = arm.getAttribute("skinWeight");
  const uv = arm.getAttribute("uv"),
    chest = rig.bones.indexOf(rig.chest);
  for (let i = 0; i < uv.count; i++) {
    const weight = THREE.MathUtils.smootherstep(uv.getY(i), 0.277, 0.387);
    if (!weight) continue;
    armIndex.setZ(i, chest);
    armWeights.setXYZW(i, 1 - weight, 0, weight, 0);
  }
  gatherSleeve(arm, limb.side, seed);
  shapeElbow(arm, limb.side);
  openPrintSeam(arm, SLEEVE_SIDES);
  return { thigh, shaft, arm };
}

function fitBootAndGlove(limb: JockeySide, mat: Materials, mesh: MeshFactory, seed: number, glove: THREE.Material) {
  const { tread, grip, side } = limb;
  // The ball of the foot is (0,0,0). The sole is tangent to the top of the
  // iron there; flexion takes place about this point, including at the break.
  const boot = contour(
    [
      [-0.184, 0.071, 0.03, 0.019],
      [-0.173, 0.088, 0.021, 0.039],
      [-0.139, 0.113, 0.017, 0.047],
      [-0.107, 0.109, 0.018, 0.047],
      [-0.081, 0.087, 0.017, 0.044],
      [-0.061, 0.066, 0.014, 0.044],
      [-0.034, 0.058, 0.008, 0.048],
      [0, 0.051, 0.005, 0.048],
      [0.033, 0.047, 0.009, 0.044],
      [0.068, 0.045, 0.013, 0.036],
      [0.08, 0.039, 0.016, 0.025],
      [0.086, 0.031, 0.019, 0.013],
    ],
    24
  );
  // Separate heel stack, welt and toe box. A fine roll above the outsole
  // catches light without lifting the sole off the iron.
  const sole = contour(
    [
      [-0.185, 0.029, 0.02, 0.017],
      [-0.174, 0.032, 0.017, 0.04],
      [-0.129, 0.03, 0.016, 0.047],
      [-0.098, 0.031, 0.017, 0.044],
      [-0.062, 0.025, 0.01, 0.046],
      [-0.022, 0.018, 0.002, 0.05],
      [0, 0.016, 0, 0.05],
      [0.057, 0.023, 0.007, 0.041],
      [0.08, 0.027, 0.012, 0.027],
      [0.087, 0.026, 0.016, 0.012],
    ],
    16
  );
  const heel = contour(
    [
      [-0.182, 0.024, 0.005, 0.018],
      [-0.177, 0.026, 0.002, 0.036],
      [-0.155, 0.028, 0.001, 0.044],
      [-0.121, 0.029, 0.001, 0.046],
      [-0.117, 0.028, 0.002, 0.041],
      [-0.114, 0.024, 0.005, 0.019],
    ],
    12
  );
  for (const g of [boot, sole, heel]) {
    const pos = g.getAttribute("position"),
      colors: number[] = [];
    const leather = new THREE.Color(g === boot ? "#1d1917" : "#161312");
    const edge = new THREE.Color("#5b493e");
    for (let i = 0; i < pos.count; i++) {
      const rolled = g === sole && i % 8 === 4;
      const dye = rolled ? edge : leather;
      colors.push(dye.r, dye.g, dye.b);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    markBootLeather(g, side, false);
    tread.add(mesh(g, mat.shaft));
  }
  // One draw per glove. Keep the morph attached to this hand when the
  // other rigid accessories are batched after the jockey is fitted.
  const pieces = racingGlove(side, !!(seed & 0x1000));
  const hand = mesh(mergeGeometries(pieces)!, glove);
  hand.geometry.morphTargetsRelative = true;
  pieces.forEach(part => part.dispose());
  grip.add(hand);
  return hand.morphTargetInfluences!;
}

function makeJacket(rig: JockeyArticulation, mat: Materials, mesh: MeshFactory, seed: number) {
  const jacket = cutJacket(seed);
  openPrintSeam(jacket, BREECHES_SIDES);
  const torso = mesh(jacket, mat.silk);
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  rig.chest.add(torso);
  const collar = mesh(
    contour(
      [
        [-0.038, 0.084, -0.078, 0.084],
        [-0.021, 0.081, -0.074, 0.086],
        [0.002, 0.078, -0.076, 0.081],
        [0.029, 0.074, -0.072, 0.077],
        [0.035, 0.076, -0.074, 0.079],
        [0.038, 0.073, -0.071, 0.076],
        [0.036, 0.066, -0.066, 0.069],
      ],
      36
    ).rotateZ(Math.PI / 2),
    mat.trim
  );
  collar.position.set(0.014, 0.558, 0);
  rig.chest.add(collar);
  const placket = mesh(
    piping(
      [
        [0.088, 0.536, 0],
        [0.112, 0.49, 0],
        [0.117, 0.441, 0],
      ],
      0.0044
    ),
    mat.trim
  );
  rig.chest.add(placket);
  // A pressed return along the collar edge and the shaded side of the
  // placket. Use the same trim material so these can still be batched.
  mat.trim.vertexColors = true;
  mat.trim.onBeforeCompile = centroidColors;
  for (const piece of [collar, placket]) {
    const p = piece.geometry.getAttribute("position");
    const pigment = new THREE.Float32BufferAttribute(p.count * 3, 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      const roll = Math.exp(-(((y - 0.026) / 0.0038) ** 2));
      const tuck = Math.exp(-(((y + 0.025) / 0.007) ** 2));
      const front = THREE.MathUtils.smoothstep(x, -0.075, 0.079);
      // The folded neckband rests in the shadow of the jaw. Small waves
      // are fixed to the binding rather than following the view angle.
      const rib = Math.sin(112 * z + 83 * x + 24 * y);
      const edge = THREE.MathUtils.smoothstep(y, 0.017, 0.036);
      const light =
        piece === collar
          ? (0.77 - 0.17 * roll - 0.25 * tuck - 0.29 * front) * (1 - 0.25 * edge + 0.081 * rib)
          : 0.72 - 0.39 * THREE.MathUtils.smoothstep(Math.abs(z), 0, 0.0044);
      pigment.setXYZ(i, light, light, light);
      if (piece === collar) p.setY(i, y - 0.004 * front + 0.0016 * Math.sin(96 * z + 75 * y) + 0.001 * edge * rib);
    }
    piece.geometry.setAttribute("color", pigment);
  }
  computeVertexNormals(collar.geometry);
  return torso;
}

// One piece of cartilage, from the rolled helix into the concha.
function earShape(side: number, features: THREE.Vector3) {
  const ear = new THREE.SphereGeometry(1, 36, 24);
  const p = ear.getAttribute("position");
  const size = 1 + 0.12 * features.z;
  const width = 0.0178 + 0.0026 * features.x;
  const slant = 0.0038 + 0.0026 * features.y;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const r = Math.hypot(x, y);
    const helix = Math.exp(-(((r - 0.83) / 0.12) ** 2)) * THREE.MathUtils.smoothstep(y, -0.8, 0.1);
    const bowl = Math.exp(-(((x - 0.17) / 0.42) ** 2 + ((y + 0.12) / 0.34) ** 2));
    const fold = Math.exp(-(((x + 0.34 - 0.84 * y * y) / 0.17) ** 2 + (y / 0.56) ** 2));
    const fork = Math.exp(-(((y - 0.2 - 0.28 * x) / 0.11) ** 2 + (x / 0.32) ** 2));
    const tragus = Math.exp(-(((x - 0.58) / 0.15) ** 2 + ((y + 0.23) / 0.19) ** 2));
    const relief = 0.005 * helix - 0.007 * bowl + 0.005 * fold + 0.003 * fork + 0.006 * tragus;
    const out = THREE.MathUtils.smoothstep(z * side, 0, 0.42);
    const lobe = THREE.MathUtils.smoothstep(-y, 0.44, 0.94);
    p.setXYZ(
      i,
      width * x * (1 + y * 0.24 + 0.13 * features.y * lobe) - slant * y,
      0.0295 * size * y + 0.0024 * features.y * lobe,
      0.011 * z + side * out * (relief - 0.0025 * x + 0.0015 * y) - side * (0.002 + 0.002 * features.y) * lobe
    );
  }
  computeVertexNormals(ear);
  return ear;
}

function fitHead(rig: JockeyArticulation, mat: Materials, mesh: MeshFactory, seed: number) {
  const head = new THREE.Group();
  head.position.set(-0.343, -0.425, 0);
  rig.head.add(head);
  const helmet = new THREE.Group();
  helmet.name = "rider-helmet";
  helmet.position.set(0.076, 0.314, 0);
  rig.head.add(helmet);
  // A tapered neck widens just below the ears. Ear pieces are batched
  // into the head, so their rest coordinates are well above the neck.
  mat.skin.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), { uExpression: mat.face.expression });
    const surface = "varying vec3 vNape; varying vec2 vHair; varying float vNeckShade;\n";
    shader.vertexShader =
      "uniform vec4 uExpression;\n" +
      surface +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vNape = position;
      vHair = uv.x > 1.5 ? uv : vec2(0.0);
      vNeckShade = 1.0;
      if (position.y < 0.3 && vHair.x < 0.5) {
        // Follow the diagonal from the collarbone to the ear. The paired
        // muscles stand out on the drive, framing the moving throat.
        float along = dot(position.xy, vec2(0.58, 0.815));
        float forward = dot(position.xy, vec2(0.815, -0.58));
        float span = smoothstep(0.003, 0.039, along) * (1.0 - smoothstep(0.087, 0.137, along));
        float tendon = (forward - 0.042 + 0.50 * along) / 0.014;
        float tension = span * (0.48 + 0.52 * uExpression.y) * smoothstep(0.020, 0.049, abs(position.z));
        float ridge = tension * exp(-tendon * tendon);
        float valley = tendon - 1.26;
        float hollow = tension * exp(-valley * valley);
        vec2 throat = vec2(position.z, along - 0.050 - 0.006 * uExpression.x) / vec2(0.019, 0.015);
        float larynx = smoothstep(0.035, 0.050, forward) * exp(-dot(throat, throat));
        transformed += normal * (0.005 * ridge - 0.002 * hollow + 0.004 * larynx);
        vNeckShade += 0.32 * ridge - 0.39 * hollow + 0.20 * larynx;
        // Soften the meeting of the two moving surfaces. The helmet
        // shades the back of the neck, the collar shelters its base.
        float occiput = smoothstep(0.028, 0.096, along) * (1.0 - smoothstep(-0.044, 0.009, forward));
        float underEar = smoothstep(0.008, 0.057, along) * smoothstep(0.018, 0.057, abs(position.z));
        vNeckShade *= (1.0 - 0.30 * occiput) * (1.0 - 0.22 * underEar)
          * (0.57 + 0.43 * smoothstep(-0.008, 0.046, along));
      }
    `
      );
    shader.fragmentShader =
      NOISE3D_GLSL +
      "uniform vec4 uExpression;\n" +
      surface +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
      #include <color_fragment>
      float ear = step(0.3, vNape.y);
      float shade = 0.60 + 0.26 * smoothstep(0.003, 0.055, vNape.y) - 0.27 * smoothstep(0.033, 0.095, vNape.x);
      float cartilage = 0.41 + 0.51 * smoothstep(0.087, 0.099, abs(vNape.z));
      vec2 bowl = (vNape.xy - vec2(0.407, 0.533)) / vec2(0.006, 0.009);
      cartilage *= 1.0 - 0.61 * exp(-dot(bowl, bowl)) * (1.0 - smoothstep(0.094, 0.097, abs(vNape.z)));
      cartilage *= 1.0 - 0.39 * smoothstep(0.542, 0.563, vNape.y);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(1.13, 0.88, 0.79), ear);
      float pores = noise3(vNape * 7.2).g - 0.5;
      diffuseColor.rgb *= mix(shade * vNeckShade, cartilage, ear) * (1.0 + 0.23 * pores);
      if (vHair.x > 0.5) {
        // The strands fan out under the elastic and lift at the nape.
        // Follow the cut's own UVs so the sides aren't stretched in profile.
        float across = vHair.x - 2.0;
        float detail = 1.0 - smoothstep(0.002, 0.012, fwidth(across));
        vec2 locks = noise3(vec3(across * 1.42, vHair.y * 0.051, 0.71)).rg;
        float grain = noise3(vec3(across * 6.7 + 0.076 * locks.x, vHair.y * 0.067, 0.38)).g - 0.5;
        float strand = detail * grain;
        float trim = smoothstep(0.16, 0.49, vHair.y + 0.38 * (locks.y - 0.5) + 0.40 * strand);
        float shadow = 1.0 - 0.63 * smoothstep(0.529, 0.578, vNape.y);
        vec3 fibres = vec3(0.027, 0.018, 0.014) * max(0.08, 0.35 + locks.x + 1.3 * locks.y + 1.4 * strand);
        float scalp = smoothstep(0.10, 0.28, vHair.y);
        float tone = 0.42 + 0.30 * smoothstep(0.477, 0.532, vNape.y);
        diffuseColor.rgb = shadow * mix(diffuse * tone * (1.0 + 0.26 * pores), fibres, trim * scalp);
      }
    `
      );
  };
  const neck = sweptForm(
    [
      [-0.025, -0.031, 0, 0.059, 0.061],
      [0.002, 0.001, 0, 0.061, 0.061],
      [0.018, 0.03, 0, 0.06, 0.06],
      [0.032, 0.051, 0, 0.061, 0.064],
      [0.055, 0.08, 0, 0.063, 0.069],
      [0.081, 0.112, 0, 0.055, 0.058],
    ],
    32
  );
  rig.nape.add(mesh(neck, mat.skin));
  function addShape(g: THREE.BufferGeometry, m: THREE.Material, position: Point) {
    const part = mesh(g, m);
    part.position.set(...position);
    head.add(part);
    return part;
  }
  // The relief and shader share the same jaw width, lip tension and chin
  // projection. The texture underneath can vary without moving the features.
  const features = mat.face.features.value;
  features.set((((seed >>> 5) % 19) - 9) / 9, (((seed >>> 7) % 107) - 53) / 53, (((seed >>> 21) % 63) - 31) / 31);
  // Skull depth and the fit of the cap vary separately from the colour of the silks.
  const profile = features.z;
  const complexion = (((seed >>> 13) % 127) - 63) / 63;
  mat.face.color.setRGB(1 + complexion * 0.3, 1 + complexion * 0.37, 1 + complexion * 0.4);
  if (mat.skin instanceof THREE.MeshStandardMaterial) mat.skin.color.multiply(mat.face.color);
  mat.lens.transparent = true;
  mat.lens.depthWrite = false;
  mat.lens.opacity = 0.5 - 0.17 * features.x;
  const face = addShape(faceShape(features), mat.face, [0.429, 0.54, 0]);
  face.rotation.z = -0.12;
  if (mat.skin instanceof THREE.MeshStandardMaterial) connectJaw(face, mat.face, rig.nape, mat.skin);
  const helmetCenter: Point = [0.42, 0.593, 0];
  const cap = addShape(helmetCover(seed), mat.cap, helmetCenter);
  const brimSides = 32;
  const visor = addShape(
    contour(
      [
        [0.034, 0.015, 0.002, 0.102],
        [0.071, 0.015, 0.003, 0.108],
        [0.107, 0.014, 0.003, 0.099],
        [0.136, 0.01, 0.001, 0.078],
        [0.158, 0.006, -0.001, 0.048],
        [0.167, 0.005, -0.001, 0.021],
        [0.169, 0.004, 0.0, 0.002],
      ],
      brimSides
    ),
    mat.cap,
    helmetCenter
  );
  const brim = visor.geometry.getAttribute("position");
  for (let i = 0; i < brim.count; i++) {
    const edge = brim.getZ(i) / 0.112;
    const root = THREE.MathUtils.smoothstep(brim.getX(i), 0.09, 0.17);
    brim.setY(i, brim.getY(i) + 0.005 - 0.023 * edge * edge + root * (0.0017 - 0.0042 * edge * edge));
  }
  computeVertexNormals(visor.geometry);
  visor.rotation.z = -0.018 - 0.014 * ((seed >>> 7) % 4);
  cap.rotation.z = -0.015;
  cap.scale.y = 0.935 + 0.054 * profile;
  helmet.scale.x = 1.0 + 0.042 * profile;
  // Trace the actual widest point on either side of every brim section.
  // An independently fitted arc leaves daylight under the binding in profile.
  const peak: Point[] = [];
  for (let row = 0; row < brim.count; row += brimSides) {
    const i = row + brimSides / 4;
    peak.push([brim.getX(i), brim.getY(i), brim.getZ(i)]);
  }
  for (let i = peak.length - 1; i >= 0; i--) {
    const [x, y, z] = peak[i];
    peak.push([x, y, -z]);
  }
  const binding = addShape(piping(peak, 0.0017, 6), mat.cap, helmetCenter);
  binding.rotation.copy(visor.rotation);
  // Woven panels meet at the covered button. The lining and piping remain
  // visible against light-coloured caps in a head-on camera.
  const fittings: THREE.Object3D[] = [
    cap,
    visor,
    binding,
    addShape(helmetElastic(), mat.boot, helmetCenter),
    addShape(oval(0.016, 0.008, 0.015), mat.cap, [0.419, helmetCenter[1] + 0.139 * cap.scale.y, 0]),
    addShape(oval(0.124, 0.036, 0.113), mat.boot, [0.416, 0.59, 0]),
  ];
  // The goggle keeper emerges under the cover and folds back behind
  // the elastic. Keep both ends in the padding as the helmet tilts.
  if ((seed >>> 7) % 109 >= 38) {
    fittings.push(
      addShape(
        sweptForm(
          [
            [-0.126, -0.003, 0, 0.0016, 0.005],
            [-0.137, -0.006, 0, 0.0018, 0.006],
            [-0.138, -0.018, 0, 0.0017, 0.006],
            [-0.133, -0.028, 0, 0.0018, 0.006],
            [-0.119, -0.043, 0, 0.0019, 0.006],
            [-0.112, -0.046, 0, 0.002, 0.006],
            [-0.103, -0.042, 0, 0.0018, 0.005],
            [-0.1, -0.032, 0, 0.0014, 0.005],
          ],
          10
        ),
        mat.boot,
        helmetCenter
      )
    );
  }
  for (const side of [-1, 1]) {
    const edge: Point[] = [];
    for (let i = 0; i <= 20; i++) {
      const a = (Math.PI * i) / 20;
      const x = 0.42 - 0.133 * Math.cos(a),
        z = side * 0.12 * Math.sin(a);
      const y = 0.583 - 0.013 * Math.cos(a) - 0.005 * Math.sin(a) ** 2;
      edge.push([x, y, z]);
    }
    fittings.push(mesh(piping(edge, 0.0028, 6), mat.boot));
  }
  // Tip the whole assembly about the brow. The peak stays just above
  // the lenses while the binding rises clear of the ears at the back.
  const brow = new THREE.Vector3(0.517, 0.593, 0);
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.091 - 0.028 * features.y);
  for (const part of fittings) {
    // Mark the cover, peak and button separately from the horse's bridle
    // trim, which shares this material and the racing colour.
    if (part instanceof THREE.Mesh && part.material === mat.cap) {
      const uv = part.geometry.getAttribute("uv");
      // Keep the original panel coordinate on the shell. Projecting
      // back from a pitched, oval helmet shifts the stitches off the seam.
      for (let i = 0; i < uv.count; i++) {
        // Use the unpitched peak for the inset row of stitching. Pack it
        // between the shell and button in the same material's UV range.
        if (part === visor) uv.setXY(i, -1.2 - brim.getX(i), brim.getZ(i));
        else uv.setX(i, part === cap ? -2 - uv.getX(i) : -1);
      }
    }
    part.position.sub(brow).applyQuaternion(tilt).add(brow);
    part.quaternion.premultiply(tilt);
    part.position.add(head.position).sub(helmet.position);
    helmet.add(part);
  }
  head.add(
    mesh(
      piping(
        [
          [0.528, 0.571, -0.013],
          [0.533, 0.576, 0],
          [0.528, 0.571, 0.013],
        ],
        0.0045,
        8
      ),
      mat.boot
    )
  );
  const drop = features.z * 0.006,
    fit = features.x * 0.006;
  // Small cushioned return under the jaw where the two straps meet.
  addShape(oval(0.02, 0.012, 0.043), mat.boot, [0.452, 0.427 - drop, 0]).rotation.z = -0.31;
  head.add(mesh(croppedHair(seed, face), mat.skin));
  head.add(mesh(goggleBand(), mat.shaft));
  for (const s of [-1, 1]) {
    const side = (x: number, y: number, z: number): Point => [x, y, s * z];
    const p = (points: Point[], radius: number, m: THREE.Material) => head.add(mesh(piping(points, radius), m));
    const ear = addShape(earShape(s, features), mat.skin, side(0.404, 0.537, 0.084));
    const goggle = racingGoggle(s, features.y);
    const eye = side(0.508, 0.558, 0.048);
    const lens = addShape(goggle.lens, mat.lens, eye);
    lens.rotation.y = -s * (0.56 + 0.052 * features.x);
    lens.rotation.z = -0.065 * profile;
    lens.scale.y = 0.975 + 0.095 * profile;
    lens.castShadow = false;
    const gasket = addShape(goggle.gasket, mat.boot, eye);
    const vent = addShape(goggle.vent, mat.shaft, eye);
    for (const part of [gasket, vent]) {
      part.rotation.copy(lens.rotation);
      part.scale.copy(lens.scale);
    }
    addShape(goggleStud(0.0059), mat.shaft, side(0.473, 0.565, 0.1));
    addShape(goggleStud(0.0038), mat.shaft, side(0.459, 0.566, 0.105));
    p([side(0.441, 0.557, 0.101), side(0.441, 0.568, 0.106), side(0.444, 0.581, 0.102)], 0.0022, mat.boot);
    // Wide webbing under tension lies flat along the jaw and turns under
    // the chin. Keep it clear of the earlobe on the way to the keeper.
    const strap = mesh(
      riderWebbing([
        [0.45, 0.576, 0.097 * s, 0.008, 0.003],
        [0.437, 0.544, 0.094 * s, 0.008, 0.003],
        [0.429, 0.511, (0.09 + 0.4 * fit) * s, 0.008, 0.003],
        [0.427, 0.478, (0.084 + fit) * s, 0.009, 0.003],
        [0.436, 0.454, (0.072 + fit) * s, 0.01, 0.004],
        [0.449, 0.435 - drop, (0.049 + fit) * s, 0.011, 0.005],
        [0.454, 0.427 - drop, 0, 0.012, 0.005],
      ]),
      mat.shaft
    );
    // A short second strap stabilises the helmet behind the ear.
    const rear = mesh(
      riderWebbing([
        [0.351, 0.587, 0.083 * s, 0.009, 0.003],
        [0.371, 0.522, 0.081 * s, 0.009, 0.003],
        [0.4, 0.49, (0.079 + 0.54 * fit) * s, 0.009, 0.003],
        [0.427, 0.478, (0.083 + fit) * s, 0.009, 0.003],
      ]),
      mat.shaft
    );
    head.add(strap, rear);
    if (s > 0) fitRiderContact(face, [gasket, strap, rear, ear]);
    addShape(oval(0.013, 0.01, 0.005), mat.boot, side(0.427, 0.478, 0.085 + fit)).rotation.z = -0.75;
    addShape(goggleStud(0.0041), mat.shaft, side(0.427, 0.478, 0.09 + fit));
  }
  return face.morphTargetInfluences!;
}

/** Four continuous limbs, driven by one palette per rider. The boots, helmet
 * and rein contacts stay fixed at their joints. Gives way between the garments,
 * as nobody sees the rider before the call to mount. */
export function* dressJockey(
  jockey: THREE.Group,
  mat: Materials,
  mesh: MeshFactory,
  seed = 0
): Generator<void, JockeyRig> {
  const rig = new JockeyArticulation(jockey, seed);
  rig.bones.push(rig.sides[0].grip, rig.sides[1].grip);
  // Cut the garments on a flexed rider. This keeps the crotch and sleeve folds
  // rounded across the larger range of racing poses instead of baking a
  // standing rider's crease into the neutral shape.
  rig.pose({ phase: 0, speed: 11, effort: 0.45, bodyLift: 0, bodyPitch: 0, neckPitch: 0.78 });
  const torso = makeJacket(rig, mat, mesh, seed);
  const knees = shadeClothes(rig, torso, mat.silk, mat.breeches, mat.silk.pack);
  yield;
  const expression = fitHead(rig, mat, mesh, seed);
  const glove = gloveLeather(mat.silk, rig, jockey);
  const fingers: number[][] = [];
  const clothes: ReturnType<typeof fitClothes>[] = [];
  for (const limb of rig.sides) {
    yield;
    fingers.push(fitBootAndGlove(limb, mat, mesh, seed, glove));
    clothes.push(fitClothes(rig, limb, seed, torso));
  }
  yield;
  jockey.updateWorldMatrix(true, true);
  const skeleton = new THREE.Skeleton(rig.bones);
  let sleeveShape: number[], breechesShape: number[];
  for (const [key, material] of [
    ["thigh", mat.breeches],
    ["shaft", mat.shaft],
    ["arm", mat.silk],
  ] as const) {
    const halves = clothes.map(side => side[key]);
    const g = key === "thigh" ? makeBreeches(rig, torso, halves, seed) : mergeGeometries(halves)!;
    halves.forEach(part => part.dispose());
    const skin = new THREE.SkinnedMesh(g, material);
    if (key === "arm") sleeveShape = skin.morphTargetInfluences!;
    if (key === "thigh") {
      skin.name = "rider-breeches";
      breechesShape = skin.morphTargetInfluences!;
    }
    skin.castShadow = skin.receiveShadow = true;
    // A runner can be seeking directly into a different gait on the next frame.
    // Bound the garment to the full jockey instead of the bind-pose limb.
    skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.2, 2.12, 0), 1.05);
    jockey.add(skin);
    skin.bind(skeleton, jockey.matrixWorld);
  }
  rig.pose({ phase: 0, speed: 0, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.95 });
  function pose(input: JockeyPoseInput) {
    rig.pose(input);
    knees.value.toArray(breechesShape);
    // With both hands on the reins, the shoulder-to-wrist span measures
    // how much slack has returned to the sleeves. No frame history needed.
    for (let i = 0; i < rig.sides.length; i++) {
      const { shoulder, wrist, grip } = rig.sides[i];
      const span = shoulder.position.distanceTo(wrist);
      sleeveShape[i] = 1 - THREE.MathUtils.smoothstep(span, 0.25, 0.49);
      fingers[i][0] = reinRelease(span, grip.position.x);
    }
    torso.morphTargetInfluences![0] = (sleeveShape[0] + sleeveShape[1]) * 0.5;
    mat.silk.strain.value.fromArray(sleeveShape);
    const { x: opening, y: clench } = poseRiderFace(mat.face.expression.value, seed, input);
    expression[0] = opening;
    expression[1] = clench;
  }
  function applyWind(input: JockeyPoseInput, wind: THREE.Vector3, yaw: number) {
    fillJacket(
      torso.morphTargetInfluences!,
      input.speed,
      input.raceElapsed ?? input.expressionTime ?? 0,
      seed,
      wind,
      yaw
    );
  }
  return {
    articulation: rig,
    torso,
    hips: rig.hips.position,
    head: rig.head,
    hands: rig.hands,
    sides: rig.sides,
    pose,
    applyWind,
    dispose() {
      skeleton.dispose();
      glove.dispose();
    },
  };
}

const fabricDepth = { cap: 0.14, silk: 1, breeches: 1, saddlecloth: 0.32 };

/** Filtered twill and folds read at paddock distance and average out in a wide shot. */
export function wovenFabric(
  material: THREE.MeshStandardMaterial,
  cut: keyof typeof fabricDepth,
  {
    uSand,
    uSpray,
    uGroom,
    uSweat,
    shade,
    pack,
  }: Pick<CoatUniforms, "uSand" | "uSpray" | "uGroom" | "uSweat" | "shade" | "pack">
) {
  const relief = fabricDepth[cut];
  material.customProgramCacheKey = () => "woven-" + cut;
  const strain = new THREE.Uniform(new THREE.Vector2());
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), {
      uGather: { value: relief },
      uStrain: strain,
      uSand,
      uSpray,
      uGroom,
    });
    const trousers = cut === "breeches";
    const panel =
      "centroid varying vec2 vPanel; centroid varying vec3 vClothPoint;\n" +
      (cut === "cap" ? "varying vec3 vCrownAxis;\n" : "") +
      (cut === "silk" ? "centroid varying vec4 vSilkWarp;\n" : "") +
      (trousers ? "centroid varying float vHem; centroid varying vec4 vCuff, vBreech;\n" : "");
    shader.vertexShader =
      panel +
      (trousers ? "attribute float hemDistance; attribute vec4 cuffDistance, breechPattern;\n" : "") +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n vPanel = uv; vClothPoint = position;" +
          (trousers ? " vHem = hemDistance; vCuff = cuffDistance; vBreech = breechPattern;" : "")
      );
    if (cut === "cap") {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
        #include <begin_vertex>
        vCrownAxis = modelViewMatrix[1].xyz;
      `
      );
    }
    if (cut === "silk") {
      shader.vertexShader =
        "attribute vec3 silkWarp; attribute vec2 silkPleat; uniform vec2 uStrain;\n" +
        shader.vertexShader.replace(
          "#include <skinnormal_vertex>",
          `
        #include <skinnormal_vertex>
        vec3 thread = silkWarp;
        float reach = 0.5 * (uStrain.x + uStrain.y);
        #ifdef USE_SKINNING
          thread = mat3(skinMatrix) * thread;
          reach = mix(uStrain.x, uStrain.y, step(0.0, position.z));
        #endif
        vSilkWarp = vec4(mat3(modelViewMatrix) * thread, mix(silkPleat.x, silkPleat.y, reach));
      `
        );
    }
    const uniforms =
      "uniform float uGather; uniform vec2 uStrain; uniform vec2 uSand; uniform float uSpray; uniform vec3 uGroom;\n";
    shader.fragmentShader =
      "#define WEAVE_" +
      cut.toUpperCase() +
      "\n" +
      NOISE3D_GLSL +
      panel +
      uniforms +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
      #include <color_fragment>
      vec3 cp = vClothPoint;
      vec2 threads = noise3(cp * vec3(3.7, 9.1, 4.3)).rg - 0.5;
      float wrinkles = cp.y * 91.0 + 5.0 * sin(cp.x * 9.0) + 2.2 * sin(cp.z * 17.0 + cp.x * 4.0)
        + 0.94 * sin(24.0 * cp.x - cp.y * 17.0);
      float tension = 0.5 + 0.5 * sin(cp.x * 30.0 + cp.y * 16.0 + cp.z * 9.0);
      float fold = pow(0.5 + 0.5 * cos(wrinkles + 2.0 * tension), 5.0) * (0.18 + 0.82 * tension);
      fold *= uGather * (1.0 - smoothstep(0.5, 2.5, fwidth(wrinkles)));
      // Longer diagonal creases show at broadcast distance. A tight return
      // fold rises beside the shadow, like satin bunching under tension.
      float bias = 46.0 * cp.y - 29.0 * cp.x + 2.4 * sin(23.0 * cp.z + 16.0 * cp.x + cp.y * 6.0);
      float bunch = 0.5 + 0.5 * sin(bias);
      float pinch = pow(bunch, 4.0) * (0.44 + 0.56 * tension) * uGather;
      float distanceFade = 1.0 - smoothstep(0.56, 2.70, fwidth(bias));
      pinch *= distanceFade;
      // Filter the two thread directions in texture space, including
      // the shoulder and the curved cap where a single projected weave aliases.
      vec2 twill = noise3(cp * vec3(6.4, 8.1, 7.7)).rg - 0.5;
      float fibres = 1.0 - smoothstep(0.001, 0.006, length(fwidth(cp)));
      // The large folds in racing silks are cut into the mesh.
      #if defined(WEAVE_SILK)
        fold = 0.0;
        pinch = 0.0;
      #elif defined(WEAVE_BREECHES)
        fold = 0.0;
        pinch = 0.0;
        threads *= 0.84;
      #elif defined(WEAVE_SADDLECLOTH)
        // Leave room for the two deep folds cut into the number panel.
        // The tight weave averages out when following the whole pack.
        fold *= 0.55;
        pinch *= 0.58;
      #endif
      diffuseColor.rgb *= 0.978 - 0.25 * fold - 0.27 * pinch + 0.13 * threads.r + 0.25 * twill.g * fibres;
      float ridge = 0.0;
      float finish = 0.0;
      #ifdef WEAVE_SADDLECLOTH
        ${NUMBER_CLOTH}
      #elif defined(WEAVE_CAP)
        // The peak, button and bridle trim share this material but only
        // the shell carries six bias-cut panels. Follow the original UVs
        // so the stitching stays centred even over the gathered cloth.
        float shell = 1.0 - step(-1.5, vPanel.x);
        float radial = 6.2831853 * (vPanel.x + 2.5);
        float crown = shell * (1.0 - smoothstep(0.73, 0.94, vPanel.y));
        float join = abs(sin(radial * 3.0));
        // Measure the footprint before taking abs. Across the centre of
        // a seam two fragments can be equally far from the join.
        float aa = max(0.001, 3.0 * fwidth(radial));
        float cord = (1.0 - smoothstep(0.0, 0.073 + aa, join)) * crown * min(1.0, 0.096 / aa);
        // Paired stitching beside each seam and short, irregular gathers
        // in the cloth where it tucks under the helmet elastic.
        float thread = (1.0 - smoothstep(0.0, 0.026 + aa, abs(join - 0.093))) * crown;
        thread *= 1.0 - smoothstep(0.012, 0.095, aa);
        // Each needle pass draws the nylon in. Integrate the little
        // indentations to a continuous welt below a pixel per half stitch.
        float needle = 6.2831853 * (43.0 * vPanel.y + uGroom.x) + 0.57 * sin(13.0 * radial);
        float puncture = thread * cos(needle) * (1.0 - smoothstep(1.1, 3.0, fwidth(needle)));
        float drag = 92.0 * vPanel.y + 6.4 * join + 2.0 * sin(9.0 * radial + uGroom.z);
        float tensionLine = crown * (1.0 - smoothstep(0.11, 0.55, join))
          * (1.0 - smoothstep(0.8, 2.8, fwidth(drag))) * sin(drag);
        // A few areas pull harder against the band, with quieter spans
        // between them. Carry the change in grain into the highlight.
        float tensionArc = 0.5 + 0.5 * cos(5.0 * radial - 6.28 * uGroom.y + 3.9 * vPanel.y);
        float low = shell * (1.0 - smoothstep(0.095, 0.26 + 0.15 * tensionArc, vPanel.y));
        float pucker = 27.0 * radial + 1.49 * sin(11.0 * radial + 5.8 * vPanel.y + uGroom.y)
          + 8.4 * vPanel.y + 1.6 * tensionArc;
        float rolledCap = low * (1.0 - smoothstep(0.9, 2.7, fwidth(pucker)));
        float gathers = pow(0.5 + 0.5 * sin(pucker), 4.0) * rolledCap * (0.35 + 0.90 * tensionArc);
        float returnLip = pow(0.5 + 0.5 * sin(pucker - 1.7), 3.0) * rolledCap;
        diffuseColor.rgb *= 1.0 - 0.24 * cord - 0.13 * (1.0 - shell) - 0.26 * gathers
          + 0.14 * returnLip - 0.12 * thread - 0.35 * puncture + 0.073 * tensionLine;
        ridge = 0.23 * cord - 0.12 * thread + 0.38 * gathers - 0.22 * returnLip
          + 0.14 * puncture - 0.095 * tensionLine;
        // A turned edge follows the oval peak. The crown blocks the sky
        // at its root. Average the sewn channel away at broadcast scale.
        float peak = (1.0 - shell) * (1.0 - step(-1.2, vPanel.x));
        vec2 bill = vec2(-1.2 - vPanel.x, vPanel.y);
        float rim = length((bill - vec2(0.065, 0.0)) / vec2(0.104, 0.108));
        float hem = peak * (1.0 - smoothstep(0.0, 0.026, abs(rim - 0.94)))
          * (1.0 - smoothstep(0.018, 0.076, fwidth(rim)));
        float occlusion = 1.0 - smoothstep(0.97, 1.21, length(bill / vec2(0.136, 0.122)));
        diffuseColor.rgb *= 1.0 - 0.42 * peak * occlusion - 0.19 * hem;
        ridge += 0.23 * hem;
        if (vPanel.x < -0.5) {
          // A soft roll of fabric overhangs the elastic. The recess
          // under the covered button occludes only the very top.
          float roll = low * (0.13 + 0.33 * (1.0 - smoothstep(0.06, 0.17, vPanel.y)));
          float button = shell * smoothstep(0.88, 0.97, vPanel.y);
          diffuseColor.rgb *= 0.62 * (1.0 - roll - 0.29 * button - 0.10 * (1.0 - shell));
          ridge += 0.82 * roll + 0.18 * cord;
        }
        finish = 0.065 + shell * (-0.22 + 0.11 * cord + 0.09 * gathers - 0.06 * returnLip);
      #elif defined(WEAVE_SILK)
        // A white warp shows through saturated dyes. Keep the original
        // colours while leaving headroom for the sun on a tight shoulder.
        float dye = dot(diffuseColor.rgb, vec3(0.213, 0.715, 0.072));
        float saturation = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - dye;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dye), 0.14 + 0.12 * saturation)
          * (0.78 - 0.14 * dye - 0.12 * saturation);
        // Tension fans radiate from the sleeve head and the tucked waist.
        // Follow the cut panels, including the cloth attached to the elbow.
        float jacket = step(0.40, vPanel.y);
        float along = mix((0.39 - vPanel.y) * 2.591, (vPanel.y - 0.405) * 1.695, jacket);
        float angle = vPanel.x * 6.2831853;
        float side = abs(sin(angle));
        float elbow = 1.0 - smoothstep(0.0, 0.25, abs(along - 0.60));
        float waist = 1.0 - smoothstep(0.10, 0.49, along);
        float shoulder = (1.0 - jacket) * (1.0 - smoothstep(0.04, 0.36, along));
        float gathering = mix(0.15 + 0.73 * elbow + 0.29 * shoulder, 0.09 + 0.50 * waist + 0.28 * side, jacket);
        float silkLoad = mix(uStrain.x, uStrain.y, mix(step(0.0, cp.z), 0.5, jacket));
        float tensionPull = (silkLoad - 0.5) * (1.0 - 2.0 * jacket);
        // The cuff and collar are sewn shut. Only the loose span responds
        // to the hand returning, so folds cannot scroll over either edge.
        float slack = sin(3.14159265 * along);
        float arc = along * mix(79.0, 62.0, jacket) + slack * tensionPull
          + 4.1 * sin(2.0 * angle + along * 5.5) + 1.35 * sin(angle + along * 21.0)
          + 0.56 * sin(5.0 * angle + along * 16.0);
        float gate = (1.0 - smoothstep(0.85, 2.8, fwidth(arc))) * gathering * (0.29 + 0.15 * silkLoad);
        float pleat = gate * pow(0.5 + 0.5 * cos(arc), 4.0);
        ridge = pleat - 0.63 * gate * pow(0.5 + 0.5 * cos(arc - 1.65), 3.0);
        float shade = jacket * smoothstep(0.03, 0.11, cp.x) * (0.27 + 0.20 * side);
        // The underside of the curved sleeve catches light reflected off
        // the body, while a broad fold falls back from the sleeve head.
        float underArm = (1.0 - jacket) * (1.0 - smoothstep(-0.91, 0.22, cos(angle)));
        shade += underArm * (0.10 + 0.22 * shoulder);
        float axilla = smoothstep(0.50, 0.83, along) * smoothstep(0.45, 0.97, side);
        shade += jacket * (0.28 * axilla + 0.24 * smoothstep(0.87, 1.0, along));
        // The raised sleeve screens the shirt from skylight beneath the arm.
        vec2 cap = (cp.xy - vec2(-0.026, 0.131)) / vec2(0.084, 0.078);
        float contact = jacket * smoothstep(0.075, 0.140, abs(cp.z))
          * (1.0 - smoothstep(1.0, 1.55, length(cap)));
        shade += contact * (0.13 + 0.34 * smoothstep(-0.044, 0.065, cp.x));
        float aa = max(0.001, fwidth(along));
        float seam = shoulder * (1.0 - smoothstep(0.0, 0.013 + aa, along)) * min(1.0, 0.018 / aa);
        // The cuff is stitched across a gathered sleeve. Let the edge
        // follow its slack instead of engraving a rigid circular groove.
        float cuffLine = along - 0.938 + 0.0048 * sin(3.0 * angle + 0.6) + 0.0027 * sin(7.0 * angle);
        float cuff = abs(cuffLine);
        float trim = (1.0 - jacket) * (1.0 - smoothstep(0.0, 0.006 + aa, cuff)) * min(1.0, 0.008 / aa);
        float fillet = shoulder * (1.0 - smoothstep(0.001, 0.006 + aa, abs(along - 0.019))) * min(1.0, 0.009 / aa);
        float joinPhase = 102.0 * angle;
        float stitches = 0.5 + 0.5 * cos(joinPhase) * (1.0 - smoothstep(1.0, 3.0, fwidth(joinPhase)));
        float outerPanel = smoothstep(-0.2, 0.85, sign(cp.z) * sin(angle));
        shade += (0.52 - 0.17 * outerPanel) * seam + (0.26 - 0.08 * stitches) * trim - (0.14 + 0.18 * stitches) * fillet;
        ridge += (0.43 - 0.16 * outerPanel) * seam + 0.23 * trim - 0.19 * fillet;
        // Bias-cut sleeves taper from the upper arm to a gathered cuff.
        // Stitching runs along the inside edge of the flattened seam.
        float under = cos(angle) + 0.49 - 0.16 * sin(5.7 * along - 1.4);
        float roll = max(fwidth(under), 0.001);
        float tape = (1.0 - jacket) * smoothstep(0.18, 0.25, along) * (1.0 - smoothstep(0.90, 0.93, along));
        float facing = tape * (1.0 - smoothstep(0.02, 0.105 + roll, abs(under))) * min(1.0, 0.15 / roll);
        float stitch = tape * (1.0 - smoothstep(0.0, 0.023 + roll, abs(under - 0.068))) * min(1.0, 0.04 / roll);
        float thread = smoothstep(-0.53, 0.2, cos(798.0 * along)) * (1.0 - smoothstep(0.001, 0.003, aa));
        float cuffRib = (1.0 - jacket) * smoothstep(0.001, 0.018, cuffLine) *
          (0.5 + 0.5 * cos(42.0 * angle)) * (1.0 - smoothstep(0.015, 0.09, fwidth(angle)));
        float cuffRoll = (1.0 - jacket) * (1.0 - smoothstep(0.002, 0.021 + aa, abs(cuffLine + 0.019)))
          * min(1.0, 0.028 / aa);
        shade += 0.17 * facing + 0.16 * cuffRib - 0.23 * stitch * thread - 0.11 * cuffRoll;
        ridge += 0.28 * facing + 0.12 * cuffRib - 0.11 * stitch - 0.46 * cuffRoll;
        // The silk dip is measured on the actual sleeve and jacket, then
        // blended by the same reach as the geometry. Keep highlights on
        // the raised edge and let the opposite edge screen the skylight.
        float valley = smoothstep(0.0, 1.13, vSilkWarp.w);
        float lip = smoothstep(0.11, 1.08, -vSilkWarp.w);
        // The light falls into a folded sleeve from the high side. Lose
        // some of that skylight under the cap and at the returning elbow.
        float overlapLight = shoulder + 0.48 * (1.0 - jacket) * elbow;
        ridge += (0.54 + 0.27 * overlapLight) * valley - 0.26 * lip;
        diffuseColor.rgb *= 1.0 - (0.33 + 0.19 * overlapLight) * valley + (0.06 + 0.08 * overlapLight) * lip;
        // Short secondary folds fan out of the cuff and armhole, and
        // disappear into the broad roll of slack at each side of the back.
        float biasCut = 7.0 * angle + along * mix(-7.4, 10.2, jacket);
        float fan = biasCut + sin(2.0 * angle + 7.0 * along) + 0.6 * slack * tensionPull;
        float fanMask = mix(0.68 + 0.32 * elbow,
          smoothstep(-0.03, 0.125, abs(cp.z)) * smoothstep(-0.02, 0.13, cp.y + 0.137), jacket);
        float gatheredCuff = (1.0 - jacket) * smoothstep(0.856, 0.914, along)
          * (1.0 - smoothstep(0.921, 0.938, along));
        float loose = ((0.52 + 0.25 * gathering) * slack * fanMask + 0.44 * gatheredCuff)
          * (1.0 - smoothstep(0.87, 2.8, fwidth(fan)));
        float dartShade = loose * pow(0.5 + 0.5 * cos(fan), 7.0);
        float dartLip = loose * pow(0.5 + 0.5 * cos(fan - 1.26), 4.0);
        ridge += 1.1 * dartShade - 0.75 * dartLip;
        diffuseColor.rgb *= 1.0 - 0.23 * dartShade + 0.12 * dartLip;
        // Short, oblique turnbacks under the deltoid and across the ribs.
        // End them at the seam instead of drawing bands around the arm.
        float turnback = mix(along - 0.402 + 0.061 * cos(angle), cp.y + 0.017 - 0.53 * cp.z, jacket);
        float overlap = mix(side * side * (0.22 + 0.49 * silkLoad),
          smoothstep(0.026, 0.125, abs(cp.z)) * (1.0 - smoothstep(0.0, 0.135, cp.x)), jacket);
        float turnbackWidth = max(0.0002, fwidth(turnback));
        overlap *= min(1.0, 0.013 / turnbackWidth) * slack;
        float recess = overlap * (1.0 - smoothstep(0.0, 0.015 + turnbackWidth, abs(turnback)));
        float returnLip = overlap * (1.0 - smoothstep(0.0, 0.019 + turnbackWidth, abs(turnback + 0.021)));
        ridge += 1.1 * recess - 0.81 * returnLip;
        diffuseColor.rgb *= 1.0 - 0.28 * recess + 0.12 * returnLip;
        // The bias-cut panel changes direction across the shoulder seam.
        // One deep return below the yoke carries a broad satin highlight
        // and narrows into the side seam. Let the elbow take up its slack.
        float yoke = jacket * smoothstep(0.012, 0.105, -cp.x)
          * smoothstep(0.08, 0.32, along) * (1.0 - smoothstep(0.70, 0.93, along));
        float returnFold = cp.y - 0.060 + 0.43 * cp.z + 0.006 * slack * tensionPull;
        float sleeveFold = 0.79 * along - 0.167 + 0.047 * cos(angle - 0.67)
          + 0.015 * sin(3.0 * angle + 1.3) + 0.013 * slack * tensionPull;
        float foldLine = mix(sleeveFold, returnFold, jacket);
        float rollWidth = 0.013 + min(0.024, fwidth(foldLine));
        float draped = (yoke + shoulder * smoothstep(0.018, 0.115, along))
          * (1.0 - smoothstep(0.019, 0.058, fwidth(foldLine)));
        float rolled = draped * (1.0 - smoothstep(0.0, rollWidth * 1.36, abs(foldLine)));
        float dart = draped * (1.0 - smoothstep(0.0, rollWidth, abs(foldLine - 0.021)));
        ridge += 1.34 * dart - 1.22 * rolled;
        diffuseColor.rgb *= 1.0 - 0.48 * dart + 0.23 * rolled;
        // Follow the two folded edges of the actual sleeve in shapeElbow.
        // The concave side screens the sky. Only a thin sliver of the
        // adjacent, raised fold catches light as the hand comes forward.
        float hinge = along - 0.597;
        float crook = min(hinge + 0.082 - 0.059 * cos(angle),
          -hinge + 0.064 - 0.045 * cos(angle));
        float foldWidth = min(0.043, fwidth(crook));
        float elbowPanel = (1.0 - jacket) * elbow * (0.32 + 0.68 * side * side);
        float foldAA = elbowPanel * (0.72 + 0.54 * silkLoad) * (1.0 - smoothstep(0.015, 0.042, foldWidth));
        float crease = foldAA * (1.0 - smoothstep(0.002, 0.015 + foldWidth, abs(crook - 0.025)));
        float highlight = foldAA * (1.0 - smoothstep(0.0, 0.023 + foldWidth, abs(crook + 0.005)));
        // Cloth caught between the biceps and the forearm screens the
        // inner panel. Keep the taut point on the outside of the arm lit.
        float compression = elbowPanel * smoothstep(-0.52, 0.65, cos(angle))
          * (1.0 - smoothstep(0.014, 0.096, abs(hinge))) * silkLoad;
        shade += compression * (0.24 + 0.51 * valley);
        // The diagonal return in shapeElbow crosses only the outside of
        // the forearm. Its lip catches the sky when the rider takes hold.
        float wrapLine = along - 0.710 + 0.074 * cos(angle) - 0.013 * sign(cp.z) * sin(angle);
        float wrapWidth = max(0.001, fwidth(wrapLine));
        float wrapMask = (1.0 - jacket) * outerPanel * (0.36 + 0.64 * silkLoad)
          * (1.0 - smoothstep(0.015, 0.05, wrapWidth));
        crease += wrapMask * (1.0 - smoothstep(0.0, 0.014 + wrapWidth, abs(wrapLine - 0.029)));
        highlight += wrapMask * (1.0 - smoothstep(0.0, 0.018 + wrapWidth, abs(wrapLine)));
        // The loose skin of cloth above the wrist turns back towards the
        // elbow. Shade the sheltered side of that return, with the same
        // strain and cut as the two shapes in shapeElbow.
        float wristFold = along - 0.861 + 0.046 * cos(angle);
        float wristAA = max(0.001, fwidth(wristFold));
        float sleeveEnd = outerPanel * (1.0 - jacket) * (0.28 + 0.55 * silkLoad)
          * (1.0 - smoothstep(0.015, 0.055, wristAA)) * (1.0 - smoothstep(0.842, 0.904, along));
        crease = max(crease, sleeveEnd * (1.0 - smoothstep(0.0, 0.019 + wristAA, abs(wristFold + 0.034))));
        highlight = max(highlight, sleeveEnd * (1.0 - smoothstep(0.0, 0.024 + wristAA, abs(wristFold))));
        // Where the upper body folds forward, the loose panel doubles
        // back on itself before disappearing into the waistband.
        float flank = cp.y - 0.010 + 0.51 * cp.x;
        float tuck = jacket * smoothstep(0.087, 0.147, abs(cp.z))
          * (1.0 - smoothstep(0.0, 0.034 + min(0.022, fwidth(flank)), abs(flank + 0.039)));
        // The silk turns over along the sleeve and across the waist.
        // Keep the sheen to the exposed lip as each arm takes the strain.
        float lap = mix(0.061 * (cos(angle) + 1.95 * (along - 0.32)), cp.y + 0.070 + 0.58 * cp.x, jacket);
        lap += 0.007 * tensionPull * slack;
        float full = mix(smoothstep(0.10, 0.25, along) * (1.0 - smoothstep(0.34, 0.53, along)),
          smoothstep(0.087, 0.147, abs(cp.z)) * smoothstep(-0.12, -0.068, cp.y)
            * (1.0 - smoothstep(-0.001, 0.073, cp.y)), jacket);
        float lapAA = max(0.0002, fwidth(lap));
        full *= min(1.0, 0.016 / lapAA);
        float furrow = full * (1.0 - smoothstep(0.001, 0.014 + lapAA, abs(lap - 0.025)));
        float edgeLight = full * (1.0 - smoothstep(0.001, 0.020 + lapAA, abs(lap)));
        // Follow the bowed roll above the waistband on the back of
        // cutJacket. Its soft lower shadow meets the top of the breeches.
        float beltLine = cp.y + 0.103 + 0.13 * cp.x;
        float waistband = jacket * (1.0 - smoothstep(0.01, 0.10, cp.x));
        float overhang = waistband * (1.0 - smoothstep(0.0, 0.096 + aa, along));
        float turnover = waistband * (1.0 - smoothstep(0.0, 0.022 + aa * 0.38, abs(beltLine)))
          * min(1.0, 0.072 / aa);
        shade += 0.28 * overhang - 0.09 * turnover;
        ridge += 0.50 * overhang - 0.42 * turnover;
        ridge += 1.06 * crease - 0.89 * highlight + 0.91 * tuck + 0.82 * furrow - 0.62 * edgeLight;
        diffuseColor.rgb *= (1.0 - 0.56 * crease + 0.18 * highlight)
          * (1.0 - 0.31 * tuck - 0.38 * furrow + 0.22 * edgeLight);
        finish = -0.018 + 0.045 * gathering + 0.055 * pleat - 0.10 * dartLip + 0.065 * elbowPanel
          + 0.10 * valley - 0.135 * lip - 0.11 * rolled + 0.13 * dart + 0.12 * crease - 0.11 * highlight
          + 0.08 * furrow - 0.13 * edgeLight;
        diffuseColor.rgb *= (1.0 - min(0.88, shade)) * (1.0 - 0.37 * pleat + 0.095 * gate * sin(arc));
      #elif defined(WEAVE_BREECHES)
        // Damp cotton at the knee. Filter the paired outseam before it
        // becomes sub-pixel, keeping the white fabric clean in a long shot.
        float knee = smoothstep(0.26, 0.419, vPanel.x);
        float outside = smoothstep(0.105, 0.167, abs(cp.z));
        float panel = outside * (1.0 - knee) * smoothstep(0.027, 0.076, vHem);
        // A narrow stitched return curves up to the waistband, leaving
        // the stretched rear panel uninterrupted. Filter as a pair of
        // threads at a distance, rather than as a dark strip.
        float seam = vBreech.x;
        float edge = abs(abs(seam) - 0.0024);
        float aa = max(0.00025, fwidth(seam));
        float welt = (1.0 - smoothstep(0.0, 0.0012 + aa, edge)) * min(1.0, 0.0018 / aa);
        float sewn = outside * smoothstep(-0.064, 0.01, vPanel.x) * smoothstep(0.027, 0.076, vHem)
          * smoothstep(0.018, 0.043, vCuff.x);
        // Measure along the actual waist mesh so the narrow binding
        // stays parallel to the hem through the racing crouch.
        float hemAA = clamp(fwidth(vHem), 0.0005, 0.019);
        float binding = 1.0 - smoothstep(0.0, 0.034, vHem);
        float hem = (1.0 - smoothstep(0.001, 0.004 + hemAA, abs(vHem - 0.032))) * min(1.0, 0.007 / hemAA);
        float rear = 1.0 - smoothstep(0.016, 0.109, vPanel.x);
        float centre = rear * smoothstep(0.025, 0.046, vHem) *
          (1.0 - smoothstep(0.0008, 0.0045 + fwidth(cp.z), abs(cp.z)));
        float yoke = vHem - 0.104 + 0.21 * abs(cp.z);
        float turned = (1.0 - smoothstep(0.002, 0.009 + hemAA, abs(yoke))) * rear;
        float sit = smoothstep(0.118, 0.218, vHem) * (1.0 - smoothstep(-0.09, 0.05, vPanel.y));
        // Follow the shared hip and knee relief. The bent knee is taut
        // in front, leaving only short converging folds on the side.
        float legAA = clamp(length(fwidth(vPanel)), 0.0005, 0.012);
        float compression = mix(uStrain.x, uStrain.y, step(0.0, cp.z));
        float ease = vBreech.w;
        float hip = vBreech.y + 0.004 * (compression - 0.5);
        float draw = vPanel.x - 0.327 + 0.55 * vPanel.y + 0.53 * abs(vPanel.y);
        float tighten = outside * (1.0 - smoothstep(0.025, 0.080, vPanel.y)) * smoothstep(-0.065, -0.025, vPanel.y);
        float tuck = tighten * (1.0 - smoothstep(0.002, 0.014 + legAA, abs(draw + 0.028 - 0.010 * compression)))
          * (0.70 + 0.30 * compression);
        float returnLine = draw + 0.053 + 0.64 * vPanel.y - 0.008 * compression;
        float returnShadow = tighten * (1.0 - smoothstep(0.0, 0.009 + legAA, abs(returnLine)))
          * (1.0 - smoothstep(0.0, 0.051, vPanel.y)) * compression;
        float dartPanel = panel * (0.78 + 0.32 * ease) * (0.64 + 0.41 * compression)
          * (1.0 - smoothstep(0.008, 0.070, abs(vPanel.y - 0.049)));
        float dart = dartPanel * (1.0 - smoothstep(0.001, 0.010 + legAA, abs(hip - 0.023)));
        float turn = dartPanel * (1.0 - smoothstep(0.0, 0.014 + legAA, abs(hip - 0.007)));
        float opening = 1.0 - smoothstep(0.020, 0.052, vCuff.x);
        // Short fan from the outside of the hip towards the inseam.
        // Keep the upper part taut and let it relax towards the boot.
        float fan = vBreech.z - 0.005 * (compression - 0.5);
        float fanPanel = panel * (0.75 - 0.35 * ease) * (0.66 + 0.48 * compression)
          * (1.0 - smoothstep(0.005, 0.061, abs(vPanel.y - 0.060)));
        float diagonal = fanPanel * (1.0 - smoothstep(0.001, 0.009 + legAA, abs(fan + 0.021)));
        float crest = fanPanel * (1.0 - smoothstep(0.0, 0.015 + legAA, abs(fan)));
        float behind = panel * (1.0 - smoothstep(0.003, 0.067, abs(vPanel.y + 0.042)));
        float pull = behind * (1.0 - smoothstep(0.0, 0.011 + legAA, abs(hip + 0.006)));
        // Compression deepens the two folds behind the knee without
        // sliding their highlights away from the ridges on the mesh.
        float flex = vCuff.w * (0.54 + 0.46 * compression);
        vec3 rolls = vec3(hip - 0.033 + (0.79 + 0.35 * ease) * (vPanel.y + 0.035), vCuff.yz);
        vec3 extent = vec3(0.007, 0.010, 0.009) + vec3(legAA, fwidth(vCuff.yz));
        vec3 flank = smoothstep(vec3(0.0), extent, abs(rolls + vec3(0.009, 0.016, -0.013)))
          - smoothstep(vec3(0.0), extent, abs(rolls));
        float seatFold = flank.x * behind * (0.91 - 0.36 * ease);
        float pleats = flex * (flank.y + flank.z * (0.57 + 0.31 * ease));
        // The two broad bias folds and their turnbacks share the flat
        // cutting pattern with tailorBreeches. Let the crease deepen
        // under load rather than sliding a texture across the thigh.
        float drag = vPanel.x - 0.191 + (0.52 + 0.21 * ease) * vPanel.y + 0.014 * ease - 1.8 * vPanel.y * vPanel.y;
        vec2 clothPull = vec2(drag - 0.027, vBreech.y + 0.058);
        vec2 slack = vec2(vPanel.y + 0.026, vPanel.y + 0.066) / vec2(0.061, 0.045);
        vec2 gathered = exp(-slack * slack) * panel * (0.62 + 0.59 * compression);
        gathered.y *= 1.0 - smoothstep(0.01, 0.15, abs(vPanel.x - 0.086));
        vec2 lineWidth = vec2(0.014, 0.012) + 0.65 * legAA;
        vec2 shaded = 1.0 - smoothstep(vec2(0.0), lineWidth, abs(clothPull));
        vec2 raised = 1.0 - smoothstep(vec2(0.0), lineWidth + 0.008, abs(clothPull + vec2(0.027, 0.026)));
        float biasFold = dot(gathered * vec2(0.61, 1.0), shaded - 0.41 * raised);
        // The underside of the thigh splits into a small return and
        // the hem rolls over the boot. Match the fitted surface, with
        // the shadow on the underside of each raised lip.
        float split = drag - 0.061 + 0.65 * (vPanel.y + 0.043);
        float roll = vCuff.x - 0.048 + 0.082 * seam - ease * 0.003;
        vec2 seams = vec2(split, roll);
        vec2 span = vec2(0.010, 0.008) + fwidth(seams);
        vec2 lips = 1.0 - smoothstep(vec2(0.0), span + 0.003, abs(seams));
        vec2 valleys = 1.0 - smoothstep(vec2(0.0), span, abs(seams + vec2(0.020, 0.013)));
        vec2 stress = vec2(panel * (1.0 - smoothstep(0.004, 0.057, abs(vPanel.y + 0.062))),
          outside * (1.0 - 0.31 * smoothstep(0.005, 0.060, abs(seam + 0.013))));
        float gathers = dot(stress * (valleys - 0.41 * lips), vec2(0.62 + 0.59 * compression, 1.0));
        float tucked = rear * (1.0 - smoothstep(0.018, 0.094, abs(cp.z))) * smoothstep(0.084, 0.215, vHem);
        float seatTurn = vHem - 0.180 + (0.29 + 0.06 * ease) * abs(cp.z);
        float drape = rear * (1.0 - smoothstep(0.004, 0.083, abs(abs(cp.z) - 0.155)))
          * (1.0 - smoothstep(0.0, 0.016 + hemAA, abs(seatTurn + 0.023)));
        // The folded hip draws the seam at both ends. Cut the short
        // returns off before either can cross the taut centre panel.
        vec2 crease = vec2(vPanel.x - 0.223 + (0.39 + 0.19 * ease) * seam + 1.7 * seam * seam,
          seatTurn - 0.059 + (0.33 + 0.14 * ease) * (abs(cp.z) - 0.13));
        vec2 force = vec2(panel * smoothstep(0.002, 0.022, seam) * (1.0 - smoothstep(0.006, 0.050, abs(seam - 0.042))),
          (1.0 - smoothstep(-0.036, 0.028, vPanel.x)) * (1.0 - smoothstep(0.009, 0.078, abs(abs(cp.z) - 0.134))));
        vec2 backlight = smoothstep(vec2(0.0), vec2(0.020) + legAA, abs(crease))
          - smoothstep(vec2(0.0), vec2(0.012) + legAA, abs(crease + vec2(0.025, -0.021)));
        gathers += dot(force * vec2(1.0, 0.58), backlight) * (0.55 + 0.34 * compression);
        // The stitch and the narrow fold-over catch alternate bands of
        // light. The flat portion between hip and knee stays taut.
        float thread = 0.5 + 0.5 * cos(vPanel.x * 1640.0);
        float stitch = thread * (1.0 - smoothstep(0.0006, 0.0021, fwidth(vPanel.x)));
        float piping = sewn * (1.0 - smoothstep(0.0, 0.004 + aa, abs(seam - 0.002))) * min(1.0, 0.007 / aa);
        float pressed = sewn * (1.0 - smoothstep(0.0, 0.007 + aa, abs(seam + 0.007)))
          * min(1.0, 0.010 / aa);
        diffuseColor.rgb *= 0.76 * (1.0 - sewn * welt * (0.30 - 0.15 * stitch) + 0.14 * piping - 0.15 * pressed
          - 0.23 * tuck - 0.22 * dart + 0.10 * turn - 0.20 * returnShadow)
          * (1.0 - 0.36 * (1.0 - outside)) * (1.0 - knee * (0.10 + 0.14 * threads.g));
        diffuseColor.rgb *= (1.0 - 0.25 * binding - 0.15 * hem - 0.17 * centre - 0.076 * turned)
          * (1.0 - 0.40 * opening - 0.26 * gathers)
          * (1.0 - 0.22 * pull - 0.26 * diagonal + 0.14 * crest - 0.23 * (seatFold + pleats))
          * (1.0 - 0.30 * biasFold - 0.14 * tucked - 0.21 * drape);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.84, 0.81), sit);
        ridge = 0.81 * tuck - 0.34 * piping + 0.19 * sewn * welt + 0.68 * dart - 0.40 * turn + 0.73 * gathers
          + 0.30 * hem + 0.53 * centre + 0.27 * turned
          + 0.53 * pull + 0.31 * pressed + 0.67 * diagonal - 0.46 * crest + 0.84 * returnShadow
          + 0.77 * seatFold + 0.27 * pleats + 0.81 * biasFold + 0.66 * drape;
        finish = 0.03 + 0.09 * sit + 0.062 * pleats;
      #endif
      // Accumulated kickback is shared with the muzzle. Sample the fabric
      // before skinning so the flecks remain on the same folds in replays.
      if (uSand.x > 0.0) {
        float wet = uSand.y;
        #if defined(WEAVE_SADDLECLOTH)
          float hem = 1.0 - smoothstep(0.0, 0.34, vPanel.y);
          float load = uSand.x * (0.04 + 0.42 * hem) + 0.32 * uSpray;
        #elif defined(WEAVE_BREECHES)
          float load = uSpray * (0.51 + 0.65 * knee) + 0.16 * knee * uSand.x;
        #elif defined(WEAVE_SILK)
          float load = uSpray * (0.83 - 0.52 * jacket);
        #else
          float load = 0.29 * uSpray;
        #endif
        vec4 mud = noise3(cp * vec3(6.1, 4.7, 5.1) + uGroom);
        float speck = 1.0 - smoothstep(0.025, 0.20, mud.b - 0.13 * mud.a + 0.35 * threads.g);
        float spray = smoothstep(0.44, 0.66, mud.r + 0.49 * twill.r);
        float stain = 0.044 + 0.23 * spray + 0.28 * smoothstep(0.18, 0.38, twill.g + threads.r);
        float deposit = min(0.93, load * (stain + (0.37 + 0.69 * wet) * speck * (0.48 + 0.75 * spray)));
        // A horse tucked behind another runs into a fan of muddy water.
        // Work in the unposed garment so the front stays soiled as the
        // rider looks round, folds an elbow or comes out of the crouch.
        #if !defined(WEAVE_SADDLECLOTH)
        if (wet > 0.35 && uSpray > 0.0) {
          #if defined(WEAVE_CAP)
            // The peak and cover share a material with the bridle.
            float fore = smoothstep(-0.58, 0.75, cos(radial));
            float hit = peak * 0.92 + shell * fore * (0.43 + 0.53 * crown);
          #elif defined(WEAVE_SILK)
            float chest = smoothstep(-0.034, 0.082, cp.x) * smoothstep(0.12, 0.64, along);
            float arm = (0.91 + 0.18 * elbow) * (1.0 - 0.39 * underArm);
            float hit = mix(arm, 0.05 + 0.65 * chest, jacket);
          #else
            float hit = 0.10 + 0.85 * smoothstep(0.105, 0.375, vPanel.x);
          #endif
          // Larger splashes darken a patch of cloth. As the camera
          // pulls out, integrate droplets over the patch instead of
          // thresholding a mip level that contains only their mean.
          vec4 blot = noise3(cp * vec3(1.49, 1.13, 1.64) + uGroom);
          float footprint = max(length(dFdx(cp)), length(dFdy(cp)));
          float resolve = 1.0 - smoothstep(0.002, 0.012, footprint);
          float sprayLoad = hit * uSpray * smoothstep(0.35, 0.97, wet);
          float soaked = smoothstep(0.29, 0.63, blot.r + 0.22 * (blot.a - 0.5));
          vec3 drift = cp + vec3(0.0019, 0.0047, 0.0021) * (blot.gar - 0.5);
          vec4 grit = noise3(drift * vec3(13.7, 9.7, 12.5) - uGroom);
          float edge = 0.11 + 0.14 * (1.0 - resolve);
          float core = 0.032 + 0.16 * mud.a + 0.126 * soaked - mud.b + 0.53 * threads.g + 0.51 * (grit.g - 0.5);
          float grains = smoothstep(-edge, edge, core);
          float fine = 1.0 - smoothstep(0.001, 0.005, footprint);
          float spatter = smoothstep(-0.10, 0.10, 0.19 + 0.22 * grit.a - grit.b + 0.26 * twill.g);
          float flecks = mix(0.14, grains, resolve) + mix(0.21, spatter, fine) * (0.42 + 0.95 * soaked);
          float coverage = sprayLoad * (0.098 + 0.31 * soaked + flecks * (0.92 + 0.32 * soaked));
          deposit = max(deposit, min(0.96, coverage));
          ridge -= 0.24 * min(1.0, sprayLoad * grains) * resolve;
        }
        #endif
        vec3 earth = mix(vec3(0.34, 0.232, 0.136), vec3(0.095, 0.058, 0.036), wet);
        diffuseColor.rgb = mix(diffuseColor.rgb, earth * (0.51 + mud.g), deposit);
        finish -= 0.24 * deposit * wet;
      }
    `
        )
        .replace(
          "#include <lights_physical_fragment>",
          `
      #include <lights_physical_fragment>
      #if defined(WEAVE_SILK) && defined(USE_SHEEN)
        // Light grazing the dyed filaments takes on the racing colour.
        material.sheenColor *= (0.28 + 1.24 * sqrt(max(vec3(0.0), diffuseColor.rgb))) * (1.0 - 0.49 * shade);
        material.sheenColor *= 1.0 + 0.62 * edgeLight + 0.53 * rolled - 0.45 * furrow;
        material.sheenRoughness = clamp(0.63 + 0.16 * valley - 0.16 * lip + 0.07 * twill.r, 0.41, 0.86);
      #elif defined(WEAVE_CAP) && defined(USE_SHEEN)
        // Keep saturated dye visible in the highlights on the stretched
        // crown. The bridle uses the same program but no cap treatment.
        material.sheenColor *= mix(vec3(1.0), 0.28 + sqrt(max(vec3(0.0), diffuseColor.rgb)), shell);
        material.sheenRoughness = mix(material.sheenRoughness, 0.52 + 0.14 * gathers + 0.11 * cord, shell);
      #endif
    `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + 0.12 * threads.g + uGather * (0.13 * fold - 0.09 * tension) + finish, 0.39, 0.97);
    `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
      #include <normal_fragment_maps>
      vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
      vec3 tx = cross(dy, normal), ty = cross(normal, dx);
      float det = dot(dx, tx);
      // Relief varies with the cut of the garment and fades to flat in a long shot.
      float height = -0.0023 * ridge + 0.0036 * fold - 0.0040 * pinch + fibres * (0.00024 * threads.r + 0.00022 * twill.r);
      vec3 slope = tx * dFdx(height) + ty * dFdy(height);
      // Rolled bindings, folded sleeves and crown seams can face away
      // from their interpolated normal. Fade the slope near that tangent
      // instead of flipping a highlight over the whole triangle.
      vec3 faceArea = cross(dx, dy);
      float plane = max(1e-12, length(faceArea));
      float facingView = dot(normal, normalize(vViewPosition));
      slope /= max(0.20 * plane, det);
      float weight = smoothstep(0.12, 0.65, min(facingView, det / plane));
      normal = normalize(normal - slope * weight * inversesqrt(1.0 + 6.0 * dot(slope, slope)));
    `
        )
        .replace(
          "#include <opaque_fragment>",
          `
      #if defined(WEAVE_SILK)
        // A derivative of the print gives a single direction per triangle,
        // making the sky reflection break at every diagonal. Project the
        // shared warp into the folded, fully deformed tangent plane instead.
        vec3 warp = vSilkWarp.xyz - normal * dot(vSilkWarp.xyz, normal);
        warp *= inversesqrt(max(1e-18, dot(warp, warp)));
        vec3 view = normalize(vViewPosition);
        vec3 sky = normalize(mat3(viewMatrix) * vec3(0.32, 0.89, -0.32) + view);
        float stretch = dot(warp, sky);
        float glint = pow(max(0.0, dot(normal, sky)), 5.0) * exp(-17.0 * stretch * stretch);
        float silk = glint * max(0.0, 0.39 + 0.65 * rolled + 0.83 * lip - 0.74 * valley + 0.23 * twill.g * fibres
          + 0.95 * dartLip - 0.75 * dartShade + 0.92 * returnLip - 0.65 * recess
          + 0.88 * highlight - 0.36 * crease + 1.26 * edgeLight - 0.53 * furrow);
        // Attenuate the glint under the arms and on the lightest dyes.
        outgoingLight += (vec3(0.045, 0.056, 0.070) + 0.20 * diffuseColor.rgb)
          * silk * vGarmentSky * (1.0 - min(shade, 0.91)) * (1.0 - 0.40 * min(1.0, dye));
        // Keep colour on directly lit satin. The dyed fibres seen
        // through the clear surface tint only the strongest highlights.
        float peakDye = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
        float peakLight = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
        outgoingLight *= mix(vec3(1.0), 0.70 + 0.22 * diffuseColor.rgb / max(0.01, peakDye),
          smoothstep(0.09, 0.41, saturation) * smoothstep(0.31, 0.94, peakLight));
        // White bands on the arm reflect the same sky as the bright tips
        // of the folds. Keep detail on their shaded side under direct sun.
        float lightBand = (1.0 - jacket) * smoothstep(0.39, 0.89, dye);
        float bandDip = clamp(0.53 * valley + 0.41 * crease + 0.24 * dartShade
          - 0.23 * lip - 0.27 * highlight, -0.31, 1.0);
        outgoingLight *= 1.0 - lightBand * (0.19 + 0.43 * bandDip) * max(0.0, 1.0 - 0.29 / max(0.001, peakLight));
      #elif defined(WEAVE_BREECHES)
        // Leave more headroom for sunlit cotton than for light reflected
        // inside a crease. The camera rolls off the whites a second time.
        // Keep a positive slope even in the deepest crease so a bright
        // rim never turns into a dark line as the rider turns in the sun.
        float clothLight = dot(outgoingLight, vec3(0.213, 0.715, 0.072));
        float litCloth = max(0.0, 1.0 - 0.265 / max(0.001, clothLight));
        float cavities = clamp(ridge + 0.32 * tucked + 0.30 * binding, -0.32, 1.0);
        outgoingLight *= 1.0 - litCloth * (0.36 + 0.48 * cavities);
      #elif defined(WEAVE_CAP)
        // Direct sun can wash the stretched cover almost white. Keep
        // its brightest fibres tinted by the original dye, leaving
        // neutral silks and the shared bridle material unchanged.
        float value = max(diffuse.r, max(diffuse.g, diffuse.b));
        float chroma = value - min(diffuse.r, min(diffuse.g, diffuse.b));
        float cover = (1.0 - step(-0.5, vPanel.x)) * smoothstep(0.035, 0.40, chroma);
        // As the head tips, the pale warp reflects the sky in a broad
        // lobe along the side panels. Spread it near the button where
        // the six warps converge and the cloth is pulled in all directions.
        vec3 sky = normalize(mat3(viewMatrix) * vec3(0.28, 0.86, -0.32) + normalize(vViewPosition));
        vec3 warp = vCrownAxis - normal * dot(vCrownAxis, normal);
        float alignment = dot(warp, sky) * inversesqrt(max(0.12, dot(warp, warp)));
        float sheen = pow(max(0.0, dot(sky, normal)), 6.0) * exp(-10.0 * alignment * alignment);
        outgoingLight += (0.026 + 0.24 * diffuseColor.rgb) * sheen * shell * (1.0 - 0.45 * uSpray)
          * max(0.0, 1.0 - 0.68 * cord + 0.34 * returnLip - 0.56 * gathers);
        float lit = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
        vec3 dye = diffuse / max(0.001, value);
        outgoingLight *= mix(vec3(1.0), 0.29 + 0.41 * dye, cover * smoothstep(0.16, 1.24, lit));
      #endif
      #include <opaque_fragment>
    `
        );
    if (cut === "saddlecloth") shadeSaddle(shader, shade, true, uSweat);
  };
  return Object.assign(material, { strain, uSand, uSpray, pack });
}
