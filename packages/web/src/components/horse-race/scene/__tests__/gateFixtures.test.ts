import { expect, it } from "vitest";
import * as THREE from "three";
import { gateEnamel, gateFixtures, GATE_HEADER, NUMBER_PLATE } from "../gateFixtures";
import { axleOffset, axleHeight, gateWheel } from "../gateWheel";

function fixtures() {
  const parts: { name: string; box: THREE.Box3; triangles: number }[] = [];
  const fittings = gateFixtures((name, geometry, x, y, z) => {
    expect(geometry.index).not.toBeNull();
    geometry.translate(x, y, z);
    geometry.computeBoundingBox();
    parts.push({ name, box: geometry.boundingBox!, triangles: geometry.index!.count / 3 });
    geometry.dispose();
  });
  return { parts, fittings };
}

it.each([
  [2, 1.7],
  [8, 1.7],
  [17, 0.9],
])("看板の上下を枠で支え、留め金が場名と番号を隠さない（%i頭）", (count, pitch) => {
  const { parts, fittings } = fixtures();
  const { y, height, forward } = GATE_HEADER;
  const width = count * pitch,
    top = 2,
    bottom = top - width;
  fittings.header(0, top, bottom, count);
  const text = new THREE.Box3(
    new THREE.Vector3(forward - 0.005, y - 0.235, bottom + 0.045),
    new THREE.Vector3(1, y + 0.235, top - 0.045)
  );
  expect(
    parts.every(({ box }) => box.min.y > NUMBER_PLATE.y + NUMBER_PLATE.height / 2 && !box.intersectsBox(text))
  ).toBe(true);
  for (const edge of [y - height / 2, y + height / 2]) {
    expect(
      parts.some(
        ({ box }) =>
          box.min.z <= bottom &&
          box.max.z >= top &&
          box.min.y < edge &&
          box.max.y > edge &&
          box.min.x < 0.075 &&
          box.max.x > forward
      )
    ).toBe(true);
  }
  expect(parts.reduce((n, p) => n + p.triangles, 0)).toBeLessThan(160 + count * 64);
});

it.each([
  [1, NUMBER_PLATE.width],
  [8, 13.6],
  [17, 15.3],
])("折り返した表示面は下地に潜らず、数字と場名の比率を保つ（%i区画）", (bays, width) => {
  const height = bays === 1 ? NUMBER_PLATE.height : GATE_HEADER.height;
  const surface = gateEnamel(width, height, bays);
  const { position, uv, normal } = surface.attributes;
  for (let i = 0; i < position.count; i++) {
    expect(uv.getX(i)).toBeCloseTo(0.5 - position.getZ(i) / width, 5);
    expect(uv.getY(i)).toBeCloseTo(0.5 + position.getY(i) / height, 5);
    expect(normal.getX(i)).toBeGreaterThan(0.9);
    expect(position.getX(i)).toBeGreaterThan(-0.02);
  }
  expect(surface.index!.count / 3).toBeLessThanOrEqual(32 * bays);
  surface.dispose();
});

it.each([0.9, 1.7])("番号板はケースに収まり、配線が隣の馬房の番号にかからない（幅 %f）", width => {
  const { parts, fittings } = fixtures();
  fittings.numberCase(0, 0, width);
  const plate = NUMBER_PLATE;
  const backing = parts.find(part => part.name === "GateRubber" && part.box.min.z < 0)!.box;
  expect(plate.forward - backing.max.x).toBeGreaterThan(0.02);
  const lips = parts.filter(
    ({ name, box }) =>
      name === "GateRubber" &&
      box.min.x <= plate.forward &&
      box.max.x >= plate.forward &&
      box.min.y < plate.y &&
      box.max.y > plate.y
  );
  expect(lips).toHaveLength(2);
  expect(lips.every(({ box }) => Math.min(Math.abs(box.min.z), Math.abs(box.max.z)) <= plate.width / 2)).toBe(true);
  expect(backing.max.z).toBeGreaterThan(plate.width / 2);
  expect(backing.min.y).toBeLessThan(plate.y - plate.height / 2);
  expect(parts.every(({ box }) => box.min.y > 3.39 && box.min.z > -width / 2 && box.max.z < width / 2 + 0.01)).toBe(
    true
  );
  const text = new THREE.Box3(new THREE.Vector3(plate.forward, 3.46, -0.19), new THREE.Vector3(1, 3.995, 0.19));
  expect(parts.some(({ box }) => box.intersectsBox(text))).toBe(false);
});

it.each([-1, 1])("左右のステップは車輪や扉の範囲外にあり、ハブは既存の6穴に合う（側 %i）", side => {
  const { parts, fittings } = fixtures();
  fittings.runningBoard(0, side);
  expect(
    parts.every(
      ({ box }) =>
        box.min.x > -2.3 + axleHeight &&
        box.max.x < 2.3 - axleHeight &&
        Math.min(box.min.z * side, box.max.z * side) > 0.16
    )
  ).toBe(true);
  parts.length = 0;
  fittings.jack(0, 0, side);
  const centres = parts.map(({ box }) => box.getCenter(new THREE.Vector3()));
  const nuts = centres.filter(p => Math.abs(p.z * side - axleOffset - 0.195) < 0.001);
  expect(nuts).toHaveLength(6);
  for (const p of nuts) expect(Math.hypot(p.x, p.y - axleHeight)).toBeCloseTo(0.18, 4);
});

it("タイヤの溝を残したまま接地面に前後の幅を持たせる", () => {
  const wheel = gateWheel();
  const p = wheel.getAttribute("position");
  const patch = new THREE.Box3();
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) + axleHeight < 0.0001) patch.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, i));
  }
  const size = patch.getSize(new THREE.Vector3());
  expect(size.x).toBeGreaterThan(0.16);
  expect(size.z).toBeGreaterThan(0.23);
  wheel.dispose();
});
