import * as THREE from "three";
import { contour, sweptForm } from "../horseAnatomy";
import { BREECHES_SIDES, makeBreeches } from "../jockeyBreeches";
import { JockeyArticulation, type JockeyPoseInput } from "../jockeyPose";

function components(neighbours: Map<number, number[]>) {
  const remaining = new Set(neighbours.keys()), groups: number[][] = [];
  for (const start of remaining) {
    const group = [start];
    remaining.delete(start);
    for (const id of group) {
      for (const next of neighbours.get(id)!) {
        if (remaining.delete(next)) group.push(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

function inspectSurface(geometry: THREE.BufferGeometry) {
  const indices = geometry.getIndex()!;
  const edges = new Map<string, { a: number; b: number; faces: number[] }>();
  const faces = new Map<number, number[]>(), border = new Map<number, number[]>();
  for (let offset = 0; offset < indices.count; offset += 3) {
    faces.set(offset, []);
    for (let corner = 0; corner < 3; corner++) {
      const a = indices.getX(offset + corner), b = indices.getX(offset + (corner + 1) % 3);
      const key = a < b ? `${a}/${b}` : `${b}/${a}`;
      const edge = edges.get(key);
      if (edge) edge.faces.push(offset);
      else edges.set(key, { a, b, faces: [offset] });
    }
  }
  for (const { a, b, faces: incident } of edges.values()) {
    if (incident.length === 2) {
      faces.get(incident[0])!.push(incident[1]);
      faces.get(incident[1])!.push(incident[0]);
    } else {
      expect(incident).toHaveLength(1);
      if (!border.has(a)) border.set(a, []);
      if (!border.has(b)) border.set(b, []);
      border.get(a)!.push(b);
      border.get(b)!.push(a);
    }
  }
  expect(components(faces)).toHaveLength(1);
  for (const adjacent of border.values()) expect(adjacent).toHaveLength(2);
  return components(border);
}

function dressedRider() {
  const rider = new THREE.Group();
  const rig = new JockeyArticulation(rider, 47);
  rig.pose({ phase: 0, speed: 8.2, effort: 0.3, bodyLift: 0, bodyPitch: 0, neckPitch: 0.78 });
  const torso = new THREE.Mesh(contour([
    [-0.24, 0.076, -0.073, 0.108], [-0.13, 0.107, -0.098, 0.134],
  ], BREECHES_SIDES).rotateZ(Math.PI / 2));
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  rig.chest.add(torso);
  const thighs = rig.sides.map(({ hip, knee, ankle }) => {
    const start = hip.position.clone().lerp(knee.position, 0.34);
    const cuff = knee.position.clone().lerp(ankle.position, 0.24);
    const tube = sweptForm([
      [start.x, start.y, start.z, 0.10, 0.09],
      [knee.position.x, knee.position.y, knee.position.z, 0.07, 0.06],
      [cuff.x, cuff.y, cuff.z, 0.05, 0.05],
    ], BREECHES_SIDES);
    const uv = tube.getAttribute("uv"), bones: number[] = [], weights: number[] = [];
    for (let i = 0; i < uv.count; i++) {
      const t = uv.getY(i);
      bones.push(rig.bones.indexOf(hip), rig.bones.indexOf(knee), 0, 0);
      weights.push(t, 1 - t, 0, 0);
    }
    tube.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
    tube.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
    return tube;
  });
  rider.updateMatrixWorld(true);
  const trousers = new THREE.SkinnedMesh(makeBreeches(rig, torso, thighs));
  rider.add(trousers);
  trousers.bind(new THREE.Skeleton(rig.bones), rider.matrixWorld);
  return { rider, rig, torso, trousers };
}

const gallop: JockeyPoseInput = { phase: 2, speed: 17, effort: 0.85, bodyLift: 0.03,
  bodyPitch: 0.04, neckPitch: 0.78, raceElapsed: 28 };
const poses: [string, JockeyPoseInput][] = [
  ["直線の前傾", gallop],
  ["コーナー", { ...gallop, phase: 4, turnLean: 0.15 }],
  ["入線後の減速", { ...gallop, speed: 6, runOut: 0.8 }],
];

describe("騎手の上着とキュロットの縫い目", () => {
  const { rider, rig, torso, trousers } = dressedRider();

  it("腰と左右の腿が辺を共有する一枚の面で、開口はウエストと左右の裾だけ", () => {
    const openings = inspectSurface(trousers.geometry);
    expect(openings).toHaveLength(3);
    rider.updateMatrixWorld(true);
    const loops = openings.map(loop => loop.map(i => trousers.getVertexPosition(i, new THREE.Vector3())));
    const hem = Array.from({ length: BREECHES_SIDES }, (_, i) =>
      torso.localToWorld(torso.getVertexPosition(i, new THREE.Vector3())));
    expect(loops.filter(loop => loop.every(p => hem.some(h => h.distanceTo(p) < 0.03)))).toHaveLength(1);
    for (const side of ["left", "right"]) {
      const knee = rider.getObjectByName(`rider-${side}-knee`)!.getWorldPosition(new THREE.Vector3());
      expect(loops.filter(loop => loop.every(p => p.distanceTo(knee) < 0.16))).toHaveLength(1);
    }
  });

  it.each(poses)("%sでもスキニング後に上着の裾が全周で合う", (_, input) => {
    rig.pose(input);
    rider.updateMatrixWorld(true);
    const vertices = Array.from({ length: trousers.geometry.getAttribute("position").count }, (_, i) =>
      trousers.localToWorld(trousers.getVertexPosition(i, new THREE.Vector3())));
    const gaps = Array.from({ length: BREECHES_SIDES }, (_, i) => {
      const hem = torso.localToWorld(torso.getVertexPosition(i, new THREE.Vector3()));
      return Math.min(...vertices.map(point => point.distanceTo(hem)));
    });
    expect(Math.max(...gaps)).toBeLessThan(1e-5);
  });
});
