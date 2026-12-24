import type { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";

// A runner is modelled for the winner's portrait. From the stands its buckles,
// gloves and goggles are smaller than a pixel, and so is nearly every one of
// its 209,000 triangles. Thin out the index of each mesh, level by level. The
// vertices stay as they are, so a level shares them with the original, along
// with the morph targets and the skin weights.
//
// This runs in workers only. Leave three.js out of it.

/** How far most of the surface lies from the original at each level, in metres.
 * One vertex in a hundred is two or three times as far off, and single ones, mostly
 * in the folds of a moving horse, up to ten times. */
export const LEVEL_ERRORS = [0.001, 0.002, 0.004, 0.008, 0.016] as const;

type Index = Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
type Values = ArrayLike<number> & ArrayBufferView;
/** Consecutive entries of an index. */
export interface Run {
  start: number;
  count: number;
}

export interface PackedMesh {
  index: ArrayLike<number> & (Uint16Array | Uint32Array);
  position: Float32Array;
  /** The other vertex data by name. */
  attributes: { name: string; values: Values; size: number }[];
  /** Offsets of the morph targets. */
  morphs: Float32Array[];
  /** What each material draws, as a stack of layers from the bottom up. */
  parts: Run[][];
  /** How many times smaller the errors have to be than those of the other meshes. */
  care: number;
  /** How far apart two joints can carry the same point of the mesh, in metres. */
  swing: number;
  /** Keep open edges in place. They can be sewn to the next garment. */
  sewn: boolean;
  /** What a normal turned by one radian is worth, in metres. By default this follows from the curvature. */
  gloss?: number;
  /** Each layer is blended from its far side to its near side. The given order suits one of the two, 0 or 1. */
  farSide?: 0 | 1;
}

export interface PackedLevels {
  index: Index;
  /** Which run to draw, by level, part and side. Only blended hair has two sides. */
  runs: Run[][][];
}

type Simplifier = typeof MeshoptSimplifier;

// The simplifier adds up the distance to the original surface and the errors
// of the vertex data. Convert all of those into metres first, so that a level
// has a single error, which the picture turns into a fraction of a pixel.

/** Pigment, shade and tags between 0 and 1. A tenth more light is worth 25 mm. */
const TONES = new Set(["color", "plate", "contact", "lipLine", "fringe"]);
const TONE_WORTH = 0.25;
/** Which edge of a lock a vertex is on, as -1 or 1. The shader spreads the hair between the two. */
const EDGES = new Set(["hairRibbon", "fibre"]);
const EDGE_WORTH = 0.02;
/** Prints, cuts and grain. An error counts as the way along the surface on which they change by as much. */
const PATTERNS = new Set([
  "uv",
  "coatProjection",
  "neckProjection",
  "breechPattern",
  "hemDistance",
  "cuffDistance",
  "panelFolds",
  "silkWarp",
  "silkPleat",
]);
/** Displacements by the vertex shader. */
const OFFSETS = new Set(["lipPull", "chinDrop"]);
/** Shading follows the normals. Treat them as a pattern, twice as strictly. The
 * lower bound keeps thin straps and rings from collapsing to nothing, the
 * upper one lets a nearly flat piece have a little noise in its normals. */
const NORMAL_CARE = 2;
const NORMAL_WORTH = [0.02, 0.25];
/** The simplifier's own limit. */
const MAX_CHANNELS = 32;

/** The first vertex of the connected piece to which each vertex belongs. */
function connectedPieces(index: PackedMesh["index"], count: number) {
  const parent = Uint32Array.from({ length: count }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < index.length; i += 3) {
    const a = root(index[i]);
    parent[root(index[i + 1])] = a;
    parent[root(index[i + 2])] = a;
  }
  return parent.map(root);
}

/** Metres along the surface per unit of change, for each connected piece. A
 * buckle and the strap it sits on are far apart in scale. */
function patternWorth(
  { index, position: p }: PackedMesh,
  pieces: Uint32Array,
  values: ArrayLike<number>,
  size: number
) {
  const steepness = new Float64Array(pieces.length),
    areas = new Float64Array(pieces.length);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i],
      b = index[i + 1],
      c = index[i + 2];
    const ux = p[3 * b] - p[3 * a],
      uy = p[3 * b + 1] - p[3 * a + 1],
      uz = p[3 * b + 2] - p[3 * a + 2];
    const vx = p[3 * c] - p[3 * a],
      vy = p[3 * c + 1] - p[3 * a + 1],
      vz = p[3 * c + 2] - p[3 * a + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (area < 1e-12) continue;
    // The squared gradient across the triangle, weighted by its area.
    let sum = 0;
    for (let k = 0; k < size; k++) {
      const d = values[size * b + k] - values[size * a + k],
        e = values[size * c + k] - values[size * a + k];
      sum += (d * vx - e * ux) ** 2 + (d * vy - e * uy) ** 2 + (d * vz - e * uz) ** 2;
    }
    steepness[pieces[a]] += sum / area;
    areas[pieces[a]] += area;
  }
  return areas.map((area, i) => (steepness[i] > 0 ? Math.sqrt(area / steepness[i]) : 0));
}

/** Everything a level has to preserve besides the position, in metres and interleaved by vertex. */
function measure(mesh: PackedMesh) {
  const count = mesh.position.length / 3;
  const pieces = connectedPieces(mesh.index, count);
  const columns: Float32Array[] = [];
  /** Split vertex data into its components. All of them are worth the same, or as much as `worth` says for the piece. */
  const add = (values: ArrayLike<number>, size: number, worth: number | Float64Array) => {
    for (let k = 0; k < size; k++) {
      const column = new Float32Array(count);
      for (let i = 0; i < count; i++)
        column[i] = values[size * i + k] * (typeof worth === "number" ? worth : worth[pieces[i]]);
      columns.push(column);
    }
  };
  const find = (wanted: string) => mesh.attributes.find(({ name }) => name === wanted)?.values;
  for (const { name, values, size } of mesh.attributes) {
    // Bytes stand for fractions of one.
    const unit = values instanceof Uint8Array ? 1 / 255 : values instanceof Int8Array ? 1 / 127 : 1;
    if (name === "normal") {
      const worth = patternWorth(mesh, pieces, values, size).map(metres =>
        Math.min(Math.max(NORMAL_CARE * metres, NORMAL_WORTH[0]), NORMAL_WORTH[1])
      );
      add(values, size, mesh.gloss ?? worth);
    } else if (name === "color") {
      // Judge pigment by its brightness on the screen. The dyes of the leather are close to black.
      add(new Float32Array(values).map(Math.sqrt), size, TONE_WORTH);
    } else if (TONES.has(name)) add(values, size, unit * TONE_WORTH);
    else if (EDGES.has(name)) add(values, size, unit * EDGE_WORTH);
    else if (OFFSETS.has(name)) add(values, size, 1);
    else if (PATTERNS.has(name)) {
      for (let k = 0; k < size; k++) {
        const column = new Float32Array(count);
        for (let i = 0; i < count; i++) column[i] = values[size * i + k];
        add(column, 1, patternWorth(mesh, pieces, column, 1));
      }
    }
  }
  const joints = find("skinIndex"),
    weights = find("skinWeight");
  if (joints && weights) {
    // A level is flat between its vertices, but the skin bends there when the
    // share of a joint changes. Follow the share of each joint on its own.
    const unit = weights instanceof Uint8Array ? 1 / 255 : 1;
    const shares = new Map<number, Float32Array>();
    for (let i = 0; i < weights.length; i++) {
      if (!weights[i]) continue;
      const share = shares.get(joints[i]) ?? new Float32Array(count);
      shares.set(joints[i], share);
      share[i >> 2] += weights[i] * unit;
    }
    for (const share of shares.values()) add(share, 1, mesh.swing);
  }
  for (const offsets of mesh.morphs) add(offsets, 3, 1);

  const stride = columns.length;
  if (stride > MAX_CHANNELS) throw new RangeError(`${stride} channels in a mesh to simplify`);
  const data = new Float32Array(count * stride);
  columns.forEach((column, k) => {
    for (let i = 0; i < count; i++) data[i * stride + k] = column[i];
  });
  return { data, stride };
}

/** The largest side of the bounding box. The simplifier divides positions by it, but not the vertex data. */
function extent(position: Float32Array) {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) {
    low[i % 3] = Math.min(low[i % 3], position[i]);
    high[i % 3] = Math.max(high[i % 3], position[i]);
  }
  return Math.max(...high.map((value, k) => value - low[k]));
}

/** The same triangles from the last to the first. */
function reversed(index: Uint32Array) {
  const count = index.length;
  return index.map((_, i) => index[count - 3 - (i - (i % 3)) + (i % 3)]);
}

/** Index lists for every level, behind one another. Await `simplifier.ready` first. */
export function buildLevels(simplifier: Simplifier, mesh: PackedMesh): PackedLevels {
  const { position, care, farSide } = mesh;
  const { data, stride } = measure(mesh);
  const weights = Array.from({ length: stride }, () => 1 / extent(position));
  const lists: Uint32Array[] = [];
  let length = 0;
  const append = (layers: Uint32Array[]): Run => {
    const start = length;
    for (const layer of layers) length += layer.length;
    lists.push(...layers);
    return { start, count: length - start };
  };
  const runs: Run[][][] = LEVEL_ERRORS.map(() => []);
  for (const part of mesh.parts) {
    // Simplify from one level to the next, which takes a third of the time.
    // The errors add up like independent ones, so spend only what is left.
    let layers = part.map(({ start, count }) => Uint32Array.from(mesh.index.subarray(start, start + count)));
    const spent = part.map(() => 0);
    LEVEL_ERRORS.forEach((nominal, level) => {
      const error = nominal / care;
      layers = layers.map((layer, i) => {
        const [index, added] = simplifier.simplifyWithAttributes(
          layer,
          position,
          3,
          data,
          stride,
          weights,
          null,
          0,
          Math.sqrt(Math.max(0, error * error - spent[i] * spent[i])),
          mesh.sewn ? ["ErrorAbsolute", "LockBorder"] : ["ErrorAbsolute"]
        );
        spent[i] = Math.hypot(spent[i], added);
        return Uint32Array.from(index);
      });
      const sides = [append(layers)];
      if (farSide !== undefined) sides.push(append(layers.map(reversed)));
      runs[level].push(farSide ? sides.reverse() : sides);
    });
  }
  const index = mesh.index instanceof Uint32Array ? new Uint32Array(length) : new Uint16Array(length);
  let offset = 0;
  for (const list of lists) {
    index.set(list, offset);
    offset += list.length;
  }
  return { index, runs };
}
