import { expect, it } from "vitest";
import * as THREE from "three";
import {
  bankBranches,
  chaseOffset,
  chaseRailAt,
  chaseShrubs,
  infieldMap,
  mapArea,
  serviceOffset,
  serviceSpurs,
} from "../infieldLayout";
import { createPondBank, shoreRadius } from "../pondBank";
import { createCourseUniforms } from "../surfaceCommon";
import { NAKAYAMA_DIRT } from "../../../../utils/trackPath";

it("keeps the wet bank inside the water disc and beds the outside into the sloping ground", () => {
  const pond = { x: 117, z: 90.5, radiusX: 55, radiusZ: 16 };
  const ground = (x: number, z: number) => 0.001 * x - 0.003 * z;
  const flora = new THREE.Texture();
  const bank = createPondBank(pond, ground, createCourseUniforms(new THREE.Vector3(1, 1, 0)), flora);
  expect(bank.material.map).toBe(flora);
  const { position, normal, color } = bank.geometry.attributes;
  const minRadius = Math.cos(Math.PI / 128); // Water disc chord midpoints
  for (let i = 0; i < 320; ++i) {
    const angle = (i * Math.PI * 2) / 320;
    const r = shoreRadius(angle);
    expect(r).toBeLessThan(minRadius);
    const start = i * 8;
    expect(position.getY(start)).toBeLessThan(0.02);
    expect(position.getY(start + 1)).toBeGreaterThan(0.02);
    expect(position.getY(start + 5)).toBeGreaterThan(0.3);
    expect(normal.getY(start + 5)).toBeGreaterThan(0);
    const end = start + 7;
    const x = position.getX(end),
      z = position.getZ(end);
    expect(position.getY(end)).toBeLessThan(ground(x, z));
    expect(Math.hypot((x - pond.x) / pond.radiusX, (z - pond.z) / pond.radiusZ)).toBeGreaterThan(1);
  }
  expect(bank.geometry.index!.count / 3).toBeLessThan(30000);
  expect(normal.array.every(Number.isFinite)).toBe(true);
  // The outer grass ring crosses a planted shoulder at the east end and
  // a clear sightline at the near bank. Only the grass receives contact.
  const shoulder = 0,
    clearing = 240 * 8;
  expect(color.getY(shoulder + 6)).toBeLessThan(0.5 * color.getY(clearing + 6));
  expect(color.getY(shoulder + 3)).toBeGreaterThan(0.7 * color.getY(clearing + 3));
  bank.geometry.dispose();
  bank.material.dispose();
  flora.dispose();
});

it("keeps the evergreen cutouts on the crown and shoulders without cutting holes in the bank", () => {
  const pond = { x: 117, z: 90.5, radiusX: 55, radiusZ: 16 };
  const flora = new THREE.Texture();
  const bank = createPondBank(pond, () => 0, createCourseUniforms(new THREE.Vector3(1, 1, 0)), flora);
  try {
    const { uv, position, normal } = bank.geometry.attributes;
    const index = bank.geometry.index!;
    let shoulders = 0,
      crowns = 0,
      outside = 0,
      mixed = 0;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i),
        v = uv.getY(i);
      if (u === 0 && v === 0) continue;
      // Only the bottom-right evergreen tile, inset on every edge.
      if (i < 320 * 8 || u <= 0.75 || u >= 1 || v <= 0 || v >= 0.5 || normal.getY(i) <= 0) outside++;
      if (v < 0.4) continue;
      if (position.getY(i) > 1) crowns++;
      else if (position.getY(i) > 0.2) shoulders++;
    }
    // The material shares one draw. A triangle crossing from solid
    // ground to a leaf UV would interpolate through the flower tiles.
    for (let i = 0; i < index.count; i += 3) {
      const u = uv.getX(index.getX(i)) > 0;
      if (u !== uv.getX(index.getX(i + 1)) > 0 || u !== uv.getX(index.getX(i + 2)) > 0) mixed++;
    }
    expect(outside).toBe(0);
    expect(mixed).toBe(0);
    expect(crowns).toBeGreaterThan(1000);
    expect(shoulders).toBeGreaterThan(crowns);
  } finally {
    bank.geometry.dispose();
    bank.material.dispose();
    flora.dispose();
  }
});

it("keeps the vehicle entrances clear and shades the clipped shrubs at their actual roots", () => {
  const pixels = infieldMap([], { x: 0.4, y: 1, z: 0.3 });
  for (const { x, z, radius, height, spread } of chaseShrubs) {
    const col = Math.floor((x - mapArea.x) * mapArea.scale);
    const row = Math.floor((z - mapArea.z) * mapArea.scale);
    const offset = (row * mapArea.width + col) * 2;
    expect(pixels[offset]).toBe(0);
    expect(pixels[offset + 1]).toBeGreaterThan(170);
    // The spreading bough and the low shoot each have their own
    // contact, even when they reach beyond the main root's shadow.
    const limbs = bankBranches(x, z, radius, height, spread);
    expect(limbs).toHaveLength(3);
    for (const limb of limbs) {
      const u = Math.floor((limb.x - mapArea.x) * mapArea.scale);
      const v = Math.floor((limb.z - mapArea.z) * mapArea.scale);
      const base = (v * mapArea.width + u) * 2;
      expect(pixels[base]).toBe(0);
      expect(pixels[base + 1]).toBeGreaterThan(200);
    }
    const p = NAKAYAMA_DIRT.pointAt(x, serviceOffset);
    expect(z - p.z - radius).toBeGreaterThan(4);
  }
  for (let s = 4; s < 320; s += 4) {
    if (!chaseRailAt(s)) continue;
    const p = NAKAYAMA_DIRT.pointAt(s, chaseOffset);
    for (const spur of serviceSpurs) expect(Math.abs(p.x - spur)).toBeGreaterThan(3.5);
  }
});

it("groups spreading crowns on the bank without closing the clearings between them", () => {
  const gaps = chaseShrubs.slice(1).map(({ x, radius, spread }, i) => {
    const prev = chaseShrubs[i];
    return x - radius * spread - (prev.x + prev.radius * prev.spread);
  });
  expect(gaps.filter(gap => gap < 0).length).toBeGreaterThan(gaps.length / 3);
  expect(gaps.filter(gap => gap > 3)).toHaveLength(2);
});

it("beds the spreading crowns into both sides of a sloping bank", () => {
  const pond = { x: 117, z: 90.5, radiusX: 55, radiusZ: 16 };
  const ground = (x: number, z: number) => 4 + 0.02 * (x - 117) - 0.055 * (z - 70);
  const bank = createPondBank(pond, ground, createCourseUniforms(new THREE.Vector3(1, 1, 0)));
  const pos = bank.geometry.attributes.position;
  for (const { x, z, radius, height } of chaseShrubs) {
    const roots = new Set<number>();
    let top = 0;
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.getX(i) - x,
        dz = pos.getZ(i) - z;
      if (dx * dx + dz * dz > radius * radius) continue;
      const rise = pos.getY(i) - ground(pos.getX(i), pos.getZ(i));
      if (rise < 0) roots.add((dx < 0 ? 1 : 0) + (dz < 0 ? 2 : 0));
      top = Math.max(top, rise);
    }
    expect(roots.size).toBe(4);
    expect(top).toBeGreaterThan(0.9 * height);
  }
  bank.geometry.dispose();
  bank.material.dispose();
});
