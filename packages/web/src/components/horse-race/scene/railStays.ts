import * as THREE from "three";
import { nearestCoursePoint } from "../../../utils/trackPath";
import type { TrackSurface } from "../../../utils/raceCourse";

type GroundLevel = (x: number, z: number) => number;
// The kickers run along the rail as well as away from it. A purely
// transverse brace disappears behind its upright in a side-on pan.
const sweep = (inner: boolean) => (inner ? 1.273 : 1.12);
// The broad lower part of the inner upright narrows ahead of the
// angled fixing. Share the exposed profiles with the ground shadow.
export const innerPostRadius = 0.069;
export const stayRadius = (inner: boolean) => (inner ? 0.032 : 0.026);
// Flat colour of the enamel before it picks up the sky and the grass.
// The upright, brace and retaining collar belong to the same assembly.
export const railEnamel = (inner: boolean) => new THREE.Color(inner ? "#354f39" : "#344c37");
// The inside fixing is centred on the third sample of the swept bend
// in tools/blender/rails.py. The outer upright remains straight.
export const railStayProfile = (inner: boolean) =>
  inner ? { top: 0.78248, heel: -0.36667, toe: -1.167 } : { top: 0.83, heel: 0, toe: -0.84 };

// The bent upright enters the ground behind its upper fixing. Express
// the centre of its buried plate in the swept brace's local axes.
function postFoot(inner: boolean, heel: number) {
  const offset = inner ? -0.45 - heel : 0;
  return { x: -offset * Math.sin(sweep(inner)), z: heel + offset * Math.cos(sweep(inner)) };
}

/** Both glTF rail types face the runners along +Z. Keep the attachment
 * on the post as the ground drops away on its field side. */
export function railStayTransforms(
  inner: boolean,
  matrices: THREE.Matrix4[],
  groundLevel: GroundLevel,
  skip?: TrackSurface
) {
  const { top, heel, toe } = railStayProfile(inner);
  const cos = Math.cos(sweep(inner)),
    sin = Math.sin(sweep(inner));
  const base = postFoot(inner, heel);
  const foot = new THREE.Vector3();
  const stays: THREE.Matrix4[] = [];
  for (const transform of matrices) {
    const e = transform.elements;
    // Slivers closing oblique ends have no room for another brace.
    if (e[0] ** 2 + e[2] ** 2 < 0.2) continue;
    foot.set(0, 0, heel).applyMatrix4(transform);
    const heelY = groundLevel(foot.x, foot.z);
    // Pivot around the centre of the split collar, including where a
    // tight curve has shortened the rail's longitudinal basis.
    const zx = cos * e[8] + sin * e[10],
      zz = cos * e[10] - sin * e[8];
    const x = foot.x + (toe - heel) * zx,
      z = foot.z + (toe - heel) * zz;
    if (nearestCoursePoint(x, z, skip).clearance < 0.25) continue;
    const toeY = groundLevel(x, z);
    const jointY = e[13] + e[5] * top;
    if (jointY - Math.max(toeY, heelY) < 0.16) continue;
    // Keep the collar and bolt round even when a module is cut short.
    const stay = transform.clone();
    const s = stay.elements;
    s[0] = zz;
    s[2] = -zx;
    s[8] = zx;
    s[10] = zz;
    s[12] = foot.x - zx * heel;
    s[14] = foot.z - zz * heel;
    // Follow the crossfall between the two sockets. This anchors both
    // tufts while preserving the exact height of the bolted joint.
    s[5] = (jointY - heelY) / top;
    s[9] = (heelY - toeY) / (heel - toe);
    s[13] = toeY - s[9] * toe;
    // On an inner bend the post itself is off the axis joining the two
    // samples. Fit the grade across that axis too, without moving the
    // collar or toe. Limit shear where adjacent tracks change level.
    s[1] = 0;
    if (inner) {
      foot.set(base.x, 0, base.z).applyMatrix4(stay);
      s[1] = THREE.MathUtils.clamp((groundLevel(foot.x, foot.z) - foot.y) / base.x, -0.45, 0.45);
    }
    stays.push(stay);
  }
  return stays;
}

/** Sweep rings for the pipe, fixing and ground socket into one indexed
 * mesh. The colours include a little occlusion under the rolled edges. */
export function createRailStay(inner: boolean) {
  const { top, heel, toe } = railStayProfile(inner);
  const position: number[] = [],
    color: number[] = [],
    indices: number[] = [];
  const paint = railEnamel(inner),
    zinc = new THREE.Color("#747a69"),
    boot = new THREE.Color("#454c37");
  const collarPaint = paint.clone().multiplyScalar(0.86);
  const contact = paint.clone().multiplyScalar(0.36);
  const ring = (x: number, y: number, z: number, radius: number, tint: THREE.Color, angle = 0, join = true) => {
    const start = position.length / 3;
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * i) / 4;
      const r = radius * Math.sin(a);
      position.push(x + radius * Math.cos(a), y + r * Math.sin(angle), z - r * Math.cos(angle));
      color.push(tint.r, tint.g, tint.b);
      if (join) {
        const p = start + i,
          q = start + ((i + 1) % 8);
        indices.push(p - 8, q - 8, p, p, q - 8, q);
      }
    }
  };
  // The socket penetrates the sloping verge, unlike a bar cut flush to
  // a horizontal plane. A lip and a short neck lead into the tube.
  ring(0, -0.19, toe, 0.058, boot, 0, false);
  ring(0, 0.017, toe, 0.058, boot);
  ring(0, 0.028, toe, 0.042, zinc);
  ring(0, 0.054, toe, 0.038, contact);
  const angle = Math.atan2(heel - toe - 0.019, top - 0.108);
  const shaft = position.length / 3;
  ring(0, 0.108, toe + 0.019, stayRadius(inner), paint, angle);
  ring(0, top, heel, stayRadius(inner), paint, angle);
  // A split collar wraps around the upright at the upper joint.
  const collar = position.length;
  ring(0, top - 0.059, heel, 0.034, contact, 0, false);
  ring(0, top - 0.048, heel, 0.053, contact);
  ring(0, top + 0.043, heel, 0.053, collarPaint);
  ring(0, top + 0.052, heel, 0.034, boot);
  // The bolt is visible end-on with the long lens. A bevel and flat
  // head on each side share the same buffer and draw as the collar.
  for (const side of [-1, 1]) {
    const start = position.length / 3;
    for (let i = 0; i < 6; i++) {
      const a = (side * Math.PI * i) / 3;
      const y = Math.cos(a),
        z = Math.sin(a);
      position.push(side * 0.043, top + y * 0.021, heel + z * 0.021, side * 0.064, top + y * 0.014, heel + z * 0.014);
      color.push(boot.r, boot.g, boot.b, zinc.r, zinc.g, zinc.b);
      const p = start + i * 2,
        q = start + ((i + 1) % 6) * 2;
      indices.push(p, q, p + 1, p + 1, q, q + 1);
      if (i > 0 && i < 5) indices.push(start + 1, p + 1, q + 1);
    }
  }

  // Tilt the sleeve and both fasteners together to follow the post
  // through the bend. Its tangent has dz/dy = 0.905 before the sweep.
  if (inner) {
    const axis = new THREE.Vector3(-0.905 * Math.sin(sweep(inner)), 1, 0.905 * Math.cos(sweep(inner))).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
    const pivot = new THREE.Vector3(0, top, heel),
      p = new THREE.Vector3();
    for (let i = collar; i < position.length; i += 3) {
      p.fromArray(position, i).sub(pivot).applyQuaternion(turn).add(pivot).toArray(position, i);
    }
  }
  // Keep the anchor on the actual ground, even when the survey height
  // is above the verge. Its rolled edge returns inside the upright.
  const base = postFoot(inner, heel);
  const ferrule = position.length / 3;
  const socketRadius = inner ? innerPostRadius + 0.023 : 0.076;
  ring(base.x, -0.093, base.z, socketRadius, boot, 0, false);
  ring(base.x, 0.024, base.z, socketRadius - 0.003, boot);
  ring(base.x, 0.082, base.z, socketRadius - 0.016, collarPaint);
  ring(base.x, 0.092, base.z, 0.017, zinc);
  const hardware = position.length / 3;
  const uv = new Array<number>(hardware * 2).fill(0);
  // Mark the sleeve separately from the diagonal so it need not
  // stretch with the brace when the shoulder drops away.
  for (let i = ferrule; i < hardware; i++) uv[i * 2 + 1] = 1;
  // Distance along the brace for the contact shadow under the collar.
  // A dark vertex colour here would shade the entire one-metre tube.
  for (let i = 0; i < 8; i++) uv[(shaft + 8 + i) * 2] = 1;
  // A raised plug of earth where each socket was driven in. The outer
  // contour runs below grade; the verge cuts its own irregular edge.
  // UV.y distinguishes the fixed-height sleeve (1) and sod (2) from
  // the stretching brace (0). Only the leaves use the actual atlas.
  const loam = new THREE.Color("#2e2719"),
    stubble = new THREE.Color("#647144");
  for (const centre of [base, { x: 0, z: toe }]) {
    const p = position.length / 3;
    position.push(centre.x, 0.026, centre.z);
    color.push(loam.r, loam.g, loam.b);
    uv.push(0, 2);
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * i) / 4;
      const r = (0.213 + 0.035 * Math.sin(3 * a + centre.z)) * (inner ? 1 : 0.6);
      position.push(centre.x + r * Math.cos(a), -0.013, centre.z - r * Math.sin(a));
      color.push(stubble.r, stubble.g, stubble.b);
      uv.push(-1, 2);
      indices.push(p, p + 1 + i, p + 1 + ((i + 1) % 8));
    }
  }
  const foliage = position.length / 3;
  const stem = new THREE.Color("#303818"),
    tip = new THREE.Color("#83944a");
  for (const centre of [toe, heel]) {
    const { x, z } = centre === heel ? base : { x: 0, z: toe };
    for (let i = 0; i < 5; i++) {
      // Shoots emerge from pockets beside the socket. A narrow root
      // widens into a lopsided fan, with open ground between the pockets.
      const a = i * Math.PI * 0.4 + centre * 2.4 + 0.25 * Math.sin(4.1 * i - centre);
      const dx = Math.cos(a),
        dz = Math.sin(a);
      const radius = (centre === heel ? 0.087 : 0.071) + 0.017 * Math.cos(4 * a);
      const width = (0.098 + 0.027 * Math.sin(3 * a)) * (inner ? 1 : 0.85);
      const rise = 0.118 + 0.026 * Math.sin(2 * a);
      const lean = Math.cos(2.8 * a);
      const p = position.length / 3;
      for (const t of [0, 1]) {
        const r = radius + t * (0.02 + 0.011 * Math.sin(5 * a));
        const tint = t ? tip : stem;
        for (const side of [-1, 1]) {
          const span = side * width * (t ? 1 : 0.57) + t * 0.016 * Math.cos(4 * a);
          const top = rise + side * (0.015 * lean + Math.sign(lean) * 0.003);
          position.push(x + r * dx - span * dz, t ? top : -0.055, z + r * dz + span * dx);
          color.push(tint.r, tint.g, tint.b);
          uv.push((side + 1) / 2, t);
        }
      }
      indices.push(p, p + 1, p + 2, p + 2, p + 1, p + 3, p, p + 2, p + 1, p + 2, p + 3, p + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  // The long triangles have opposite area biases at the two ends.
  // Keep the normals radial so the sky highlight cannot spiral up the stay.
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    const x = Math.cos(a),
      y = Math.sin(a) * Math.sin(angle),
      z = -Math.sin(a) * Math.cos(angle);
    normal.setXYZ(shaft + i, x, y, z);
    normal.setXYZ(shaft + i + 8, x, y, z);
  }
  // Keep all four corners on the same atlas tile, including the reverse side.
  const grass = new Float32Array(normal.count);
  for (let i = foliage; i < normal.count; i++) {
    normal.setXYZ(i, 0, 1, 0);
    grass[i] = 1 + Math.floor((i - foliage) / 4);
  }
  geometry.setAttribute("verge", new THREE.BufferAttribute(grass, 1));
  return geometry;
}
