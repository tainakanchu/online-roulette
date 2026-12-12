// From the repository root: node --import tsx packages/web/tools/bakePaddockGrooms.ts
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { contour, oval, piping } from "../src/components/horse-race/scene/horseAnatomy";
import { blend, surface, sweep, volume } from "../src/components/horse-race/scene/anatomyVolume";
import { takeNode } from "../src/components/horse-race/scene/models";
import { groomRig } from "./paddockGroomRig";

const models = new URL("../public/models/", import.meta.url);
const input = readFileSync(new URL("paddock-groom.glb", models));
const source = await new GLTFLoader().parseAsync(Uint8Array.from(input).buffer, "");
const portrait = fileURLToPath(new URL("../public/textures/race/paddock-grooms.webp", import.meta.url));
const pixels = execFileSync("ffmpeg", ["-v", "error", "-i", portrait, "-vf", "scale=512:256", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]);
const { window } = new JSDOM();
Object.assign(globalThis, { FileReader: window.FileReader, Blob: window.Blob });
const { smoothstep, clamp } = THREE.MathUtils;
await MeshoptSimplifier.ready;

function uniform() {
  // The stations run vertically: height, front, back and half-width.
  const torso = volume(contour([
    [0.945, 0.087, -0.087, 0.142], [0.978, 0.096, -0.094, 0.150], [1.010, 0.111, -0.107, 0.167],
    [1.066, 0.104, -0.108, 0.148], [1.152, 0.118, -0.112, 0.158],
    [1.240, 0.127, -0.113, 0.181], [1.308, 0.111, -0.103, 0.186],
    [1.348, 0.084, -0.088, 0.163], [1.381, 0.069, -0.071, 0.111], [1.419, 0.058, -0.063, 0.061],
  ], 32), 32);
  const sleeve = sweep([
    [0, 1.345, 0.146, 0.060, 0.063], [0, 1.328, 0.185, 0.065, 0.065],
    [0.003, 1.291, 0.213, 0.064, 0.061], [0.013, 1.238, 0.233, 0.055, 0.056],
  ]);
  const shirt = surface(44, new THREE.Vector3(0, 1.181, 0), new THREE.Vector3(0.175, 0.29, 0.333), (x, y, z) => {
    const cuff = Math.max(sleeve(x, y, z), 1.237 - y + 0.23 * (z - 0.233));
    const tuck = Math.exp(-(((y - 1.020) / 0.066) ** 2));
    return blend(torso(y, x, z), cuff, 0.051) + tuck * 0.0045 * Math.cos(93 * y + 21 * z + 12 * x);
  });
  const hips = volume(contour([
    [0.786, 0.046, -0.072, 0.081], [0.830, 0.077, -0.097, 0.138], [0.890, 0.097, -0.117, 0.167],
    [0.935, 0.106, -0.114, 0.163], [0.966, 0.101, -0.102, 0.156], [0.986, 0.096, -0.094, 0.153],
  ], 26), 26);
  const leg = volume(contour([
    [0.093, 0.061, -0.048, 0.050], [0.124, 0.061, -0.056, 0.055],
    [0.165, 0.057, -0.051, 0.049], [0.292, 0.061, -0.060, 0.055], [0.402, 0.077, -0.055, 0.055],
    [0.478, 0.085, -0.044, 0.060], [0.541, 0.086, -0.058, 0.066],
    [0.675, 0.091, -0.075, 0.079], [0.807, 0.085, -0.099, 0.087], [0.920, 0.072, -0.088, 0.080],
  ], 26), 26);
  const pants = surface(48, new THREE.Vector3(0, 0.540, 0), new THREE.Vector3(0.16, 0.515, 0.225), (x, y, z) => {
    const crease = Math.exp(-(((y - 0.465) / 0.079) ** 2)) + 0.7 * Math.exp(-(((y - 0.135) / 0.043) ** 2));
    return blend(hips(y, x, z), leg(y, x, z - 0.095), 0.055) + 0.0036 * crease * Math.cos(97 * y - 33 * x + 24 * z);
  });
  return { shirt, pants };
}

function hairUnderHelmet() {
  const positions = [], indices = [];
  const sides = 64, rows = 9;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    for (let j = 0; j < sides; j++) {
      const angle = 2 * Math.PI * j / sides, forward = Math.cos(angle);
      const hairline = 1.527 + 0.095 * smoothstep(forward, -0.44, 0.77)
        + 0.032 * Math.exp(-(((forward + 0.12) / 0.25) ** 2)) + 0.0035 * Math.sin(angle * 13);
      const y = THREE.MathUtils.lerp(hairline, 1.644, t);
      const taper = 0.88 + 0.12 * smoothstep(t, 0, 0.64);
      const locks = 0.0018 * Math.sin(29 * angle + 0.12 * t * rows) * Math.sin(t * Math.PI);
      positions.push(0.001 + forward * (0.092 * taper + locks), y, Math.sin(angle) * (0.090 * taper + locks));
      if (i === rows) continue;
      const a = i * sides + j, b = i * sides + (j + 1) % sides;
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

async function bake(female: boolean) {
  const variant = female ? "B" : "A";
  const rig = groomRig(female), { root, bones, scale } = rig;
  const pieces: THREE.BufferGeometry[] = [];
  const shirtColor = new THREE.Color(female ? "#90a8bb" : "#ddd4ba");
  const skin = new THREE.Color("#ba907a"), sampled = new THREE.Color(), color = new THREE.Color();
  const indexOf = (bone: THREE.Bone) => bones.indexOf(bone);

  function add(raw: THREE.BufferGeometry, section: "shirt" | "pants" | "head" | "helmet" | "arm" | "shoe" | "detail" | "belt",
    base: THREE.Color, side = 0, complexion = false) {
    const g = raw.index ? raw : mergeVertices(raw);
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    const p = g.getAttribute("position"), colors = [], faces = [], finishes = [], joints = [], weights = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / scale.x, y = p.getY(i) / scale.y, z = p.getZ(i) / scale.z;
      const limb = rig.limbs[(side || z) > 0 ? 1 : 0];
      let first = rig.spine, second = first, third = first, w2 = 0, w3 = 0;
      let faceU = 0, faceV = 0, faceWeight = 0, cloth = 0;
      color.copy(base);
      if (section === "shirt" || section === "detail") {
        first = rig.pelvis; second = rig.spine; third = limb.arm;
        const shoulder = smoothstep(Math.abs(z), 0.126, 0.220) * smoothstep(y, 1.185, 1.24);
        w3 = shoulder; w2 = (1 - shoulder) * smoothstep(y, 0.966, 1.14);
        cloth = 1;
      } else if (section === "belt") {
        first = rig.pelvis;
      } else if (section === "pants") {
        first = rig.pelvis; second = limb.thigh; third = limb.shin;
        const leg = 1 - smoothstep(y, 0.775, 0.938);
        w3 = leg * (1 - smoothstep(y, 0.428, 0.543)); w2 = leg - w3;
        cloth = 0.54;
        const seam = Math.exp(-((x / 0.006) ** 2)) * smoothstep(Math.abs(z), 0.12, 0.154);
        color.multiplyScalar(1 - 0.28 * seam);
      } else if (section === "arm") {
        first = limb.arm; second = limb.forearm;
        w2 = limb.side < 0 ? 1 - smoothstep(y, 1.054, 1.129) : smoothstep(x + (1.13 - y) * 0.75, 0.074, 0.172);
      } else if (section === "shoe") {
        first = limb.foot;
        color.multiplyScalar(y < 0.035 ? 0.62 : 1.18);
      } else {
        first = rig.spine; second = rig.head;
        w2 = smoothstep(y, 1.385, 1.470);
        if (complexion) {
          const px = p.getX(i), pz = p.getZ(i), authoredY = (y - 1.72 * 0.13) / 0.87;
          faceU = (Number(female) + clamp(0.5 + pz * (female ? 6.2 : 5.85), 0.09, 0.91)) / 2;
          faceV = clamp(0.528 + (authoredY - 1.574) * 3.10, 0.025, 0.96);
          const cheek = smoothstep(y, 1.48, 1.55);
          faceWeight = smoothstep(y, 1.47, 1.505) * smoothstep(px, 0.024, 0.064)
            * (1 - smoothstep(Math.abs(pz), 0.043 + cheek * 0.013, 0.061 + cheek * 0.017));
          const at = (Math.floor((1 - faceV) * 256) * 512 + Math.floor(faceU * 512)) * 3;
          sampled.setRGB(pixels[at] / 255, pixels[at+1] / 255, pixels[at+2] / 255, THREE.SRGBColorSpace);
          color.lerp(sampled, faceWeight);
        }
      }
      colors.push(color.r, color.g, color.b);
      if (cloth > 0) faces.push(x, y, z);
      else faces.push(faceU, faceV, faceWeight);
      finishes.push(section === "shoe" ? 0.47 : cloth ? 0.85 : 0.67, cloth, section === "helmet" ? 2 : section === "shoe" ? 1 : 0);
      joints.push(indexOf(first), indexOf(second), indexOf(third), 0);
      weights.push(Math.max(0, 1 - w2 - w3), w2, w3, 0);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute("_facesample", new THREE.Float32BufferAttribute(faces, 3));
    g.setAttribute("_surfacefinish", new THREE.Float32BufferAttribute(finishes, 3));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
    const continuousCloth = section === "shirt" || section === "pants";
    if (continuousCloth) {
      // Keep the folds and the blend across a bending knee when reducing the scan grid.
      const features = new Float32Array(p.count * 5), normals = g.getAttribute("normal");
      for (let i = 0; i < p.count; i++) {
        features.set([normals.getX(i), normals.getY(i), normals.getZ(i), weights[i*4+1], weights[i*4+2]], i*5);
      }
      const [index] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(g.index!.array),
        p.array as Float32Array, 3, features, 5, [0.15,0.15,0.15,0.35,0.35], null,
        Math.floor(g.index!.count * 0.28 / 3) * 3, 0.012);
      g.setIndex(new THREE.BufferAttribute(index, 1));
      pieces.push(mergeVertices(g.toNonIndexed()));
      return;
    }
    pieces.push(g);
  }

  const fit = (g: THREE.BufferGeometry) => g.scale(scale.x, scale.y, scale.z);
  const { shirt, pants } = uniform();
  add(fit(shirt), "shirt", shirtColor);
  add(fit(pants), "pants", new THREE.Color(female ? "#324356" : "#30394a"));
  const belt = contour([[0.951,0.110,-0.110,0.164], [0.954,0.112,-0.112,0.166],
    [0.976,0.107,-0.109,0.162],[0.979,0.105,-0.106,0.160]], 38).rotateZ(Math.PI/2);
  add(fit(belt), "belt", new THREE.Color("#342d2a"));
  const buckle = piping([[0.112,0.954,-0.020],[0.112,0.976,-0.020],[0.112,0.976,0.020],
    [0.112,0.954,0.020],[0.112,0.954,-0.020]], 0.0028, 6);
  add(fit(buckle), "belt", new THREE.Color("#a09e94"));
  // A turned-down collar and placket sit on the actual front profile of the polo.
  const collar = contour([[1.367, 0.085, -0.079, 0.084], [1.389, 0.073, -0.071, 0.080],
    [1.421, 0.062, -0.060, 0.064], [1.428, 0.059, -0.058, 0.060]], 30).rotateZ(Math.PI / 2);
  add(fit(collar), "detail", shirtColor.clone().multiplyScalar(0.84));
  for (const s of [-1, 1]) {
    const lapel = new THREE.BufferGeometry();
    const points = [[0.059,1.420,0.012],[0.027,1.416,0.060],[0.058,1.368,0.069],[0.091,1.345,0.040],[0.076,1.378,0.017]];
    lapel.setAttribute("position", new THREE.Float32BufferAttribute(points.flatMap(([x,y,z])=>[x,y,s*z]),3));
    lapel.setIndex(s > 0 ? [0,1,2,0,2,4,4,2,3] : [0,2,1,0,4,2,4,3,2]);
    lapel.computeVertexNormals();
    add(fit(lapel), "detail", shirtColor.clone().multiplyScalar(0.85));
  }
  const placket = piping([[0.123,1.268,0],[0.111,1.308,0],[0.084,1.348,0],[0.070,1.389,0]], 0.006, 8);
  add(fit(placket), "detail", shirtColor.clone().multiplyScalar(0.84));
  for (const [x, y] of [[0.120, 1.285], [0.092, 1.339], [0.073, 1.379]]) {
    add(fit(oval(0.003,0.004,0.004).translate(x,y,0)), "detail", new THREE.Color("#e2ddd1"));
  }
  const headScale = new THREE.Vector3(female ? 0.96 : 1, scale.y, female ? 0.94 : 1);
  const fitHead = (g: THREE.BufferGeometry) => g.scale(headScale.x, headScale.y, headScale.z);
  add(fitHead(hairUnderHelmet()), "head", new THREE.Color(female ? "#28211e" : "#302a26"));
  const omit = new Set(["HairM", "GroomPants", "GroomShirt", "EyeWhite", "Iris", "Pupil", "Brow", "Lips"]);
  for (const node of ["Body", "LegL", "LegR", "ArmL"]) {
    const part = takeNode(source, "Groom" + variant + "_" + node)!;
    for (const { geometry, materialName, color: original } of part.parts) {
      if (omit.has(materialName)) continue;
      geometry.translate(part.origin.x, part.origin.y, part.origin.z).scale(2/3, 2/3, 2/3);
      const isBand = materialName === "Armband";
      if (isBand) {
        const p = geometry.getAttribute("position"), n = geometry.getAttribute("normal");
        for (let i = 0; i < p.count; i++) {
          p.setXYZ(i, p.getX(i) + n.getX(i) * 0.009, p.getY(i) + n.getY(i) * 0.009, p.getZ(i) + n.getZ(i) * 0.009);
        }
        add(geometry, "detail", new THREE.Color("#397c55"));
        continue;
      }
      const isSkin = materialName === "Skin";
      if (node === "Body" && isSkin) {
        // Blender batches the neck, face and right arm into one material slot.
        // The lateral separation in the rest pose leaves a clear split at the armpit.
        const p = geometry.getAttribute("position"), indices = geometry.index!;
        const headIndices: number[] = [], armIndices: number[] = [];
        for (let i = 0; i < indices.count; i += 3) {
          const a = indices.getX(i), arm = p.getZ(a) / scale.z > 0.15;
          (arm ? armIndices : headIndices).push(a, indices.getX(i+1), indices.getX(i+2));
        }
        for (const [indices, kind] of [[headIndices, "head"], [armIndices, "arm"]] as const) {
          const g = geometry.clone().setIndex(indices).toNonIndexed();
          add(g, kind, skin, 1, kind === "head");
        }
      } else {
        const section = node.startsWith("Leg") ? "shoe" : node === "ArmL" ? "arm" : materialName === "Helmet" ? "helmet" : "head";
        add(geometry, section, isSkin ? skin : original, node.endsWith("L") ? -1 : 1);
      }
    }
  }
  const mesh = new THREE.SkinnedMesh(mergeGeometries(pieces)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.77 }));
  mesh.name = "Handler";
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  const animations = [rig.clip("Walk"), rig.clip("Idle")];
  rig.pelvis.position.y = 0.905 * scale.y;
  bones.forEach(bone => bone.quaternion.identity());
  root.updateMatrixWorld(true);
  const glb = await new GLTFExporter().parseAsync(root, { binary: true, animations }) as ArrayBuffer;
  writeFileSync(new URL("paddock-handler-" + variant.toLowerCase() + ".glb", models), new Uint8Array(glb));
}

await bake(false);
await bake(true);
window.close();
