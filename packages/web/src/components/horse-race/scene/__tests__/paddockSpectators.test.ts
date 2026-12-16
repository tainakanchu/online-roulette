import { expect, it } from "vitest";
import * as THREE from "three";
import { addTerraceSpectators, jacketPanels, spectatorGeometry } from "../paddockSpectators";

const daylight = {
  uCloudCover: { value: 0.4 },
  uSunDir: { value: new THREE.Vector3(-0.53, 0.704, -0.47).normalize() },
};

it.each([true, false])("keeps both hands on the folded paper as it moves (detailed=%s)", detailed => {
  const geometry = spectatorGeometry("paper", detailed, "race");
  const position = geometry.getAttribute("position");
  const lift = geometry.getAttribute("lift");
  const surface = geometry.getAttribute("surface");
  for (const phase of [0, 0.5, 1]) {
    const paper: THREE.Vector3[] = [],
      hands: THREE.Vector3[] = [];
    for (let i = 0; i < position.count; i++) {
      const part = surface.getW(i);
      if (part !== 8 && part !== 9) continue;
      const point = new THREE.Vector3()
        .fromBufferAttribute(position, i)
        .addScaledVector(new THREE.Vector3().fromBufferAttribute(lift, i), phase);
      (part === 8 ? paper : hands).push(point);
    }
    for (const side of [-1, 1]) {
      const edge = paper.filter(v => v.x * side > 0.18);
      const gap = Math.min(...edge.flatMap(p => hands.map(h => h.distanceTo(p))));
      expect(gap).toBeLessThan(0.019);
      // Four fingers fold across the printed side. The thumb remains
      // behind the page, facing the reader.
      const pads = hands.filter(p => p.x * side >= 0.136 && p.x * side < 0.171);
      const offsets = pads.map(p => {
        const y = p.y + phase * 0.145 - 1.239;
        const edge = Math.abs(p.x) / 0.196;
        return p.z - phase * 0.011 - (0.357 + 0.505 * y + (1 - edge) * 0.026 - y * edge * 0.16);
      });
      expect(Math.min(...offsets)).toBeLessThan(-0.006);
      expect(Math.max(...offsets)).toBeGreaterThan(0.01);
    }
  }
  geometry.dispose();
});

function buildCrowd() {
  const crowd = new THREE.InstancedMesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial(), 1);
  const viewers = Array.from({ length: 72 }, (_, i) => {
    const heading = Math.max(0, i - 36) / 34;
    const x = i < 36 ? -i * 0.75 : -27 - Math.sin(heading) * 25;
    return [x, 0.45, -Math.cos(heading) * 25, Math.PI / 2 + heading, 1, i < 18 ? 0 : 1] as const;
  });
  let seed = 937;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  addTerraceSpectators(
    crowd,
    viewers,
    {
      ...daylight,
      uTime: { value: 0 },
      uAmp: { value: 0.035 },
      uFinishSeconds: { value: -100 },
    },
    random
  );
  const batches = crowd.children.filter(
    (child): child is THREE.InstancedMesh =>
      child instanceof THREE.InstancedMesh && child.geometry.hasAttribute("motion")
  );
  return { crowd, batches, viewers };
}

it("keeps the near crowd facing the ring from the straight through the bend", () => {
  const { crowd, batches, viewers } = buildCrowd();
  const matrix = new THREE.Matrix4(),
    facing = new THREE.Vector3();
  const placed = new Set<number>();
  for (const batch of batches) {
    for (let i = 0; i < batch.count; i++) {
      batch.getMatrixAt(i, matrix);
      const [x, y, z] = new THREE.Vector3().setFromMatrixPosition(matrix).toArray();
      const spot = viewers.findIndex(
        ([sx, sy, sz]) => Math.abs(sx - x) < 0.01 && Math.abs(sy - y) < 0.01 && Math.abs(sz - z) < 0.01
      );
      expect(spot).toBeGreaterThanOrEqual(0);
      placed.add(spot);
      const heading = viewers[spot][3] - Math.PI / 2;
      facing.setFromMatrixColumn(matrix, 2).normalize();
      expect(facing.x * Math.sin(heading) + facing.z * Math.cos(heading)).toBeGreaterThan(0.9);
    }
  }
  expect(placed.size).toBe(viewers.length);
  crowd.dispose();
});

it("reserves fine geometry for the front bank and bakes neighbour shade at both detail levels", () => {
  const { crowd, batches } = buildCrowd();
  let detailed = 0;
  for (const { geometry, count } of batches) {
    const surface = geometry.getAttribute("surface");
    for (let i = 0; i < surface.count; i++) {
      if (surface.getW(i) === 13) {
        detailed += count;
        break;
      }
    }
    const light = geometry.getAttribute("crowdLight");
    const trousers = geometry.getAttribute("trousers");
    expect(light.count).toBe(count);
    for (let i = 0; i < count; i++) {
      expect(light.getZ(i)).toBeGreaterThan(0);
      expect(trousers.getW(i)).toBeGreaterThanOrEqual(0);
      expect(trousers.getW(i)).toBeLessThan(jacketPanels.length);
    }
    // Matrix (4), instance colour (1), one slot for a material UV.
    expect(Object.keys(geometry.attributes).length + 6).toBeLessThanOrEqual(16);
  }
  expect(detailed).toBe(18);
  crowd.dispose();
});

it("samples a complete face for every near spectator and distinguishes the back of the head", () => {
  const { crowd, batches } = buildCrowd();
  const faces = new Set<number>();
  for (const { geometry, count } of batches) {
    const portrait = geometry.getAttribute("portrait");
    expect(portrait.count).toBe(count);
    for (let i = 0; i < count; i++) {
      const x = portrait.getX(i),
        y = portrait.getY(i);
      const width = portrait.getZ(i),
        height = portrait.getW(i);
      faces.add(x);
      // Keep the cheeks and chin inside the same 256 x 512 atlas cell.
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
      expect((x % 256) - width).toBeGreaterThan(0);
      expect((x % 256) + width).toBeLessThan(256);
      expect((y % 512) - height * 0.76).toBeGreaterThan(0);
      expect((y % 512) + height).toBeLessThan(512);
    }
    const surface = geometry.getAttribute("surface");
    const eyeLevel = [];
    for (let i = 0; i < surface.count; i++) {
      if (surface.getW(i) === 3 && Math.abs(surface.getY(i)) < 0.03) eyeLevel.push(surface.getZ(i));
    }
    expect(Math.max(...eyeLevel)).toBeGreaterThan(0.9);
    expect(Math.min(...eyeLevel)).toBeLessThan(-0.9);
  }
  expect(faces.size).toBeGreaterThan(1);
  crowd.dispose();
});

it("separates adjacent portraits across accessories and avoids pulling trouser cuffs through the opposite leg", () => {
  const { crowd, batches, viewers } = buildCrowd();
  const faces = new Map<number, number>();
  const matrix = new THREE.Matrix4();
  for (const batch of batches) {
    const { position, surface, portrait } = batch.geometry.attributes;
    const legs = new Set<number>();
    for (let i = 0; i < position.count; i++) {
      if (surface.getW(i) === 2) legs.add(surface.getY(i));
    }
    expect(legs).toEqual(new Set([-1, 1]));
    for (let i = 0; i < batch.count; i++) {
      batch.getMatrixAt(i, matrix);
      faces.set(matrix.elements[12], portrait.getX(i));
    }
  }
  for (let i = 1; i < 36; i++) expect(faces.get(viewers[i][0])).not.toBe(faces.get(viewers[i - 1][0]));
  crowd.dispose();
});

it("tracks a passing horse with a delayed camera lift and relaxes after it leaves", () => {
  const crowd = new THREE.InstancedMesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial(), 1);
  const uTime = { value: 0 };
  let roll = 0;
  const update = addTerraceSpectators(
    crowd,
    [[0, 0.45, -25, Math.PI / 2]],
    {
      ...daylight,
      uTime,
      uAmp: { value: 0.035 },
      uFinishSeconds: { value: -100 },
    },
    () => (roll++ === 0 ? 0 : 0.5)
  ); // A photographer facing straight ahead.
  const photographer = crowd.children[0] as THREE.InstancedMesh;
  const pose = photographer.geometry.getAttribute("focusPose");
  const center = new THREE.Vector3(150, 0, 320);
  const position = center.clone();
  const walkers = [{ horse: { root: { position } } }];
  function move(x: number, z: number, frames: number) {
    position.set(x + center.x, 0, z + center.z);
    for (let i = 0; i < frames; i++) {
      uTime.value += 1 / 60;
      const previous = pose.getX(0);
      update(1 / 60, walkers, center);
      expect(Math.abs(pose.getX(0) - previous)).toBeLessThan(0.04);
    }
  }

  move(5.6, -18, 45);
  expect(pose.getX(0)).toBeLessThan(-0.35);
  expect(pose.getZ(0)).toBeLessThan(0.2);
  move(0, -18, 3);
  expect(pose.getZ(0)).toBeLessThan(0.45);
  move(0, -18, 36);
  expect(pose.getZ(0)).toBeGreaterThan(0.76);
  move(-5, -18, 48);
  expect(pose.getX(0)).toBeGreaterThan(0.35);
  move(0, -34, 60); // A horse behind the terrace must not attract the lens.
  expect(pose.getZ(0)).toBeLessThan(0.1);
  crowd.dispose();
});
