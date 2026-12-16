import * as THREE from "three";
import { innerPostRadius, railStayProfile, stayRadius } from "./railStays";
import type { CourseUniforms } from "./surfaceCommon";

// Stationary pipes occupy narrow strips of a nearly kilometre-wide site.
// Store only occupied 4 m squares. Each has a one-texel apron shared
// with its neighbours, so bilinear reads never cross a packed seam.
const METRES = 4;
const RESOLUTION = 8;
const SIZE = METRES * RESOLUTION;
const STRIDE = SIZE + 2;
interface Tile {
  x: number;
  z: number;
  mask: Uint8Array;
}

export class RailShadow {
  private readonly tiles = new Map<number, Tile>();
  private readonly slope: THREE.Vector2;

  constructor(sun: THREE.Vector3) {
    this.slope = new THREE.Vector2(-sun.x, -sun.z).divideScalar(sun.y);
  }

  // Work on the plane perpendicular to world up at y=0. Projecting
  // the caster AND receiver along the same ray also handles the hill,
  // the sloping shoulders and a change of level at a chute.
  private tube(a: THREE.Vector3, b: THREE.Vector3, radius: number, socket = false) {
    const { x: sx, y: sz } = this.slope;
    const x = (a.x + sx * a.y) * RESOLUTION;
    const z = (a.z + sz * a.y) * RESOLUTION;
    const dx = (b.x + sx * b.y) * RESOLUTION - x;
    const dz = (b.z + sz * b.y) * RESOLUTION - z;
    const len2 = Math.max(dx * dx + dz * dz, 1e-6);
    // The projected cylinder widens as the sun falls across it.
    const cross = sx * dz - sz * dx;
    const r = radius * RESOLUTION * Math.sqrt(1 + (cross * cross) / len2);
    const fromX = Math.floor(x + Math.min(0, dx) - r - 0.5);
    const fromZ = Math.floor(z + Math.min(0, dz) - r - 0.5);
    const toX = Math.floor(x + Math.max(0, dx) + r + 0.5);
    const toZ = Math.floor(z + Math.max(0, dz) + r + 0.5);
    for (let row = Math.floor((fromZ - 1) / SIZE); row * SIZE <= toZ + 1; row++) {
      for (let col = Math.floor((fromX - 1) / SIZE); col * SIZE <= toX + 1; col++) {
        const key = row * 65536 + col;
        let tile = this.tiles.get(key);
        const ox = col * SIZE - 1,
          oz = row * SIZE - 1;
        const lastX = Math.min(toX, ox + STRIDE - 1),
          lastZ = Math.min(toZ, oz + STRIDE - 1);
        for (let j = Math.max(fromZ, oz); j <= lastZ; j++) {
          for (let i = Math.max(fromX, ox); i <= lastX; i++) {
            const u = i + 0.5 - x,
              v = j + 0.5 - z;
            const along = Math.max(0, Math.min(1, (u * dx + v * dz) / len2));
            const du = u - along * dx,
              dv = v - along * dz;
            const overlap = r + 0.5 - Math.sqrt(du * du + dv * dv);
            if (overlap <= 0) continue;
            if (!tile) {
              tile = { x: col, z: row, mask: new Uint8Array(STRIDE * STRIDE) };
              this.tiles.set(key, tile);
            }
            const index = (j - oz) * STRIDE + i - ox;
            // A subpixel diagonal brace cannot shade an entire texel.
            // The low collars, soil and tufts at a fixing occlude more
            // light than the tube itself. Fade that contact out radially.
            const coverage = socket
              ? 0.91 * THREE.MathUtils.smoothstep(overlap, 0.5, r + 0.1)
              : Math.min(1, 2 * r, overlap);
            tile.mask[index] = Math.max(tile.mask[index], Math.round(255 * coverage));
          }
        }
      }
    }
  }

  add(inner: boolean, matrices: THREE.Matrix4[], stays: THREE.Matrix4[], ground?: (x: number, z: number) => number) {
    // Local profiles match tools/blender/rails.py. Use the actual clipped
    // transforms: there are no modules across an open start or merge.
    const a = new THREE.Vector3(),
      b = new THREE.Vector3();
    const height = inner ? 1.037 : 1.045;
    for (const m of matrices) {
      this.tube(a.set(0, height, 0).applyMatrix4(m), b.set(3, height, 0).applyMatrix4(m), inner ? 0.06 : 0.055);
      // The origin is the survey height at the rail, not the foot of
      // the embedded post. Project from the slope where it emerges.
      a.set(0, 0, inner ? -0.45 : 0).applyMatrix4(m);
      if (ground) a.y = ground(a.x, a.z);
      this.tube(a, a, 0.34, true);
      if (inner) {
        this.tube(a, b.set(0, 0.59, -0.45).applyMatrix4(m), innerPostRadius);
        this.tube(b, a.set(0, 0.84, -0.31).applyMatrix4(m), (innerPostRadius + 0.041) / 2);
        this.tube(a, b.set(0, 1.017, 0).applyMatrix4(m), 0.041);
      } else {
        this.tube(a, b.set(0, 1.08, 0).applyMatrix4(m), 0.043);
        this.tube(a.set(0, 0.55, 0).applyMatrix4(m), b.set(3, 0.55, 0).applyMatrix4(m), 0.034);
      }
    }
    const { top, heel, toe } = railStayProfile(inner);
    for (const m of stays) {
      a.set(0, 0, toe).applyMatrix4(m);
      this.tube(a, a, 0.25, true);
      this.tube(a, b.set(0, top, heel).applyMatrix4(m), stayRadius(inner));
    }
  }

  bind(uniforms: CourseUniforms, turf?: RailShadow, dirt?: RailShadow) {
    if (!this.tiles.size) return;
    const tiles = Array.from(this.tiles.values());
    // Only extra sections need additional tiles. Their cells include
    // any permanent rails too, down to the bilinear apron.
    const fixed = tiles.length;
    const append = (shadow?: RailShadow) => {
      for (const [key, tile] of shadow?.tiles ?? []) {
        const base = this.tiles.get(key);
        tiles.push(!base ? tile : { ...tile, mask: tile.mask.map((v, i) => Math.max(v, base.mask[i])) });
      }
    };
    append(turf);
    const firstDirt = tiles.length;
    append(dirt);
    const cols = Math.ceil(Math.sqrt(tiles.length + 1));
    const width = STRIDE * cols;
    const pixels = new Uint8Array(width * width);
    const xs = tiles.map(t => t.x),
      zs = tiles.map(t => t.z);
    const left = Math.min(...xs),
      bottom = Math.min(...zs);
    const w = Math.max(...xs) - left + 1,
      h = Math.max(...zs) - bottom + 1;
    const turfCells = new Uint8Array(2 * w * h),
      dirtCells = new Uint8Array(turfCells.length);
    tiles.forEach((t, i) => {
      // (0,0) is clear, including any gaps in the surveyed fence.
      const col = (i + 1) % cols,
        row = Math.floor((i + 1) / cols);
      const k = 2 * ((t.z - bottom) * w + t.x - left);
      if (i < firstDirt) {
        turfCells[k] = col;
        turfCells[k + 1] = row;
      }
      if (i < fixed || i >= firstDirt) {
        dirtCells[k] = col;
        dirtCells[k + 1] = row;
      }
      for (let j = 0; j < STRIDE; j++) {
        pixels.set(t.mask.subarray(j * STRIDE, (j + 1) * STRIDE), (row * STRIDE + j) * width + col * STRIDE);
      }
    });
    const index = new THREE.DataTexture(dirtCells, w, h, THREE.RGFormat);
    const atlas = new THREE.DataTexture(pixels, width, width, THREE.RedFormat);
    atlas.minFilter = atlas.magFilter = THREE.LinearFilter;
    index.needsUpdate = atlas.needsUpdate = true;
    uniforms.uRailCells.value = index;
    uniforms.uRailAtlas.value = atlas;
    uniforms.uRailArea.value.set(left, bottom, w, h);
    return {
      setTurf(next: boolean) {
        const lookup = next ? turfCells : dirtCells;
        if (index.image.data === lookup) return;
        index.image.data = lookup;
        index.needsUpdate = true;
      },
      dispose() {
        // A course change binds the replacement atlas before retiring this one.
        if (uniforms.uRailCells.value === index) {
          uniforms.uRailArea.value.setScalar(0);
          uniforms.uRailCells.value = uniforms.uRailAtlas.value = null;
        }
        index.dispose();
        atlas.dispose();
      },
    };
  }
}

export const RAIL_SHADOW_GLSL = /* glsl */ `
  uniform sampler2D uRailCells, uRailAtlas;
  uniform vec4 uRailArea;
  float distantRailShade() {
    vec3 world = cameraPosition - vViewPosition * mat3(viewMatrix);
    vec2 p = (world.xz - world.y * (uSunDir.xz / uSunDir.y)) / ${METRES}.0 - uRailArea.xy;
    if (any(lessThan(p, vec2(0.0))) || any(greaterThanEqual(p, uRailArea.zw))) return 0.0;
    vec2 cell = round(texelFetch(uRailCells, ivec2(p), 0).rg * 255.0);
    if (cell.x + cell.y < 0.5) return 0.0;
    vec2 uv = cell * ${STRIDE}.0 + 1.0 + fract(p) * ${SIZE}.0;
    return textureLod(uRailAtlas, uv / vec2(textureSize(uRailAtlas, 0)), 0.0).r;
  }
`;
