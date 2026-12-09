import * as THREE from "three";
import { contour, oval, piping, sweptForm } from "./horseAnatomy";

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
  addShape(oval(0.15, 0.11, 0.16), mat.breeches, [-0.068, 0.14, 0]);
  jockey.add(upperBody);
  // A rider stands in short irons. Keep boots planted while lifting the hips
  // and the jacket clear of the withers into a two-point racing seat.
  upperBody.scale.set(1.055, 1.22, 1.09);
  mount = upperBody;
  // Local Y runs from waist to shoulders, allowing the avatar decal on the back.
  const torso = addShape(contour([
    [-0.24, 0.075, -0.073, 0.103], [-0.17, 0.112, -0.105, 0.144], [-0.06, 0.125, -0.10, 0.145],
    [0.06, 0.134, -0.11, 0.162], [0.17, 0.125, -0.105, 0.164], [0.235, 0.063, -0.07, 0.072],
  ], 24).rotateZ(Math.PI / 2), mat.silk, [0.133, 0.314, 0]);
  torso.rotation.z = -0.97;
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
  upperBody.add(mesh(sweptForm([
    [0.275, 0.398, 0, 0.063, 0.068], [0.31, 0.43, 0, 0.072, 0.072],
    [0.371, 0.475, 0, 0.061, 0.062], [0.4, 0.495, 0, 0.047, 0.055],
  ]), mat.skin));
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
  addShape(oval(0.016, 0.008, 0.015), mat.cap, [0.419, 0.739, 0]);
  for (const side of [-1, 1]) {
    for (const direction of [-1, 1]) {
      const stitch: Point[] = [];
      for (let i = 0; i <= 10; i++) {
        const angle = 1.42 * i / 10;
        stitch.push([0.42 + direction * 0.092 * Math.sin(angle),
          0.600 + 0.140 * Math.cos(angle), side * 0.077 * Math.sin(angle)]);
      }
      upperBody.add(mesh(piping(stitch, 0.0014, 4), mat.cap));
    }
    upperBody.add(mesh(piping([[0.300, 0.581, side*0.051], [0.329, 0.574, side*0.081],
      [0.404, 0.579, side*0.105], [0.49, 0.600, side*0.086]], 0.004), mat.boot));
  }
  const collar = addShape(contour([
    [-0.029, 0.070, -0.065, 0.082], [0.0, 0.075, -0.065, 0.076], [0.025, 0.067, -0.059, 0.063],
  ], 22).rotateZ(Math.PI / 2), mat.trim, [0.318, 0.426, 0]);
  collar.rotation.z = -0.8;
  for (const s of [-1, 1]) {
    const side = (x: number, y: number, z: number): Point => [x, y, z * s];
    const p = (points: Point[], radius: number, m: THREE.Material) => mount.add(mesh(piping(points, radius), m));
    mount = jockey;
    // The breeches fold over the knee. The boot follows shin, ankle and toe
    // in one shell, with the foot placed in the iron beneath the saddle.
    const garment = (stations: [number, number, number, number, number][], m: THREE.Material) => {
      const shaped = stations.map(([x, y, z, r, w]): [number, number, number, number, number] => [x, y, z * s, r, w]);
      const geometry = sweptForm(shaped, 18);
      if (m === mat.silk) {
        const uv = geometry.getAttribute("uv");
        for (let i = 0; i < uv.count; i++) uv.setY(i, 0.004 + 0.386 * uv.getY(i));
      }
      mount.add(mesh(geometry, m));
    };
    garment([[-0.095, 0.15, 0.11, 0.07, 0.09], [-0.045, 0.142, 0.178, 0.107, 0.108],
    [0.092, 0.097, 0.237, 0.099, 0.089], [0.206, 0.033, 0.302, 0.097, 0.081],
    [0.296, -0.025, 0.36, 0.072, 0.073], [0.316, -0.066, 0.386, 0.063, 0.065], [0.286, -0.12, 0.399, 0.052, 0.056]], mat.breeches);
    garment([[0.308, -0.074, 0.393, 0.070, 0.07], [0.284, -0.105, 0.4, 0.075, 0.070],
    [0.22, -0.168, 0.401, 0.065, 0.066], [0.15, -0.259, 0.411, 0.06, 0.058],
    [0.084, -0.354, 0.415, 0.045, 0.048], [0.076, -0.397, 0.416, 0.046, 0.049],
    [0.12, -0.415, 0.417, 0.040, 0.055], [0.194, -0.426, 0.418, 0.036, 0.055],
    [0.246, -0.438, 0.417, 0.024, 0.042], [0.257, -0.441, 0.416, 0.015, 0.02]], mat.boot);
    mount = upperBody;
    garment([[0.275, 0.396, 0.132, 0.054, 0.05], [0.261, 0.359, 0.169, 0.078, 0.069],
    [0.224, 0.266, 0.207, 0.059, 0.052], [0.207, 0.19, 0.224, 0.052, 0.056],
    [0.244, 0.167, 0.222, 0.055, 0.051], [0.363, 0.159, 0.206, 0.049, 0.045],
    [0.491, 0.153, 0.196, 0.036, 0.038], [0.535, 0.155, 0.19, 0.033, 0.033]], mat.silk);
    garment([[0.525, 0.157, 0.192, 0.037, 0.037], [0.554, 0.16, 0.19, 0.034, 0.035]], mat.trim);
    garment([[0.548, 0.159, 0.193, 0.031, 0.033], [0.575, 0.162, 0.193, 0.034, 0.038],
      [0.600, 0.155, 0.189, 0.028, 0.032], [0.613, 0.144, 0.184, 0.014, 0.025]], mat.boot);
    for (let finger = 0; finger < 4; finger++) {
      const z = 0.169 + finger * 0.011;
      p([side(0.588, 0.166, z), side(0.605, 0.151, z), side(0.600, 0.136, z), side(0.585, 0.132, z)], 0.006, mat.boot);
    }
    p([side(0.559, 0.169, 0.165), side(0.578, 0.178, 0.160), side(0.598, 0.169, 0.167)], 0.009, mat.boot);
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
  const placket = mesh(piping([[0.328, 0.404, 0], [0.307, 0.359, 0], [0.270, 0.316, 0]], 0.0045), mat.trim);
  upperBody.add(placket);
  return torso;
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
