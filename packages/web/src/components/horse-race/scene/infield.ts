import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { boundaryPoles } from "./courseBoundary";
import { POND } from "./environment";
import { createPondBank } from "./pondBank";
import { infieldGlass } from "./infieldGlass";
import { createChaseRail } from "./infieldRail";
import { cullByFootprint } from "./viewCulling";
import { DIRT_HALF_WIDTH, NAKAYAMA_DIRT } from "../../../utils/trackPath";
import { pavilion, pavilionEntrances, serviceBuildings, vergeCoverOffset, vergeCoverRuns } from "./infieldLayout";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { createConcreteMaterial } from "./props";
import type { CourseUniforms } from "./surfaceCommon";
import { computeVertexNormals } from "./vertexNormals";

// The roof terrace on the infield side, the low service buildings beyond it
// and the enclosure beside the maintenance loop. Distinct layers in the
// telephoto shots, but only two batches of opaque architecture.
export function createInfield(
  groundAt: (x: number, z: number) => number,
  uniforms: CourseUniforms,
  flora: THREE.Texture | null = null
) {
  const group = new THREE.Group();
  const unit = new THREE.BoxGeometry();
  const material = createConcreteMaterial(uniforms, { color: "#ffffff" });
  const rail = new THREE.MeshStandardMaterial({ roughness: 0.64 });
  const glass = infieldGlass(uniforms, groundAt);
  const windows: THREE.Matrix4[] = [];
  const pose = new THREE.Object3D();
  const matrices: THREE.Matrix4[] = [],
    colors: THREE.Color[] = [];
  const light = "#e0ddd2",
    fascia = "#c4c8bd",
    shadow = "#414c4e";
  const teal = "#36716a",
    green = "#305a49";
  const meshes: THREE.InstancedMesh[] = [];
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tint: string | typeof glass,
    yaw = 0,
    pitch = 0,
    roll = 0
  ) {
    pose.position.set(x, y, z);
    pose.rotation.set(pitch, yaw, roll, "YXZ");
    pose.scale.set(w, h, d);
    pose.updateMatrix();
    if (typeof tint !== "string") {
      windows.push(pose.matrix.clone());
      return;
    }
    matrices.push(pose.matrix.clone());
    colors.push(new THREE.Color(tint));
  }
  function flush(name: string, finish: THREE.Material) {
    const mesh = new THREE.InstancedMesh(unit, finish, matrices.length);
    mesh.name = name;
    matrices.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, colors[i]);
    });
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    cullByFootprint(mesh);
    meshes.push(mesh);
    group.add(mesh);
    matrices.length = colors.length = 0;
  }

  const { x, z, width, depth } = pavilion;
  const edge = z - depth / 2;
  const landingStart = (width * 15) / 40,
    landingEnd = (width * 16) / 40;
  const aluminium = "#87918c",
    reveal = "#454f50",
    sill = "#a2ada9";
  function guard(cx: number, cz: number, span: number, yaw = 0) {
    // Round cap, shaded return, two mid rails and a low kick plate.
    box(cx, 5.412, cz, span, 0.057, 0.111, light, yaw);
    box(cx, 5.348, cz, span, 0.08, 0.091, reveal, yaw);
    box(cx, 4.966, cz, span, 0.043, 0.065, aluminium, yaw);
    box(cx, 4.66, cz, span, 0.059, 0.075, sill, yaw);
    box(cx, 4.298, cz, span, 0.14, 0.113, reveal, yaw);
  }
  box(x, 1.79, z, width, 4.0, depth, "#303b3d");
  box(x, 0.32, z, width + 3, 0.68, depth + 3, "#aab1a8");
  box(x, 0.064, z, width + 3.06, 0.18, depth + 3.08, "#515954");
  box(x, 0.575, edge - 1.52, width + 3, 0.085, 0.045, "#69736e");
  box(x, 0.662, edge - 1.5, width + 3.1, 0.09, 0.19, sill);
  box(x, 3.71, z, width + 5, 0.4, depth + 5, "#bfc3bb");
  box(x, 4.02, z, width + 5.15, 0.22, depth + 5.15, teal);
  box(x, 4.18, z, width + 4.9, 0.1, depth + 4.9, fascia);
  box(x, 3.48, edge - 1.21, width + 4.8, 0.08, 2.45, shadow);
  box(x, 3.55, edge - 2.48, width + 5, 0.12, 0.15, green);
  box(x, 3.83, edge - 2.53, width + 5.06, 0.053, 0.083, light);
  box(x, 4.206, edge - 2.51, width + 5.04, 0.057, 0.11, aluminium);
  box(x, 0.65, edge - 0.91, width + 2, 0.09, 0.75, shadow);
  // Open stairwells at either end and a raised clerestory over the hall.
  for (const sign of [-1, 1]) {
    const tower = x + sign * (width / 2 - 5);
    box(tower, 3.8, z, 8.8, 7.8, 13, fascia);
    box(tower, 6.86, z, 9, 1.27, 13.2, glass);
    box(tower, 7.72, z, 9.9, 0.45, 14.2, light);
    box(tower, 7.99, z, 10.1, 0.14, 14.4, green);
    box(tower, 7.48, z, 9.85, 0.083, 14.17, reveal);
    box(tower, 6.23, z, 9.16, 0.092, 13.34, aluminium);
    box(tower, 6.12, z, 8.92, 0.11, 13.12, "#767e78");
    for (const end of [-1, 1]) {
      box(tower, 7.16, z + 6.65 * end, 9.06, 0.055, 0.09, sill);
      box(tower + 4.53 * end, 7.16, z, 0.09, 0.055, 13.33, sill);
      box(tower + 4.34 * end, 5.21, z - 6.58, 0.16, 2, 0.15, aluminium);
    }
    for (let j = -3; j <= 3; j++) box(tower + j * 1.22, 6.88, z - 6.63, 0.12, 1.26, 0.15, light);
    const sides = [edge - 4.94, edge - 2.64];
    for (let step = 0; step < 18; step++) {
      const rise = (4.23 * (step + 1)) / 18;
      const sx = tower - sign * (17.2 - step * 0.43);
      box(sx, (rise - 0.05) / 2, edge - 3.79, 0.43, rise - 0.05, 2.35, "#969f99");
      box(sx, rise - 0.0305, edge - 3.79, 0.48, 0.061, 2.4, "#bdc2ba");
      if (step % 3 === 0) {
        for (const rz of sides) box(sx, rise + 0.46, rz, 0.06, 0.98, 0.06, shadow);
      }
    }
    // Follow the rises on the exposed stair cheek. Keep the top of the
    // landing clear where the flight turns onto the public roof.
    box(tower - sign * 13.54, 1.95, edge - 4.96, 8.82, 0.18, 0.085, aluminium, 0, 0, sign * 0.5);
    for (const rz of sides) {
      box(tower - sign * 13.54, 2.77, rz, 8.86, 0.052, 0.085, shadow, 0, 0, sign * 0.5);
      box(tower - sign * 13.54, 3.16, rz, 8.86, 0.075, 0.085, shadow, 0, 0, sign * 0.5);
    }
    box(tower - sign * 13.54, 0.075, edge - 4.961, 7.69, 0.2, 0.055, "#59625e");
    // The landing begins after the last nosing. Return the deck railing
    // around its exposed sides, leaving one full bay as a passage.
    const outer = x + sign * landingEnd;
    const turn = tower - sign * (17.2 - 17 * 0.43 - 0.24);
    const length = Math.abs(outer - turn);
    box((turn + outer) / 2 + sign * 0.03, 4.08, edge - 3.73, length + 0.06, 0.3, 2.56, fascia);
    box((turn + outer) / 2, 3.871, edge - 4.82, length + 0.12, 0.14, 0.3, reveal);
    box(outer - sign * 0.11, 1.97, edge - 3.65, 0.34, 3.97, 2.54, "#858f8a");
    box(outer - sign * 0.11, 0.12, edge - 3.65, 0.41, 0.34, 2.66, reveal);
    box(turn, 4.77, edge - 2.64, 0.079, 1.1, 0.079, shadow);
    for (const px of [turn, (turn + outer) / 2, outer]) {
      box(px, 4.81, edge - 4.94, 0.079, 1.18, 0.079, shadow);
    }
    box(outer, 4.81, edge - 3.64, 0.079, 1.18, 0.079, shadow);
    guard((turn + outer) / 2, edge - 4.94, length + 0.08);
    guard(outer, edge - 3.635, 2.61, Math.PI / 2);
    const wing = width / 2 - landingEnd;
    guard(outer + (sign * wing) / 2, edge - 2.33, wing);
  }
  box(x, 5.22, z + 3, width - 32, 2.03, 7.9, glass);
  box(x, 6.39, z + 3, width - 30, 0.31, 8.8, fascia);
  box(x, 6.59, z + 3, width - 29.8, 0.11, 8.98, teal);
  box(x, 6.21, z - 1.31, width - 30.2, 0.1, 0.31, reveal);
  box(x, 5.91, z - 1.01, width - 32, 0.064, 0.11, aluminium);
  box(x, 4.44, z - 1.01, width - 32, 0.34, 0.12, "#59625e");
  for (let i = 0; i <= 40; i++) {
    const dx = width * (i / 40 - 0.5);
    box(x + dx, 2.08, edge - 0.65, 0.31, 3, 0.49, "#a1aba8");
    box(x + dx, 0.816, edge - 0.65, 0.36, 0.26, 0.56, "#65716d");
    box(x + dx, 3.027, edge - 0.72, 0.37, 0.49, 0.68, "#6c7b78");
    if (i < 40) {
      const door = pavilionEntrances.some(px => Math.abs(px - x - dx - 1.45) < 0.01);
      box(x + dx + 1.45, 1.94, edge - 0.02, 2.78, 2.47, 0.06, glass);
      box(x + dx + 1.45, 1.88, edge - 0.09, 0.065, 2.43, 0.07, aluminium);
      box(x + dx + 1.45, door ? 2.79 : 2.62, edge - 0.09, 2.78, 0.07, 0.07, sill);
      box(x + dx + 1.45, door ? 0.69 : 0.73, edge - 0.25, 2.78, door ? 0.052 : 0.092, 0.5, reveal);
      box(x + dx + 1.45, 3.06, edge - 0.58, 2.7, 0.32, 0.13, i % 8 < 4 ? teal : "#808f86");
      box(x + dx + 1.45, 3.26, edge - 1.01, 2.78, 0.06, 0.9, shadow);
      box(x + dx, 3.22, edge - 1.49, 0.12, 0.2, 2.04, "#758480");
      if (i % 4 === 0) {
        // Rainwater head and the downpipe on the outside face of a pier.
        box(x + dx, 1.917, edge - 0.967, 0.118, 2.49, 0.14, reveal);
        box(x + dx, 3.075, edge - 1.09, 0.23, 0.25, 0.26, aluminium);
      }
    }
    box(x + dx, 4.81, edge - 2.33, 0.079, 1.18, 0.079, shadow);
    if (Math.abs(dx) < 41) box(x + dx, 5.27, z - 0.99, 0.14, 1.94, 0.24, light);
  }
  guard(x, edge - 2.33, 2 * landingStart);

  // Five pairs of glazed doors serve the raised concourse. Keep the
  // three treads and their nosings in the same batch as the fourth riser.
  for (const door of pavilionEntrances) {
    box(door, 2.89, edge - 1.56, 3.67, 0.15, 3.19, shadow);
    box(door, 3.02, edge - 1.57, 3.76, 0.17, 3.31, green);
    box(door, 3.13, edge - 1.57, 3.82, 0.06, 3.38, sill);
    box(door, 2.78, edge - 3.03, 2.27, 0.07, 0.12, "#e6e1cb");
    box(door, 0.801, edge - 0.136, 1.87, 0.19, 0.05, aluminium);
    box(door, 1.57, edge - 0.14, 2.68, 0.086, 0.035, "#79a79b");
    for (const side of [-1, 1]) {
      box(door + side * 0.96, 1.74, edge - 0.12, 0.084, 2.09, 0.11, reveal);
      box(door + side * 0.114, 1.53, edge - 0.192, 0.048, 0.57, 0.11, light);
      box(door + side * 1.45, 2.69, edge - 1.67, 0.12, 0.097, 1.98, aluminium, 0, 0.19);
      box(door + side * 1.48, 0.205, edge - 2.08, 0.14, 0.53, 1.2, fascia);
    }
    for (let i = 0; i < 3; i++) {
      const top = (i + 1) * 0.165,
        rim = edge - 1.5 - (3 - i) * 0.39;
      box(door, (top - 0.08) / 2, rim + 0.195, 2.88, top + 0.08, 0.39, "#747d76");
      box(door, top - 0.018, rim, 2.84, 0.036, 0.058, light);
    }
  }

  // Light tensile shade canopies over the end bays. A dark soffit and slim
  // rafters keep their outline legible at long focal lengths.
  for (const side of [-1, 1]) {
    for (let j = 0; j < 4; j++) {
      const centre = x + side * (18 + 8 * j);
      for (const sign of [-1, 1]) {
        box(centre + sign * 1.98, 8.14, edge + 2.3, 4.17, 0.16, 8.3, light, 0, -0.03, -sign * 0.27);
        box(centre + sign * 1.98, 7.98, edge - 1.71, 4.12, 0.1, 0.12, shadow, 0, 0, -sign * 0.27);
        box(centre + sign * 1.99, 7.991, edge + 1.89, 4.12, 0.12, 0.11, aluminium, 0, 0, -sign * 0.27);
        box(centre + sign * 3.41, 7.414, edge - 1.425, 1.32, 0.1, 0.116, aluminium, 0, 0, -sign * 0.64);
      }
      box(centre, 8.566, edge + 2.28, 0.13, 0.12, 8.26, aluminium, 0, -0.03);
      box(centre, 7.49, edge - 1.42, 8.06, 0.121, 0.141, "#71847f");
      box(centre, 8.016, edge - 1.42, 0.096, 1.066, 0.122, aluminium);
      box(centre - side * 4, 5.92, edge - 1.42, 0.145, 3.58, 0.145, light);
      box(centre, 5.98, edge + 5.62, 0.15, 3.62, 0.15, light);
    }
    box(x + side * 46, 5.92, edge - 1.42, 0.145, 3.58, 0.145, light);
  }
  for (const [cx, cz, span] of serviceBuildings) {
    box(cx, 1.44, cz, span, 3.32, 8, "#b3b5a8");
    box(cx, 0.14, cz, span + 0.12, 0.54, 8.14, "#535653");
    const bays = Math.round(span / 3.9),
      pitch = span / bays;
    for (const sign of [-1, 1]) {
      const lip = cz + sign * 4.04;
      box(cx, 3.65, cz + sign * 2.35, span + 1.63, 0.26, 4.89, sign < 0 ? "#637574" : "#546867", 0, sign * 0.235);
      box(cx, 2.84, lip, span + 0.31, 0.42, 0.27, shadow);
      box(cx, 3.02, cz + sign * 4.7, span + 1.52, 0.19, 0.2, fascia);
      box(cx, 2.884, cz + sign * 4.68, span + 1.55, 0.084, 0.19, reveal);
      box(cx, 0.39, lip, span, 0.09, 0.17, "#696b68");
      for (let i = 0; i < bays; i++) {
        const bx = cx + (i + 0.5 - bays / 2) * pitch;
        // Folded standing seams run down the pitch, not across the roof.
        box(bx - pitch / 2, 3.782, cz + sign * 2.38, 0.054, 0.057, 4.73, "#485e5c", 0, sign * 0.235);
        box(bx - pitch / 2, 1.52, lip, 0.24, 3.05, 0.35, light);
        if (i % 5 === 1 || i === bays - 1) {
          // Recessed sliding doors and the rain hoods over the loading bays.
          box(bx, 1.35, lip, pitch - 0.36, 2.7, 0.13, shadow);
          box(bx, 1.26, lip + sign * 0.09, pitch - 0.73, 2.44, 0.15, i % 2 ? "#748584" : "#667379");
          box(bx, 2.79, lip + sign * 0.73, pitch, 0.14, 1.61, "#717977", 0, sign * 0.165);
          // Roller door sections, drain lip, side guides and hood shadow.
          for (let row = 1; row < 6; row++) {
            box(bx, row * 0.407, lip + sign * 0.165, pitch - 0.73, 0.031, 0.027, reveal);
          }
          box(bx, 0.089, lip + sign * 0.182, pitch - 0.67, 0.123, 0.078, shadow);
          box(bx, 2.47, lip + sign * 0.19, pitch - 0.63, 0.185, 0.16, reveal);
          for (const side of [-1, 1]) {
            box(bx + (side * (pitch - 0.73)) / 2, 1.24, lip + sign * 0.161, 0.087, 2.48, 0.16, aluminium);
          }
        } else {
          box(bx, 1.9, lip, pitch - 0.48, 1.49, 0.12, glass);
          box(bx, 1.9, lip + sign * 0.07, 0.12, 1.5, 0.12, light);
          box(bx, 1.12, lip, pitch - 0.31, 0.14, 0.42, fascia);
        }
      }
      // A return wall closes the gable. Narrow the panels to the ridge.
      for (let i = 0; i < 6; i++)
        box(cx + sign * (span / 2 - 0.31), 3.18 + i * 0.18, cz, 0.62, 0.19, 7.7 - i * 1.26, fascia);
      box(cx + (sign * span) / 2, 1.96, cz, 0.25, 1.53, 4.71, glass);
      for (const offset of [-0.79, 0.79]) {
        box(cx + sign * (span / 2 + 0.13), 1.96, cz + offset, 0.11, 1.55, 0.092, light);
      }
      box(cx + sign * (span / 2 + 0.12), 1.138, cz, 0.29, 0.13, 4.98, sill);
      box(cx + sign * (span / 2 + 0.13), 3.29, cz, 0.12, 0.49, 1.89, reveal);
    }
    box(cx, 4.28, cz, span + 1.78, 0.18, 0.36, "#829492");
    for (let i = 4; i < span; i += 10.5) {
      box(cx - span / 2 + i, 4.36, cz, 1.28, 0.86, 1.28, shadow);
      for (const y of [4.32, 4.49, 4.66]) {
        box(cx - span / 2 + i, y, cz, 1.39, 0.067, 1.39, "#758583");
      }
      box(cx - span / 2 + i, 4.81, cz, 1.47, 0.18, 1.49, fascia);
    }
  }
  flush("Nakayama infield terrace", material);
  for (const window of windows) {
    const x = window.elements[12];
    const shaded = 0.6 + 0.18 * Math.sin(0.69 * x) + 0.17 * Math.sin(7.4 * x);
    matrices.push(window);
    colors.push(new THREE.Color("#56747b").multiplyScalar(shaded));
  }
  flush("Infield glazing", glass);

  const chase = createChaseRail(groundAt, uniforms);
  const covers = createVergeCovers(groundAt, uniforms);
  const bank = createPondBank(POND, groundAt, uniforms, flora);
  cullByFootprint(covers);
  group.add(chase, covers, bank);

  // A small number of utility poles and sagging wires separate the
  // greenery from the houses. The lines terminate at each open gateway.
  const poles = boundaryPoles();
  for (let i = 0; i < poles.length; i++) {
    const p = poles[i],
      q = poles[i + 1];
    const baseY = groundAt(p.x, p.z);
    const top = baseY + p.height;
    const yaw = Math.atan2(-p.dirZ, p.dirX);
    box(p.x, baseY + p.height / 2, p.z, 0.21, p.height + 0.24, 0.21, "#746f67", yaw);
    box(p.x, top - 0.36, p.z, 0.12, 0.12, 2.64, "#56544e", yaw);
    for (const d of [-1.19, 0.86, 1.16]) {
      box(p.x - d * p.dirZ, top - 0.19, p.z + d * p.dirX, 0.14, 0.26, 0.14, "#979995", yaw);
    }
    if (i % 3 === 1) {
      box(p.x, top - 1.36, p.z, 1.13, 0.13, 0.88, "#444747", yaw);
      box(p.x + p.dirX * 0.35, top - 0.93, p.z + p.dirZ * 0.35, 0.47, 0.73, 0.41, "#888986", yaw);
    }
    if (!q || q.s - p.s > 32) continue;
    const dx = q.x - p.x,
      dz = q.z - p.z;
    const span = Math.hypot(dx, dz) / 6;
    const other = groundAt(q.x, q.z) + q.height;
    const heightAt = (t: number) => top + (other - top) * t - 2.35 * t * (1 - t);
    for (let j = 0; j < 6; j++) {
      const f = (j + 0.5) / 6,
        a = heightAt(j / 6),
        b = heightAt((j + 1) / 6);
      box(
        p.x + dx * f,
        (a + b) / 2 - 0.81,
        p.z + dz * f,
        span + 0.04,
        0.052,
        0.052,
        "#434545",
        Math.atan2(-dz, dx),
        0,
        Math.atan2(b - a, span)
      );
    }
  }
  flush("Boundary utility lines", rail);
  return {
    group,
    dispose() {
      chase.dispose();
      chase.geometry.dispose();
      chase.material.dispose();
      for (const resource of [
        ...meshes,
        unit,
        material,
        glass,
        rail,
        covers.geometry,
        covers.material,
        bank.geometry,
        bank.material,
      ])
        resource.dispose();
    },
  };
}

// The covers between the two home rails lie on the grade with one edge
// rolled back. Build a single strip mesh with strapped folds and dark
// contact edges, allowing for gaps at the course crossings.
function createVergeCovers(groundAt: (x: number, z: number) => number, uniforms: CourseUniforms) {
  // The unused covers are tied up in narrow rolls against the back of
  // the rail. Turn the edges under to meet the sloping turf on both sides.
  const profile = [
    [0.81, -0.085, 0.21],
    [0.855, 0.027, 0.36],
    [0.892, 0.127, 0.61],
    [0.936, 0.195, 0.84],
    [1.015, 0.22, 1.09],
    [1.076, 0.211, 1.01],
    [1.151, 0.124, 0.91],
    [1.18, 0.037, 0.46],
    [1.247, 0.05, 0.8],
    [1.38, 0.045, 0.98],
    [1.41, 0.022, 0.58],
    [1.44, -0.081, 0.29],
  ];
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const rows = profile.length;
  const cloth = new THREE.Color("#4b5043"),
    faded = new THREE.Color("#737462");
  const webbing = new THREE.Color("#67634d"),
    panel = new THREE.Color();
  for (const [from, to] of vergeCoverRuns) {
    const sections = Math.ceil((to - from) / 2.7);
    // Keep the openings fixed but allow for slack between hand-tied
    // straps. Closely spaced rings keep each belt a few centimetres wide.
    const knots = Array.from({ length: sections + 1 }, (_, i) => {
      const station = THREE.MathUtils.lerp(from, to, i / sections);
      const s =
        i === 0 || i === sections
          ? station
          : station + 0.19 * Math.sin(station * 1.41) + 0.08 * Math.cos(station * 2.29);
      // The scenery lookup uses the nearest three-metre survey point.
      // Draping each fold onto that sample creates visible steps on the
      // uphill straight. Seat both sides at each tie, then span the grade.
      const p = NAKAYAMA_DIRT.pointAt(s, -DIRT_HALF_WIDTH - vergeCoverOffset);
      const near = groundAt(p.x - 0.3 * p.dirZ, p.z + 0.3 * p.dirX);
      const far = groundAt(p.x + 0.3 * p.dirZ, p.z - 0.3 * p.dirX);
      return { s, y: (near + far) / 2, slope: (far - near) / 0.6 };
    });
    const section = [0, 0.011, 0.017, 0.057, 0.17, 0.34, 0.51, 0.68, 0.84, 0.943, 0.983, 0.989];
    const count = sections * section.length;
    for (let i = 0; i <= count; i++) {
      const segment = Math.min(sections - 1, Math.floor(i / section.length));
      const t = i === count ? 1 : section[i % section.length];
      const a = knots[segment],
        b = knots[segment + 1];
      const s = THREE.MathUtils.lerp(a.s, b.s, t);
      const bed = THREE.MathUtils.lerp(a.y, b.y, t);
      const slope = THREE.MathUtils.lerp(a.slope, b.slope, t);
      const p = NAKAYAMA_DIRT.pointAt(s, -DIRT_HALF_WIDTH);
      const end = THREE.MathUtils.smoothstep(Math.min(to - s, s - from), 0, 0.19);
      const slack = Math.min(t, 1 - t);
      const tie = slack < 0.013;
      const roll =
        (0.8 + 0.1 * THREE.MathUtils.smoothstep(slack, 0, 0.12)) *
        (0.94 + 0.038 * Math.sin(s * 0.76) + 0.025 * Math.cos(s * 2.1));
      // The upper folds bleach in the sun. The tied ends and lower
      // pleats gather dust, leaving a darker edge against the grass.
      const exposure = 0.52 + 0.29 * Math.sin(s * 0.87) + 0.19 * Math.cos(s * 2.19);
      const base = positions.length / 3;
      profile.forEach(([d, height, light], j) => {
        const fold = Math.sin(s * 7.86 + d * 3.1) * Math.cos(s * 1.3 + d * 4.5);
        const offset = vergeCoverOffset + 0.69 * (d - 1.015) + 0.023 * Math.sin(s * 0.88) + 0.006 * fold;
        const x = p.x + p.dirZ * offset,
          z = p.z - p.dirX * offset;
        const rise = (height * roll * 0.62 + 0.004 * fold) * end - 0.078 * (1 - end) - 0.014;
        positions.push(x, bed + (offset - vergeCoverOffset) * slope + rise, z);
        const raised = THREE.MathUtils.smoothstep(rise, 0.004, 0.084);
        const shade = light * (0.91 + 0.33 * fold + 0.17 * Math.sin(s * 1.55)) * THREE.MathUtils.lerp(0.34, 1, raised);
        const color = tie && j < 8 ? webbing : panel.copy(cloth).lerp(faded, exposure * raised);
        colors.push(color.r * shade, color.g * shade, color.b * shade);
        const k = base + j;
        if (i < count && j + 1 < rows) indices.push(k, k + rows, k + 1, k + 1, k + rows, k + rows + 1);
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  computeVertexNormals(geometry);
  const fabric = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 });
  fabric.onBeforeCompile = shader => {
    centroidColors(shader);
    Object.assign(shader.uniforms, noise3DUniform(), { uWetness: uniforms.uWetness });
    shader.vertexShader =
      "centroid varying vec3 vCover;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvCover = position;");
    shader.fragmentShader =
      NOISE3D_GLSL +
      "centroid varying vec3 vCover; uniform float uWetness;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        // Longitudinal creases break up around the compressed ties.
        vec3 cloth = noise3(vCover * vec3(0.14, 1.16, 0.84)).rgb - 0.5;
        float detail = 1.0 - smoothstep(0.012, 0.075, length(fwidth(vCover)));
        float thread = noise3(vCover * 2.71).g - 0.5;
        float hem = dot(cloth, vec3(0.81, 0.26, -0.32));
        diffuseColor.rgb *= (1.0 + hem * 0.69 + thread * detail * 0.49) * (1.0 - 0.38 * uWetness);
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        vec3 across = dFdx(-vViewPosition), along = dFdy(-vViewPosition);
        vec3 tx = cross(along, normal), ty = cross(normal, across);
        float det = dot(across, tx);
        float h = (0.012 * hem + 0.0014 * thread) * detail;
        normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * (tx * dFdx(h) + ty * dFdy(h)));
      `
        );
  };
  const covers = new THREE.Mesh(geometry, fabric);
  covers.name = "Dirt verge";
  covers.castShadow = covers.receiveShadow = true;
  return covers;
}
