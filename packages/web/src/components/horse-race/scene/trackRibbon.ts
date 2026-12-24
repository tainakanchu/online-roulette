import * as THREE from "three";
import {
  DIRT_CHUTE,
  DIRT_HALF_WIDTH,
  DIRT_1200_TURF_END,
  dirtEntryAt,
  isDirtSection,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  type CourseSection,
} from "../../../utils/trackPath";
import { computeVertexNormals } from "./vertexNormals";

/** One pair of light and dark mowing passes, in metres. */
export const TURF_STRIPE_PERIOD = 16;

/** The grass runs flush to the verge. Only the built-up sand has a raised edge. */
export const vergeDrop = (section: CourseSection) => (section.surface === "turf" ? 0 : 0.045);

// Keep a level strip under the inner dirt rail and its kickers. An
// immediate drop to the lower terrain hides the feet behind the sand
// from both the finish tower and the low head-on camera.
const insideShelf = 1.62;
export function vergeSlope(section: CourseSection, lateral: number, clearance: number) {
  const start = section.path === NAKAYAMA_DIRT && lateral > 0 ? insideShelf : 0;
  return Math.max(0, clearance - start) / (3 - start);
}

/** The ground material is shared by the infield and all shoulder strips. */
export function markSandVerge(geometry: THREE.BufferGeometry, sand: boolean) {
  const mask = new Uint8Array(geometry.attributes.position.count);
  if (sand) mask.fill(1);
  geometry.setAttribute("sandVerge", new THREE.BufferAttribute(mask, 1));
}

// Both surveyed bends of the turf course overlap the outer lanes of
// the sand oval by up to ten metres. Project each nearby turf vertex
// onto the sand grade once, before the first race.
const sand = Array.from({ length: Math.ceil(NAKAYAMA_DIRT.circumference / 3) }, (_, i) => ({
  ...NAKAYAMA_DIRT.pointAt(i * 3),
  s: i * 3,
}));
function underSand(x: number, y: number, z: number) {
  let nearest,
    d2 = (DIRT_HALF_WIDTH + 8) ** 2;
  for (const p of sand) {
    const distance = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (distance >= d2) continue;
    nearest = p;
    d2 = distance;
  }
  if (!nearest) return y;
  const along = (x - nearest.x) * nearest.dirX + (z - nearest.z) * nearest.dirZ;
  const p = NAKAYAMA_DIRT.pointAt(nearest.s + along);
  const outside = Math.hypot(x - p.x, z - p.z) - DIRT_HALF_WIDTH;
  // One full triangle beyond the track edge keeps the interpolation
  // from raising grass into the last lane between columns.
  return THREE.MathUtils.lerp(Math.min(y, p.y - 0.065), y, THREE.MathUtils.smoothstep(outside, 4, 7));
}

// The turf loops are up to 45 cm higher than the tangent start. The sand
// bend also overlaps it by up to 1 cm just before the merge. Lower those
// layers locally and meet the regular sand oval at the end of the chute.
function crossingProfile(x: number, y: number, z: number) {
  const { merge, mergeS, length } = DIRT_CHUTE;
  const dx = x - merge.x,
    dz = z - merge.z;
  const along = dx * merge.dirX + dz * merge.dirZ;
  const across = Math.abs(-dx * merge.dirZ + dz * merge.dirX);
  // A short start intersects the outer course at an angle. Across
  // the entire sloping shoulder show the same world-space mowing as
  // the verge. Ease the other course's lengthwise cut back in beyond
  // the posts. Include a triangle on either side of the overlap.
  const distance = Math.max(across - DIRT_HALF_WIDTH, -length - along, along - (DIRT_1200_TURF_END - mergeS));
  const cut = 1 - THREE.MathUtils.smoothstep(distance, 4, 9);
  if (along < -length || along > 0 || across >= DIRT_HALF_WIDTH + 7) return { chute: y, cut };
  const separation = 0.055 * THREE.MathUtils.smoothstep(-along, 0, 12);
  const level = DIRT_CHUTE.pointAt(mergeS + along).y - separation;
  const shoulder = THREE.MathUtils.smoothstep(across - DIRT_HALF_WIDTH, 3, 7);
  return { chute: THREE.MathUtils.lerp(Math.min(y, level), y, shoulder), cut };
}

export function createTrackRibbon(
  section: CourseSection,
  verge: boolean,
  terrainHeightAt: (x: number, z: number) => number
) {
  const { start, end, path, halfWidth } = section;
  const length = end - start;
  const width = halfWidth + (verge ? 3 : 0);
  const canCross = path !== DIRT_CHUTE;
  // Keep the crossing tessellation fine enough that no triangle spans an
  // entire lane and pokes through the other track between its vertices.
  const turfVerge = verge && section.surface === "turf";
  const rows = turfVerge ? 1 : canCross ? 8 : verge ? 2 : 1;
  const drop = verge ? vergeDrop(section) : 0;
  const segments = Math.ceil(length / 2);
  const shelf = verge && path === NAKAYAMA_DIRT;
  const geometry = new THREE.PlaneGeometry(length, width * 2, segments, rows + (verge ? 2 : 0) + Number(shelf));
  if (turfVerge) {
    // Only draw the two shoulder strips. The centre is already covered
    // by the running surface, now meeting the verge at the same height.
    const indices = geometry.getIndex()!.array;
    const rowSize = 6 * segments;
    indices.copyWithin(rowSize, 2 * rowSize);
    geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, 2 * rowSize), 1));
  }
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(start + length / 2, 0, 0);
  const positions = geometry.attributes.position;
  const racing = new THREE.Float32BufferAttribute(positions.count * 4, 4);
  const scratch = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  const crossing: { index: number; original: number; oval: number; chute: number; cut: number }[] = [];
  const grass = !isDirtSection(section);
  const crossCut =
    !verge && section.surface === "turf"
      ? new THREE.BufferAttribute(new Uint8Array(positions.count), 1, true)
      : undefined;
  if (crossCut) geometry.setAttribute("crossCut", crossCut);
  for (let i = 0; i < positions.count; i++) {
    let s = positions.getX(i);
    const row = Math.floor(i / (segments + 1)) - (verge ? 1 : 0);
    const shoulder = shelf && row === rows + 1;
    const edge = row < 0 || (row > rows && !shoulder);
    const lateral = shoulder
      ? halfWidth + insideShelf
      : edge
        ? row < 0
          ? -width
          : width
        : ((2 * row) / rows - 1) * halfWidth;
    // Shear both adjoining edges by exactly the same amount. Sample
    // elevation *after* the shear so the hoof stays on the downhill grade.
    if (path === DIRT_CHUTE) {
      const weight = 1 - THREE.MathUtils.smoothstep(Math.abs(s - DIRT_1200_TURF_END), 0, 18);
      s += (dirtEntryAt(lateral) - DIRT_1200_TURF_END) * weight;
    }
    const p = path.pointAt(s, lateral, scratch);
    const y = edge ? terrainHeightAt(p.x, p.z) - 0.015 : p.y - drop;
    positions.setXYZ(i, p.x, y, p.z);
    if (verge) {
      // Match the spacing of courseRails. Values beyond [0,1] in V are
      // metres outside the running surface. Ordinary terrain remains
      // entirely inside [0,1] and can share the same ground material.
      const station = ((s - start) / length) * Math.ceil(length / 3);
      const v = shoulder ? 1 + insideShelf : edge ? (row < 0 ? -3 : 4) : row / rows;
      geometry.attributes.uv.setXY(i, station, v);
    } else {
      geometry.attributes.uv.setX(i, (s - NAKAYAMA_INNER.straightStart) / TURF_STRIPE_PERIOD);
    }
    racing.setXYZW(i, s, lateral, p.dirX, p.dirZ);
    if (canCross) {
      const oval = grass && lateral >= 0 ? underSand(p.x, y, p.z) : y;
      const { chute, cut } = crossingProfile(p.x, oval, p.z);
      if (chute < y || (crossCut && cut > 0)) crossing.push({ index: i, original: y, oval, chute, cut });
    }
  }
  geometry.setAttribute("raceCoord", racing);
  if (verge) markSandVerge(geometry, section.surface === "dirt");
  computeVertexNormals(geometry);
  geometry.computeBoundingSphere();

  function setDirtStart(active: boolean, dirtRace = active) {
    if (!crossing.length) return;
    for (const p of crossing) {
      positions.setY(p.index, active ? p.chute : dirtRace ? p.oval : p.original);
      crossCut?.setX(p.index, active ? p.cut : 0);
    }
    if (crossCut) crossCut.needsUpdate = true;
    positions.needsUpdate = true;
    computeVertexNormals(geometry);
    geometry.computeBoundingSphere();
  }
  return { geometry, setDirtStart };
}
