import * as THREE from "three";
import type { ModelNode, ModelPart } from "./models";
import { mapAmbulanceGlass, VAN } from "./extrasTextures";

const axles = [-2.08, 2.12];
const halfTrack = 1.09,
  hub = 0.443;
const white = 0xe3e6e5,
  rubber = 0x1a1d21,
  steel = 0x90999d,
  seal = 0x22272a;

export const ambulanceContacts = axles.flatMap(x => [-halfTrack, halfTrack].map(z => new THREE.Vector3(x, 0, z)));

// The van's original node scale is 0.78. Sample both the crown of the
// service road and its incline in world space, preserving that scale.
export function seatAmbulance(matrix: THREE.Matrix4, height: (x: number, z: number) => number) {
  const scale = new THREE.Vector3().setFromMatrixColumn(matrix, 0).length();
  const samples = axles.map(x =>
    [-halfTrack, halfTrack].map(z => {
      const p = new THREE.Vector3(x, 0, z).applyMatrix4(matrix);
      return height(p.x, p.z);
    })
  );
  const [[a, b], [c, d]] = samples;
  const slope = (c + d - a - b) / (2 * (axles[1] - axles[0]));
  const cross = (b + d - a - c) / (4 * halfTrack);
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3(-slope, scale, -cross).normalize();
  matrix.multiply(
    new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, normal))
  );
  matrix.elements[13] = (a + b) / 2 - axles[0] * slope - 0.009;
}

// One indexed mesh per finish. The same buffers serve every parked van.
class Panels {
  positions: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  private tint = new THREE.Color();

  point(x: number, y: number, z: number, color = white) {
    this.tint.setHex(color).toArray(this.colors, this.colors.length);
    return this.positions.push(x, y, z) / 3 - 1;
  }

  quad(a: number, b: number, c: number, d: number, side = 1) {
    if (side > 0) this.indices.push(a, b, c, a, c, d);
    else this.indices.push(a, c, b, a, d, c);
  }

  box(x: number, y: number, z: number, length: number, height: number, width: number, color: number) {
    const shape = new THREE.BoxGeometry(length, height, width);
    const p = shape.attributes.position,
      start = this.positions.length / 3;
    for (let i = 0; i < p.count; i++) this.point(x + p.getX(i), y + p.getY(i), z + p.getZ(i), color);
    for (const i of shape.index!.array) this.indices.push(start + i);
    shape.dispose();
  }

  part(materialName: string): ModelPart {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    if (materialName === "Glass") mapAmbulanceGlass(geometry);
    else if (materialName.startsWith("Livery")) {
      const uv = new THREE.BufferAttribute(new Float32Array((this.positions.length / 3) * 2), 2);
      const p = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = (p.getX(i) - VAN.tail) / (VAN.nose - VAN.tail);
        // Keep the window seals registered while dropping the rocker panel.
        const y = p.getY(i);
        const artY = y + (VAN.sill - hub) * Math.max(0, (2.1 - y) / (2.1 - hub));
        uv.setXY(i, p.getZ(i) < 0 ? 1 - u : u, (artY - VAN.sill) / (VAN.roof - VAN.sill));
      }
      geometry.setAttribute("uv", uv);
    } else geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    return { geometry, materialName, color: new THREE.Color() };
  }
}

// Roll the tread into the sidewall, compress its footprint, and dish the
// steel wheel inwards between the rolled edge and the centre cap.
function wheel(tires: Panels, rims: Panels, x: number, side: number) {
  function lathe(part: Panels, count: number, profile: number[][]) {
    let prev = -1;
    for (const [r, z, color] of profile) {
      const start = part.positions.length / 3;
      for (let j = 0; j < count; j++) {
        const a = (2 * Math.PI * j) / count;
        const y = hub + r * Math.sin(a);
        part.point(x + r * Math.cos(a), Math.max(0, y), side * z, color);
        // The arch shades the wheel gradually from the hub to the tread.
        const occlusion = 1 - 0.85 * THREE.MathUtils.smoothstep(y, 0.45, 0.88);
        for (let i = part.colors.length - 3; i < part.colors.length; i++) part.colors[i] *= occlusion;
      }
      if (prev >= 0)
        for (let j = 0; j < count; j++) {
          const k = (j + 1) % count;
          part.quad(prev + j, prev + k, start + k, start + j, side);
        }
      prev = start;
    }
  }
  lathe(tires, 28, [
    [0.24, 0.915, rubber],
    [0.46, 0.967, rubber],
    [0.46, 1.185, 0x24262a],
    [0.425, 1.224, 0x38393b],
    [0.347, 1.24, 0x22252a],
    [0.25, 1.218, rubber],
  ]);
  lathe(rims, 24, [
    [0.282, 1.209, 0x8c959b],
    [0.255, 1.24, 0xe0e1df],
    [0.203, 1.222, 0x707982],
    [0.146, 1.241, 0xb1babd],
    [0.086, 1.253, 0x30383c],
    [0.068, 1.267, 0xb9c0c5],
  ]);
  const cap = rims.point(x, hub, side * 1.27, steel),
    start = cap - 24;
  for (let j = 0; j < 24; j++) {
    const i = start + j,
      k = start + ((j + 1) % 24);
    if (side > 0) rims.indices.push(i, k, cap);
    else rims.indices.push(k, i, cap);
  }
  // Narrow vents in the pressed dish and six wheel nuts. Recesses are
  // represented by the dark backing, with no extra material per wheel.
  for (let i = 0; i < 12; i++) {
    const vent = (radius: number, z: number, w: number, h: number, color: number) => {
      const a = (i * Math.PI) / 6,
        c = Math.cos(a),
        s = Math.sin(a);
      const edge = (u: number, v: number) =>
        rims.point(x + (radius + u) * c - v * s, hub + (radius + u) * s + v * c, side * z, color);
      const p = edge(w, 0);
      edge(0.6 * w, h);
      edge(-0.6 * w, h);
      edge(-w, 0);
      edge(-0.6 * w, -h);
      edge(0.6 * w, -h);
      rims.quad(p, p + 1, p + 2, p + 3, side);
      rims.quad(p + 3, p + 4, p + 5, p, side);
    };
    vent(0.201, 1.239, 0.027, 0.032, 0x181f23);
    if (i % 2 === 0) vent(0.114, 1.259, 0.018, 0.016, 0x33383a);
  }
}

// Body stations, bottom to roof: height, tailgate, nose, half-width.
// The two end panels wrap over the pillars and into the gutters.
const body = [
  [hub, -3.29, 3.28, 1.28],
  [1.06, -3.29, 3.28, 1.28],
  [1.57, -3.3, 3.34, 1.3],
  [1.85, -3.3, 3.29, 1.3],
  [2.1, -3.29, 3.2, 1.29],
  [2.97, -3.22, 2.68, 1.225],
  [3.12, -3.18, 2.53, 1.16],
  [3.2, -3.11, 2.39, 1.06],
  [3.24, -3.03, 2.27, 0.9],
];

function vanSides(paint: Panels, glass: Panels, side: number) {
  const skin = new Panels();
  // Cut both wheel openings into the sill; the lining returns inwards
  // behind the wheels, so their upper edges stay shaded at a low angle.
  const arch = 0.527;
  let lower: number[] = [];
  for (let i = 0; i <= 9; i++) {
    const a = (Math.PI * i) / 16;
    const y = i === 9 ? 1.06 : hub + arch * Math.sin(a);
    const dx = i >= 8 ? 0 : arch * Math.cos(a);
    const row = [-3.12, axles[0] - dx, axles[0] + dx, axles[1] - dx, axles[1] + dx, 3.11].map(x =>
      skin.point(x, y, 1.28 * side)
    );
    if (i) for (const j of [0, 2, 4]) skin.quad(lower[j], lower[j + 1], row[j + 1], row[j], side);
    lower = row;
  }
  for (const x of axles) {
    let previous = 0;
    for (let j = 0; j <= 16; j++) {
      const a = (Math.PI * j) / 16;
      const at = (r: number, z: number, c: number) =>
        paint.point(x + r * Math.cos(a), hub + r * Math.sin(a), side * z, c);
      const base = at(arch + 0.039, 1.278, 0xd4d9dc);
      at(arch, 1.312, 0x9aa2a5);
      at(arch - 0.015, 1.262, rubber);
      at(arch - 0.015, 0.87, 0x0e1113);
      if (j) for (let k = 0; k < 3; k++) paint.quad(previous + k, base + k, base + k + 1, previous + k + 1, side);
      previous = base;
    }
  }
  let last = -1;
  for (const [y, tail, nose, width] of body.slice(1)) {
    const base = skin.point(tail + 0.17, y, width * side);
    skin.point(nose - 0.17, y, width * side);
    if (last >= 0) skin.quad(last, last + 1, base + 1, base, side);
    last = base;
  }
  const pane = (x: number, y: number) => glass.point(x, y, side * (1.306 - (0.065 * (y - 2.1)) / 0.87));
  glass.quad(pane(1.13, 2.12), pane(2.97, 2.12), pane(2.53, 2.97), pane(1.13, 2.97), side);
  glass.quad(pane(-2.7, 2.335), pane(-0.2, 2.335), pane(-0.2, 2.965), pane(-2.7, 2.965), side);
  paint.box(1.42, 1.91, side * 1.32, 0.345, 0.058, 0.062, seal);
  paint.box(0.68, 1.91, side * 1.32, 0.29, 0.058, 0.062, seal);
  paint.box(2.84, 2.11, side * 1.414, 0.12, 0.078, 0.31, seal);
  paint.box(2.83, 2.22, side * 1.58, 0.165, 0.328, 0.19, rubber);
  paint.box(2.744, 2.22, side * 1.58, 0.01, 0.284, 0.16, steel);
  paint.box(0, 0.435, side * 1.205, 3.01, 0.086, 0.14, 0x535a5e);
  return skin.part(side < 0 ? "LiveryFrontU0" : "LiveryFrontU1");
}

function ends(paint: Panels, glass: Panels, metal: Panels) {
  // Continue the side stripes around both curved corners in the same
  // surface. A floating decal intersects the nose at oblique angles.
  const rows = body.map(row => [...row, row[0] === 1.57 ? 0xc81e24 : white]);
  for (const [y, color] of [
    [1.51, white],
    [1.527, 0xc81e24],
    [1.82, 0xc81e24],
    [1.837, white],
    [1.912, white],
    [1.925, 0xc81e24],
    [1.976, 0xc81e24],
    [1.989, white],
  ]) {
    const i = body.findIndex(row => row[0] > y);
    const a = body[i - 1],
      b = body[i];
    const at = (j: number) => THREE.MathUtils.lerp(a[j], b[j], (y - a[0]) / (b[0] - a[0]));
    rows.push([y, at(1), at(2), at(3), color]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  for (const end of [-1, 1]) {
    let last = -1;
    for (const [y, tail, nose, width, color] of rows) {
      const x = end > 0 ? nose : tail;
      const corner = (dx: number, z: number) => paint.point(x - dx * end, y, z, color);
      const base = corner(0.17, -width);
      corner(0.045, -width + 0.055);
      corner(0, -width + 0.17);
      corner(0, width - 0.17);
      corner(0.045, width - 0.055);
      corner(0.17, width);
      if (last >= 0) for (let j = 0; j < 5; j++) paint.quad(last + j, base + j, base + j + 1, last + j + 1, end);
      last = base;
    }
    paint.box(3.296 * end, 0.564, 0, 0.23, 0.262, 2.39, 0xb4bcbe);
    paint.box(3.42 * end, 0.643, 0, 0.016, 0.135, 0.435, 0xf5f3e8);
  }
  paint.box(-0.38, 3.215, 0, 5.3, 0.05, 1.81, white);
  paint.box(0, 0.693, 0, 6.368, 0.674, 1.817, 0x141719);
  paint.box(3.42, 0.497, 0, 0.024, 0.111, 1.32, seal);
  paint.box(3.358, 1.05, 0, 0.083, 0.41, 1.215, seal);
  for (const y of [0.929, 1.034, 1.139, 1.244]) metal.box(3.402, y, 0, 0.041, 0.038, 1.24, steel);
  paint.box(-3.34, 1.04, 0, 0.084, 0.136, 0.775, seal);
  for (const side of [-1, 1]) {
    const z = side * 0.88;
    // Two wipers set against the bottom of the windscreen.
    paint.box(3.235, 2.156, side * 0.51, 0.04, 0.03, 0.883, rubber);
    paint.box(3.266, 2.112, side * 0.781, 0.036, 0.101, 0.047, seal);
    paint.box(3.348, 1.098, z, 0.075, 0.313, 0.509, 0x393e41);
    metal.box(3.385, 1.11, z, 0.03, 0.248, 0.446, 0xcad4d7);
    metal.box(3.401, 1.118, z, 0.021, 0.174, 0.231, 0xedefdb);
    metal.box(3.401, 1.09, side * 1.062, 0.016, 0.205, 0.072, 0xf1a538);
    paint.box(-3.31, 1.294, side * 1.04, 0.091, 0.886, 0.212, seal);
    paint.box(-3.362, 1.294, side * 1.04, 0.032, 0.837, 0.163, 0xa41419);
    paint.box(-3.383, 1.294, side * 1.04, 0.012, 0.168, 0.163, 0xe5ebdf);
    paint.box(-3.383, 1.55, side * 1.04, 0.012, 0.106, 0.163, 0xc97324);
  }
  // Recessed windscreens, with the seals set proud of the rolled panels.
  const pane = (end: number, y: number, top: number, x: number, upperX: number) => {
    for (const p of [paint, glass]) {
      const inset = p === glass ? 0.045 : 0,
        z = 1.094 - inset;
      const edge = (t: number, side: number) =>
        p.point(
          THREE.MathUtils.lerp(x, upperX, t) + end * inset * 0.28,
          THREE.MathUtils.lerp(y, top, t),
          z * side,
          rubber
        );
      p.quad(edge(inset, -1), edge(1 - inset, -1), edge(1 - inset, 1), edge(inset, 1), end);
    }
  };
  pane(1, 2.07, 2.97, 3.249, 2.702);
  pane(-1, 2.1, 2.97, -3.315, -3.25);
}

export function courseAmbulance(): ModelNode {
  const paint = new Panels(),
    glass = new Panels(),
    rims = new Panels(),
    tires = new Panels();
  const sides = [-1, 1].map(side => {
    for (const x of axles) wheel(tires, rims, x, side);
    return vanSides(paint, glass, side);
  });
  ends(paint, glass, rims);
  return {
    origin: new THREE.Vector3(),
    parts: [...sides, paint.part("Coachwork"), rims.part("Brightwork"), tires.part("Tire"), glass.part("Glass")],
  };
}
