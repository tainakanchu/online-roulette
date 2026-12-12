import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { contour } from "./horseAnatomy";
import { blend, volume, surface, sweep } from "./anatomyVolume";

export const SEAT = new THREE.Vector3(-0.068, 0.14, 0);
export const SHOULDER = new THREE.Vector3(0.275, 0.396, 0.132);
export const ELBOW = new THREE.Vector3(0.181, 0.193, 0.232);

const sleeve = sweep([
  [SHOULDER.x, SHOULDER.y, SHOULDER.z, 0.072, 0.080],
  [0.263, 0.359, 0.167, 0.078, 0.068], [0.227, 0.293, 0.200, 0.060, 0.058],
  [ELBOW.x, ELBOW.y, ELBOW.z, 0.054, 0.049], [0.222, 0.173, 0.235, 0.056, 0.049],
  [0.310, 0.164, 0.219, 0.053, 0.047], [0.417, 0.157, 0.203, 0.043, 0.039],
  [0.531, 0.157, 0.191, 0.032, 0.031],
]);
const thigh = sweep([
  [-0.10, 0.142, 0.083, 0.096, 0.090], [-0.035, 0.133, 0.162, 0.107, 0.112],
  [0.078, 0.087, 0.237, 0.099, 0.092], [0.192, 0.044, 0.294, 0.086, 0.080],
  [0.277, -0.010, 0.348, 0.074, 0.070], [0.30, -0.054, 0.381, 0.065, 0.061],
  [0.284, -0.105, 0.400, 0.052, 0.053],
]);

const along = (x: number, y: number) => (x - 0.133) * 0.825 + (y - 0.314) * 0.565;
const back = (x: number, y: number) => -(x - 0.133) * 0.565 + (y - 0.314) * 0.825;

const upperAxis = ELBOW.clone().sub(SHOULDER);
const lowerAxis = new THREE.Vector3(0.538, 0.157, 0.191).sub(ELBOW);
const elbowLength = upperAxis.length(), armLength = elbowLength + lowerAxis.length();
upperAxis.normalize();
lowerAxis.normalize();
function sleeveLength(x: number, y: number, z: number) {
  const dx = x - ELBOW.x, dy = y - ELBOW.y, dz = Math.abs(z) - ELBOW.z;
  const above = dx * upperAxis.x + dy * upperAxis.y + dz * upperAxis.z;
  const below = dx * lowerAxis.x + dy * lowerAxis.y + dz * lowerAxis.z;
  const turn = THREE.MathUtils.smoothstep(above + below, -0.082, 0.082);
  return THREE.MathUtils.clamp((elbowLength + THREE.MathUtils.lerp(above, below, turn)) / armLength, 0, 1);
}

type PanelVertex = { p: THREE.Vector3; normal: THREE.Vector3; distance: number };

function panelIntersection(a: PanelVertex, b: PanelVertex): PanelVertex {
  const t = a.distance / (a.distance - b.distance);
  return { p: a.p.clone().lerp(b.p, t), normal: a.normal.clone().lerp(b.normal, t).normalize(), distance: 0 };
}

export function bakeJockeyClothes(resolution: number) {
  const trunk = volume(contour([
    [-0.292, 0.046, -0.042, 0.090], [-0.256, 0.073, -0.060, 0.122],
    [-0.198, 0.105, -0.078, 0.138], [-0.134, 0.119, -0.075, 0.129],
    [-0.054, 0.141, -0.086, 0.140], [0.025, 0.155, -0.109, 0.155],
    [0.098, 0.145, -0.121, 0.170], [0.152, 0.123, -0.113, 0.171],
    [0.198, 0.089, -0.093, 0.128], [0.230, 0.063, -0.064, 0.072],
  ], 28), 28);
  const torso = (x: number, y: number, z: number) => {
    const h = along(x, y), b = back(x, y);
    const waist = Math.exp(-(((h + 0.16) / 0.081) ** 2));
    return trunk(h, b, z) - waist * 0.005 * Math.cos(114 * h + 18 * z - 13 * b);
  };
  const jacket = surface(resolution, new THREE.Vector3(0.17, 0.284, 0), new THREE.Vector3(0.44, 0.286, 0.35),
    (x, y, z) => blend(torso(x, y, z), Math.max(x - 0.54, sleeve(x, y, z)), 0.047));
  const positions: number[] = [], normals: number[] = [], uv: number[] = [], ids: number[] = [], weights: number[] = [];
  const smooth = THREE.MathUtils.smoothstep;
  const wrap = (p: THREE.Vector3) => 0.5 + Math.atan2(p.z, back(p.x, p.y)) / (2 * Math.PI);
  function triangle(a: PanelVertex, b: PanelVertex, c: PanelVertex, sleevePanel: boolean) {
    const firstU = wrap(a.p);
    for (const vertex of [a, b, c]) {
      const { x, y, z } = vertex.p, h = along(x, y), t = sleeveLength(x, y, z);
      const arm = smooth(vertex.distance, -0.061, 0.07);
      const elbow = arm * smooth(t, 0.30, 0.53);
      const hip = (1 - arm) * (1 - smooth(h, -0.25, -0.10));
      positions.push(x, y, z);
      normals.push(vertex.normal.x, vertex.normal.y, vertex.normal.z);
      ids.push(0, 1, z >= 0 ? 2 : 4, z >= 0 ? 3 : 5);
      weights.push(hip, 1 - hip - arm, arm - elbow, elbow);
      const u = wrap(vertex.p);
      const v = sleevePanel ? 0.386 * (1 - t) + 0.004 : 0.406 + 0.584 * smooth(h, -0.27, 0.22);
      uv.push(u - Math.round(u - firstU), v);
    }
  }
  const p = jacket.getAttribute("position"), n = jacket.getAttribute("normal");
  for (let i = 0; i < p.count; i += 3) {
    const vertices = [i, i + 1, i + 2].map(index => {
      const point = new THREE.Vector3().fromBufferAttribute(p, index);
      const { x, y, z } = point;
      return { p: point, normal: new THREE.Vector3().fromBufferAttribute(n, index),
        distance: torso(x, y, z) - sleeve(x, y, Math.abs(z)) };
    });
    const panels = vertices.map(v => v.distance > 0);
    const uncut = panels.every(panel => panel === panels[0]);
    if (uncut) {
      triangle(vertices[0], vertices[1], vertices[2], panels[0]);
      continue;
    }
    // Split at the actual armhole so a contrasting sleeve has a smooth seam
    // on both levels of detail. The coincident vertices retain identical weights.
    const odd = panels.findIndex((_, j) => panels[(j + 1) % 3] === panels[(j + 2) % 3]);
    const a = vertices[odd], b = vertices[(odd + 1) % 3], c = vertices[(odd + 2) % 3];
    const ab = panelIntersection(a, b), ac = panelIntersection(a, c);
    triangle(a, ab, ac, panels[odd]);
    triangle(ab, b, c, !panels[odd]);
    triangle(ab, c, ac, !panels[odd]);
  }
  jacket.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  jacket.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  jacket.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  jacket.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(ids, 4));
  jacket.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const pants = surface(resolution, new THREE.Vector3(0.08, 0.070, 0), new THREE.Vector3(0.37, 0.29, 0.50),
    (x, y, z) => {
      const hip = (Math.hypot((x - SEAT.x) / 0.161, (y - SEAT.y) / 0.120, z / 0.158) - 1) * 0.120;
      const knee = Math.exp(-(((x - 0.275) / 0.059) ** 2 + ((z - 0.353) / 0.091) ** 2));
      const hipFold = Math.exp(-(((x + 0.015) / 0.096) ** 2 + ((y - 0.19) / 0.065) ** 2));
      return blend(hip, thigh(x, y, z), 0.066) + 0.0045 * knee * Math.cos(94 * y + 24 * z)
        + 0.003 * hipFold * Math.cos(95 * x + 66 * y);
    });
  const leg = pants.getAttribute("position"), legUv = [];
  for (let i = 0; i < leg.count; i++) {
    legUv.push((leg.getX(i) + 0.26) / 0.68, (leg.getY(i) + 0.18) / 0.48);
  }
  pants.setAttribute("uv", new THREE.Float32BufferAttribute(legUv, 2));
  return { jacket: mergeVertices(jacket), breeches: mergeVertices(pants) };
}
