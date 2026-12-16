import { expect, it } from "vitest";
import * as THREE from "three";
import { GateAttendants } from "../gateAttendants";
import { GateContact } from "../gateContact";
import { gateStaffLayout } from "../gateStaffLayout";
import { axleHeight, axleOffset } from "../gateWheel";

function vertices(crew: GateAttendants, elapsed: number) {
  crew.watchStart(4 + elapsed, elapsed);
  crew.updateMatrixWorld(true);
  return Array.from({ length: crew.geometry.attributes.position.count }, (_, index) =>
    crew.getVertexPosition(index, new THREE.Vector3())
  );
}

it("anchors a contact to each boot on the grass and the raised platform, even after the start", () => {
  const stations = gateStaffLayout([2.55, 0.85, -0.85, -2.55], 1.7, 13.5);
  const crew = new GateAttendants(new THREE.Texture(), stations);
  const patch = crew.children.find((child): child is GateContact => child instanceof GateContact)!;
  expect(patch.count).toBe(3 * stations.length);
  expect(patch.castShadow).toBe(false);
  const points = vertices(crew, 1.4);
  const floors = stations.map(s => s.elements[13]);
  expect(floors.some(y => y > 0)).toBe(true);
  const soles = points.filter(p => floors.some(y => Math.abs(p.y - y) < 0.00001));
  const ring = soles.length / (2 * stations.length);
  expect(ring).toBeGreaterThan(0);
  const matrix = new THREE.Matrix4();
  for (const [i, floor] of floors.entries()) {
    for (const foot of [1, 2]) {
      patch.getMatrixAt(3 * i + foot, matrix);
      const center = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(center.y - floor).toBeGreaterThan(0);
      expect(center.y - floor).toBeLessThan(floor ? 0.01 : 0.03);
      // Each leg ends in one ring. Adjacent boot shadows can overlap.
      const start = (i * 2 + foot - 1) * ring;
      const under = soles.slice(start, start + ring);
      const mid = under.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(under.length);
      expect(mid.x).toBeCloseTo(center.x, 4);
      expect(mid.z).toBeCloseTo(center.z, 4);
      const heelToToe = under[0].clone().sub(mid).normalize();
      const footprint = new THREE.Vector3().setFromMatrixColumn(matrix, 0).normalize();
      expect(Math.abs(footprint.dot(heelToToe))).toBeGreaterThan(0.99);
      const inverse = matrix.clone().invert();
      for (const p of under) {
        const local = p.clone().applyMatrix4(inverse);
        expect(Math.hypot(local.x, local.z)).toBeLessThan(0.5);
      }
    }
  }
  crew.dispose();
});

it("braces the guide on the outboard boot and withdraws the glove as the field leaves", () => {
  const stations = gateStaffLayout([3.05, 1.35, -0.35, -2.05], 1.7, 13.5);
  const crew = new GateAttendants(new THREE.Texture(), stations.slice(0, 1));
  const patch = crew.children.find((child): child is GateContact => child instanceof GateContact)!;
  const outward = patch.instanceMatrix.getComponent(1, 14);
  const inward = patch.instanceMatrix.getComponent(2, 14);
  expect(outward - inward).toBeGreaterThan(0.22);
  expect(patch.instanceMatrix.getComponent(1, 12)).toBeGreaterThan(patch.instanceMatrix.getComponent(2, 12));
  const guide = crew.geometry.getAttribute("guide");
  const ready = vertices(crew, 0);
  const center = stations[0].elements[14];
  const hand = ready.flatMap((p, i) => (guide.getW(i) === 0 && p.y < 0.88 && p.z < center ? [i] : []));
  expect(hand.length).toBeGreaterThan(0);
  const meanZ = (points: THREE.Vector3[]) => hand.reduce((sum, i) => sum + points[i].z, 0) / hand.length;
  const check = meanZ(ready);
  const withdrawn = meanZ(vertices(crew, 0.92));
  expect(withdrawn - check).toBeGreaterThan(0.1);
  expect(check - (3.05 + 0.85)).toBeGreaterThan(1.0);
  crew.dispose();
});

it("transfers the guide's weight outwards and folds the near arm clear of the vest", () => {
  const stations = gateStaffLayout([3.05, 1.35, -0.35, -2.05], 1.7, 13.5);
  const crew = new GateAttendants(new THREE.Texture(), stations.slice(0, 1));
  const { guide, skinIndex } = crew.geometry.attributes;
  const ready = vertices(crew, 0);
  const vest = ready.findIndex((_, i) => guide.getW(i) === 3);
  const waist = crew.skeleton.bones[skinIndex.getX(vest)];
  const start = waist.position.clone();
  const glove = ready.flatMap((p, i) => (guide.getW(i) === 0 && guide.getZ(i) < 0.89 && p.z < start.z ? [i] : []));
  expect(glove.length).toBeGreaterThan(0);
  const recoil = vertices(crew, 0.44);
  expect(waist.position.y).toBeLessThan(start.y - 0.01);
  let clearance = Infinity;
  for (const elapsed of [0.51, 0.63, 0.75, 0.87, 0.99, 1.11, 1.23, 1.41, 1.64]) {
    const points = vertices(crew, elapsed);
    const local = waist.matrixWorld.clone().invert();
    for (const i of glove) {
      const p = points[i].applyMatrix4(local);
      // Cover the oval protector and the binding just above the hip.
      if (p.y > 0.011) clearance = Math.min(clearance, Math.hypot(p.x / 0.208, p.z / 0.172));
    }
  }
  expect(clearance).toBeGreaterThan(1);
  const collected = vertices(crew, 1.07);
  expect(waist.position.z).toBeGreaterThan(start.z + 0.055);
  const height = (points: THREE.Vector3[]) => glove.reduce((sum, i) => sum + points[i].y, 0) / glove.length;
  expect(height(collected) - height(recoil)).toBeGreaterThan(0.12);
  expect(height(collected) - height(vertices(crew, 2.1))).toBeGreaterThan(0.12);
  crew.dispose();
});

it("moves rear handlers clear of the stalls with alternating supports and matching boot shadows", () => {
  const lanes = Array.from({ length: 18 }, (_, i) => 0.5 + ((8.5 - i) * 4) / 3);
  const stations = gateStaffLayout(lanes, 4 / 3, 13.5).filter(s => s.elements[12] < -4);
  expect(stations).toHaveLength(lanes.length);
  const crew = new GateAttendants(new THREE.Texture(), stations);
  const patch = crew.children.find((child): child is GateContact => child instanceof GateContact)!;
  const start = vertices(crew, 0);
  const soles = start.flatMap((p, i) => (p.y < 0.0001 ? [i] : []));
  const ring = soles.length / (2 * stations.length);
  let lifted = 0;
  for (const elapsed of [1.94, 2.32, 2.71, 3.15, 3.6, 0]) {
    const points = vertices(crew, elapsed);
    expect(Math.max(...points.map(p => Math.abs(p.z)))).toBeLessThan(13.4);
    expect(Math.max(...points.map(p => p.x))).toBeLessThan(-3.68);
    for (const [i, station] of stations.entries()) {
      // Both feet now face the wing, on parallel tracks. The trailing boot
      // must be clear of the planted one when the legs pass each other.
      const leadX = patch.instanceMatrix.getComponent(3 * i + 1, 12);
      const rearX = patch.instanceMatrix.getComponent(3 * i + 2, 12);
      expect(Math.abs(leadX - rearX)).toBeGreaterThan(0.135);
      let supports = 0;
      for (let foot = 0; foot < 2; foot++) {
        const a = (i * 2 + foot) * ring;
        const sole = soles.slice(a, a + ring);
        const z = sole.reduce((sum, j) => sum + points[j].z, 0) / ring;
        const shadow = 3 * i + foot + 1;
        expect(patch.instanceMatrix.getComponent(shadow, 14)).toBeCloseTo(z, 4);
        const boot = points[sole[0]];
        if (boot.y < 0.00001) supports++;
        if (boot.y > 0.05) {
          expect(patch.geometry.attributes.profile.getX(shadow)).toBeLessThan(0.5);
          lifted |= 1 << foot;
        }
        if (elapsed === 0) expect(boot.distanceTo(start[sole[0]])).toBeLessThan(0.0001);
        if (elapsed > 3.5) {
          expect((boot.z - start[sole[0]].z) * Math.sign(station.elements[14])).toBeGreaterThan(1);
        }
      }
      expect(supports).toBeGreaterThanOrEqual(1);
    }
  }
  expect(lifted).toBe(3);
  crew.dispose();
});

it("keeps the boots planted and the crew out of the path of the horses and wheels as they turn", () => {
  for (const [count, half] of [
    [2, 13.5],
    [8, 11.5],
    [11, 11.5],
    [12, 11.5],
    [16, 13.5],
    [18, 13.5],
  ]) {
    const pitch = Math.min(1.7, (half * 2 - 3) / count);
    const centre = 0.5;
    const lanes = Array.from({ length: count }, (_, i) => ((count - 1) / 2 - i) * pitch + centre);
    const stations = gateStaffLayout(lanes, pitch, half);
    const crew = new GateAttendants(new THREE.Texture(), stations);
    const start = vertices(crew, 0);
    let planted = 0,
      moved = 0,
      rail = Infinity,
      wheel = Infinity,
      stall = Infinity;
    for (const elapsed of [0.15, 0.3, 0.65, 1.5]) {
      for (const [i, v] of vertices(crew, elapsed).entries()) {
        const outside = Math.abs(v.z - centre) - (count * pitch) / 2;
        rail = Math.min(rail, half - Math.abs(v.z));
        stall = Math.min(stall, Math.max(outside, -2.3 - v.x));
        if (Math.abs(outside - axleOffset) < 0.19) {
          wheel = Math.min(wheel, Math.hypot(Math.abs(v.x) - 2.3, v.y - axleHeight) - axleHeight);
        }
        if (start[i].y < 0.51) planted = Math.max(planted, start[i].distanceTo(v));
        if (start[i].y > 1.6) moved = Math.max(moved, start[i].distanceTo(v));
      }
    }
    expect(planted).toBeLessThan(0.00001);
    expect(moved).toBeGreaterThan(0.05);
    expect(rail).toBeGreaterThan(0.1);
    expect(stall).toBeGreaterThan(0.15);
    expect(wheel).toBeGreaterThan(0.08);
    crew.dispose();
  }
});

it("follows the launch with the head first, then the shoulders, without sliding the boots", () => {
  const stations = gateStaffLayout([0.85, -0.85], 1.7, 13.5).slice(0, 4);
  const crew = new GateAttendants(new THREE.Texture(), stations);
  const guide = crew.geometry.getAttribute("guide");
  const skin = crew.geometry.getAttribute("skinIndex");
  const faces = new Set<number>();
  // Identify the four independent head bones by the portrait vertices.
  for (let i = 0; i < guide.count; i++) {
    if (guide.getW(i) === 2) faces.add(skin.getX(i));
  }
  expect(faces.size).toBe(stations.length);
  const pose = (time: number) => {
    const points = vertices(crew, time);
    const look = Array.from(faces, bone => {
      const head = crew.skeleton.bones[bone];
      const shoulder = head.parent!;
      const yaw = (object: THREE.Object3D) => {
        const dir = object.getWorldDirection(new THREE.Vector3());
        return Math.atan2(dir.z, dir.x);
      };
      return [yaw(head), yaw(shoulder)];
    });
    return { points, look };
  };
  const ready = pose(0),
    first = pose(0.59),
    away = pose(1.54);
  for (let i = 0; i < stations.length; i++) {
    const side = Math.sign(stations[i].elements[14]);
    expect(ready.look[i][0] * side).toBeLessThan(-0.34);
    expect(Math.abs(away.look[i][0])).toBeLessThan(0.19);
    const motion = (axis: number) =>
      Math.abs((ready.look[i][axis] - first.look[i][axis]) / (ready.look[i][axis] - away.look[i][axis]));
    expect(motion(0)).toBeGreaterThan(motion(1));
  }
  // The helmet and the face both follow the skull, even after a replay seek.
  const again = pose(0).points;
  expect(Math.max(...again.map((v, i) => v.distanceTo(ready.points[i])))).toBeLessThan(0.0001);
  expect(crew.geometry.groups).toHaveLength(0);
  expect(crew.material.alphaTest).toBe(0);
  crew.dispose();
});
