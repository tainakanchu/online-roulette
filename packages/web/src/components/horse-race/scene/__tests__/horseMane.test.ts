import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { headShape, headSurface, NECK_ANGLE, NECK_SECTIONS } from "../horseAnatomy";
import { groomedMane, HorseMane, ManeContact } from "../horseMane";

it("draws both sides of the dense mane before sparse tips without relying on multisampling", () => {
  const map = new THREE.Texture();
  const material = groomedMane("#130b04", "#54381a", map, new ManeContact());
  const mane = new HorseMane(47, material);
  expect(material.transparent).toBe(true);
  expect(material.forceSinglePass).toBe(true);
  expect(material.depthWrite).toBe(true);
  for (const { geometry } of [mane.crest, mane.forelock]) {
    const layers = geometry.getAttribute("hairRibbon");
    const seen = new Set<number>();
    const index = geometry.getIndex()!;
    let previous = -1;
    for (let i = 0; i < index.count; i++) {
      const layer = layers.getZ(index.getX(i));
      if (layer < previous) throw Error("A translucent lock would occlude the dense layer");
      seen.add(layer);
      previous = layer;
    }
    expect([...seen]).toEqual([-1, 0, 1]);
    geometry.dispose();
  }
  material.dispose();
  map.dispose();
});

it("keeps focus on full locks without assigning the rail behind a fine wisp to the same focal plane", () => {
  const map = new THREE.Texture();
  const material = groomedMane("#130b04", "#54381a", map, new ManeContact());
  const mane = new HorseMane(47, material);
  const { geometry } = mane.crest;
  const [solid, fringe] = geometry.groups;
  const [, fine] = mane.crest.material as THREE.MeshPhysicalMaterial[];
  expect(geometry.groups).toHaveLength(2);
  expect(solid.count).toBe(fringe.start);
  const index = geometry.getIndex()!;
  expect(fringe.start + fringe.count).toBe(index.count);
  const layer = geometry.getAttribute("hairRibbon");
  expect(layer.getZ(index.getX(fringe.start - 1))).toBe(1);
  expect(layer.getZ(index.getX(fringe.start))).toBe(1);
  expect(fine.depthWrite).toBe(false);
  expect(fine.depthTest).toBe(true);
  expect(fine.alphaTest).toBeGreaterThan(0);
  expect(fine.alphaTest).toBeLessThan(material.alphaTest);
  expect(fine.onBeforeCompile).toBe(material.onBeforeCompile);
  expect(fine.map).toBe(material.map);
  expect(mane.forelock.material).toBe(material);
  const dispose = vi.fn();
  fine.addEventListener("dispose", dispose);
  material.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
  geometry.dispose();
  mane.forelock.geometry.dispose();
  map.dispose();
});

it("layers locks from the far side without flickering as a head-on camera sways", () => {
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(47, material);
  const camera = new THREE.PerspectiveCamera(),
    scene = new THREE.Scene();
  for (const mesh of [mane.crest, mane.forelock]) {
    const { geometry } = mesh,
      index = geometry.getIndex()!;
    expect(mesh.renderOrder).toBeGreaterThan(0); // after the translucent ears
    mesh.rotation.y = Math.PI / 2;
    mesh.updateMatrixWorld();
    function face(x: number, z: number) {
      camera.position.set(x, 0, z).applyQuaternion(mesh.quaternion);
      camera.updateMatrixWorld();
      mesh.onBeforeRender({} as THREE.WebGLRenderer, scene, camera, geometry, material, new THREE.Group());
    }
    const original = index.array.slice();
    const { position, hairRibbon } = geometry.attributes;
    function checkLayers(side: number) {
      let layer = -1,
        start = 0;
      for (let i = 0; i <= index.count; i += 6) {
        const next = i === index.count ? 2 : hairRibbon.getZ(index.getX(i));
        if (next === layer) continue;
        expect(next).toBe(layer + 1);
        const dz = position.getZ(index.getX(i - 6)) - position.getZ(index.getX(start));
        expect(dz * side).toBeGreaterThan(0);
        layer = next;
        start = i;
      }
    }
    face(0, 6);
    checkLayers(1);
    face(0, -6);
    checkLayers(-1);
    const version = index.version;
    face(6, 0.02);
    face(6, -0.02);
    expect(index.version).toBe(version);
    face(0, 6);
    expect(index.array.every((value, i) => value === original[i])).toBe(true);
    geometry.dispose();
  }
  material.dispose();
});

it.each([47, 157])("recovers lock centres from both edges at rest and in the wind (seed %i)", seed => {
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(seed, material);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    p = new THREE.Vector3();
  for (const mesh of [mane.crest, mane.forelock]) {
    const { geometry, morphTargetInfluences: weights } = mesh;
    const { hairRibbon, position } = geometry.attributes;
    for (const swept of [false, true]) {
      weights![0] = Number(swept);
      if (mesh === mane.crest) weights![6] = Number(swept);
      const span = geometry.getAttribute(swept ? "sweptSpan" : "lockSpan");
      const along = geometry.getAttribute(swept ? "sweptTangent" : "lockTangent");
      let error = 0,
        lengthError = 0;
      for (let i = 0; i < position.count; i++) {
        lengthError = Math.max(lengthError, Math.abs(p.fromBufferAttribute(along, i).length() - 1));
        const scale = [0.04, 0.02, 0.004][hairRibbon.getZ(i) + 1];
        const centre = hairRibbon.getX(i) < 0 ? a : b;
        mesh.getVertexPosition(i, centre).addScaledVector(p.fromBufferAttribute(span, i), -scale * hairRibbon.getX(i));
        if (centre === b) error = Math.max(error, a.distanceTo(b) / scale);
      }
      // Each component is quantized to the nearest signed byte.
      expect(lengthError).toBeLessThan(0.008);
      expect(error).toBeLessThan(Math.sqrt(3) / 127);
    }
    geometry.dispose();
  }
  material.dispose();
});

// The hair map runs from root (v = 1) to tip (v = 0).
function sample(mesh: THREE.Mesh, v: number) {
  const uv = mesh.geometry.getAttribute("uv");
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < uv.count; i++) {
    if (uv.getY(i) === v) points.push(mesh.getVertexPosition(i, new THREE.Vector3()));
  }
  return points;
}

function maxMotion(a: THREE.Vector3[], b: THREE.Vector3[]) {
  return Math.max(...a.map((p, i) => p.distanceTo(b[i])));
}

it.each(["crest", "forelock"] as const)("%sの毛先の曲がりと光沢が同じ方向に動き、隣の毛束には伝わらない", part => {
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(47, material);
  const { geometry } = mane[part];
  const { lockTangent: a, sweptTangent: b, uv } = geometry.attributes;
  const [, waveA, waveB] = geometry.morphAttributes.position!;
  let count = 0,
    error = 0,
    mismatch = 0,
    peak = 0;
  for (let i = 0; i < uv.count; i += 2) {
    const from = uv.getY(i) === 1 ? i : i - 2;
    const to = uv.getY(i) === 0 ? i : i + 2;
    const x = waveA.getY(to) - waveA.getY(from),
      y = waveB.getY(to) - waveB.getY(from);
    const length = Math.hypot(x, y);
    const u = a.getW(i),
      v = b.getW(i);
    peak = Math.max(peak, Math.hypot(u, v));
    mismatch = Math.max(mismatch, Math.abs(u - a.getW(i + 1)), Math.abs(v - b.getW(i + 1)));
    if (length < 0.0001) continue;
    count++;
    error = Math.max(error, Math.abs(u * y - v * x) / length, -(u * x + v * y) / length);
  }
  expect(count).toBeGreaterThan(120);
  expect(error).toBeLessThan(0.006);
  expect(mismatch).toBe(0);
  expect(peak).toBeGreaterThan(0.15);
  expect(peak).toBeLessThan(0.51);
  mane.crest.geometry.dispose();
  mane.forelock.geometry.dispose();
  material.dispose();
});

it("follows each hand in the nodding neck frame and releases it in the paddock", () => {
  const neck = new THREE.Group(),
    contact = new ManeContact();
  neck.position.set(0.78, 1.58, 0);
  const hands = [new THREE.Vector3(0.82, 2, -0.13), new THREE.Vector3(0.93, 2.04, 0.12)] as const;
  for (const pitch of [0.55, 0.7, 0.95]) {
    neck.rotation.set(0, 0.02, pitch);
    contact.pose(neck, hands);
    for (const [i, point] of contact.gloves.entries()) {
      const centre = point.clone().applyQuaternion(neck.quaternion).add(neck.position);
      expect(centre.distanceTo(hands[i])).toBeLessThan(0.033);
      expect(Math.sign(point.z)).toBe(Math.sign(hands[i].z));
    }
  }
  contact.pose(neck);
  expect(contact.gloves.every(p => p.y < -0.5)).toBe(true);
});

it("limits glove contact to loose hair on the neck", () => {
  const mane = new HorseMane(47, new THREE.MeshPhysicalMaterial());
  for (const part of [mane.crest, mane.forelock]) {
    const free = part.geometry.getAttribute("freeHair"),
      uv = part.geometry.getAttribute("uv");
    let rootWeight = 0,
      tipWeight = 0;
    for (let i = 0; i < free.count; i++) {
      if (uv.getY(i) === 1) rootWeight += free.getX(i);
      if (uv.getY(i) === 0) tipWeight += free.getX(i);
    }
    expect(rootWeight).toBe(0);
    expect(tipWeight > 0).toBe(part === mane.crest);
  }
});

it("keeps the underlayer narrow and the short poll locks spread over both sides of the neck", () => {
  for (const seed of [37, 42, 47, 157]) {
    const mane = new HorseMane(seed, new THREE.MeshPhysicalMaterial());
    const crest = mane.crest.geometry;
    const ribbons = crest.getAttribute("hairRibbon"),
      uv = crest.getAttribute("uv");
    const pos = crest.getAttribute("position");
    const widths: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      if (ribbons.getZ(i) === -1 && ribbons.getX(i) < 0 && uv.getY(i) === 1) {
        widths.push(pos.getX(i + 1) - pos.getX(i));
      }
    }
    expect(widths.length).toBeGreaterThan(0);
    expect(Math.max(...widths)).toBeLessThan(0.06);
    for (const speed of [1.5, 17]) {
      mane.update(0, speed, 0.2, 1.4, true);
      const tips = sample(mane.forelock, 0).filter(p => p.x < 0 && p.y < -0.04);
      expect(tips.some(p => p.z > 0.09)).toBe(true);
      expect(tips.some(p => p.z < -0.09)).toBe(true);
    }
  }
});

it.each([0, 0xffffffff, 3303216448])("carries the forelock across the poll and above the browband (seed %i)", seed => {
  const face = headShape(seed),
    { rim } = headSurface(face);
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(seed, material, rim(0.11, 0).y);
  const { forelock } = mane;
  const { position, hairRibbon, uv } = forelock.geometry.attributes;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  // Cut through the lock edges between the ears, partway down the
  // forehead and over the 12 mm band, including the gallop extremes.
  for (const speed of [1.5, 17])
    for (const phase of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      mane.update(0, speed, phase, 1, true);
      for (const x of [-0.012, 0.04, 0.11]) {
        const surface = rim(x, 0).y + (x === 0.11 ? 0.012 : 0);
        let exposed = 0,
          height = 0;
        for (let i = 0; i < position.count; i++) {
          if (hairRibbon.getZ(i) !== 0 || hairRibbon.getX(i) !== -1 || uv.getY(i) === 0) continue;
          forelock.getVertexPosition(i, a);
          forelock.getVertexPosition(i + 2, b);
          if (a.x > x || b.x <= x) continue;
          a.lerp(b, (x - a.x) / (b.x - a.x));
          if (Math.abs(a.z) > 0.045) continue;
          height = Math.max(height, a.y - surface);
          if (a.y > surface) exposed++;
        }
        expect(height).toBeLessThan(0.055);
        expect(exposed).toBeGreaterThan(14);
      }
    }
  expect(forelock.geometry.getIndex()!.count / 3).toBeLessThanOrEqual(2370);
  forelock.geometry.dispose();
  mane.crest.geometry.dispose();
  face.dispose();
  material.dispose();
});

it("breaks up the crest with narrow locks without increasing the race mesh triangle count", () => {
  const crest = new HorseMane(42, new THREE.MeshPhysicalMaterial()).crest.geometry;
  const ribbon = crest.getAttribute("hairRibbon"),
    uv = crest.getAttribute("uv");
  const pos = crest.getAttribute("position");
  let narrow = 0,
    wide = 0;
  for (let i = 0; i < pos.count; i++) {
    if (uv.getY(i) !== 1 || ribbon.getZ(i) !== 0 || ribbon.getX(i) !== -1) continue;
    if (pos.getX(i + 1) - pos.getX(i) < 0.018) narrow++;
    else wide++;
  }
  expect(narrow).toBeGreaterThan(wide);
  expect(wide).toBeGreaterThan(0);
  expect(crest.getIndex()!.count / 3).toBeLessThanOrEqual(6160);
});

it("たてがみと前髪は風を受けても根元の幅を保ち、毛先は細く分かれる", () => {
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(3303216448, material);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  for (const mesh of [mane.crest, mane.forelock]) {
    const { position, uv, hairRibbon } = mesh.geometry.attributes;
    for (const speed of [0, 18]) {
      mane.update(0, speed, 1.3, 0, true);
      let root = 0,
        largest = 0,
        count = 0;
      for (let i = 0; i < position.count; i += 2) {
        if (hairRibbon.getZ(i) !== 0) continue;
        const width = mesh.getVertexPosition(i, a).distanceTo(mesh.getVertexPosition(i + 1, b));
        if (uv.getY(i) === 1) root = width;
        if (uv.getY(i) === 0) {
          count++;
          largest = Math.max(largest, width / root);
        }
      }
      expect(count).toBeGreaterThan(45);
      expect(largest).toBeLessThan(0.32);
    }
    mesh.geometry.dispose();
  }
  material.dispose();
});

it("joins the swept arcs with continuous slopes while the lifted locks keep their height", () => {
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(3303216448, material);
  const { crest } = mane;
  const { uv, hairRibbon, sweptBend } = crest.geometry.attributes;
  const centre = (i: number) =>
    crest.getVertexPosition(i, new THREE.Vector3()).lerp(crest.getVertexPosition(i + 1, new THREE.Vector3()), 0.5);
  crest.morphTargetInfluences![0] = crest.morphTargetInfluences![6] = 1;
  const root = new THREE.Vector3(),
    up = new THREE.Vector3(Math.sin(0.52), Math.cos(0.52), 0);
  let peak = 0,
    peakTurn = 0,
    joins = 0;
  for (let i = 0; i < uv.count; ++i) {
    if (hairRibbon.getZ(i) < 0 || hairRibbon.getX(i) !== -1) continue;
    const mid = centre(i);
    if (uv.getY(i) === 1) root.copy(mid);
    peak = Math.max(peak, mid.clone().sub(root).dot(up));
    if (uv.getY(i) > 0.78 || uv.getY(i) < 0.2) continue;
    // d(4t(1-t)) at the join is -4 on the incoming and +4 on
    // the outgoing segment. Curvature is stored in units of 4 mm.
    const arc = new THREE.Vector3().fromBufferAttribute(sweptBend, i).multiplyScalar(4 * 0.004);
    const before = mid
      .clone()
      .sub(centre(i - 2))
      .sub(arc);
    const after = centre(i + 2)
      .sub(mid)
      .add(arc);
    peakTurn = Math.max(peakTurn, before.angleTo(after));
    if (sweptBend.getW(i) !== sweptBend.getW(i - 2)) joins++;
  }
  expect(joins).toBeGreaterThan(1000);
  expect(peakTurn).toBeLessThan(0.02);
  expect(peak).toBeGreaterThan(0.055);
  crest.geometry.dispose();
  mane.forelock.geometry.dispose();
  material.dispose();
});

it.each(["crest", "forelock"] as const)("pins %s roots while the tips lift and move with the stride", part => {
  const mane = new HorseMane(47, new THREE.MeshPhysicalMaterial());
  const mesh = mane[part];
  const roots = sample(mesh, 1);
  const tips = (speed: number, phase: number) => {
    mane.update(0, speed, phase, 0, true);
    return sample(mesh, 0);
  };
  const rest = tips(0, 0);
  const walk = maxMotion(tips(1.5, 0), tips(1.5, Math.PI / 2));
  const run = tips(18, 0);
  const stride = maxMotion(run, tips(18, Math.PI));
  expect(walk).toBeGreaterThan(0.005);
  expect(stride).toBeGreaterThan(2 * walk);
  const mean = (points: THREE.Vector3[]) =>
    points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
  const lift = mean(run).sub(mean(rest));
  expect(lift.x).toBeLessThan(0);
  expect(lift.y).toBeGreaterThan(0);
  mane.setWind(new THREE.Vector3(0, 0, 6), 0);
  const crosswind = mean(tips(18, 0)).sub(mean(run));
  expect(crosswind.z).toBeGreaterThan(0.01);
  expect(maxMotion(roots, sample(mesh, 1))).toBe(0);
  mane.setWind(new THREE.Vector3(), 0);
  expect(maxMotion(rest, tips(0, 0))).toBe(0);
});

it.each([47, 3303216448])("疾走中は一部の毛束が首筋から離れ、歩ごとに波打つ（seed %i）", seed => {
  const material = new THREE.MeshPhysicalMaterial();
  const mane = new HorseMane(seed, material);
  const { uv, hairRibbon } = mane.crest.geometry.attributes;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  const lifts = [0, 1, 2, 3].map(quarter => {
    mane.update(0, 18, (quarter * Math.PI) / 2, 0, true);
    let total = 0,
      raised = 0;
    for (let i = 0; i < uv.count; i += 2) {
      if (uv.getY(i) > 0.55 || hairRibbon.getZ(i) !== 0) continue;
      mane.crest.getVertexPosition(i, a).lerp(mane.crest.getVertexPosition(i + 1, b), 0.5);
      if (a.x < 0.45 || a.x > 0.85) continue;
      const section = NECK_SECTIONS.findIndex(point => point[0] >= a.x);
      const [start, y] = NECK_SECTIONS[section - 1],
        [end, next] = NECK_SECTIONS[section];
      const gap = a.y - THREE.MathUtils.lerp(y, next, (a.x - start) / (end - start));
      if (gap > 0.08) raised++;
      total++;
    }
    return raised / total;
  });
  expect(Math.min(...lifts)).toBeGreaterThan(0.025);
  expect(Math.max(...lifts)).toBeLessThan(0.2);
  expect(Math.max(...lifts) - Math.min(...lifts)).toBeGreaterThan(0.012);
  mane.crest.geometry.dispose();
  mane.forelock.geometry.dispose();
  material.dispose();
});

it("repeats the same locks for each runner in replays", () => {
  const material = new THREE.MeshPhysicalMaterial();
  const tips = (seed: number) => sample(new HorseMane(seed, material).crest, 0);
  expect(maxMotion(tips(42), tips(42))).toBe(0);
  expect(maxMotion(tips(42), tips(43))).toBeGreaterThan(0.01);
});

it("does not replay previous strides as speed changes after a long walk", () => {
  const mane = new HorseMane(42, new THREE.MeshPhysicalMaterial());
  mane.update(0, 4, 1200, 360, true);
  const before = sample(mane.crest, 0);
  mane.update(1 / 60, 4.03, 1200.1, 360 + 1 / 60, false);
  expect(maxMotion(before, sample(mane.crest, 0))).toBeLessThan(0.01);
});

it("keeps the crest rooted to the same blend of neck and barrel as the skin", () => {
  const neck = new THREE.Group();
  const mane = new HorseMane(37, new THREE.MeshPhysicalMaterial());
  neck.add(mane.crest);
  const roots = sample(mane.crest, 1),
    up = new THREE.Vector3(0, 0, 1);
  expect(roots.some(p => p.x < 0.28)).toBe(true);
  expect(roots.some(p => p.x > 0.9)).toBe(true);
  for (const pitch of [0.42, 0.65, 0.98]) {
    neck.rotation.z = pitch;
    mane.update(0, pitch < 0.8 ? 17 : 1.5, 1.1, 4, true);
    const posed = sample(mane.crest, 1).map(point => point.applyQuaternion(neck.quaternion));
    const skin = roots.map(root => {
      const fixed = root.clone().applyAxisAngle(up, NECK_ANGLE);
      const moving = root.clone().applyQuaternion(neck.quaternion);
      return fixed.lerp(moving, THREE.MathUtils.smoothstep(root.x, -0.04, 0.4));
    });
    expect(maxMotion(posed, skin)).toBeLessThan(0.00001);
  }
});

it("sweeps the main locks back while keeping shorter hair low at the rider's hands", () => {
  const mane = new HorseMane(37, new THREE.MeshPhysicalMaterial());
  const roots = sample(mane.crest, 1);
  mane.update(0, 1, 0, 0, true);
  const rest = sample(mane.crest, 0);
  for (const phase of [0, 1.6, 3.1, 4.7]) {
    mane.update(0, 18, phase, 0, true);
    const run = sample(mane.crest, 0);
    const sweep = run.map((tip, i) => rest[i].x - tip.x);
    const mid = sweep.filter((_, i) => roots[i].x > 0.52 && roots[i].x < 0.85);
    const base = sweep.filter((_, i) => roots[i].x < 0.28);
    const mean = (distances: number[]) => distances.reduce((a, b) => a + b, 0) / distances.length;
    expect(mean(mid)).toBeGreaterThan(0.11);
    expect(mean(mid)).toBeGreaterThan(1.5 * mean(base));
  }
});

it.each([37, 42, 47, 157])("streams only the exposed locks in a low arc at racing speed (seed %i)", seed => {
  const mane = new HorseMane(seed, new THREE.MeshPhysicalMaterial());
  const { geometry, morphTargetInfluences: weights } = mane.crest;
  const { hairRibbon, uv, position } = geometry.attributes;
  const loft = geometry.morphAttributes.position![6];
  let raised = 0,
    peak = 0,
    fixed = 0;
  for (let i = 0; i < loft.count; i++) {
    const y = loft.getY(i);
    peak = Math.max(peak, y);
    if (y > 0.025 && loft.getX(i) < 0) raised++;
    if (hairRibbon.getZ(i) < 0 || uv.getY(i) === 1 || position.getX(i) < 0.26) {
      fixed = Math.max(fixed, Math.abs(y));
    }
  }
  expect(fixed).toBe(0);
  expect(raised).toBeGreaterThan(30);
  mane.setWind(new THREE.Vector3(-6, 0, 0), 0);
  mane.update(0, 1.5, 0, 0, true);
  expect(weights![6]).toBe(0);
  const heights: number[] = [];
  for (let i = 0; i <= 24; i++) {
    mane.update(0, 17, (i * Math.PI) / 12, 0, true);
    heights.push(peak * weights![6]);
  }
  expect(Math.max(...heights)).toBeLessThan(0.105);
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.008);
});
