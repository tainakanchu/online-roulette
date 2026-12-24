import * as THREE from "three";
import type { CrowdUniforms, LitCrowd } from "./stands";
import { bakeCrowdLight, CROWD_LIGHT_VERTEX } from "./crowdLight";
import type { PaddockViewer } from "./paddockGallery";
import { createSceneryShade } from "./sceneryShade";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { computeVertexNormals } from "./vertexNormals";

type Ring = [x: number, y: number, z: number, width: number, depth: number, shade?: number];
const outfits = ["camera", "parka", "cap", "coat", "paper", "hood"] as const;
type Outfit = (typeof outfits)[number];

// Coordinates in the shared 1024 x 2048 spectator atlas: eye centre, half
// width of the cheeks and the distance from the eyes to the chin, in pixels.
const portraits = [
  [132, 45, 34, 43],
  [391, 46, 30, 41],
  [642, 48, 32, 43],
  [892, 49, 33, 39],
  [138, 554, 29, 41],
  [384, 555, 30, 44],
  [657, 565, 33, 43],
  [904, 561, 29, 40],
] as const;
// Front panels on the same atlas, below any hands, newspapers and cameras.
// x centre, y top, width, height and luminance compensation for each fabric.
export const jacketPanels = [
  [390, 182, 121, 102, 26],
  [643, 222, 127, 84, 14],
  [129, 680, 99, 192, 6.7],
  [895, 715, 119, 160, 4.5],
  [649, 717, 129, 63, 1.65],
] as const;

// Both the high shot from behind and the long lens from the infield see this row.
export function spectatorGeometry(
  style: Outfit | "cheer" | "clap",
  detailed = false,
  setting: "race" | "paddock" = "paddock"
) {
  const atRail = setting === "race" && detailed;
  const photographer = setting === "race" && style === "camera";
  const reader = setting === "race" && style === "paper";
  const filming = setting === "race" && (style === "cap" || style === "coat");
  const shapedCuff = setting === "race";
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const surface: number[] = [],
    lift: number[] = [];
  const tint = new THREE.Color();
  // Per-vertex fabric categories let instances change coats and trousers
  // independently without multiplying the number of draw calls.
  function form(color: string, part: number, sides: number, ...rings: Ring[]) {
    tint.set(color);
    const start = positions.length / 3;
    for (const [x, y, z, width, depth, shade = 1] of rings) {
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides;
        const front = Math.sin(a);
        const nose =
          part === 3 && front > 0.99 ? (detailed ? 0.014 : 0.021) * Math.max(0, 1 - Math.abs(y - 1.563) / 0.049) : 0;
        positions.push(x + Math.cos(a) * width, y, z + front * depth + nose);
        // A wide trouser cuff can cross x = 0. Move every vertex with
        // its own leg, using the ring centre to identify the planted foot.
        const v = part === 2 ? Math.sign(x) : (1.595 - y) / 0.101;
        surface.push(Math.cos(a), v, front, part);
        colors.push(tint.r * shade, tint.g * shade, tint.b * shade);
        lift.push(0, 0, 0);
      }
    }
    for (let ring = 0; ring < rings.length - 1; ring++) {
      for (let i = 0; i < sides; i++) {
        const a = start + ring * sides + i,
          b = start + ring * sides + ((i + 1) % sides);
        indices.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
    // The trouser cuffs meet the shoes and the waist is under the coat.
    if (part === 2 || (detailed && (part === 12 || part === 13 || part === 14))) return;
    const last = start + (rings.length - 1) * sides;
    for (let k = 1; k < sides - 1; k++) {
      if (part !== 7 && (!detailed || (part !== 9 && part !== 5))) indices.push(start, start + k, start + k + 1);
      indices.push(last, last + k + 1, last + k);
    }
  }
  // Sweep the same rings round the bends of a finger or a lapel. Carry
  // the transverse direction along the path so it cannot flip at a joint.
  function sweep(color: string, part: number, sides: number, ...rings: Ring[]) {
    const start = positions.length;
    form(color, part, sides, ...rings);
    const axis = new THREE.Vector3(1, 0, 0),
      binormal = new THREE.Vector3(),
      tangent = new THREE.Vector3();
    rings.forEach(([x, y, z], k) => {
      const prev = rings[Math.max(0, k - 1)],
        next = rings[Math.min(rings.length - 1, k + 1)];
      tangent.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]).normalize();
      if (Math.abs(tangent.dot(axis)) > 0.98) {
        if (Math.abs(tangent.y) < 0.7) axis.set(0, 1, 0);
        else axis.set(1, 0, 0);
      }
      binormal.crossVectors(axis, tangent).normalize();
      axis.crossVectors(tangent, binormal);
      for (let i = 0; i < sides; i++) {
        const j = start + (k * sides + i) * 3;
        const u = positions[j] - x,
          v = positions[j + 2] - z;
        positions[j] = x + u * axis.x + v * binormal.x;
        positions[j + 1] = y + u * axis.y + v * binormal.y;
        positions[j + 2] = z + u * axis.z + v * binormal.z;
      }
    });
  }
  // The telephoto shot sees raised hands several rows back. Keep the same
  // rounded joint and pad profile with fewer rings on the terrace.
  function finger(color: string, sides: number, ...path: Ring[]) {
    if (!shapedCuff) return sweep(color, 9, sides, ...path);
    const start = positions.length;
    const curve = new THREE.CatmullRomCurve3(path.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const thumb = path[0][3] > 0.014;
    const radius = thumb ? 0.0118 : 0.0096;
    const samples = atRail ? [0, 0.24, 0.43, 0.52, 0.68, 0.78, 0.91, 0.967, 1] : [0, 0.29, 0.45, 0.68, 0.89, 1];
    const widths = atRail
      ? [thumb ? 1.57 : 1.2, 1.04, 1.09, 0.96, 0.86, 0.91, 0.81, 0.63, 0.28]
      : [thumb ? 1.57 : 1.2, 1.01, 1.09, 0.86, 0.84, 0.28];
    const lights = atRail ? [0.62, 0.89, 1.04, 0.88, 0.97, 1, 1.04, 0.97, 0.87] : [0.62, 0.92, 1.04, 0.9, 1.04, 0.87];
    const shape = samples.map((u, k): Ring => {
      const point = curve.getPoint(u);
      const r = radius * widths[k];
      return [point.x, point.y, point.z, r, 0.92 * r, lights[k]];
    });
    const n = atRail ? 7 : 5;
    sweep(color, 9, n, ...shape);
    const side = Math.sign(path[0][0]);
    const axis = style === "clap" ? 0 : 2;
    for (let k = 0; k < shape.length; k++) {
      for (let i = 0; i < n; i++) {
        const index = start / 3 + k * n + i;
        const radial = positions[3 * index + axis] - shape[k][axis];
        surface[4 * index + 1] = -1 - samples[k];
        surface[4 * index + 2] = ((axis === 0 ? side : 1) * radial) / shape[k][3];
      }
    }
  }
  const long = style === "coat",
    camera = style === "camera";
  const overcoat = setting === "race" && long;
  const lean = camera ? 0.095 : style === "paper" ? 0.093 : style === "cap" ? 0.068 : 0.025;
  const feet = long ? 0.079 : 0.118;
  for (const side of [-1, 1]) {
    const x = side * feet,
      step = side * (camera ? 0.107 : 0.053);
    if (atRail) {
      // A thin outsole, rounded toe and a sloping instep. The rear of
      // the heel stays in line as the front recedes under the cuff.
      const toe = x + 0.009 * side;
      form(
        "#26232a",
        0,
        10,
        [toe, 0.01, step + 0.049, 0.057, 0.132],
        [toe, 0.031, step + 0.05, 0.061, 0.136],
        [toe, 0.048, step + 0.048, 0.059, 0.132],
        [toe, 0.065, step + 0.037, 0.056, 0.12],
        [x, 0.097, step + 0.009, 0.051, 0.086],
        [x, 0.136, step, 0.049, 0.064]
      );
    } else {
      form(
        "#26232a",
        0,
        6,
        [x, 0.01, step + 0.049, 0.058, 0.132],
        [x, 0.067, step + 0.049, 0.061, 0.138],
        [x, 0.13, step, 0.051, 0.064]
      );
    }
    // Forward knees and a staggered stance should not drag the entire
    // thigh through the coat when the viewer leans over the rail.
    const thigh: Ring[] = long || photographer ? [[side * 0.082, 0.636, 0.008, 0.078, 0.08, 0.81]] : [];
    // The trouser leg breaks on the shoe, tapers at the ankle, then
    // widens behind the shin. Keep the extra folds for the front rows.
    const calf: Ring[] = atRail
      ? [
          [x, 0.127, step + 0.004, 0.074, 0.087],
          [x, 0.155, step, 0.066, 0.076, 0.69],
          [x, 0.191, step + 0.005, 0.071, 0.081],
          [x, 0.334, step * 0.77 + 0.008, 0.076, 0.091],
          [x, 0.421, step * 0.58 + 0.034, 0.071, 0.079, 0.79],
        ]
      : [[x, 0.146, step, 0.081, 0.095]];
    form(
      "#ffffff",
      2,
      atRail ? 10 : 6,
      [x, 0.094, step, 0.069, 0.088, 0.48],
      ...calf,
      [x, 0.48, step * 0.45 + 0.059, 0.077, 0.092],
      ...thigh,
      [side * 0.093, 0.83, 0, 0.1, 0.12, 0.56]
    );
  }

  const waist = long ? 0.61 : style === "parka" ? 0.757 : setting === "race" ? 0.82 : 0.79;
  const fit = long ? 0.18 : style === "hood" ? 0.203 : 0.191;
  // Race viewers vary the drop of the hem by up to 15 cm per person.
  // Start the long coat above the knee and flare it forward for the step.
  const skirt: Ring[] = overcoat
    ? [
        [0, 0.752, 0.021, 0.229, 0.19, 0.52],
        [0, 0.782, 0.018, 0.227, 0.188],
      ]
    : long
      ? [
          [0, waist, 0.015, 0.232, 0.185, 0.52],
          [0, waist + 0.03, 0.015, 0.23, 0.184],
        ]
      : [
          [0, waist, 0, 0.215, 0.145, 0.52],
          [0, waist + 0.03, 0, 0.216, 0.158],
        ];
  // Both rows face the same telephoto lens. Give the terrace jackets
  // the same neckline so that their collars can turn behind the jaw.
  const shapedProfile = detailed || setting === "race";
  const ribs: Ring[] = atRail ? [[0, 1.15, lean * 0.61, fit + 0.005, 0.143]] : [];
  const chest: Ring[] = atRail ? [[0, 1.307, lean * 0.95, 0.213, 0.151]] : [];
  form(
    "#ffffff",
    1,
    detailed ? 14 : shapedProfile ? 10 : 8,
    ...skirt,
    [0, 0.94, lean * 0.14, 0.211, 0.147, 0.95],
    [0, 1.055, lean * 0.35, fit, 0.134, 0.87],
    ...ribs,
    [0, 1.246, lean * 0.79, 0.202, 0.155],
    ...chest,
    [0, 1.364, lean, 0.214, 0.117],
    [0, shapedProfile ? 1.386 : 1.402, lean, 0.159, 0.095],
    [0, shapedProfile ? 1.399 : 1.439, lean, 0.081, 0.087, 0.53]
  );
  // Two poses per articulated sleeve. Each cuff is perpendicular to its
  // forearm, even when the newspaper is held almost horizontally.
  const paper = style === "paper";
  const wristMove = camera
    ? new THREE.Vector3(0, 0.371, 0.035)
    : paper
      ? new THREE.Vector3(0, -0.145, 0.011)
      : new THREE.Vector3(0, 0.271, 0.099);
  const shiftGrip = (start: number, delta = wristMove) => {
    for (let i = start; i < positions.length; i += 3) delta.toArray(lift, i);
  };
  function sleeve(
    side: number,
    elbow: THREE.Vector3,
    wrist: THREE.Vector3,
    elbowMove: THREE.Vector3,
    handMove: THREE.Vector3
  ) {
    // Carry a continuous tube round the elbow so a bent sleeve cannot split
    // open. The local lateral axis stays on the same side in both poses.
    const shoulder = new THREE.Vector3(side * 0.19, 1.336, lean);
    const collar = new THREE.Vector3(side * 0.159, shapedProfile ? 1.372 : 1.392, lean * 0.91);
    const path = (e: THREE.Vector3, w: THREE.Vector3) => {
      const cuff = shapedCuff || detailed ? w.clone().lerp(e, shapedCuff ? 0.043 : 0.018) : w;
      const centres = [
        collar,
        shoulder,
        shoulder.clone().lerp(e, 0.8),
        e,
        e.clone().lerp(w, 0.29),
        e.clone().lerp(w, 0.73),
        e.clone().lerp(w, 0.84),
        e.clone().lerp(w, 0.89),
        cuff,
      ];
      if (shapedCuff) centres.push(w);
      return centres;
    };
    const rest = path(elbow, wrist);
    const active = path(elbow.clone().add(elbowMove), wrist.clone().add(handMove));
    const start = positions.length;
    // Turn the ribbed cuff in to meet the wrist. Closing it with one
    // broad disk averages out the rim normals, especially on a raised arm.
    const hem: Ring[] = shapedCuff
      ? [
          [0, 9, 0, 0.041, 0.043, 0.96],
          [0, 10, 0, 0.031, 0.033, 0.63],
          [0, 11, 0, 0.027, 0.028, 0.19],
        ]
      : [];
    const sides = atRail ? 11 : detailed || photographer || reader || filming ? 9 : 6;
    const bicep: Ring[] = atRail
      ? [
          [0, 1.38, 0, 0.084, 0.091],
          [0, 1.78, 0, 0.073, 0.078, 0.94],
        ]
      : [];
    const elbowFold: Ring[] = atRail ? [[0, 4.34, 0, 0.063, 0.068, 0.9]] : [];
    form(
      "#ffffff",
      7,
      sides,
      [0, 0, 0, 0.047, 0.057],
      [0, 1, 0, 0.078, 0.088],
      ...bicep,
      [0, 2, 0, 0.072, 0.084],
      [0, 3, 0, 0.072, 0.076, 0.76],
      [0, 4, 0, 0.067, 0.075],
      ...elbowFold,
      [0, 5, 0, 0.054, 0.062],
      [0, 6, 0, 0.059, 0.064, 0.89],
      [0, 7, 0, 0.045, 0.051, 0.51],
      [0, 8, 0, 0.043, 0.046, 0.83],
      ...hem
    );
    const tangent = new THREE.Vector3(),
      depth = new THREE.Vector3(),
      width = new THREE.Vector3();
    function sample(path: THREE.Vector3[], i: number, out: THREE.Vector3) {
      const k = positions[i + 1],
        ring = Math.min(Math.floor(k), path.length - 1);
      const next = path[Math.min(ring + 1, path.length - 1)];
      const split = k % 1;
      tangent.subVectors(next, split ? path[ring] : path[Math.max(ring - 1, 0)]).normalize();
      depth.set(0, -tangent.z, tangent.y).normalize();
      width.crossVectors(tangent, depth);
      out
        .copy(path[ring])
        .lerp(next, split)
        .addScaledVector(width, positions[i])
        .addScaledVector(depth, positions[i + 2]);
      if (k === 11) out.addScaledVector(tangent, -0.008);
    }
    const original = new THREE.Vector3(),
      moved = new THREE.Vector3();
    const bend = [0, 0, 0.04, 0.21, 0.63, 0.96];
    for (let i = start; i < positions.length; i += 3) {
      // Race sleeves use a single grey value multiplied by the instance
      // colour. Store elbow and shoulder weights in the two spare channels.
      // Every point on the cuff must rotate as rigidly as the palm.
      if (setting === "race") {
        const station = positions[i + 1];
        const ring = Math.floor(station);
        colors[i + 1] = THREE.MathUtils.lerp(bend[ring] ?? 1, bend[ring + 1] ?? 1, station - ring);
        colors[i + 2] = station <= 2 ? Math.max(0, station - 1) * 0.85 : 1;
      }
      sample(rest, i, original);
      sample(active, i, moved);
      moved.sub(original).toArray(lift, i);
      original.toArray(positions, i);
    }
  }
  for (const side of [-1, 1]) {
    // At the track either arm can pump independently as a runner passes.
    // Give both fists the same articulated cuff and curled fingers.
    if (style === "clap" || (style === "cheer" && (side > 0 || setting === "race"))) {
      const clap = style === "clap";
      const wrist = new THREE.Vector3(side * (clap ? 0.152 : 0.225), clap ? 1.228 : 1.347, clap ? 0.365 : 0.327);
      // Let one palm strike slightly higher so the thumbs pass one another.
      if (clap && atRail) wrist.add(new THREE.Vector3(0, side * 0.011, -side * 0.014));
      const elbow = new THREE.Vector3(side * 0.236, 1.082, 0.156);
      const elbowMove = clap
        ? new THREE.Vector3(-side * 0.038, 0.063, 0.019)
        : new THREE.Vector3(side * 0.074, 0.49, 0.045);
      const handMove = clap
        ? new THREE.Vector3(-side * 0.132, 0.067, 0.018)
        : new THREE.Vector3(side * 0.133, 0.529, -0.142);
      sleeve(side, elbow, wrist, elbowMove, handMove);
      const start = positions.length,
        { x, y, z } = wrist;
      // Flatten the palm across the clap. For a cheer, the four fingers
      // curl over the knuckles with the thumb crossing their tips.
      const span = clap ? 0.019 : 0.039;
      const knuckles: Ring =
        clap && atRail
          ? [x, y + 0.074, z + 0.018, 0.01, 0.033, 0.87]
          : [x, y + 0.073, z + 0.014, span * 0.84, clap ? 0.036 : 0.023, 0.77];
      form(
        "#ca9476",
        9,
        10,
        [x, y - 0.023, z - 0.023, 0.024, 0.025, 0.55],
        [x, y - 0.009, z, clap ? 0.02 : 0.028, 0.03, 0.64],
        [x, y + 0.011, z + 0.004, span * 0.86, 0.032, 0.76],
        [x, y + 0.033, z + 0.009, span * 1.05, clap ? 0.039 : 0.029, 0.94],
        [x, y + 0.055, z + 0.013, span, clap ? 0.041 : 0.027, 0.91],
        knuckles
      );
      for (let i = 0; i < 4; i++) {
        const offset = 0.019 * (i - 1.5);
        if (clap) {
          const d = z + offset + 0.014;
          const tip = y + [0.148, 0.159, 0.149, 0.128][i];
          const bend = side * (atRail ? 0.008 + 0.0012 * i : 0.009 + 0.0017 * i);
          // Embed the base of each knuckle in the palm before the
          // fingers fan apart. Avoid exposing the open start of a tube.
          const root = atRail ? d - 0.44 * offset : d;
          finger(
            "#d8a382",
            6,
            [x, y + 0.048, root, 0.012, 0.011, 0.72],
            [x + 0.001 * side, y + 0.078, d + 0.006 - (atRail ? 0.13 * offset : 0), 0.01, 0.009, 0.92],
            [x - bend * 0.26, y + 0.102, d + 0.011, 0.0095, 0.009, 1.06],
            [x - bend * 0.35, y + 0.107, d + 0.012, 0.0084, 0.0083, 0.83],
            [x - bend, tip - 0.007, d + 0.018 + offset * 0.2, 0.008, 0.008],
            [x - bend - 0.003 * side, tip, d + 0.019 + offset * 0.2, 0.004, 0.004]
          );
        } else {
          const u = x + side * offset,
            h = y + 0.091 - 0.002 * i * i;
          finger(
            "#d8a181",
            5,
            [u, y + 0.047, z + 0.008, 0.011, 0.012, 0.74],
            [u, h - 0.006, z + 0.018, 0.011, 0.012],
            [u, h, z + 0.033, 0.011, 0.012, 1.07],
            [u, h - 0.007, z + 0.048, 0.01, 0.01, 1.06],
            [u, h - 0.022, z + 0.053, 0.009, 0.009],
            [u, h - 0.041, z + 0.044, 0.007, 0.007, 0.58]
          );
        }
      }
      if (clap)
        finger(
          "#cf9879",
          6,
          [x, y + 0.021, z, 0.017, 0.014],
          [x - side * 0.006, y + 0.044, z - 0.023, 0.014, 0.015],
          [x - side * 0.011, y + 0.06, z - 0.035, 0.011, 0.011],
          [x - side * 0.021, y + 0.076, z - 0.043, 0.009, 0.01],
          [x - side * 0.024, y + 0.084, z - 0.045, 0.005, 0.005]
        );
      else
        finger(
          "#dca388",
          6,
          [x - side * 0.017, y + 0.014, z + 0.023, 0.018, 0.018],
          [x - side * 0.033, y + 0.035, z + 0.049, 0.014, 0.014],
          [x - side * 0.019, y + 0.05, z + 0.063, 0.013, 0.012],
          [x + side * 0.007, y + 0.056, z + 0.062, 0.008, 0.009]
        );
      shiftGrip(start, handMove);
      continue;
    }
    const phone = style === "cap" || (long && side === 1);
    const relaxed = (style === "parka" || style === "cheer" || overcoat) && side === -1;
    const wrist = new THREE.Vector3(
      side * (camera || (phone && long) ? 0.091 : phone ? 0.055 : paper ? 0.188 : relaxed ? 0.255 : 0.161),
      camera ? 1.189 : phone ? 1.204 : paper ? 1.238 : relaxed ? 0.815 : 0.932,
      camera ? 0.304 : phone ? 0.278 : paper ? 0.344 : relaxed ? 0.054 : 0.137
    );
    // The right index finger rests on the shutter. The other hand
    // cradles the zoom ring from below, well ahead of the grip.
    const supporting = photographer && side > 0;
    if (supporting) wrist.set(0.039, 1.107, 0.375);
    else if (photographer) wrist.set(-0.086, 1.139, 0.271);
    else if (reader) wrist.set(side * 0.196, 1.217, 0.323);
    else if (overcoat && relaxed) wrist.set(-0.174, 0.903, 0.237);
    if (filming && style === "cap") wrist.y += side * 0.014;
    const elbow = new THREE.Vector3(side * 0.222, paper ? 1.139 : 1.088, camera || phone ? 0.107 : 0.066);
    const elbowMove = camera
      ? new THREE.Vector3(0.019 * side, 0.202, 0.167)
      : paper
        ? new THREE.Vector3(0, -0.066, 0.012)
        : new THREE.Vector3(0.02 * side, 0.115, 0.106);
    if (supporting) {
      // Keep the elbow under the barrel instead of splaying the
      // supporting forearm out to the side as the camera rises.
      elbow.set(0.164, 1.033, 0.13);
      elbowMove.set(-0.073, 0.185, 0.103);
    }
    const fixed = new THREE.Vector3();
    const lifting = camera || paper || phone;
    sleeve(side, elbow, wrist, lifting ? elbowMove : fixed, lifting ? wristMove : fixed);
    if (lifting || relaxed) {
      const start = positions.length;
      const { x, y, z } = wrist,
        base = relaxed ? y - 0.119 : y - 0.031;
      if (reader) {
        // Grip each outer edge from behind. Account for the tilt and
        // curl of the paper so all four pads rest on the printed side.
        form(
          "#c99273",
          9,
          atRail ? 10 : 8,
          [x, y - 0.018, z - 0.013, 0.026, 0.025, 0.45],
          [x, y, z, 0.026, 0.024, 0.79],
          [side * 0.204, y + 0.024, z + 0.013, 0.022, 0.027],
          [side * 0.207, y + 0.049, z + 0.023, 0.02, 0.026, 0.91],
          [side * 0.207, y + 0.064, z + 0.027, 0.015, 0.019, 0.71]
        );
        for (let j = 0; j < 4; j++) {
          const tip = [0.165, 0.149, 0.142, 0.151][j];
          const h = y + 0.011 + j * 0.018 + 0.004 * side;
          const depth = 0.357 + (h - 1.239) * 0.35;
          const spread = (j - 1.5) * 0.004;
          finger(
            "#d29a77",
            5,
            [side * 0.204, h - 0.003, depth - 0.021, 0.012, 0.011, 0.59],
            [side * 0.214, h + 0.003, depth + 0.002, 0.011, 0.011],
            [side * 0.206, h + 0.005, depth + 0.014, 0.01, 0.009],
            [side * 0.188, h + 0.005 + spread * 0.4, depth + 0.016, 0.009, 0.009],
            [side * (tip + 0.008), h + 0.003 + spread, depth + 0.016 + spread * 0.42, 0.008, 0.008],
            [side * tip, h + spread, depth + 0.011 + spread * 0.42, 0.005, 0.004]
          );
        }
        finger(
          "#cd9673",
          5,
          [x, y + 0.011, z, 0.019, 0.015],
          [side * 0.171, y + 0.03, 0.343, 0.014, 0.013],
          [side * 0.155, y + 0.052, 0.358, 0.011, 0.011],
          [side * 0.143, y + 0.067, 0.375, 0.006, 0.006]
        );
      } else if (!detailed && !photographer && !filming) {
        form(
          "#bf8865",
          0,
          5,
          [x, base, z, 0.027, 0.037],
          [x, base + 0.056, z + 0.015, 0.039, 0.045],
          [x, base + 0.099, z + 0.019, 0.024, 0.032]
        );
      } else if (supporting) {
        sweep(
          "#c89277",
          9,
          9,
          [x + 0.004, y - 0.018, z - 0.012, 0.026, 0.027, 0.48],
          [x, y, z, 0.026, 0.03, 0.63],
          [x - 0.007, y + 0.009, z + 0.012, 0.026, 0.034],
          [0.009, 1.12, 0.396, 0.021, 0.041],
          [-0.012, 1.123, 0.399, 0.016, 0.039, 0.91],
          [-0.026, 1.13, 0.399, 0.012, 0.033, 0.79]
        );
        for (let j = 0; j < 4; j++) {
          const d = 0.373 + 0.018 * j;
          const reach = [0.005, 0.012, 0.007, 0.002][j];
          finger(
            "#da9c79",
            5,
            [-0.011, 1.122, 0.4 + (d - 0.4) * 0.63, 0.012, 0.011, 0.69],
            [-0.035, 1.133, d, 0.011, 0.01],
            [-0.049, 1.156, d, 0.01, 0.009],
            [-0.051, 1.171 + reach, d + 0.002 * (j - 1), 0.009, 0.009],
            [-0.044, 1.179 + reach, d + 0.005 * (j - 1), 0.006, 0.006, 0.76]
          );
        }
        finger(
          "#dfaa89",
          5,
          [x, y + 0.007, z, 0.017, 0.017],
          [0.05, 1.141, 0.38, 0.014, 0.015],
          [0.054, 1.16, 0.387, 0.011, 0.012],
          [0.047, 1.179, 0.392, 0.008, 0.01]
        );
      } else {
        const v = relaxed ? -1 : 1;
        const palm: Ring[] = [
          [x, y - 0.021 * v, z, 0.028, 0.026, 0.46],
          [x + side * 0.006, y + 0.014 * v, z + 0.013, 0.029, 0.034, 0.82],
          [x + side * 0.01, y + 0.05 * v, z + 0.018, 0.026, 0.038],
          [x + side * 0.008, y + 0.066 * v, z + 0.02, 0.017, 0.027, 0.77],
        ];
        if (photographer) {
          palm[1] = [x - 0.004, y + 0.012, z + 0.018, 0.03, 0.041, 0.81];
          palm[2] = [x - 0.008, y + 0.037, z + 0.023, 0.031, 0.043, 0.94];
          palm[3] = [x - 0.009, y + 0.059, z + 0.021, 0.024, 0.033];
          palm.push([x - 0.006, y + 0.074, z + 0.019, 0.017, 0.018, 0.94]);
        }
        form("#c99273", 9, atRail ? 10 : 8, ...(relaxed ? palm.reverse() : palm));
        for (let j = 0; j < 4; j++) {
          const h =
            y + 0.002 + j * 0.018 + (photographer ? [0.005, 0.004, 0.004, 0.012][j] : camera && j === 3 ? 0.012 : 0);
          const d = z + (paper ? 0.046 + j * 0.009 : camera ? 0.055 : 0.075);
          const u = x - side * [0.028, 0.041, 0.045, 0.039][j];
          if (relaxed) {
            const f = z - 0.018 + 0.019 * j;
            finger(
              "#cf9474",
              5,
              [x + side * 0.009, y - 0.039, f, 0.012, 0.01],
              [x, y - 0.096, f, 0.01, 0.009],
              [x - side * 0.017, y - 0.129 + 0.006 * j, f, 0.007, 0.007]
            );
          } else if (photographer || (filming && phone)) {
            // Curl around the case, following its face with the finger pads.
            // Leave the opposite index higher and free of the camera lens.
            const shutter = camera && j === 3;
            const end = u + side * (long ? -0.006 : shutter ? 0.014 : camera ? 0.004 : 0.006 + side * 0.002);
            const spread = phone ? (j - 1.5) * (0.003 - side * 0.001) : -0.002;
            const depth = shutter ? z + 0.041 : phone ? 0.354 + 0.04 * (h - 1.255) : d + 0.011;
            finger(
              "#d8a081",
              5,
              [x + side * 0.011, h - (shutter ? 0.011 : 0), z + 0.017, 0.012, 0.011],
              [x + side * 0.014, h + (shutter ? 0.001 : 0.006), depth - 0.017, 0.011, 0.01],
              [x - side * 0.003, h + 0.011, depth, 0.01, 0.009],
              [(x + end) * 0.5, h + 0.01 + 0.41 * spread, depth + 0.001, 0.009, 0.008],
              [end, h + 0.009 + spread, depth - 0.004, 0.007, 0.007],
              [end - side * 0.006, h + 0.006 + spread, depth - 0.007, 0.004, 0.005]
            );
          } else {
            finger(
              "#d8a081",
              5,
              [x + side * 0.018, h, z + 0.024, 0.012, 0.011, 0.72],
              [x + side * 0.015, h + 0.006, d - 0.014, 0.011, 0.01],
              [x - side * 0.003, h + 0.012, d, 0.01, 0.009, 1.06],
              [u, h + 0.011, d - 0.008, 0.007, 0.008],
              [u - side * 0.004, h + 0.007, d - 0.012, 0.004, 0.005, 0.69]
            );
          }
        }
        if (photographer) {
          // The thumb opposes the curled fingers on the back of the grip.
          finger(
            "#d8a282",
            6,
            [x, y + 0.013, z, 0.019, 0.018],
            [-0.084, 1.169, 0.247, 0.014, 0.014],
            [-0.071, 1.191, 0.234, 0.012, 0.012],
            [-0.053, 1.2, 0.237, 0.007, 0.008]
          );
        } else if (filming && phone) {
          // The pollex rests against the glass opposite the four pads.
          const inner = long ? 0.064 : side * 0.014;
          finger(
            "#d8a282",
            6,
            [x, y + 0.013, z + 0.004, 0.019, 0.018],
            [x - side * 0.013, y + 0.036, z + 0.016, 0.014, 0.013],
            [inner + side * 0.007, y + 0.061, 0.324, 0.011, 0.012],
            [inner, y + 0.069, 0.332, 0.006, 0.006]
          );
        } else
          finger(
            "#d8a282",
            6,
            [x, y + 0.021 * v, z, 0.019, 0.018],
            [x - side * 0.014, y + 0.062 * v, z - 0.001, 0.014, 0.012],
            [x - side * 0.03, y + 0.089 * v, z + 0.009, 0.009, 0.009]
          );
      }
      if (lifting) shiftGrip(start);
    }
  }
  const scarf = style === "paper" || long;
  if (shapedProfile) {
    // The neck emerges from the open V of the jacket. Its base stays
    // with the shoulders as the top rotates with the head.
    form(
      "#bf8d71",
      12,
      detailed ? 10 : 8,
      [0, 1.364, lean - 0.008, 0.077, 0.065, 0.32],
      [0, 1.407, lean + 0.009, 0.054, 0.047, 0.52],
      [0, 1.445, lean + 0.022, 0.041, 0.052, 0.84],
      [0, 1.493, lean + 0.031, 0.045, 0.049, 0.42],
      [0, 1.516, lean + 0.036, 0.053, 0.051, 0.35]
    );
    // A shallow rolled edge crosses the shirt opening, with the front
    // fold sitting below the chin and both ends tucked into the lapels.
    const edge = scarf ? 1.422 : 1.413;
    const folds = detailed ? 6 : 4;
    sweep(
      scarf ? "#eadac5" : "#64626a",
      5,
      folds,
      [-0.075, 1.404, lean + 0.016, 0.019, 0.012, 0.47],
      [-0.057, 1.425, lean + 0.067, 0.024, 0.018, 0.87],
      [-0.027, edge + 0.002, lean + 0.089, 0.023, 0.017],
      [0.023, edge - 0.011, lean + 0.097, 0.024, 0.019],
      [0.069, 1.417, lean + 0.067, 0.026, 0.016, 0.84],
      [0.084, 1.418, lean + 0.012, 0.019, 0.018, 0.47]
    );
    for (const side of [-1, 1]) {
      const wool = scarf ? "#e6d5bf" : "#c4c2bd";
      // Independent lapels run behind the ears and fold down at the
      // clavicle. Offset the scarf ends where one crosses the other.
      const fall = scarf ? (side < 0 ? 1.277 : 1.325) : 1.331;
      sweep(
        wool,
        scarf ? 5 : 14,
        folds,
        [side * 0.004, 1.428, lean - 0.063, 0.037, 0.021, 0.46],
        [side * 0.064, 1.426, lean - 0.043, 0.035, 0.023, 0.74],
        [side * 0.084, 1.411, lean + 0.016, 0.029, 0.031],
        [side * 0.076, 1.388, lean + 0.081, 0.032, 0.028, 0.85],
        [side * 0.043, 1.357, lean + 0.126, 0.031, 0.02],
        [scarf ? -side * 0.025 : side * 0.016, fall, lean + 0.138 - 0.014 * side, 0.021, 0.012, 0.57]
      );
      if (!scarf && detailed) {
        sweep(
          "#ffffff",
          1,
          5,
          [side * 0.062, 1.417, lean - 0.053, 0.029, 0.027],
          [side * 0.098, 1.394, lean + 0.02, 0.032, 0.034],
          [side * 0.095, 1.368, lean + 0.087, 0.035, 0.021],
          [side * 0.04, 1.288, lean + 0.137, 0.019, 0.013, 0.73]
        );
      }
    }
    if (scarf) {
      sweep(
        "#c6ae92",
        5,
        folds,
        [0.061, 1.018, lean + 0.061, 0.039, 0.011, 0.63],
        [0.049, 1.137, lean + 0.107, 0.048, 0.016],
        [0.038, 1.238, lean + 0.136, 0.044, 0.017, 0.84],
        [0.009, 1.324, lean + 0.16, 0.035, 0.016]
      );
    }
  } else {
    // Keep the base inside the collar while the jaw turns towards the field.
    form("#b28265", 0, 6, [0, 1.403, lean, 0.071, 0.076, 0.45], [0, 1.55, lean + 0.037, 0.06, 0.063, 0.73]);
    const collar = scarf ? 0.114 : 0.091;
    form(
      scarf ? "#b79577" : "#353944",
      5,
      8,
      [0, 1.374, lean, collar, 0.106, 0.47],
      [-0.011, 1.416, lean, collar + 0.012, 0.119],
      [0, scarf ? 1.462 : 1.447, lean, 0.085, 0.087]
    );
  }
  const head = lean + 0.046;
  // A projecting chin and nose sit in front of the cheek plane. The UVs stop
  // at the temples so the portrait never appears on the back of the head.
  const chin: Ring[] = shapedProfile
    ? [
        [0, 1.488, head + 0.048, 0.028, 0.03],
        [0, 1.499, head + 0.032, 0.053, 0.064],
        [0, 1.516, head + 0.019, 0.068, 0.082],
      ]
    : [[0, 1.491, head + 0.034, 0.043, 0.052]];
  // Only the rail close-up resolves the philtrum, cheekbone and brow
  // between the landmarks of the portrait.
  const upperLip: Ring[] = atRail ? [[0, 1.543, head + 0.01, 0.079, 0.092]] : [];
  const cheek: Ring[] = atRail ? [[0, 1.579, head + 0.004, 0.09, 0.099]] : [];
  const brow: Ring[] = atRail ? [[0, 1.613, head, 0.091, 0.104]] : [];
  form(
    "#bd8a6a",
    3,
    atRail ? 28 : detailed ? 20 : 12,
    ...chin,
    [0, 1.524, head + 0.012, 0.071, 0.087],
    ...upperLip,
    [0, 1.563, head + 0.006, 0.087, 0.098],
    ...cheek,
    [0, 1.596, head, 0.091, 0.101],
    ...brow,
    [0, 1.638, head - 0.004, 0.088, 0.101],
    [0, 1.664, head - 0.019, 0.063, 0.07]
  );
  for (const side of [-1, 1]) {
    form(
      "#c18970",
      0,
      detailed ? 8 : 5,
      [0.088 * side, 1.544, head - 0.004, 0.006, 0.008, 0.76],
      [0.091 * side, 1.557, head - 0.002, 0.011, 0.014, 0.89],
      [0.093 * side, 1.578, head - 0.004, 0.012, 0.017, 0.69],
      [0.092 * side, 1.596, head - 0.009, 0.009, 0.015],
      [0.089 * side, 1.601, head - 0.011, 0.006, 0.007]
    );
    if (detailed)
      sweep(
        "#d69d7c",
        0,
        5,
        [0.101 * side, 1.563, head - 0.013, 0.003, 0.003, 0.68],
        [0.104 * side, 1.584, head - 0.017, 0.003, 0.004],
        [0.101 * side, 1.596, head - 0.006, 0.003, 0.004],
        [0.099 * side, 1.589, head + 0.006, 0.003, 0.003]
      );
  }
  if (shapedProfile) {
    // The crown narrows into the nape. Separate tapered locks break up
    // the silhouette over the temples and rest against the shoulders.
    form(
      "#ffffff",
      4,
      atRail ? 26 : detailed ? 18 : 14,
      [0, 1.484, head - 0.108, 0.044, 0.019, 0.34],
      [0, 1.517, head - 0.082, 0.083, 0.057, 0.55],
      [0, 1.551, head - 0.054, 0.096, 0.073, 0.84],
      [0, 1.605, head - 0.025, 0.097, 0.087],
      [0, 1.631, head - 0.01, 0.099, 0.116],
      [0, 1.652, head - 0.006, 0.098, 0.117],
      [0, 1.683, head - 0.007, 0.086, 0.099],
      [0, 1.706, head - 0.011, 0.059, 0.067],
      [0, 1.718, head - 0.018, 0.017, 0.034]
    );
  } else
    form(
      "#ffffff",
      4,
      10,
      [0, long ? 1.341 : 1.511, head - 0.061, long ? 0.113 : 0.083, 0.063, 0.62],
      [0, 1.581, head - 0.046, 0.099, 0.073],
      [0, 1.629, head - 0.013, 0.102, 0.116],
      [0, 1.677, head - 0.006, 0.094, 0.106],
      [0, 1.708, head - 0.016, 0.052, 0.064, 1.46]
    );
  if (detailed) {
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const z = head + 0.025 - k * 0.046;
        const w = side * (0.092 + 0.008 * Math.sin(k * 2.18));
        sweep(
          "#ffffff",
          13,
          atRail ? 6 : 4,
          [w * 0.77, 1.492 + 0.023 * Math.cos(k * 1.8 + side), z - 0.048, 0.003, 0.005, 0.46],
          [w * 0.99, 1.531, z - 0.017, 0.013, 0.017, 0.63],
          [w * 1.02, 1.573, z + 0.004, 0.017, 0.021, 0.81],
          [w * 0.92, 1.631, z + 0.018, 0.018, 0.023],
          [w * 0.62, 1.676, z + 0.029, 0.019, 0.022],
          [w * 0.18, 1.704, z + 0.043, 0.011, 0.018, 0.92]
        );
      }
      // A few shorter locks cross the forehead with the parting.
      sweep(
        "#ffffff",
        13,
        atRail ? 6 : 4,
        [side * 0.093, 1.606, head + 0.059, 0.001, 0.002, 0.5],
        [side * 0.082, 1.626, head + 0.078, 0.007, 0.008, 0.66],
        [side * 0.044, 1.657, head + 0.105, 0.009, 0.009],
        [side * 0.012, 1.687, head + 0.074, 0.012, 0.014]
      );
    }
  }
  if (style === "cap" && setting === "race") {
    // Six fabric panels rise from the sweatband towards the button.
    form(
      "#ffffff",
      6,
      atRail ? 30 : 18,
      [0, 1.627, head, 0.103, 0.119, 0.54],
      [0, 1.632, head, 0.108, 0.123, 0.89],
      [0, 1.638, head, 0.107, 0.124],
      [0, 1.671, head, 0.104, 0.12],
      [0, 1.696, head - 0.004, 0.09, 0.098],
      [0, 1.714, head - 0.008, 0.064, 0.073],
      [0, 1.724, head - 0.01, 0.032, 0.04],
      [0, 1.727, head - 0.011, 0.007, 0.007],
      [0, 1.731, head - 0.011, 0.005, 0.005]
    );
    // The bill curves down at the temples and projects from the band.
    // Sweep across its width to keep the underside and lip concentric.
    const bill = positions.length;
    const steps = atRail ? 16 : 10;
    const sections = Array.from({ length: steps + 1 }, (_, i): Ring => {
      const t = (2 * i) / steps - 1;
      return [0, 0.093 * t, head + 0.144 - 0.037 * t * t, 0.0038, 0.054 - 0.029 * t ** 6];
    });
    form("#ffffff", 6, 8, ...sections);
    for (let i = bill; i < positions.length; i += 3) {
      const x = positions[i + 1],
        reach = positions[i + 2] - head;
      positions[i + 1] = 1.637 - 0.019 * (x / 0.093) ** 2 - 0.14 * (reach - 0.106) - positions[i];
      positions[i] = x;
      surface[(i / 3) * 4 + 1] = -3;
    }
  } else if (style === "cap" || style === "hood") {
    form(
      "#ffffff",
      6,
      detailed ? 18 : 10,
      [0, 1.63, head, 0.108, 0.125, 0.6],
      [0, 1.643, head, 0.114, 0.129],
      [0, 1.691, head, 0.106, 0.114],
      [0, 1.732, head, 0.049, 0.064]
    );
    if (style === "cap")
      form("#ffffff", 6, 6, [0, 1.621, head + 0.13, 0.102, 0.057], [0, 1.635, head + 0.13, 0.102, 0.057]);
  }
  if (style === "camera" || style === "hood") {
    form(
      "#292e34",
      0,
      8,
      [0, 0.889, -0.158, 0.143, 0.065, 0.5],
      [0, 0.937, -0.187, 0.161, 0.101],
      [0, 1.217, -0.157, 0.142, 0.11],
      [0, 1.3, -0.127, 0.102, 0.084]
    );
    form("#51555b", 0, 6, [0, 0.956, -0.254, 0.126, 0.054], [0, 1.097, -0.248, 0.115, 0.058]);
  } else if (scarf) {
    form("#4a3328", 0, 5, [-0.191, 0.782, -0.089, 0.088, 0.118], [-0.208, 0.988, -0.092, 0.079, 0.1]);
    form(
      "#4a3328",
      0,
      5,
      [-0.233, 0.941, -0.096, 0.029, 0.029],
      [-0.089, 1.137, -0.152, 0.029, 0.025],
      [0.134, 1.39, -0.061, 0.024, 0.023]
    );
  }
  const prop = positions.length;
  if (photographer) {
    // Rounded rectangular chassis, viewfinder and a deeper right-hand
    // grip. Both banks are visible through the gaps between neighbours.
    const body = detailed ? 20 : 12;
    form(
      "#343842",
      15,
      body,
      [-0.005, 1.131, 0.274, 0.069, 0.031, 0.42],
      [-0.005, 1.139, 0.274, 0.08, 0.037],
      [-0.005, 1.204, 0.274, 0.08, 0.037],
      [-0.005, 1.214, 0.274, 0.072, 0.034, 1.36]
    );
    const round = (t: number) => Math.sign(t) * Math.pow(Math.abs(t), 0.4);
    for (let i = prop; i < positions.length; i += 3) {
      const j = i / 3;
      positions[i] = -0.005 + (positions[i] + 0.005) * (1.5 - 0.5 * Math.abs(surface[4 * j]));
      positions[i + 2] = 0.274 + round(surface[4 * j + 2]) * (positions[i + 1] < 1.139 ? 0.031 : 0.037);
    }
    form(
      "#232730",
      15,
      10,
      [0, 1.208, 0.267, 0.04, 0.046],
      [0, 1.228, 0.262, 0.024, 0.034],
      [0, 1.232, 0.262, 0.021, 0.03, 1.32]
    );
    form(
      "#262930",
      15,
      10,
      [-0.063, 1.132, 0.294, 0.019, 0.028, 0.42],
      [-0.063, 1.145, 0.295, 0.026, 0.036],
      [-0.063, 1.198, 0.295, 0.025, 0.035],
      [-0.063, 1.214, 0.294, 0.021, 0.029]
    );
    form("#858485", 15, 10, [-0.062, 1.212, 0.307, 0.011, 0.011], [-0.062, 1.218, 0.307, 0.009, 0.009]);
    form("#484952", 15, 10, [0.044, 1.211, 0.27, 0.017, 0.017], [0.044, 1.221, 0.27, 0.017, 0.017]);
    // A recessed optical element sits behind the flared hood. The front
    // disk is a separate surface so the glass never covers the rim.
    const lens = positions.length;
    const segments = detailed ? 32 : 20;
    form(
      "#44474c",
      11,
      segments,
      [0, 0.296, 0, 0.035, 0.035],
      [0, 0.326, 0, 0.038, 0.038],
      [0, 0.336, 0, 0.045, 0.045],
      [0, 0.35, 0, 0.045, 0.045],
      [0, 0.353, 0, 0.046, 0.046],
      [0, 0.42, 0, 0.046, 0.046],
      [0, 0.424, 0, 0.043, 0.043],
      [0, 0.451, 0, 0.046, 0.046],
      [0, 0.479, 0, 0.052, 0.052],
      [0, 0.49, 0, 0.057, 0.057],
      [0, 0.547, 0, 0.059, 0.059],
      [0, 0.55, 0, 0.058, 0.058],
      [0, 0.55, 0, 0.054, 0.054],
      [0, 0.524, 0, 0.049, 0.049, 0.32]
    );
    form("#0e1d27", 16, segments, [0, 0.525, 0, 0.046, 0.046], [0, 0.527, 0, 0.046, 0.046]);
    for (let i = lens; i < positions.length; i += 3) {
      const z = positions[i + 1];
      positions[i + 1] = 1.177 - positions[i + 2];
      positions[i + 2] = z;
    }
  } else if (camera) {
    form("#212630", 0, 6, [0, 1.145, 0.312, 0.114, 0.073], [0, 1.244, 0.312, 0.114, 0.073]);
    // Turn the lens barrel along the line of sight.
    const lens = positions.length;
    form("#30353c", 0, 8, [0, 0.342, 0, 0.054, 0.054], [0, 0.451, 0, 0.058, 0.058], [0, 0.459, 0, 0.045, 0.045, 0.34]);
    for (let i = lens; i < positions.length; i += 3) {
      const y = positions[i + 1];
      positions[i + 1] = 1.203 - positions[i + 2];
      positions[i + 2] = y;
    }
  } else if (style === "cap" || long) {
    const x = long ? 0.063 : 0;
    if (filming) {
      // Extrude a rounded rectangle along the screen normal, with a
      // narrow bevel. Keep both faces parallel to the fingertips.
      const samples = atRail ? 5 : 3;
      const sides = samples * 4;
      form(
        "#434954",
        10,
        sides,
        [0, 0.334, 0, 0.007, 0.007, 0.58],
        [0, 0.336, 0, 0.01, 0.01],
        [0, 0.344, 0, 0.01, 0.01, 1.35],
        [0, 0.346, 0, 0.008, 0.008]
      );
      for (let i = prop; i < positions.length; i += 3) {
        const vertex = ((i - prop) / 3) % sides;
        const arc = Math.floor(vertex / samples);
        const angle = ((arc + (vertex % samples) / (samples - 1)) * Math.PI) / 2;
        const radius = Math.hypot(positions[i], positions[i + 2]);
        const dy = (arc < 2 ? -0.066 : 0.066) - radius * Math.sin(angle);
        positions[i] = x + (arc === 0 || arc === 3 ? 0.031 : -0.031) + radius * Math.cos(angle);
        positions[i + 2] = positions[i + 1] + 0.04 * dy;
        positions[i + 1] = 1.255 + dy;
      }
    } else if (detailed) {
      form("#434954", 10, 8, [x, 1.181, 0.333, 0.043, 0.012], [x, 1.329, 0.339, 0.043, 0.012]);
    } else form("#384048", 0, 6, [x, 1.181, 0.333, 0.052, 0.021], [x, 1.329, 0.339, 0.052, 0.021]);
  } else if (paper) {
    // Fold round the spine and let the upper corners curl towards the reader.
    const first = positions.length;
    form(
      "#e2dfd2",
      8,
      12,
      [0, 1.157, 0.315, 0.192, 0.002],
      [0, 1.239, 0.357, 0.194, 0.002],
      [0, 1.332, 0.404, 0.196, 0.002]
    );
    for (let j = first; j < positions.length; j += 3) {
      const edge = Math.abs(positions[j]) / 0.196;
      positions[j + 2] += (1 - edge) * 0.026 - (positions[j + 1] - 1.239) * edge * edge * 0.16;
      positions[j + 1] -= (1 - edge) * 0.008;
    }
  }
  shiftGrip(prop);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("surface", new THREE.Float32BufferAttribute(surface, 4));
  geometry.setAttribute("lift", new THREE.Float32BufferAttribute(lift, 3));
  geometry.setIndex(indices);
  computeVertexNormals(geometry);
  return geometry;
}

export const coats = [
  "#41536d",
  "#766c60",
  "#2e3440",
  "#769ebd",
  "#e1d4bf",
  "#b6a094",
  "#b8b8b8",
  "#6c7866",
  "#36373e",
  "#9f4b56",
  "#c28556",
  "#ecebe4",
  "#3a485a",
  "#535152",
  "#282e38",
  "#d9cab3",
  "#e1d8d0",
];
const pants = ["#202732", "#484349", "#988472", "#282526", "#2a4053"];

type PassingHorse = { horse: { root: { position: THREE.Vector3 } } };

// x = head turn, y = gaze inclination, z = arm pose, w = shoulder turn.
// Update the one small per-instance buffer, never the vertex data. Staggered
// sampling keeps the horse search off the per-frame path for most viewers.
function followHorses(
  style: Outfit,
  viewers: PaddockViewer[],
  motion: THREE.InstancedBufferAttribute,
  batch: THREE.InstancedMesh,
  uniforms: CrowdUniforms
) {
  const focus = new THREE.InstancedBufferAttribute(new Float32Array(viewers.length * 4), 4);
  focus.setUsage(THREE.DynamicDrawUsage);
  batch.geometry.setAttribute("focusPose", focus);
  const aim = new Float32Array(focus.array.length);
  const eyes = viewers.map(([x, y, z, angle], i) => {
    const yaw = angle - Math.PI / 2;
    const matrix = batch.instanceMatrix.array;
    const offset = Math.atan2(matrix[i * 16 + 8], matrix[i * 16 + 10]) - yaw;
    const phase = motion.getX(i),
      pace = motion.getW(i);
    const height = y + matrix[i * 16 + 5] * 1.595;
    return {
      x,
      z,
      height,
      offset,
      sin: Math.sin(yaw),
      cos: Math.cos(yaw),
      cue: 2.35 * (motion.getZ(i) - 0.5),
      period: 6.3 + 7.2 * pace,
      phase: phase * 2.1,
      pace,
      next: 0,
    };
  });
  const camera = style === "camera",
    paper = style === "paper";
  const phone = style === "cap" || style === "coat";
  const { smoothstep, clamp } = THREE.MathUtils;
  return (dt: number, walkers: readonly PassingHorse[], center: THREE.Vector3) => {
    const time = uniforms.uTime.value;
    const headRate = 1 - Math.exp(-dt * 10),
      armRate = 1 - Math.exp(-dt * 6);
    const bodyRate = 1 - Math.exp(-dt * 4.2);
    for (let i = 0; i < eyes.length; i++) {
      const eye = eyes[i],
        k = i * 4;
      if (time >= eye.next || time + 0.25 < eye.next) {
        eye.next = time + 0.083 + 0.054 * eye.pace;
        const x = eye.x + center.x,
          z = eye.z + center.z;
        let nearest = 10,
          along = 0,
          depth = 8;
        for (let h = 0; h < walkers.length; h++) {
          const target = walkers[h].horse.root.position;
          const dx = target.x - x,
            dz = target.z - z;
          const forward = dx * eye.sin + dz * eye.cos;
          if (forward < 1 || forward > 27) continue;
          const lateral = dz * eye.sin - dx * eye.cos;
          const distance = Math.abs(lateral - eye.cue);
          if (distance >= nearest) continue;
          nearest = distance;
          along = lateral;
          depth = forward;
        }
        // Watch one horse pass, relax, then pick up the next. A newspaper
        // reader glances up before lowering the paper. Phones come up later
        // and for a shorter interval than a photographer's viewfinder.
        const cycle = (time + eye.phase + 0.48 * Math.sin(0.43 * time + eye.phase)) % eye.period;
        const glance = smoothstep(cycle, 0, 0.52) * (1 - smoothstep(cycle, 1.1 + eye.pace, 2.45 + eye.pace));
        const nearby = 1 - smoothstep(nearest, 4.2, 8);
        const attention = nearby * (1 - glance * (camera ? 0.18 : 0.81));
        const range = (camera ? 3.6 : 2.1) + eye.pace * 1.9;
        const lift = (1 - smoothstep(nearest, range - 0.9, range + 0.65)) * attention;
        const track = clamp(Math.atan2(along, depth) + eye.offset, -0.99, 0.99);
        const idle = (eye.pace - 0.5) * 0.31 + (paper || phone ? 0 : eye.cue * glance * 0.38);
        const yaw = idle + (track - idle) * attention;
        const down = paper ? 0.49 : phone ? 0.36 : camera ? 0.13 + glance * 0.28 : 0.09;
        const pitch = clamp((eye.height - 1.44) / depth, -0.07, 0.35);
        aim[k] = yaw;
        const look = attention + (paper || phone ? 0.52 * glance * (1 - nearby) : 0);
        aim[k + 1] = down + (pitch - down) * look;
        const inspect = phone ? 0.21 : camera ? 0.06 : 0;
        aim[k + 2] = paper ? look : lift + (1 - lift) * glance * inspect;
        aim[k + 3] = yaw * (camera ? 0.91 : phone ? 0.73 : 0.38);
      }
      const data = focus.array;
      data[k] += clamp((aim[k] - data[k]) * headRate, -2.3 * dt, 2.3 * dt);
      data[k + 1] += (aim[k + 1] - data[k + 1]) * headRate;
      data[k + 2] += (aim[k + 2] - data[k + 2]) * armRate;
      data[k + 3] += (aim[k + 3] - data[k + 3]) * bodyRate;
    }
    focus.needsUpdate = true;
  };
}

export function addTerraceSpectators(
  parent: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>,
  people: PaddockViewer[],
  uniforms: LitCrowd,
  random: () => number
) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  const atlas = parent.material.map;
  const varyings = `
    varying vec4 vCloth;
    centroid varying vec4 vPortrait;
    centroid varying vec3 vGarment;
    varying vec3 vPanel;
    centroid varying vec3 vEyes;
  `;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), {
      uTime: uniforms.uTime,
      uSpectators: { value: atlas },
      uPanels: { value: jacketPanels.map(([x, y, w, h]) => new THREE.Vector4(x, y, w, h)) },
      uGain: { value: jacketPanels.map(p => p[4]) },
      uCloudCover: uniforms.uCloudCover,
    });
    shader.vertexShader =
      CROWD_LIGHT_VERTEX +
      varyings +
      `
      attribute vec4 trousers;
      attribute vec4 surface;
      attribute vec4 portrait;
      uniform vec4 uPanels[${jacketPanels.length}];
      uniform float uGain[${jacketPanels.length}];
      attribute vec3 lift;
      attribute vec4 focusPose;
      attribute vec4 motion;
      uniform float uTime;
      uniform float uCloudCover;
    ` +
      shader.vertexShader
        .replace(
          "#include <color_vertex>",
          `
        float fabric = surface.w;
        vec3 tint = vec3(1.0);
        if (fabric == 1.0 || fabric == 7.0) tint = instanceColor;
        if (fabric == 2.0) tint = trousers.xyz;
        if (fabric == 4.0 || fabric == 13.0) {
          float grey = (portrait.x == 132.0 || portrait.x == 657.0) ? 0.85 : 0.0;
          vec3 brown = mix(vec3(0.012,0.009,0.01), vec3(0.094,0.042,0.021), motion.w * motion.w);
          tint = mix(brown, vec3(0.4,0.39,0.36), grey * (0.26 + 0.82 * motion.z));
        }
        if (fabric == 5.0) tint = mix(vec3(0.13,0.18,0.23), vec3(1.0,0.84,0.72), motion.z);
        if (fabric == 6.0) tint = mix(trousers.xyz, instanceColor * 0.65 + vec3(0.045), motion.w);
        if (fabric == 14.0) tint = mix(vec3(0.09), instanceColor, 0.71);
        vColor = vec4(color * tint * motion.y, 1.0);
        if (fabric == 0.0 && position.y < 0.14 && motion.z > 0.74) vColor.rgb = vec3(0.28,0.28,0.26) * motion.y;
        vCloth = vec4(position + vec3(motion.x, 0.0, motion.x * 0.72), motion.z);
        vGarment = vec3(position.x, position.z, fabric);
        vec2 jacketUV = vec2(position.x / 0.43, clamp((1.4 - position.y) / 0.59, 0.0, 1.0));
        vec4 panel = uPanels[int(trousers.w)];
        vPanel.xy = (panel.xy + panel.zw * jacketUV) / vec2(1024.0, 2048.0);
        vPanel.y = 1.0 - vPanel.y;
        vPanel.z = uGain[int(trousers.w)];
        float cheek = surface.x * (1.0 - 0.21 * smoothstep(0.33, 1.0, surface.y));
        vec2 pixel = portrait.xy + portrait.zw * vec2(cheek, clamp(surface.y, -0.76, 0.84));
        vPortrait.xy = vec2(pixel.x / 1024.0, 1.0 - pixel.y / 2048.0);
        vPortrait.z = fabric == 3.0 ? smoothstep(0.04, 0.69, surface.z) : 0.0;
        vPortrait.w = motion.y;
        // Blinks are independent of the delayed turns towards the horses.
        float elapsed = mod(uTime + motion.x, 2.85 + 2.43 * motion.w);
        vEyes = vec3(surface.xy, 1.0 - smoothstep(0.018,0.086,abs(elapsed - 0.12)));
      `
        )
        .replace(
          "#include <beginnormal_vertex>",
          `
        #include <beginnormal_vertex>
        // Rotate normals about the same joints as the surface. Otherwise
        // cheek highlights and hat shadows stay fixed while the face turns.
        float upper = smoothstep(0.43, 1.07, position.y);
        float neck = smoothstep(1.417, 1.489, position.y);
        float pitch = neck * focusPose.y;
        float turn = mix(focusPose.w * upper, focusPose.x, neck);
        mat2 nod = mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch));
        mat2 pan = mat2(cos(turn),sin(turn),-sin(turn),cos(turn));
        objectNormal.yz = nod * objectNormal.yz;
        objectNormal.xz = pan * objectNormal.xz;
        vec2 n = (mat3(instanceMatrix) * objectNormal).xz;
        float h = position.y / 1.68;
        float light = openSky(n,h) * (1.0 - (1.0 - openSun(h)) * (1.0 - uCloudCover) * 0.36);
        vColor.rgb *= light;
        vPortrait.w *= light;
      `
        )
        .replace(
          "#include <begin_vertex>",
          `
        #include <begin_vertex>
        transformed.y -= 0.023 * neck;
        if (fabric == 6.0) {
          float brim = smoothstep(0.18,0.29,position.z);
          transformed.y += (0.010 + 0.009 * motion.w) * brim;
          transformed.z -= 0.013 * brim;
        }
        if (fabric == 4.0 || fabric == 13.0) {
          bool longHair = portrait.x == 391.0 || portrait.x == 138.0 || portrait.x == 904.0;
          float ends = 1.0 - smoothstep(1.51, 1.645, position.y);
          float wave = sin(32.0*position.z+19.0*position.x+motion.x);
          transformed.x *= 0.96 + 0.09 * motion.z + (longHair ? 0.13 * ends : 0.0);
          transformed.y -= (longHair ? 0.025 + 0.114 * motion.w + 0.016 * wave : -0.027) * ends;
          transformed.y += (1.0 - ends) * (motion.z - 0.5) * 0.024 + position.x * (motion.w-0.5)*0.24;
          float bangs = smoothstep(0.13,0.174,position.z) * (1.0-smoothstep(0.04,0.083,abs(transformed.x)));
          transformed.y += bangs * max(0.0,1.626 + 0.009*wave - transformed.y);
        }
        if (fabric == 2.0 || (fabric == 0.0 && position.y < 0.14)) {
          transformed.y -= 0.01 * (1.0-smoothstep(0.02,0.10,position.y));
          float side = fabric == 2.0 ? surface.y : sign(position.x);
          float stance = (1.0-smoothstep(0.17,0.66,position.y)) * side;
          transformed.x += stance * (motion.z - 0.4) * 0.087;
          transformed.z += stance * (motion.w - 0.75) * 0.23;
        }
        // Keep the camera, hands and wrists in one space. Only the head
        // rotates at the neck. Shoulder rotation blends out above the hips.
        transformed += lift * focusPose.z;
        transformed.yz = nod * (transformed.yz - vec2(1.49,0.116)) + vec2(1.49,0.116);
        transformed.xz = pan * (transformed.xz - vec2(0.0,0.04)) + vec2(0.0,0.04);
        float breath = sin(uTime * (1.04 + 0.68 * motion.w) + motion.x);
        float balance = sin(uTime * (0.41 + 0.36 * motion.z) + 2.1 * motion.x);
        transformed.x += upper * (0.024 * balance - 0.065 * focusPose.w + (motion.w - 0.5) * 0.09);
        transformed.z += upper * (0.047 * focusPose.z + (motion.z - 0.24) * 0.15);
        transformed.y += upper * (0.006 * breath - motion.z * motion.z * 0.046);
      `
        );
    shader.fragmentShader =
      NOISE3D_GLSL +
      varyings +
      "uniform sampler2D uSpectators;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
        #include <color_fragment>
        vec2 folds = noise3(vCloth.xyz * vec3(1.7, 4.9, 1.3)).rg;
        float seam = abs(fract(vCloth.y * (6.4 + vCloth.w * 4.0) + folds.x * 0.46) - 0.5);
        float quilting = 1.0 - smoothstep(0.38, 0.77, vCloth.w) * 0.22 * (1.0 - smoothstep(0.0, 0.14, seam));
        float zip = (1.0 - smoothstep(0.006, 0.017, abs(vGarment.x))) * smoothstep(0.04, 0.12, vGarment.y);
        float jacket = float(abs(vGarment.z - 1.0) < 0.5);
        float sleeve = float(abs(vGarment.z - 7.0) < 0.5);
        diffuseColor.rgb *= mix(0.90 + folds.y * 0.18, quilting * (0.65 + 0.79 * folds.x), jacket + sleeve);
        if (jacket > 0.0) {
          vec4 panel = texture2D(uSpectators, vPanel.xy);
          float cloth = clamp(vPanel.z * dot(panel.rgb, vec3(0.25, 0.64, 0.11)), 0.14, 1.89);
          float front = smoothstep(0.03, 0.14, vGarment.y);
          diffuseColor.rgb *= mix(1.0, cloth, panel.a * 0.43 * front) * (1.0 - (0.18 + 0.30 * vCloth.w) * zip);
        }
        if (abs(vGarment.z - 4.0) < 0.5 || abs(vGarment.z - 13.0) < 0.5) {
          diffuseColor.rgb *= 0.61 + 0.78 * noise3(vCloth.xyz * vec3(5.6, 0.86, 4.2)).g;
        }
        if (abs(vGarment.z - 8.0) < 0.5) {
          float column = smoothstep(0.04, 0.11, abs(fract(vGarment.x * 12.0) - 0.5));
          float print = smoothstep(0.35, 0.58, fract(vCloth.y * 47.0));
          diffuseColor.rgb *= 1.0 - 0.33 * print * column;
        }
        if (vPortrait.z > 0.0) {
          vec4 face = texture2D(uSpectators, vPortrait.xy);
          float lids = 1.0 - smoothstep(0.09,0.235,abs(abs(vEyes.x) - 0.41));
          float blink = vEyes.z * lids * (1.0 - smoothstep(0.056,0.158,abs(vEyes.y)));
          vec3 skin = texture2D(uSpectators,vPortrait.xy - vec2(0.0,0.0046)).rgb;
          float lash = 1.0 - smoothstep(0.0,0.039,abs(vEyes.y));
          face.rgb = mix(face.rgb, skin * (0.90 - 0.48*lash), blink);
          diffuseColor.rgb = mix(diffuseColor.rgb, face.rgb * vPortrait.w * 1.26, vPortrait.z * face.a);
        }
      `
      );
  };
  const shape = new THREE.Object3D(),
    tint = new THREE.Color();
  // Only the first two treads need fingers, lapels, locks of hair and a
  // profiled camera. Keep the rest of the bank on the lightweight geometry.
  const groups = Array.from({ length: 2 * outfits.length }, (): PaddockViewer[] => []);
  const models: THREE.InstancedMesh[] = [];
  // Pick the portrait before splitting by accessory and detail level.
  // A line of alternating phones and cameras can still share one face.
  const faces = new Map<PaddockViewer, number>();
  const distance = new Float32Array(portraits.length);
  const columns = new Map<number, PaddockViewer[]>();
  let previous = -1;
  for (const viewer of people) {
    let style = Math.floor(random() * outfits.length);
    if (style === previous) style = (style + 1 + Math.floor(random() * (outfits.length - 1))) % outfits.length;
    previous = style;
    distance.fill(16);
    const column = Math.floor(viewer[0] / 4);
    for (let j = column - 1; j <= column + 1; j++) {
      for (const neighbour of columns.get(j) ?? []) {
        const [x, y, z] = neighbour;
        const dx = x - viewer[0],
          dy = y - viewer[1],
          dz = z - viewer[2];
        const face = faces.get(neighbour)!;
        distance[face] = Math.min(distance[face], dx * dx + dy * dy + 0.22 * dz * dz);
      }
    }
    const start = Math.floor(random() * portraits.length);
    let selected = -1;
    for (let i = 0; i < portraits.length; i++) {
      const face = (start + i) % portraits.length;
      if (outfits[style] === "coat" && face !== 1 && face !== 4 && face !== 7) continue;
      if (selected === -1 || distance[face] > distance[selected]) selected = face;
    }
    faces.set(viewer, selected);
    const group = columns.get(column);
    if (group) group.push(viewer);
    else columns.set(column, [viewer]);
    const close = viewer[5] === 0 && viewer[1] <= 0.9;
    groups[style + (close ? outfits.length : 0)].push(viewer);
  }
  const shade = createSceneryShade(people.length, 0.49);
  const projection = new THREE.Matrix4(),
    frustum = new THREE.Frustum();
  const reactions: ReturnType<typeof followHorses>[] = [];
  let index = 0;
  groups.forEach((viewers, group) => {
    if (!viewers.length) return;
    const outfit = outfits[group % outfits.length];
    const geometry = spectatorGeometry(outfit, group >= outfits.length);
    geometry.computeBoundingBox();
    const batch = new THREE.InstancedMesh(geometry, material, viewers.length);
    const terrace = new THREE.Box3(),
      balcony = new THREE.Box3(),
      bounds = new THREE.Box3();
    const motion = new THREE.InstancedBufferAttribute(new Float32Array(viewers.length * 4), 4);
    const portrait = new THREE.InstancedBufferAttribute(new Float32Array(viewers.length * 4), 4);
    // Share a slot with the panel index to stay within WebGL2's attribute budget.
    const trousers = new THREE.InstancedBufferAttribute(new Float32Array(viewers.length * 4), 4);
    geometry.setAttribute("motion", motion);
    geometry.setAttribute("portrait", portrait);
    geometry.setAttribute("trousers", trousers);
    viewers.forEach(([x, y, z, angle, exposure = 1], i) => {
      const height = 0.9 + 0.2 * random(),
        width = height * (0.84 + 0.27 * random());
      shape.position.set(x, y, z);
      shape.rotation.y = angle - Math.PI / 2 + (random() - 0.5) * 0.77;
      shape.scale.set(width, height, width);
      shape.updateMatrix();
      batch.setMatrixAt(i, shape.matrix);
      bounds.copy(geometry.boundingBox!).applyMatrix4(shape.matrix);
      (z < -35 ? balcony : terrace).union(bounds);
      batch.setColorAt(i, tint.set(coats[Math.floor(random() * coats.length)]));
      tint.set(pants[Math.floor(random() * pants.length)]);
      trousers.setXYZ(i, tint.r, tint.g, tint.b);
      const face = portraits[faces.get(viewers[i])!];
      portrait.setXYZW(i, face[0], face[1], face[2], face[3]);
      trousers.setW(i, Math.floor(random() * jacketPanels.length));
      motion.setXYZW(i, random() * 6.28, exposure * (0.82 + 0.25 * random()), random(), random());
      shape.matrix.elements[13] = y + 0.005;
      shade.setMatrixAt(index++, shape.matrix);
    });
    models.push(batch);
    reactions.push(followHorses(outfit, viewers, motion, batch, uniforms));
    batch.receiveShadow = true;
    // A sphere around the long front row intersects almost every telephoto
    // shot, even with all the people behind or below the lens. Test its actual
    // boxes separately: the follow camera sits between the two banks.
    terrace.expandByScalar(0.22);
    balcony.expandByScalar(0.22);
    batch.onBeforeRender = (_renderer, _scene, camera) => {
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(batch.matrixWorld);
      frustum.setFromProjectionMatrix(projection);
      const visible =
        (!terrace.isEmpty() && frustum.intersectsBox(terrace)) ||
        (!balcony.isEmpty() && frustum.intersectsBox(balcony));
      batch.count = visible ? viewers.length : 0;
    };
    batch.onAfterRender = () => {
      batch.count = viewers.length;
    };
    parent.add(batch);
    parent.addEventListener("dispose", () => batch.dispose());
  });
  bakeCrowdLight(uniforms.uSunDir.value, parent, models);
  parent.add(shade);
  parent.addEventListener("dispose", () => {
    shade.dispose();
    material.dispose();
  });
  return (dt: number, walkers: readonly PassingHorse[], center: THREE.Vector3) => {
    for (const react of reactions) react(dt, walkers, center);
  };
}
