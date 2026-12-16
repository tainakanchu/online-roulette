import { expect, it } from "vitest";
import * as THREE from "three";
import {
  COURSE_SECTIONS,
  DIRT_CHUTE,
  FINISH_S,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  NAKAYAMA_OUTER,
  dirtEntryAt,
  raceSurfaceAt,
} from "../../../../utils/trackPath";
import { createTrackRibbon, markSandVerge, vergeDrop, vergeSlope } from "../trackRibbon";

it("confines sand deposits to the dirt shoulders, leaving the shared infield and turf start green", () => {
  const terrain = new THREE.PlaneGeometry();
  markSandVerge(terrain, false);
  expect(new Set(terrain.getAttribute("sandVerge").array)).toEqual(new Set([0]));
  terrain.dispose();
  for (const section of COURSE_SECTIONS) {
    const verge = createTrackRibbon(section, true, () => 0).geometry;
    const mask = verge.getAttribute("sandVerge");
    expect(mask.count).toBe(verge.getAttribute("position").count);
    expect(new Set(mask.array)).toEqual(new Set([section.surface === "dirt" ? 1 : 0]));
    verge.dispose();
  }
});

it("blends both crossing turf loops into the dirt chute shoulder only while it is in use", () => {
  for (const section of COURSE_SECTIONS.filter(s => s.surface === "turf")) {
    const strip = createTrackRibbon(section, false, () => 0);
    const cut = strip.geometry.getAttribute("crossCut");
    const flat = () => cut.array.every(x => x === 0);
    expect(flat()).toBe(true);
    strip.setDirtStart(true);
    // Only the inner and outer loops run under the start. Preserve
    // the start strip's own wear and both distant turf starts.
    if (section.path === NAKAYAMA_INNER || section.path === NAKAYAMA_OUTER) {
      expect(cut.array.some(x => x === 255)).toBe(true);
      expect(cut.array.some(x => x > 0 && x < 255)).toBe(true);
      expect(cut.array.some(x => x === 0)).toBe(true);
    } else {
      expect(flat()).toBe(true);
    }
    strip.setDirtStart(false, true);
    expect(flat()).toBe(true);
    strip.geometry.dispose();
  }
});

it("keeps the visible surface at hoof height through the 1200 m dirt start and restores both turf loops", () => {
  const turf = new THREE.MeshBasicMaterial();
  const dirt = new THREE.MeshBasicMaterial();
  const ribbons = COURSE_SECTIONS.flatMap(section =>
    [false, true].map(verge => {
      const ribbon = createTrackRibbon(section, verge, () => -10);
      const material = verge || section.surface === "turf" ? turf : dirt;
      return { ...ribbon, mesh: new THREE.Mesh(ribbon.geometry, material) };
    })
  );
  const meshes = ribbons.map(r => r.mesh);
  const ray = new THREE.Raycaster();
  const top = (x: number, z: number) => {
    ray.ray.origin.set(x, 10, z);
    ray.ray.direction.set(0, -1, 0);
    return ray.intersectObjects(meshes, false)[0];
  };
  const start = FINISH_S - 1200;
  const crossings = [24, 90, 135].map(m => DIRT_CHUTE.pointAt(start + m));
  const original = crossings.map(p => top(p.x, p.z).point.y);
  for (const r of ribbons) r.setDirtStart(true);
  for (const lateral of [-10.7, -4, 0, 4, 10.7]) {
    const entry = dirtEntryAt(lateral) - start;
    for (const distance of [
      0,
      7,
      24,
      39,
      68,
      entry - 0.01,
      entry + 0.01,
      77.9,
      78.1,
      90,
      114,
      135,
      148,
      180,
      198,
      201,
    ]) {
      const s = start + distance;
      const p = DIRT_CHUTE.pointAt(s, lateral);
      const hit = top(p.x, p.z);
      expect((hit.object as THREE.Mesh).material).toBe(
        raceSurfaceAt("dirt", DIRT_CHUTE, s, lateral) === "turf" ? turf : dirt
      );
      expect(Math.abs(hit.point.y - p.y)).toBeLessThan(0.002);
    }
  }
  for (const r of ribbons) r.setDirtStart(false);
  expect(crossings.map(p => top(p.x, p.z).point.y)).toEqual(original);
  // The course drawing overlaps both sand turns, particularly the
  // outside half of the track 600 m out. Check the actual top triangles.
  for (const chute of [false, true]) {
    for (const r of ribbons) r.setDirtStart(chute, true);
    const samples = chute ? [694, 665, 640, 615, 600, 573, 539] : [1170, 1142, 1125, 665, 610, 590, 532];
    for (const remaining of samples) {
      for (const lateral of [-10.7, -7.8, -4.4, -2, 0, 5]) {
        const p = NAKAYAMA_DIRT.pointAt(FINISH_S - remaining, lateral);
        const hit = top(p.x, p.z);
        expect((hit.object as THREE.Mesh).material).toBe(dirt);
        expect(Math.abs(hit.point.y - p.y)).toBeLessThan(0.002);
      }
    }
  }
  for (const r of ribbons) r.setDirtStart(false);
  expect(crossings.map(p => top(p.x, p.z).point.y)).toEqual(original);
  for (const r of ribbons) r.geometry.dispose();
  turf.dispose();
  dirt.dispose();
});

it("aligns the verge with the posts without changing the racing surface UVs", () => {
  for (const section of COURSE_SECTIONS) {
    const verge = createTrackRibbon(section, true, () => 0).geometry;
    const track = createTrackRibbon(section, false, () => 0).geometry;
    const uv = verge.getAttribute("uv"),
      ground = track.getAttribute("uv");
    const { widthSegments: steps } = verge.parameters;
    expect(uv.getY(0)).toBe(-3);
    expect(uv.getY(steps + 1)).toBe(0);
    const rowsBeyond = section.path === NAKAYAMA_DIRT ? 2 : 1;
    expect(uv.getY(uv.count - rowsBeyond * (steps + 1) - 1)).toBe(1);
    expect(uv.getY(uv.count - 1)).toBe(4);
    const postCount = Math.ceil((section.end - section.start) / 3);
    if (section.path === DIRT_CHUTE) {
      // The diagonal verge crosses posts beyond the end of one section
      // and before the start of the other. UVs must follow the real post
      // pitch even in the sheared rows, not the unwarped vertex index.
      const position = verge.getAttribute("position");
      const start = section.path.pointAt(section.start);
      for (let row = 0; row <= verge.parameters.heightSegments; row++) {
        for (const column of [0, 2, steps - 2, steps]) {
          const i = row * (steps + 1) + column;
          const metres = (position.getX(i) - start.x) * start.dirX + (position.getZ(i) - start.z) * start.dirZ;
          expect(uv.getX(i)).toBeCloseTo((postCount * metres) / (section.end - section.start), 3);
        }
      }
    } else {
      expect(uv.getX(steps)).toBeCloseTo(postCount, 3);
    }
    expect(ground.getY(0)).toBe(1);
    expect(ground.getY(ground.count - 1)).toBe(0);
    verge.dispose();
    track.dispose();
  }
});

it("keeps the inner dirt rail's supports and their shadows above the infield slope", () => {
  const section = COURSE_SECTIONS.find(s => s.path === NAKAYAMA_DIRT)!;
  const verge = createTrackRibbon(section, true, () => -0.22).geometry;
  const { position, uv } = verge.attributes;
  const columns = verge.parameters.widthSegments + 1;
  const edge = position.count - 3 * columns;
  const rail = edge + columns;
  const outer = rail + columns;
  const margin = uv.getY(rail) - 1;
  expect(margin).toBeGreaterThan(1.3);
  expect(margin).toBeLessThan(3);
  expect(position.getZ(rail) - position.getZ(edge)).toBeCloseTo(margin, 5);
  expect(position.getY(rail)).toBeCloseTo(-vergeDrop(section), 5);
  expect(position.getY(outer)).toBeCloseTo(-0.235, 5);
  for (const offset of [0, 0.6, 1.2, margin, 2.3, 3]) {
    const k = vergeSlope(section, section.halfWidth + offset, offset);
    expect(k).toBeCloseTo(Math.max(0, offset - margin) / (3 - margin), 5);
    expect(vergeSlope(section, -section.halfWidth - offset, offset)).toBeCloseTo(offset / 3, 5);
  }
  verge.dispose();
});

it("joins both turf edges without covering the racing line, even at the dirt crossing", () => {
  for (const section of COURSE_SECTIONS.filter(s => s.surface === "turf")) {
    const verge = createTrackRibbon(section, true, () => -0.5);
    const track = createTrackRibbon(section, false, () => -0.5);
    const positions = verge.geometry.getAttribute("position");
    const racing = track.geometry.getAttribute("position");
    const n = verge.geometry.parameters.widthSegments + 1;
    const index = verge.geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const side = index.getX(i) < 2 * n;
      if (index.getX(i + 1) < 2 * n !== side || index.getX(i + 2) < 2 * n !== side) {
        throw new Error("Shoulder triangle spans the track");
      }
    }
    for (const active of [false, true]) {
      track.setDirtStart(active);
      verge.setDirtStart(active);
      for (const i of [0, Math.floor(n / 2), n - 1]) {
        expect(positions.getY(n + i)).toBe(racing.getY(i));
        expect(positions.getY(2 * n + i)).toBe(racing.getY(racing.count - n + i));
      }
    }
    track.geometry.dispose();
    verge.geometry.dispose();
  }
});
