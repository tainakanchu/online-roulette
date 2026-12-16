import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { sweptForm } from "../horseAnatomy";
import { BREECHES_SIDES, breechesCut, easeKnee, makeBreeches } from "../jockeyBreeches";
import { JockeyArticulation, type JockeyPoseInput } from "../jockeyPose";
import { cutJacket, fillJacket } from "../jockeySilks";

function components(neighbours: Map<number, number[]>) {
  const remaining = new Set(neighbours.keys()),
    groups: number[][] = [];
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
  const faces = new Map<number, number[]>(),
    border = new Map<number, number[]>();
  for (let offset = 0; offset < indices.count; offset += 3) {
    faces.set(offset, []);
    for (let corner = 0; corner < 3; corner++) {
      const a = indices.getX(offset + corner),
        b = indices.getX(offset + ((corner + 1) % 3));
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

function dressedRider(cut = 0) {
  const rider = new THREE.Group();
  const rig = new JockeyArticulation(rider, 47);
  rig.pose({ phase: 0, speed: 11, effort: 0.45, bodyLift: 0, bodyPitch: 0, neckPitch: 0.78 });
  const torso = new THREE.Mesh(cutJacket(47));
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  rig.chest.add(torso);
  const thighs = rig.sides.map(({ hip, knee, ankle }) => {
    const cut = breechesCut(hip.position, knee.position, ankle.position);
    const tube = sweptForm(
      cut.map(({ centre: p, depth, width }) => [p.x, p.y, p.z, depth, width]),
      BREECHES_SIDES
    );
    easeKnee(tube, 2 * 3, (cut.length - 2) * 3);
    const uv = tube.getAttribute("uv"),
      bones: number[] = [],
      weights: number[] = [];
    for (let i = 0; i < uv.count; i++) {
      const row = (1 - uv.getY(i)) * (cut.length - 1);
      const a = Math.min(cut.length - 2, Math.floor(row));
      const t = THREE.MathUtils.lerp(cut[a].distal, cut[a + 1].distal, row - a);
      bones.push(rig.bones.indexOf(hip), rig.bones.indexOf(knee), 0, 0);
      weights.push(1 - t, t, 0, 0);
    }
    tube.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
    tube.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
    return tube;
  });
  rider.updateMatrixWorld(true);
  const trousers = new THREE.SkinnedMesh(makeBreeches(rig, torso, thighs, cut));
  rider.add(trousers);
  trousers.bind(new THREE.Skeleton(rig.bones), rider.matrixWorld);
  return { rider, rig, torso, trousers };
}

const gallop: JockeyPoseInput = {
  phase: 2,
  speed: 17,
  effort: 0.85,
  bodyLift: 0.03,
  bodyPitch: 0.04,
  neckPitch: 0.78,
  raceElapsed: 28,
};
const poses: [string, JockeyPoseInput][] = [
  ["直線の前傾", gallop],
  ["コーナー", { ...gallop, phase: 4, turnLean: 0.15 }],
  ["入線後に鐙に立つ姿勢", { ...gallop, phase: 1.1, speed: 12, effort: 0, raceElapsed: undefined, runOut: 0.95 }],
  ["入線後の減速", { ...gallop, speed: 6, runOut: 0.8 }],
  ["パドックの常歩", { ...gallop, speed: 0, effort: 0, raceElapsed: undefined }],
];

describe("騎手の上着とキュロットの縫い目", () => {
  const { rider, rig, torso, trousers } = dressedRider();

  it("鐙に荷重した脚だけが腿と膝でたわみ、上着とブーツに接する縫い目は動かない", () => {
    const { position, normal, hemDistance, cuffDistance, uv } = trousers.geometry.attributes;
    const { position: pressed, normal: shading } = trousers.geometry.morphAttributes;
    expect(pressed).toHaveLength(2);
    expect(shading).toHaveLength(2);
    const a = new THREE.Vector3(),
      b = new THREE.Vector3();
    for (const [side, target] of pressed!.entries()) {
      let locked = 0,
        knee = 0,
        thigh = 0,
        turn = 0;
      for (let i = 0; i < position.count; i++) {
        const height = a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(target, i));
        const opposite = (position.getZ(i) < 0 ? 0 : 1) !== side;
        if (opposite || hemDistance.getX(i) <= 0 || cuffDistance.getX(i) === 0) locked = Math.max(locked, height);
        if (cuffDistance.getX(i) < 0.18) knee = Math.max(knee, height);
        if (uv.getX(i) > 0.1 && uv.getX(i) < 0.29) {
          thigh = Math.max(thigh, height);
          turn = Math.max(turn, a.fromBufferAttribute(normal, i).angleTo(b.fromBufferAttribute(shading![side], i)));
        }
      }
      expect(locked).toBe(0);
      expect(knee).toBeGreaterThan(0.001);
      expect(thigh).toBeGreaterThan(0.002);
      expect(Math.max(knee, thigh)).toBeLessThan(0.009);
      expect(turn).toBeGreaterThan(0.025);
    }
  });

  it("脇縫いは腰の後ろを横断せず、裁断ごとに腰のひだの位置が変わる", () => {
    const cuts = [4077630024, 3303216448].map(dressedRider);
    const [first, second] = cuts.map(cut => cut.trousers.geometry.attributes.breechPattern);
    const { position, uv } = cuts[0].trousers.geometry.attributes;
    let clearance = Infinity,
      difference = 0;
    for (let i = 0; i < first.count; i++) {
      if (Math.abs(position.getZ(i)) < 0.14) continue;
      if (uv.getX(i) < 0.02 && uv.getY(i) < 0.015) {
        clearance = Math.min(clearance, -first.getX(i), -second.getX(i));
      }
      if (Math.abs(first.getY(i)) < 0.025 && uv.getY(i) > 0.03) {
        difference = Math.max(difference, Math.abs(first.getY(i) - second.getY(i)));
      }
    }
    expect(clearance).toBeGreaterThan(0.012);
    expect(clearance).toBeLessThan(0.12);
    expect(difference).toBeGreaterThan(0.02);
    for (const cut of cuts) {
      cut.torso.geometry.dispose();
      cut.trousers.geometry.dispose();
      cut.trousers.skeleton.dispose();
    }
  });

  it("ブーツの内側から膝頭まで、曲げた膝の両側で布に沿った距離が単調に増える", () => {
    const distance = trousers.geometry.getAttribute("cuffDistance");
    const ends = inspectSurface(trousers.geometry).filter(ring => ring.every(i => distance.getX(i) === 0));
    expect(ends).toHaveLength(2);
    for (const ring of ends) {
      expect(ring).toHaveLength(BREECHES_SIDES);
      for (const index of ring) {
        let end = index;
        while (distance.getX(end) < 0.11) {
          const upper = end - BREECHES_SIDES;
          expect(distance.getX(upper)).toBeGreaterThan(distance.getX(end));
          end = upper;
        }
        expect(end).toBeGreaterThan(0);
      }
    }
  });

  it("ブーツの縁で裾が折り返し、膝を曲げても脇縫いが膝頭に回り込まない", () => {
    const { position, cuffDistance, breechPattern } = trousers.geometry.attributes;
    const ends = inspectSurface(trousers.geometry).filter(ring => ring.every(i => cuffDistance.getX(i) === 0));
    expect(ends).toHaveLength(2);
    for (const ring of ends) {
      const start = Math.min(...ring);
      const a = new THREE.Vector3(),
        b = new THREE.Vector3();
      const radius = (i: number) =>
        a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, i + BREECHES_SIDES / 2)) * 0.5;
      const cuff = start + BREECHES_SIDES / 4;
      expect(radius(cuff)).toBeLessThan(0.056);
      let lip = 0;
      for (let i = cuff; cuffDistance.getX(i) < 0.073; i -= BREECHES_SIDES) {
        lip = Math.max(lip, radius(i));
        expect(Math.abs(breechPattern.getX(i))).toBeLessThan(0.012);
        expect(breechPattern.getX(i - BREECHES_SIDES / 4)).toBeGreaterThan(0.036);
      }
      expect(lip).toBeGreaterThan(0.068);
      expect(lip).toBeLessThan(0.086);
    }
  });

  it("膝頭とブーツに入る裾は張ったまま、二つのひだが両脇から膝裏へ寄る", () => {
    const cuff = trousers.geometry.getAttribute("cuffDistance");
    const ends = inspectSurface(trousers.geometry).filter(ring => ring.every(i => cuff.getX(i) === 0));
    expect(ends).toHaveLength(2);
    for (const ring of ends) {
      const start = Math.min(...ring);
      const rear = start + BREECHES_SIDES / 2;
      const separation = (i: number) => cuff.getY(i) - cuff.getZ(i);
      for (const end of ring) {
        expect(cuff.getW(end)).toBe(0);
        const front = Math.cos((2 * Math.PI * (end - start)) / BREECHES_SIDES) > 0.5;
        let peak = 0;
        for (let i = end; cuff.getX(i) < 0.18; i -= BREECHES_SIDES) {
          peak = Math.max(peak, cuff.getW(i));
          // The two folds must not cross when viewed from the rear.
          expect(separation(i)).toBeGreaterThan(0);
        }
        if (front) expect(peak).toBe(0);
        if (Math.abs(end - rear) === BREECHES_SIDES / 4) {
          expect(peak).toBeGreaterThan(0.3);
          expect(separation(end)).toBeGreaterThan(separation(rear) + 0.02);
        }
      }
    }
  });

  it("深く伏せて横風を受けても、腰から背中の布は折れ返らず裾が全周でつながる", () => {
    const { rider, rig, torso, trousers } = dressedRider();
    const wind = new THREE.Vector3(1, 0, 3);
    const weights = torso.morphTargetInfluences!;
    const shirt = (i: number) => torso.localToWorld(torso.getVertexPosition(i, new THREE.Vector3()));
    const seat = (i: number) => trousers.getVertexPosition(i, new THREE.Vector3());
    let gap = 0,
      bend = 0;
    for (let k = 0; k < 24; k++) {
      const phase = (k * Math.PI) / 12;
      rig.pose({ ...gallop, phase, effort: 1, turnLean: 0.12 * Math.cos(phase), bodyPitch: 0.07 * Math.sin(phase) });
      weights[0] = 0.5 + 0.5 * Math.sin(phase);
      fillJacket(weights, 17, k / 60, 47, wind);
      rider.updateMatrixWorld(true);
      for (let col = 0; col < BREECHES_SIDES; col++) {
        gap = Math.max(gap, seat(col).distanceTo(shirt(col)));
      }
      // Follow the centre back and either side, omitting the hidden
      // return inside the jacket. Measure the turns in the posed mesh.
      const band = trousers.geometry.getAttribute("hemDistance");
      for (const col of [0, 1, 2, 4, BREECHES_SIDES - 4, BREECHES_SIDES - 2, BREECHES_SIDES - 1]) {
        const points = [];
        for (let i = col + 2 * BREECHES_SIDES; band.getX(i) < 0.26; i += BREECHES_SIDES) {
          points.unshift(seat(i));
        }
        // At the additional outer columns, stop above the waistband
        // before the side of the jacket gathers beneath the armpit.
        const shirtRows = col === 4 || col === BREECHES_SIDES - 4 ? 4 : 10;
        for (let row = 0; row < shirtRows; row++) points.push(shirt(row * BREECHES_SIDES + col));
        for (let i = 1; i < points.length - 1; i++) {
          const before = points[i].clone().sub(points[i - 1]),
            after = points[i + 1].clone().sub(points[i]);
          bend = Math.max(bend, before.angleTo(after));
        }
      }
    }
    expect(gap).toBeLessThan(1e-5);
    expect(bend).toBeLessThan(THREE.MathUtils.degToRad(40));
    torso.geometry.dispose();
    trousers.geometry.dispose();
    trousers.skeleton.dispose();
  });

  it("膝裏の布が折り返さず、膝頭の形と裾を保つ", () => {
    const tube = sweptForm(
      [
        [0.16, 0.12, 0.19, 0.083, 0.075],
        [0.28, 0.02, 0.19, 0.071, 0.064],
        [0.3, -0.007, 0.19, 0.068, 0.062],
        [0.25, -0.061, 0.19, 0.06, 0.057],
      ],
      BREECHES_SIDES
    );
    const p = tube.getAttribute("position"),
      original = p.clone();
    easeKnee(tube, 0, 9);
    const v = new THREE.Vector3();
    const inside = (row: number) => new THREE.Vector3().fromBufferAttribute(p, (row + 0.5) * BREECHES_SIDES);
    const span = inside(9).sub(inside(0));
    for (let row = 1; row <= 9; row++) {
      expect(
        inside(row)
          .sub(inside(row - 1))
          .dot(span)
      ).toBeGreaterThan(0);
    }
    for (let i = 0; i < p.count; i++) {
      if (i < BREECHES_SIDES || i >= BREECHES_SIDES * 9 || !(i % BREECHES_SIDES)) {
        expect(v.fromBufferAttribute(p, i)).toEqual(new THREE.Vector3().fromBufferAttribute(original, i));
      }
    }
    tube.dispose();
  });

  it("ウエストの縫い目を上着の裾全周から測り、重なり部分は内側に保つ", () => {
    const distance = trousers.geometry.getAttribute("hemDistance");
    expect(distance.count).toBe(trousers.geometry.getAttribute("position").count);
    for (let col = 0; col < BREECHES_SIDES; col++) {
      expect(distance.getX(col)).toBe(0);
      expect(distance.getX(col + BREECHES_SIDES)).toBeLessThan(0);
      const welt = distance.getX(col + 2 * BREECHES_SIDES);
      expect(welt).toBeGreaterThan(0.01);
      expect(welt).toBeLessThan(0.03);
    }
  });
  it("腰と左右の腿が辺を共有する一枚の面で、開口はウエストと左右の裾だけ", () => {
    const openings = inspectSurface(trousers.geometry);
    expect(openings).toHaveLength(3);
    rider.updateMatrixWorld(true);
    const loops = openings.map(loop => loop.map(i => trousers.getVertexPosition(i, new THREE.Vector3())));
    const hem = Array.from({ length: BREECHES_SIDES }, (_, i) =>
      torso.localToWorld(torso.getVertexPosition(i, new THREE.Vector3()))
    );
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
      trousers.localToWorld(trousers.getVertexPosition(i, new THREE.Vector3()))
    );
    const gaps = Array.from({ length: BREECHES_SIDES }, (_, i) => {
      const hem = torso.localToWorld(torso.getVertexPosition(i, new THREE.Vector3()));
      return Math.min(...vertices.map(point => point.distanceTo(hem)));
    });
    expect(Math.max(...gaps)).toBeLessThan(1e-5);
  });

  it.each(poses)("%sでも腰の後ろに左右の腿をつなぐ厚みが残る", (_, input) => {
    rig.pose(input);
    rider.updateMatrixWorld(true);
    const seat = new THREE.Box3();
    const point = new THREE.Vector3();
    for (let i = 0; i < trousers.geometry.getAttribute("position").count; i++) {
      trousers.getVertexPosition(i, point).sub(rig.hips.position);
      if (point.x < -0.025) seat.expandByPoint(point);
    }
    expect(seat.min.x).toBeLessThan(-0.11);
    expect(seat.max.y - seat.min.y).toBeGreaterThan(0.155);
    expect(seat.max.z - seat.min.z).toBeGreaterThan(0.24);
  });

  it.each(poses)("%sでも腿の付け根で外側の布がくびれない", (_, input) => {
    rig.pose(input);
    rider.updateMatrixWorld(true);
    const point = new THREE.Vector3(),
      hip = new THREE.Box3();
    for (let i = 0; i < trousers.geometry.getAttribute("position").count; i++) {
      trousers.getVertexPosition(i, point).sub(rig.hips.position);
      if (Math.abs(point.x) < 0.046 && Math.abs(point.y) < 0.046) hip.expandByPoint(point);
    }
    // The leg centres are 115 mm either side of the pelvis. Preserve at
    // least 80 mm of material and soft tissue over both thigh roots.
    expect(hip.max.z).toBeGreaterThan(0.195);
    expect(hip.min.z).toBeLessThan(-0.195);
  });
});
