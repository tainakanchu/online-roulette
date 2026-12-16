import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { ModelNode, ModelPart } from "./models";

const rearAxle = -2.36,
  frontAxle = 2.65;
const halfTrack = 0.959,
  hub = 0.444;
export const transportContacts = [rearAxle, frontAxle].flatMap(x =>
  [-halfTrack, halfTrack].map(z => new THREE.Vector3(x, 0, z))
);

// Roll the shoulder around the rim and flatten the tread under load.
function truckTire(side: number) {
  const profile = [
    [0, -0.116],
    [0.397, -0.126],
    [0.445, -0.113],
    [0.46, -0.092],
    [0.46, 0.092],
    [0.445, 0.113],
    [0.418, 0.129],
    [0.362, 0.144],
    [0.311, 0.131],
    [0.286, 0.135],
    [0.264, 0.111],
  ];
  const tire = new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(r, z)),
    32
  );
  tire.rotateX((side * Math.PI) / 2);
  const position = tire.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) + hub;
    position.setY(i, Math.max(0, y) - hub);
    const bulge = 1 + 0.086 * (1 - THREE.MathUtils.smoothstep(y, 0, 0.19));
    position.setZ(i, position.getZ(i) * bulge);
  }
  return tire;
}

// The access road climbs out of the dirt-course cutting. Use the grade
// between the axles so the front and rear tires share the same contact plane.
export function seatHorseTransport(matrix: THREE.Matrix4, height: (x: number, z: number) => number) {
  const at = (distance: number) => {
    const point = new THREE.Vector3(distance, 0, 0).applyMatrix4(matrix);
    return height(point.x, point.z);
  };
  const rear = at(rearAxle),
    front = at(frontAxle);
  const grade = (front - rear) / (frontAxle - rearAxle);
  matrix.multiply(new THREE.Matrix4().makeRotationZ(Math.atan(grade)));
  matrix.elements[13] = rear - rearAxle * grade - 0.005;
}

// Two-axle cab-over horsebox, metres. +X is the front, Y=0 the road.
// All fittings are baked into the same few draws as the body and chassis.
export function horseTransport(): ModelNode {
  const batches = new Map<string, THREE.BufferGeometry[]>();
  const parts: ModelPart[] = [];
  const paint = "#dde2dc",
    stripe = "#255a40",
    seal = "#191f24",
    shadow = "#10151a";
  const satin = "#919898",
    bright = "#d0d6d2",
    iron = "#444d51";
  const up = new THREE.Vector3(0, 1, 0);
  const add = (shape: THREE.BufferGeometry, color: string, x: number, y: number, z: number, name = "Coachwork") => {
    const geometry = shape.index ? shape.toNonIndexed() : shape;
    if (geometry !== shape) shape.dispose();
    geometry.translate(x, y, z);
    geometry.deleteAttribute("uv");
    const base = new THREE.Color(color);
    const positions = geometry.getAttribute("position");
    const colours = new THREE.BufferAttribute(new Float32Array(positions.count * 3), 3);
    for (let i = 0; i < positions.count; i++) {
      // Road grime and the shade beneath the overhanging sill.
      const y = positions.getY(i);
      const shade =
        name === "Tire"
          ? (0.42 + 0.58 * THREE.MathUtils.smoothstep(y, 0, 0.18)) *
            (1 - 0.78 * THREE.MathUtils.smoothstep(y, 0.55, 0.9))
          : 0.58 + 0.42 * THREE.MathUtils.smoothstep(y, 0, 1.38);
      colours.setXYZ(i, base.r * shade, base.g * shade, base.b * shade);
    }
    geometry.setAttribute("color", colours);
    if (!batches.has(name)) batches.set(name, []);
    batches.get(name)!.push(geometry);
  };
  function box(
    x: number,
    y: number,
    z: number,
    d: number,
    h: number,
    w: number,
    color: string,
    radius = 0,
    name?: string
  ) {
    const g = radius ? new RoundedBoxGeometry(d, h, w, 1, radius) : new THREE.BoxGeometry(d, h, w);
    add(g, color, x, y, z, name);
  }
  function strut(a: number[], b: number[], r: number, color: string) {
    const start = new THREE.Vector3().fromArray(a);
    const end = new THREE.Vector3().fromArray(b);
    const mid = start.clone().lerp(end, 0.5);
    const g = new THREE.CylinderGeometry(r, r, start.distanceTo(end), 7);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, end.sub(start).normalize()));
    add(g, color, mid.x, mid.y, mid.z);
  }
  function pane(points: number[]) {
    const glass = new THREE.BufferGeometry();
    glass.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    glass.setIndex([0, 1, 2, 0, 2, 3]);
    glass.computeVertexNormals();
    add(glass, "#ffffff", 0, 0, 0, "CabGlass");
  }

  // Chassis, running gear and the loading ramp at the tail.
  box(-0.04, 0.61, 0, 7.44, 0.35, 1.67, shadow);
  box(-1.1, 2.15, 0, 5.54, 2.46, 2.33, paint, 0.115);
  box(-3.89, 1.88, 0, 0.08, 2.01, 2.16, stripe);
  box(-3.89, 0.49, 0, 0.18, 0.17, 2.23, satin);
  box(-3.989, 0.493, 0, 0.026, 0.143, 0.349, "#254837");
  for (let i = 0; i < 7; i++) box(-3.94, 1.01 + i * 0.29, 0, 0.026, 0.032, 2.07, iron);
  for (const x of [rearAxle, frontAxle]) {
    box(x, 0.43, 0, 0.2, 0.18, 2, seal);
    for (const side of [-1, 1]) {
      const wheel = (offset: number, radius: number, depth: number, color: string, name?: string) =>
        add(
          new THREE.CylinderGeometry(radius, radius, depth, 24).rotateX(Math.PI / 2),
          color,
          x,
          hub,
          side * offset,
          name
        );
      box(x - 0.51, 0.45, side * 0.96, 0.04, 0.52, 0.34, seal);
      // Recessed wheel dish, rolled rim, vent holes and hub bolts.
      add(truckTire(side), "#333539", x, hub, side * halfTrack, "Tire");
      wheel(1.081, 0.276, 0.055, iron, "Brightwork");
      wheel(1.111, 0.225, 0.018, satin, "Brightwork");
      wheel(1.127, 0.119, 0.055, bright, "Brightwork");
      wheel(1.159, 0.075, 0.026, iron, "Brightwork");
      add(new THREE.TorusGeometry(0.25, 0.018, 5, 24), bright, x, 0.444, side * 1.11, "Brightwork");
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const u = Math.sin(angle),
          v = Math.cos(angle);
        add(
          new THREE.CylinderGeometry(0.034, 0.034, 0.009, 8).rotateX(Math.PI / 2),
          seal,
          x + u * 0.183,
          0.444 + v * 0.183,
          side * 1.121
        );
        add(
          new THREE.CylinderGeometry(0.014, 0.014, 0.013, 6).rotateX(Math.PI / 2),
          iron,
          x + u * 0.096,
          0.444 + v * 0.096,
          side * 1.155
        );
      }
      add(new THREE.TorusGeometry(0.488, 0.045, 6, 20, Math.PI), iron, x, 0.444, side * 1.116);
    }
  }

  // Gasketed stall vents, side access door, skirt, tie rails and marker lights.
  for (const side of [-1, 1]) {
    const skin = new THREE.PlaneGeometry(5.39, 2.27);
    if (side < 0) skin.rotateY(Math.PI);
    // More than one depth-buffer step at the 200 m television lens.
    skin.translate(-1.1, 2.15, 1.178 * side);
    parts.push({
      geometry: skin,
      materialName: side < 0 ? "LiveryFrontU0" : "LiveryFrontU1",
      color: new THREE.Color(),
    });
    box(-1.1, 0.94, side * 1.12, 5.43, 0.11, 0.12, iron);
    box(-1.1, 3.29, side * 1.15, 5.42, 0.043, 0.05, satin);
    for (const x of [-3.79, 1.58]) box(x, 2.14, side * 1.15, 0.041, 2.3, 0.055, satin);
    for (const x of [-3.12, -1.86, -0.6, 0.66]) {
      box(x, 2.86, side * 1.169, 0.93, 0.41, 0.066, seal, 0.03);
      box(x, 2.86, side * 1.201, 0.85, 0.34, 0.014, "#31454c", 0, "Brightwork");
      for (const dx of [-0.235, 0, 0.235]) box(x + dx, 2.86, side * 1.214, 0.017, 0.34, 0.015, satin);
      box(x, 3.084, side * 1.18, 0.98, 0.032, 0.12, satin);
    }
    for (const x of [0.31, 1.34]) box(x, 1.81, side * 1.188, 0.018, 1.56, 0.01, iron);
    box(0.54, 1.91, side * 1.195, 0.21, 0.054, 0.033, satin);
    box(-0.56, 0.657, side * 0.91, 1.66, 0.43, 0.35, iron, 0.04);
    box(-3.746, 0.606, side * 0.68, 0.292, 0.255, 0.074, iron);
    for (const x of [-1.42, 0.18, 1.46]) box(x, 0.64, side * 1.059, 0.067, 0.52, 0.058, iron);
    for (const h of [0.39, 0.62]) box(-0.03, h, side * 1.102, 3.48, 0.073, 0.07, satin);
    for (const x of [-3.62, -1.19, 1.36]) box(x, 0.98, side * 1.18, 0.103, 0.057, 0.022, "#d58a37");
    box(-3.86, 0.79, side * 1.01, 0.18, 0.16, 0.31, "#86292b");
    box(-3.956, 0.81, side * 0.948, 0.025, 0.09, 0.088, "#c57e30");
    box(-3.936, 1.89, side * 1.05, 0.047, 1.89, 0.047, satin);
    for (const y of [1.23, 2.61]) box(-3.97, y, side * 1.051, 0.045, 0.057, 0.119, bright);
  }

  // Open cab. The glazing sits between the pillars with real seats, a dash
  // and steering column behind it, so the interior moves in parallax.
  box(2.73, 1.22, 0, 2.038, 0.646, 2.19, paint, 0.085);
  box(2.73, 1.253, 0, 2.034, 0.175, 2.207, stripe, 0.045);
  box(1.85, 1.96, 0, 0.26, 1.22, 2.15, paint, 0.065);
  box(1.99, 2.03, 0, 0.04, 1.09, 2.03, iron);
  box(2.61, 2.589, 0, 1.79, 0.15, 2.18, paint, 0.073);
  box(2.68, 2.504, 0, 1.58, 0.063, 2.1, seal, 0.027);
  // Curved roof fairing rising to the height of the horsebox.
  add(new RoundedBoxGeometry(1.25, 0.24, 1.91, 2, 0.118).rotateZ(-0.39), paint, 2.28, 2.91, 0);
  const spoiler = new THREE.Shape();
  spoiler.moveTo(1.775, 2.61);
  spoiler.lineTo(1.775, 3.152);
  spoiler.lineTo(2.927, 2.669);
  spoiler.lineTo(2.927, 2.61);
  spoiler.closePath();
  add(new THREE.ExtrudeGeometry(spoiler, { depth: 1.76, bevelEnabled: false }), "#adb8b7", 0, 0, -0.88);
  box(2.78, 1.539, 0, 1.63, 0.044, 2.079, "#313941");
  box(3.33, 1.589, 0, 0.64, 0.172, 2.1, seal, 0.058);
  box(3.2, 1.703, 0.61, 0.39, 0.128, 0.61, "#222b30", 0.054);
  box(3.42, 2.391, 0, 0.082, 0.11, 0.35, seal, 0.033);
  pane([3.696, 1.535, -1.028, 3.416, 2.513, -1.028, 3.416, 2.513, 1.028, 3.696, 1.535, 1.028]);
  for (const side of [-1, 1]) {
    const z = 1.048 * side;
    pane([1.964, 1.53, z, 3.69, 1.53, z, 3.416, 2.513, z, 1.964, 2.513, z]);
    strut([3.68, 1.516, z], [3.42, 2.56, z], 0.067, paint);
    strut([3.374, 1.51, z], [3.256, 2.51, z], 0.017, seal);
    box(2.68, 1.554, z, 1.73, 0.034, 0.085, seal);
    box(2.55, 1.589, side * 0.619, 0.587, 0.123, 0.623, "#323b41", 0.047);
    box(2.28, 1.74, side * 0.619, 0.24, 0.68, 0.623, seal, 0.105);
    box(2.39, 1.831, side * 0.619, 0.057, 0.356, 0.441, "#30383f", 0.024);
    box(2.28, 2.134, side * 0.619, 0.204, 0.285, 0.457, seal, 0.077);
    box(2.14, 1.433, side * 1.107, 0.26, 0.062, 0.028, seal);
    box(1.958, 1.22, side * 1.109, 0.014, 0.6, 0.014, iron);
    box(1.941, 0.69, side * 0.924, 0.39, 0.42, 0.32, seal);
    for (const y of [0.41, 0.65]) box(1.95, y, side * 0.997, 0.41, 0.051, 0.32, satin);
    strut([3.486, 1.59, z], [3.57, 1.88, 1.328 * side], 0.023, seal);
    strut([3.39, 2.46, z], [3.57, 2.159, 1.328 * side], 0.019, seal);
    box(3.57, 2.015, 1.328 * side, 0.162, 0.401, 0.17, seal, 0.057);
    box(3.491, 2.015, 1.328 * side, 0.016, 0.314, 0.129, satin, 0, "Brightwork");
  }
  strut([3.34, 1.47, 0.62], [2.939, 1.785, 0.62], 0.038, iron);
  add(new THREE.TorusGeometry(0.211, 0.021, 6, 20).rotateX(Math.PI / 2).rotateZ(0.62), seal, 2.94, 1.785, 0.62);
  for (const z of [-0.67, 0.2]) {
    strut([3.752, 1.521, z], [3.678, 1.706, z + 0.316], 0.013, shadow);
    strut([3.661, 1.76, z - 0.19], [3.678, 1.694, z + 0.527], 0.016, seal);
  }

  // Stacked radiator louvers, inset lights and the lower bumper grille.
  box(3.492, 0.765, 0, 0.499, 0.443, 2.139, paint, 0.073);
  box(3.554, 0.452, 0, 0.456, 0.237, 2.208, satin, 0.062, "Brightwork");
  box(3.789, 0.451, 0, 0.029, 0.12, 1.48, shadow);
  box(3.817, 0.497, 0, 0.021, 0.175, 0.355, "#254837");
  for (const z of [-0.129, -0.064, 0.064, 0.129]) box(3.83, 0.47, z, 0.009, 0.055, 0.027, bright);
  box(3.765, 0.976, 0, 0.047, 0.575, 1.35, seal, 0.021);
  for (let i = 0; i < 11; i++) box(3.79, 0.973, 0.12 * (i - 5), 0.011, 0.542, 0.023, iron);
  add(new THREE.TorusGeometry(0.083, 0.016, 6, 14).rotateY(Math.PI / 2), bright, 3.834, 1.071, 0, "Brightwork");
  for (let i = 0; i < 5; i++) box(3.794, 0.731 + i * 0.12, 0, 0.042, 0.028, 1.296, bright, 0, "Brightwork");
  for (const side of [-1, 1]) {
    box(3.468, 2.601, side * 0.923, 0.073, 0.042, 0.137, "#bb7c30");
    for (let i = 0; i < 3; i++) box(3.747, 1.407 + i * 0.037, side * 0.764, 0.02, 0.016, 0.408, iron);
    box(3.748, 0.866, side * 0.881, 0.083, 0.376, 0.391, iron, 0.038);
    box(3.789, 0.871, side * 0.881, 0.035, 0.268, 0.339, bright, 0.016, "Brightwork");
    for (const dz of [-0.076, 0.076]) {
      add(
        new THREE.CylinderGeometry(0.062, 0.062, 0.012, 12).rotateZ(Math.PI / 2),
        satin,
        3.811,
        0.872,
        side * (0.882 + dz),
        "Brightwork"
      );
      add(
        new THREE.CylinderGeometry(0.045, 0.045, 0.009, 12).rotateZ(Math.PI / 2),
        "#fffbe6",
        3.819,
        0.872,
        side * (0.882 + dz),
        "Brightwork"
      );
    }
    box(3.798, 1.017, side * 0.89, 0.037, 0.061, 0.296, "#c57e30");
  }
  for (const [materialName, elements] of batches) {
    const geometry = mergeGeometries(elements)!;
    parts.push({ geometry, materialName, color: new THREE.Color() });
    for (const element of elements) element.dispose();
  }
  return { parts, origin: new THREE.Vector3() };
}
