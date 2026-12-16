import * as THREE from "three";
import type { ModelNode, ModelPart } from "./models";

type Machine = "HarrowTractor" | "WaterTruck";
const axles = {
  HarrowTractor: [
    [0.65, 1.029, 1, 0.6, 0.98],
    [3.45, 0.689, 0.89, 0.38, 0.64],
  ],
  WaterTruck: [-2.8, -1.25, 3.17].map(x => [x, 0.74, 1.37, 0.38, 0.74]),
};
export const maintenanceContacts = (name: Machine) =>
  axles[name].flatMap(([x, , offset]) => [-offset, offset].map(z => new THREE.Vector3(x, 0, z)));
const steel = 0x858e90,
  dark = 0x20272a,
  iron = 0x434d4e,
  silver = 0xbec3ba;
const green = 0x205d43,
  pale = 0x548364,
  amber = 0xd98022,
  white = 0xd1d6d2;

// Assemble the GLB paint, trim and fittings into the existing vehicle
// shader. Keep the rubber separate for its road contact and roughness.
class Panels {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private tint = new THREE.Color();

  add(shape: THREE.BufferGeometry, color: number) {
    const p = shape.getAttribute("position"),
      n = shape.getAttribute("normal");
    const start = this.positions.length / 3;
    this.tint.setHex(color);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      this.positions.push(p.getX(i), y, p.getZ(i));
      this.normals.push(n.getX(i), n.getY(i), n.getZ(i));
      // Shade the tank belly, wheel wells and underside of the cab.
      const light = (0.54 + 0.46 * THREE.MathUtils.smoothstep(y, 0.35, 2.55)) * (1 + 0.58 * Math.min(0, n.getY(i)));
      this.colors.push(this.tint.r * light, this.tint.g * light, this.tint.b * light);
    }
    if (shape.index) for (const index of shape.index.array) this.indices.push(start + index);
    else for (let i = 0; i < p.count; i++) this.indices.push(start + i);
    shape.dispose();
  }

  box(x: number, y: number, z: number, width: number, height: number, depth: number, color: number, roll = 0) {
    this.add(new THREE.BoxGeometry(width, height, depth).rotateZ(roll).translate(x, y, z), color);
  }

  pipe(a: number[], b: number[], radius: number, color: number, sides = 7) {
    const start = new THREE.Vector3().fromArray(a),
      end = new THREE.Vector3().fromArray(b);
    const mid = start.clone().lerp(end, 0.5);
    const g = new THREE.CylinderGeometry(radius, radius, start.distanceTo(end), sides);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize())
    );
    this.add(g.translate(mid.x, mid.y, mid.z), color);
  }

  finish(materialName: string): ModelPart {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    return { geometry, materialName, color: new THREE.Color() };
  }
}

function wheel(body: Panels, side: number, x: number, y: number, outer: number, radius: number, tractor: boolean) {
  const rim = (r: number, a: number, b: number, tint: number) => {
    body.pipe([x, y, side * (outer + a)], [x, y, side * (outer + b)], radius * r, tint, 20);
  };
  rim(0.61, -0.018, 0.022, dark);
  rim(0.559, 0.015, 0.035, steel);
  rim(0.485, 0.028, 0.046, tractor ? pale : silver);
  rim(0.406, 0.04, 0.055, tractor ? green : steel);
  rim(0.23, 0.052, 0.097, iron);
  rim(0.154, 0.09, 0.112, steel);
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    body.box(
      x + 0.32 * radius * Math.cos(a),
      y + 0.32 * radius * Math.sin(a),
      side * (outer + 0.057),
      0.059,
      0.042,
      0.023,
      tractor ? steel : dark,
      a
    );
  }
}

// The original trailer, drawbar and all three rows of tines remain
// unchanged. Fit a glazed safety cab around the existing seat and controls.
function harrow(body: Panels) {
  const windows = new Panels();
  body.box(1.08, 3.395, 0, 2.035, 0.105, 1.85, dark);
  body.box(1.05, 1.28, 0, 1.82, 0.26, 1.57, green);
  body.add(
    new THREE.TorusGeometry(0.269, 0.029, 5, 16)
      .rotateY(Math.PI / 2)
      .rotateZ(0.36)
      .translate(1.47, 2.1, 0),
    dark
  );
  body.box(2.19, 2.09, 0, 0.47, 0.43, 1.31, iron);
  body.pipe([0.16, 3.59, 0.66], [0.16, 3.69, 0.66], 0.106, dark);
  body.pipe([0.16, 3.69, 0.66], [0.16, 3.87, 0.66], 0.084, amber);
  body.pipe([2.5, 2.45, -0.63], [2.5, 3.12, -0.63], 0.098, iron);
  body.pipe([2.5, 3.11, -0.63], [2.38, 3.28, -0.63], 0.064, dark);
  windows.box(0.103, 2.734, 0, 0.016, 1.258, 1.51, white);
  windows.box(1.953, 2.832, 0, 0.019, 1.115, 1.53, white, 0.12);
  for (const s of [-1, 1]) {
    const z = s * 0.75;
    body.box(0.11, 2.72, z, 0.106, 1.34, 0.096, dark);
    body.box(1.95, 2.82, z, 0.112, 1.21, 0.096, dark, 0.12);
    body.box(1.22, 2.71, z, 0.054, 1.33, 0.079, iron);
    body.box(1.06, 2.13, z, 1.91, 0.093, 0.1, dark);
    body.box(1.07, 1.72, z, 1.82, 0.76, 0.074, green);
    windows.box(0.986, 2.726, z, 1.76, 1.18, 0.018, white);
    body.box(1.45, 2.275, z + s * 0.05, 0.204, 0.045, 0.066, dark);
    body.pipe([1.91, 3.26, z], [1.87, 3.24, s * 1.18], 0.031, steel);
    body.box(1.85, 3.11, s * 1.18, 0.096, 0.331, 0.172, dark);
    body.box(2.112, 3.46, s * 0.696, 0.079, 0.14, 0.207, steel);
    body.box(2.157, 3.46, s * 0.696, 0.022, 0.093, 0.161, white);
    body.box(1.88, 1.028, s * 0.86, 0.55, 0.088, 0.42, steel);
    for (const x of [1.6, 2.05]) body.box(x, 0.96, s * 0.75, 0.057, 0.67, 0.09, dark);
    body.box(0.52, 2.325, s * 0.276, 0.21, 0.49, 0.09, dark, 0.21);
    body.box(-0.006, 2.065, s * 1.06, 0.081, 0.14, 0.264, 0x8e2021);
    body.box(4.276, 0.947, s * 0.87, 0.311, 0.111, 0.035, amber);
    // The comb rests on two skids, tied to the rear roller and lift frame.
    body.pipe([-3.7, 0.18, s * 3.1], [-3.7, 0.63, s * 3.1], 0.051, iron);
    body.pipe([-1.0, 0.69, 0.0], [-2.56, 1.12, s * 0.45], 0.046, iron);
    body.pipe([-2.56, 1.12, s * 0.45], [-3.24, 0.63, s * 1.5], 0.048, steel);
    body.pipe([-2.56, 1.12, s * 0.45], [-2.18, 0.63, s * 1.5], 0.043, green);
    body.box(-3.21, 0.68, s * 1.5, 2.19, 0.11, 0.103, green);
    body.box(-3.21, 0.64, s * 2.94, 1.34, 0.095, 0.039, 0xd1b745);
    body.pipe([1.96, 1.1, z], [2.04, 2.19, z], 0.035, iron);
    body.box(3.18, 1.78, s * 0.666, 1.48, 0.36, 0.024, iron);
    body.box(3.17, 2.04, s * 0.666, 1.47, 0.1, 0.02, 0xc5a55d);
    for (let i = 0; i < 8; i++) body.box(2.56 + i * 0.17, 1.78, s * 0.68, 0.061, 0.35, 0.016, dark, -0.21);
  }
  for (let i = 0; i < 5; i++) body.box(4.11, 1.29 + 0.128 * i, 0, 0.023, 0.036, 1, steel);
  body.box(0.52, 2.494, 0, 0.194, 0.237, 0.61, dark, 0.18);
  for (let i = 0; i < 6; i++) body.box(4.443, 0.89, (i - 2.5) * 0.2, 0.101, 0.213, 0.113, iron);
  return windows.finish("CabGlass");
}

function mudguard(body: Panels, x: number, side: number) {
  // A rolled edge over the exposed outer half of the tire. The two
  // tandem fenders meet at the middle of the rear bogie.
  const start = x < 0 ? 0.44 : 0.18;
  const step = (Math.PI - 2 * start) / 12;
  const radius = 0.822;
  for (let i = 0; i < 12; i++) {
    const angle = start + step * (i + 0.5);
    body.box(
      x + radius * Math.cos(angle),
      0.74 + radius * Math.sin(angle),
      side * 1.486,
      step * radius + 0.011,
      0.068,
      0.286,
      iron,
      angle - Math.PI / 2
    );
  }
  body.box(x - radius * Math.cos(start), 0.62 + radius * Math.sin(start), side * 1.457, 0.056, 0.52, 0.327, dark);
}

function tanker(body: Panels) {
  // Rolled tank seams, saddle brackets and a catwalk either side of the filler.
  for (const x of [-2.77, 0.38]) {
    const band = new THREE.CylinderGeometry(1.329, 1.329, 0.134, 32, 1, true).rotateZ(Math.PI / 2);
    body.add(band.translate(x, 2.61, 0), iron);
    body.add(
      new THREE.CylinderGeometry(1.34, 1.34, 0.063, 32, 1, true).rotateZ(Math.PI / 2).translate(x, 2.61, 0),
      steel
    );
    body.box(x, 1.37, 0, 0.42, 0.32, 2.41, iron);
  }
  body.box(-1.14, 3.948, 0, 4.56, 0.082, 0.968, steel);
  body.pipe([-1.08, 4.052, 0], [-1.08, 4.137, 0], 0.402, iron, 18);
  body.box(-1.08, 4.16, 0, 0.516, 0.057, 0.118, steel);
  for (const side of [-1, 1]) {
    const z = side * 1.416;
    for (const [x] of axles.WaterTruck) mudguard(body, x, side);
    // Door seals and the quarter light follow the sloping windshield.
    body.box(1.805, 3.19, z, 0.087, 1.21, 0.044, dark);
    body.box(2.14, 3.19, z, 0.044, 1.15, 0.038, dark);
    body.box(2.825, 3.76, z, 2.086, 0.085, 0.044, dark);
    body.box(2.985, 2.632, z, 2.46, 0.086, 0.046, dark);
    body.box(4.007, 3.19, z, 0.1, 1.24, 0.037, dark, 0.305);
    body.box(2.885, 3.85, z, 2.216, 0.074, 0.063, pale);
    body.box(1.761, 2.407, side * 1.39, 0.026, 2.72, 0.026, dark);
    body.box(3.145, 2.071, side * 1.4, 2.272, 0.114, 0.029, white);
    body.box(3.145, 1.963, side * 1.4, 2.272, 0.045, 0.029, 0xe1b642);
    body.box(2.12, 2.39, side * 1.42, 0.62, 0.19, 0.037, iron);
    body.box(2.14, 2.39, side * 1.47, 0.34, 0.05, 0.064, silver);
    body.box(3.99, 1.69, side * 1.406, 0.341, 0.129, 0.051, amber);
    body.box(4.342, 1.55, side * 0.95, 0.061, 0.39, 0.547, dark);
    body.box(4.386, 1.51, side * 0.95, 0.018, 0.074, 0.431, steel);
    body.box(4.372, 1.561, side * 1.255, 0.016, 0.274, 0.089, amber);
    body.box(4.36, 1.933, side * 0.845, 0.057, 0.484, 0.053, pale);
    body.pipe([4.361, 2.491, side * 0.96], [4.302, 2.736, side * 0.61], 0.025, dark);
    body.pipe([4.321, 2.731, side * 1.09], [4.321, 2.737, side * 0.153], 0.023, dark);
    body.pipe([4.356, 2.44, side * 1.25], [4.048, 3.714, side * 1.25], 0.04, dark);
    body.box(4.3, 1.18, side * 1.2, 0.26, 0.111, 0.31, iron);
    body.box(2.21, 0.913, side * 1.454, 0.56, 0.061, 0.241, silver);
    for (const x of [1.97, 2.38]) body.box(x, 0.88, side * 1.39, 0.052, 0.32, 0.247, iron);
    for (const y of [1.86, 3.48]) body.box(-3.719, y, side * 0.26, 0.247, 0.054, 0.071, steel);
    body.box(-4.146, 1.145, side * 1.116, 0.139, 0.302, 0.656, dark);
    body.box(-4.235, 1.161, side * 1.313, 0.048, 0.201, 0.156, amber);
    body.box(-4.233, 1.161, side * 1.091, 0.052, 0.195, 0.263, 0x9d2624);
    body.box(-4.233, 1.161, side * 0.883, 0.048, 0.196, 0.118, silver);
    body.box(-1.27, 1.175, side * 1.48, 5.091, 0.12, 0.068, green);
    for (let i = 0; i < 6; i++) body.box(-3.6 + i * 0.927, 1.19, side * 1.519, 0.24, 0.067, 0.024, amber);
    body.pipe([-3.38, 1.6, side * 1.278], [1.17, 1.6, side * 1.278], 0.065, iron);
    for (const x of [-3.29, -1.21, 1.04]) {
      body.pipe([x, 3.96, side * 0.44], [x, 4.32, side * 0.44], 0.032, steel);
      body.box(x, 1.47, side * 1.259, 0.074, 0.379, 0.18, steel);
    }
    body.pipe([-3.29, 4.32, side * 0.44], [1.04, 4.32, side * 0.44], 0.038, iron);
  }
  for (let i = 0; i < 5; i++) body.box(4.387, 1.755 + i * 0.106, 0, 0.042, 0.032, 1.444, steel);
  body.box(4.194, 3.14, 0, 0.044, 1.229, 0.068, dark, 0.245);
  body.box(4.501, 1.054, 0, 0.026, 0.176, 0.447, dark);
  body.box(4.511, 1.054, 0, 0.016, 0.143, 0.411, silver);
  body.box(4.36, 2.411, 0, 0.072, 0.088, 2.54, dark);
  body.box(4.005, 3.756, 0, 0.245, 0.076, 2.719, dark);
}

// The original tanker cab is solid. Shade the head restraints through
// the windscreen and quarter lights before reflecting the course sky.
export function tankerGlass() {
  const glass = new THREE.MeshStandardMaterial({ color: "#253540", roughness: 0.19, metalness: 0.12 });
  glass.onBeforeCompile = shader => {
    shader.vertexShader =
      "varying vec3 vCab;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvCab = position;");
    shader.fragmentShader =
      "varying vec3 vCab;\n" +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        /* glsl */ `
      float lateral = abs(vCab.z) > 1.36 ? abs(vCab.x - 2.44) : abs(abs(vCab.z) - 0.68);
      float rest = length(max(vec2(lateral - 0.064, vCab.y - 3.13), vec2(0.0)));
      float back = length(max(vec2(lateral - 0.195, vCab.y - 2.88), vec2(0.0)));
      float seat = 1.0 - smoothstep(0.090, 0.114, min(rest, back));
      float horizon = exp(-27.0 * (vCab.y - 3.29) * (vCab.y - 3.29));
      outgoingLight = outgoingLight * (0.50 + 0.50 * horizon) + vec3(0.016, 0.028, 0.041) * horizon;
      outgoingLight *= 1.0 - 0.85 * seat;
      #include <opaque_fragment>
    `
      );
  };
  return glass;
}

export function fitMaintenanceVehicle(name: Machine, node: ModelNode) {
  const body = new Panels();
  const keep: ModelPart[] = [];
  for (const part of node.parts) {
    const material = part.materialName;
    if (material === "Glass" || material === "Tire") {
      keep.push(part);
      continue;
    }
    const color =
      material === "PaintGreen"
        ? green
        : material === "PaintWhite"
          ? white
          : material === "SteelGrey"
            ? steel
            : material === "Lamp"
              ? 0x97241e
              : dark;
    body.add(part.geometry, color);
  }
  if (name === "HarrowTractor") keep.push(harrow(body));
  else tanker(body);
  for (const [x, y, offset, width, radius] of axles[name]) {
    body.pipe([x, y, -offset], [x, y, offset], 0.136, dark);
    for (const side of [-1, 1]) wheel(body, side, x, y, offset + width / 2, radius, name === "HarrowTractor");
  }
  node.parts = [...keep, body.finish("Coachwork")];
}
