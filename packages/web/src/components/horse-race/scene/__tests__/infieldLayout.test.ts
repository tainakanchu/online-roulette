import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { planBroadcast } from "../../../../utils/raceCamera";
import {
  DIRT_HALF_WIDTH,
  FINISH_S,
  NAKAYAMA_DIRT,
  nearestCoursePoint,
  racePathFor,
  tracksideOffset,
} from "../../../../utils/trackPath";
import { createInfield } from "../infield";
import {
  chaseBeamHeight,
  chaseOffset,
  dirtHedgeOffset,
  dirtHedgeStations,
  infieldMap,
  mapArea,
  PATROL_TOWER_X,
  racePlantings,
  serviceBuildings,
  serviceOffset,
  serviceSpurs,
  vergeCoverOffset,
  vergeCoverRuns,
} from "../infieldLayout";
import { createCourseUniforms } from "../surfaceCommon";

vi.mock("../environment", () => ({ POND: { x: 117, z: 90.5, radiusX: 55, radiusZ: 16 } }));

const trees = racePlantings();

it("grounds the white return rail on both straights and bends, leaving all turnouts open", () => {
  const sun = new THREE.Vector3(0.4, 1, 0.3);
  const pixels = infieldMap([], sun);
  const shade = (x: number, z: number) => {
    const u = Math.floor((x - mapArea.x) * mapArea.scale);
    const v = Math.floor((z - mapArea.z) * mapArea.scale);
    return pixels[2 * (v * mapArea.width + u) + 1];
  };
  const ground = (x: number, z: number) => 0.022 * x - 0.015 * z;
  const infield = createInfield(ground, createCourseUniforms(sun));
  try {
    const rail = infield.group.getObjectByName("Chase course return rail") as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    const ends: THREE.Vector3[] = [],
      sleeves: THREE.Vector3[] = [];
    let feet = 0,
      posts = 0,
      beams = 0;
    for (let i = 0; i < rail.count; i++) {
      rail.getMatrixAt(i, m);
      const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(m);
      const size = new THREE.Vector3().setFromMatrixScale(m);
      // Cylinders use local Y for the axis, including along each chord.
      if (size.y > 1) {
        beams++;
        expect(shade(x - sun.x * chaseBeamHeight, z - sun.z * chaseBeamHeight)).toBeGreaterThan(0);
        for (const spur of serviceSpurs)
          expect(Math.abs(x - spur) - 0.5 * Math.abs(m.elements[4])).toBeGreaterThan(3.4);
        for (const end of [-0.5, 0.5]) {
          const tip = new THREE.Vector3(0, end, 0).applyMatrix4(m);
          expect(tip.y - ground(tip.x, tip.z)).toBeCloseTo(chaseBeamHeight, 4);
          ends.push(tip);
        }
      } else if (size.y > 0.8) {
        posts++;
        expect(shade(x, z)).toBeGreaterThan(145);
      } else if (y - ground(x, z) < 0.2) {
        feet++;
        expect(y - size.y / 2).toBeLessThan(ground(x, z));
        expect(y + size.y / 2).toBeGreaterThan(ground(x, z));
      } else {
        sleeves.push(new THREE.Vector3(x, y, z));
      }
    }
    expect(posts).toBeGreaterThan(300);
    expect(beams).toBeGreaterThan(280);
    expect(beams).toBeLessThan(posts);
    expect(feet).toBe(posts);
    // One closed sleeve per upright, even at an open end. No separate
    // batches for the fittings, no exposed ends on the horizontal pipe.
    expect(sleeves).toHaveLength(posts);
    expect(ends.every(tip => sleeves.some(centre => centre.distanceToSquared(tip) < 1e-8))).toBe(true);
    expect(rail.geometry.index!.count / 3).toBeLessThanOrEqual(32);
    // Sample the four road crossings, both ends of the pond and the
    // recurring openings all the way around the course.
    for (const s of [50, 288, 758, 996, 167, 45, ...Array.from({ length: 13 }, (_, i) => 6 + i * 120)]) {
      const p = NAKAYAMA_DIRT.pointAt(s, chaseOffset);
      expect(shade(p.x, p.z)).toBe(0);
    }
  } finally {
    infield.dispose();
  }
});

it("keeps the folded covers low on a slope and leaves the course crossings clear", () => {
  const ground = (x: number, z: number) => 0.024 * x - 0.016 * z;
  const infield = createInfield(ground, createCourseUniforms(new THREE.Vector3(0, 1, 0)));
  try {
    const covers = infield.group.getObjectByName("Dirt verge") as THREE.Mesh;
    const { position, normal } = covers.geometry.attributes;
    const index = covers.geometry.getIndex()!;
    let bottom = Infinity,
      top = -Infinity,
      longest = 0;
    for (let i = 0; i < position.count; i++) {
      const height = position.getY(i) - ground(position.getX(i), position.getZ(i));
      bottom = Math.min(bottom, height);
      top = Math.max(top, height);
    }
    const a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3();
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(position, index.getX(i));
      b.fromBufferAttribute(position, index.getX(i + 1));
      c.fromBufferAttribute(position, index.getX(i + 2));
      longest = Math.max(longest, a.distanceTo(b), b.distanceTo(c), a.distanceTo(c));
    }
    expect(normal.array.every(Number.isFinite)).toBe(true);
    expect(bottom).toBeLessThan(-0.05);
    expect(top).toBeGreaterThan(0.1);
    expect(top).toBeLessThan(0.17);
    expect(longest).toBeLessThan(0.8);
  } finally {
    infield.dispose();
  }
});

it("bridges the three-metre survey steps under the rolled covers on the home climb", () => {
  const ground = (x: number) => 0.06 * Math.round(x / 3);
  const infield = createInfield(ground, createCourseUniforms(new THREE.Vector3(0, 1, 0)));
  try {
    const covers = infield.group.getObjectByName("Dirt verge") as THREE.Mesh;
    const { position } = covers.geometry.attributes;
    // The straight runs along X. Read the upper silhouette of each
    // cross-section, excluding the two ends tucked below the surface.
    const crest = new Map<number, number>();
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      if (x < 111.3 || x > 152.7) continue;
      crest.set(x, Math.max(crest.get(x) ?? -Infinity, position.getY(i)));
    }
    const profile = [...crest].sort(([a], [b]) => a - b);
    expect(profile.length).toBeGreaterThan(40);
    for (let i = 1; i < profile.length; i++) {
      const [x, y] = profile[i],
        [lastX, lastY] = profile[i - 1];
      expect(y - ground(x)).toBeGreaterThan(0.02);
      expect(y - ground(x)).toBeLessThan(0.17);
      // Leave room for the ties to pinch the roll, without reproducing
      // the six-centimetre vertical jumps of the scenery lookup.
      expect(Math.abs(y - lastY)).toBeLessThan(0.12 * (x - lastX));
    }
  } finally {
    infield.dispose();
  }
});

it("ダート直線の生垣は内ラチと管理道路の間に収まり、横断路と決勝線に開口部を残す", () => {
  const front = dirtHedgeOffset - 0.8;
  const rear = dirtHedgeOffset + 0.8;
  expect(rear).toBeLessThan(serviceOffset - 4);
  for (const station of dirtHedgeStations) {
    // CourseExtras rejects an entire six-metre module if its bounding
    // circle reaches the running strip, including on a bend.
    const center = NAKAYAMA_DIRT.pointAt(station, dirtHedgeOffset);
    expect(nearestCoursePoint(center.x, center.z).clearance).toBeGreaterThan(Math.hypot(3, 0.8));
    for (const end of [-3, 3]) {
      const p = NAKAYAMA_DIRT.pointAt(station + end, front);
      expect(nearestCoursePoint(p.x, p.z).clearance).toBeGreaterThan(1.7);
      for (const road of serviceSpurs) expect(Math.abs(p.x - road)).toBeGreaterThanOrEqual(3.99);
      expect(Math.abs(p.x - FINISH_S)).toBeGreaterThan(13.99);
    }
  }
  for (const x of [10, 90, 160, 210, 230, 310]) {
    expect(dirtHedgeStations.some(s => Math.abs(x - s) <= 3)).toBe(true);
  }
});

it("grounds the covers beside the dirt rail without shading gaps or racing lanes", () => {
  const pixels = infieldMap([], { x: 0.4, y: 1, z: 0.3 });
  const shade = (s: number, offset: number) => {
    const { x, z } = NAKAYAMA_DIRT.pointAt(s, -DIRT_HALF_WIDTH - offset);
    const u = Math.floor((x - mapArea.x) * mapArea.scale);
    const v = Math.floor((z - mapArea.z) * mapArea.scale);
    return pixels[2 * (v * mapArea.width + u) + 1];
  };
  for (const [from, to] of vergeCoverRuns) {
    expect(shade((from + to) / 2, vergeCoverOffset)).toBeGreaterThan(160);
    expect(shade((from + to) / 2, 0)).toBe(0);
    expect(shade(to + 2, vergeCoverOffset)).toBe(0);
  }
});

it("keeps the service road inside the dirt loop and off the racing strip", () => {
  const pixels = infieldMap(trees, { x: -1, y: 1, z: -1 });
  const { width, scale } = mapArea;
  function road(s: number, offset: number) {
    const p = NAKAYAMA_DIRT.pointAt(s, offset);
    const col = Math.floor((p.x - mapArea.x) * scale);
    const row = Math.floor((p.z - mapArea.z) * scale);
    return pixels[2 * (row * width + col)];
  }
  for (let s = 0; s < NAKAYAMA_DIRT.circumference; s += 7) {
    expect(road(s, serviceOffset)).toBeGreaterThan(215);
    expect(road(s, 11.5)).toBe(0);
  }
});

it("leaves the service road and every loading apron clear of tree and shrub roots", () => {
  const { width, height, x, z, scale } = mapArea;
  const pixels = infieldMap(trees, { x: -1, y: 1, z: -1 });
  const obstructions = trees.filter(tree => {
    const col = Math.floor((tree.x - x) * scale);
    const row = Math.floor((tree.z - z) * scale);
    if (col < 0 || col >= width || row < 0 || row >= height) return false;
    return pixels[2 * (row * width + col)] > 0;
  });
  expect(obstructions).toEqual([]);
  const behindFinish = trees.filter(t => t.x > 238 && t.x < 256 && t.z > 106 && t.z < 113 && !t.shrub);
  expect(behindFinish.length).toBeGreaterThanOrEqual(3);
});

it("keeps a root contact while projecting the canopy away from the sun", () => {
  const { width, x, z, scale } = mapArea;
  const pixels = infieldMap([{ x: 220, z: 450, height: 12 }], { x: 1, y: 1, z: 0 });
  function shade(px: number) {
    const col = Math.floor((px - x) * scale);
    const row = Math.floor((450 - z) * scale);
    return pixels[2 * (row * width + col) + 1];
  }
  expect(shade(220)).toBeGreaterThan(200);
  expect(shade(212)).toBeGreaterThan(130);
  expect(shade(228)).toBe(0);
});

it("lets light reach the verge below a pruned street tree while keeping its crown in shadow", () => {
  const { width, x, z, scale } = mapArea;
  const pixels = infieldMap([{ x: 220, z: 450, height: 12, roadside: true }], { x: 1, y: 1, z: 0 });
  const shade = (px: number) => pixels[2 * (Math.floor((450 - z) * scale) * width + Math.floor((px - x) * scale)) + 1];
  expect(shade(220)).toBeGreaterThan(180);
  expect(shade(210)).toBeGreaterThan(130);
  expect(shade(224)).toBe(0);
});

it("grounds both eaves of the service buildings and leaves their loading bays clear", () => {
  const { width, x, z, scale } = mapArea;
  const pixels = infieldMap([], { x: 1, y: 1, z: 0 });
  for (const [cx, cz, span] of serviceBuildings) {
    const blocked = trees.some(tree => Math.abs(tree.x - cx) < span / 2 + 1 && Math.abs(tree.z - cz) < 5);
    expect(blocked).toBe(false);
    for (const side of [-1, 1]) {
      const row = Math.floor((cz + side * 4 - z) * scale);
      const col = Math.floor((cx - x) * scale);
      expect(pixels[(row * width + col) * 2 + 1]).toBeGreaterThan(180);
    }
  }
});

it.each(["turf", "dirt"] as const)("keeps the %s turns and run-out in view past the patrol towers", surface => {
  const path = racePathFor(surface, 1200);
  const { cuts, winner } = planBroadcast(path, 1200);
  // course_props.py: the aerial is at 14.04 m. A square around the
  // rotated feet also covers the roof at every orientation.
  const towers = PATROL_TOWER_X.map(s => {
    const p = NAKAYAMA_DIRT.pointAt(s, tracksideOffset(NAKAYAMA_DIRT, s, DIRT_HALF_WIDTH + 9, 4.5));
    return new THREE.Box3(
      new THREE.Vector3(p.x - 1.6, p.y - 0.3, p.z - 1.6),
      new THREE.Vector3(p.x + 1.6, p.y + 14.1, p.z + 1.6)
    );
  });
  const sight = new THREE.Ray();
  const hit = new THREE.Vector3();
  for (const [i, cut] of [...cuts, winner].entries()) {
    const runOut = cut.shot === "winner";
    if (!runOut && cut.shot !== "thirdTurn" && cut.shot !== "fourthTurn") continue;
    sight.origin.copy(cut.position);
    // The tail of the field can still be on the preceding section.
    const end = runOut ? FINISH_S + 80 : cuts[i + 1].from;
    for (let s = cut.from - (runOut ? 0 : 36); s <= end; s += 1) {
      for (const lateral of [-11, -6, 0, 6, 11]) {
        const horse = path.pointAt(s, lateral);
        for (const height of [0, 1.5, 3]) {
          sight.direction.set(horse.x, horse.y + height, horse.z).sub(sight.origin);
          const distance = sight.direction.length();
          sight.direction.normalize();
          for (const tower of towers) {
            if (sight.intersectBox(tower, hit)) expect(sight.origin.distanceTo(hit)).toBeGreaterThan(distance);
          }
        }
      }
    }
  }
});

it("keeps trees clear of the backstretch and bend cameras", () => {
  const foliage = trees.map(tree => ({
    ...tree,
    top: tree.height + Math.max(0, nearestCoursePoint(tree.x, tree.z).y),
  }));
  expect(foliage.length).toBeGreaterThan(0);
  for (const surface of ["turf", "dirt"] as const) {
    const path = racePathFor(surface, 1200);
    const { cuts } = planBroadcast(path, 1200);
    cuts.forEach(({ position: camera, from }, index) => {
      const end = cuts[index + 1]?.from ?? FINISH_S;
      for (let s = from - 18; s < end; s += 6) {
        for (const lateral of [-9, 0, 11]) {
          const horse = path.pointAt(s, lateral);
          const dx = horse.x - camera.x,
            dz = horse.z - camera.z;
          const blocker = foliage.find(tree => {
            const x = tree.x - camera.x,
              z = tree.z - camera.z;
            const t = (x * dx + z * dz) / (dx * dx + dz * dz);
            if (t <= 0 || t >= 1 || tree.top < camera.y + (horse.y + 1 - camera.y) * t) return false;
            return (x - dx * t) ** 2 + (z - dz * t) ** 2 < (tree.height * 0.65) ** 2;
          });
          expect(blocker).toBeUndefined();
        }
      }
    });
  }
});
