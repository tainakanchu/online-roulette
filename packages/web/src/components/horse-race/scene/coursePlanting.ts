import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clippedHedge, roundBrushFence, setHedgeNormals } from "./hedgeProfile";

/** A level six-metre jump can leave its front posts hanging over a bank.
 * Fit the feet to the slopes along both local axes, keeping the posts upright. */
export function seatPlanting(
  matrix: THREE.Matrix4,
  halfX: number,
  halfZ: number,
  ground: (x: number, z: number) => number
) {
  const e = matrix.elements;
  const height = (x: number, z: number) => ground(e[12] + x * e[0] + z * e[8], e[14] + x * e[2] + z * e[10]);
  e[1] = (height(halfX, 0) - height(-halfX, 0)) / (2 * halfX);
  e[9] = (height(0, halfZ) - height(0, -halfZ)) / (2 * halfZ);
  // The terrain can change grade part-way along the base.
  for (const x of [-halfX, halfX]) {
    for (const z of [-halfZ, halfZ]) e[13] = Math.min(e[13], height(x, z) - x * e[1] - z * e[9]);
  }
  e[13] -= 0.025;
}

/** The clipped faces alternate direction. Sample the two ends in world
 * metres after fitting the row, so both neighbours inherit the same light
 * and spring growth even where a curve stretches the original modules. */
function hedgeSite(matrix: THREE.Matrix4, end: number) {
  const e = matrix.elements;
  const x = e[12] + end * e[0],
    z = e[14] + end * e[2];
  const opening = 0.5 + 0.32 * Math.sin(0.29 * x + 0.36 * z) + 0.18 * Math.cos(0.39 * x - 0.31 * z);
  const growth = 0.5 + 0.31 * Math.cos(0.17 * x - 0.21 * z) + 0.19 * Math.sin(0.46 * x + 0.22 * z);
  return { x, z, opening, growth };
}

/** Re-seat a section after the stagger has moved its centre along the
 * grade. Sink the tall row a little deeper, then match the shearing
 * height at the shared ends without opening a gap below either end. */
export function seatHedge(matrix: THREE.Matrix4, ground: (x: number, z: number) => number) {
  const e = matrix.elements;
  const tall = e[5] > 1.5;
  e[13] = ground(e[12], e[14]) - (tall ? 0.2 : 0);
  seatPlanting(matrix, 3, 0.6, ground);
  const crest = (end: number) => {
    const { x, z, opening, growth } = hedgeSite(matrix, end);
    const tip = 0.27 * (growth - 0.5) + 0.11 * (opening - 0.5);
    if (!tall) return tip;
    // A longer cut follows the bank. Stretches of younger growth
    // underneath the trees have not yet reached the shearing height.
    const bank = 0.31 * Math.sin(0.022 * x + 0.014 * z) + 0.16 * Math.cos(0.067 * x - 0.041 * z);
    const gap = 1 - THREE.MathUtils.smoothstep(0.56 * growth + 0.44 * opening, 0.22, 0.56);
    return Math.max(-0.87, 1.92 * tip - 0.13 + bank - 0.5 * gap);
  };
  const left = crest(-3),
    right = crest(3),
    embed = Math.abs(right - left) / 2;
  e[1] += (right - left) / 6;
  e[13] -= embed;
  e[5] += ((left + right) / 2 + embed) / 1.6;
}

/** Clipped foliage scatters light over the rounded crown. The original
 * separate flat normals at the bevels otherwise produce a bright ribbon. */
export function softenCanopy(source: THREE.BufferGeometry) {
  const surface = new THREE.BufferGeometry();
  surface.setAttribute("position", source.getAttribute("position"));
  surface.setIndex(source.index);
  // Both the boundary rows and the jump receive normals after shaping.
  return mergeVertices(surface);
}

/** Shade the bottom course of the planter where it meets the turf. The
 * upper coping gets more light than the damp plinth and its recessed lip. */
export function shadePlanter(geometry: THREE.BufferGeometry) {
  const pos = geometry.getAttribute("position");
  const tint = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    const soil = 0.065 + 0.023 * Math.sin(3.7 * x + z) + 0.012 * Math.sin(12 * z - x);
    const foot = THREE.MathUtils.smoothstep(y, 0.075, soil + 0.17);
    const lip = THREE.MathUtils.smoothstep(y, 0.29, 0.39);
    const recess = Math.max(Math.abs(x) - 4, Math.abs(z) - 1.5);
    const outer = THREE.MathUtils.smoothstep(recess, -0.16, -0.02);
    const light = (0.12 + 0.27 * foot + 0.33 * lip) * (0.5 + 0.5 * outer);
    tint.setXYZ(i, light, light * (0.99 - 0.04 * foot), light * (0.66 + 0.21 * foot));
  }
  geometry.setAttribute("color", tint);
}

/** Scatter new growth over the *area* of each clipped face. Sampling the
 * centroids of these long triangles puts all the tips on two horizontal lines. */
function hedgeSprays(source: THREE.BufferGeometry, jump: boolean, tall: boolean, random: () => number) {
  const positions: number[] = [],
    colors: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const triangle = new THREE.Triangle(),
    n = new THREE.Vector3(),
    p = new THREE.Vector3();
  // The jump has an 18 cm wide timber on either side at x = ±0.96 m.
  const insideRail = (x: number) => (jump ? THREE.MathUtils.clamp(x, -0.86, 0.86) : x);
  const pos = source.getAttribute("position"),
    index = source.index;
  const tint = source.getAttribute("color");
  const count = index?.count ?? pos.count;
  for (let i = 0; i < count; i += 3) {
    const a = index?.getX(i) ?? i,
      b = index?.getX(i + 1) ?? i + 1,
      c = index?.getX(i + 2) ?? i + 2;
    triangle.a.fromBufferAttribute(pos, a);
    triangle.b.fromBufferAttribute(pos, b);
    triangle.c.fromBufferAttribute(pos, c);
    triangle.getNormal(n);
    if (n.y < -0.12) continue;
    const crown = n.y > 0.24;
    // The end caps mostly face the next module. Redistribute their
    // shoots among the outer shoulders where the light reaches them.
    const exposed = jump ? 1 : Math.abs(n.x) > 0.96 ? 0.22 : 1;
    const density = (tall ? 2.6 : jump ? 9 : 5) * (crown ? 1.4 : 1) * exposed;
    const clusters = Math.floor(triangle.getArea() * density + random());
    for (let j = 0; j < clusters; j++) {
      const u = Math.sqrt(random()),
        v = random();
      p.copy(triangle.a)
        .multiplyScalar(1 - u)
        .addScaledVector(triangle.b, u * (1 - v))
        .addScaledVector(triangle.c, u * v);
      // Continue the shadow of a recessed branch through its cutout
      // leaves. Independent bright clippings stand out as dots on a pan.
      const sky = tint ? (1 - u) * tint.getY(a) + u * ((1 - v) * tint.getY(b) + v * tint.getY(c)) : 1;
      // Let the lowest branches fan out over the foot of the clipped face.
      // The taller verge modules are sunk another 20 cm into the terrain.
      const skirt = p.y < (jump ? 0.16 : 0.32);
      const phase = Math.atan2(-n.x, n.z) + (random() - 0.5) * (crown ? Math.PI : 1.56);
      const dx = Math.cos(phase),
        dz = Math.sin(phase);
      // The verge scales nearly twofold vertically. Keep the sprays on
      // its face close to one clipping's width, with the smallest fans
      // just past the shears. Let a few tips stand proud of that cut.
      const cut = THREE.MathUtils.smoothstep(p.y, 1.24, 1.5);
      const breadth = jump ? (skirt ? 1.51 : 1) : skirt ? 2.42 : tall ? 0.96 - 0.26 * cut : 1.19;
      const width = (0.22 + random() * 0.29) * breadth * Math.min(1, sky);
      const trimmed = jump || skirt ? 1 : 1 - (tall ? 0.38 : 0.65) * cut;
      // Most of each sprite is embedded. The short stems on the
      // shoulder must reach above the cut before the transparent
      // margin of the atlas starts, even on a freshly trimmed plant.
      const stemLength = tall ? 0.51 + cut * (0.43 + 0.46 * Math.abs(dz)) : 1;
      const height = width * (0.46 + random() * 0.41) * stemLength * trimmed;
      const lean = (random() - 0.5) * width * 0.85;
      const roll = (random() - 0.5) * height * (skirt ? 0.29 : 0.96);
      const lift = 0.28 + random() * 0.47;
      const warmth = random();
      const reach = tall && !skirt ? 0.12 + 0.14 * warmth : 0.14 + 0.19 * warmth;
      const randomLight = random();
      const flush = jump
        ? (crown ? 0.47 : 0.32) * (0.58 + randomLight * 0.76)
        : (0.31 + 0.14 * Math.max(0, n.y)) * (0.74 + 0.49 * randomLight) * sky;
      // Keep low sprays in the same shade as the supporting foliage.
      const light =
        flush *
        (skirt && !jump ? 0.47 : 0.23 + 0.77 * THREE.MathUtils.smoothstep(p.y, 0, jump ? 1.55 : 1.34)) *
        (tall ? 0.8 + 0.21 * cut : 1);
      const start = positions.length / 3;
      const flip = random() < 0.5;
      // Pick a spray from the top edge of the evergreen, keeping its cut
      // sides buried. Repeating the full round plant reads as stacked balls.
      const span = skirt ? 0.121 : 0.084 + warmth * 0.034;
      const center = 0.875 + (lift - 0.51) * (0.121 - span) * 4;
      // Anchor the skirt below the grass. Keep staggered sprays hanging
      // over the shadow even where a sloping section is buried deeply.
      if (skirt) p.y = jump ? 0.035 + height * 0.09 : (tall ? 0.13 : 0.055) + 0.32 * p.y;
      // The bases disappear into the supporting hedge. Only the ends curl
      // out and catch the light, so the clumps survive a grazing camera angle.
      for (const h of [0, 1]) {
        for (const s of [-1, 1]) {
          const along = width * s * (h ? 0.5 : 0.23) + h * lean;
          const out = width * (h ? (skirt ? 0.49 : reach) : -0.1);
          const rise = skirt ? (h - 0.65) * height * (jump ? 0.43 : 0.87) : (h - 0.54) * height;
          positions.push(
            insideRail(p.x + along * dx + n.x * out),
            p.y + rise + roll * s * 0.5,
            p.z + along * dz + n.z * out
          );
          normals.push(n.x * 0.71 + dx * s * 0.29, lift + n.y * 0.6, n.z * 0.71 + dz * s * 0.29);
          const shade = light * (h ? 1 : 0.36);
          colors.push(shade * (0.58 + warmth * 0.48), shade, shade * (1.39 - warmth * 0.6));
          // Evergreen tile at bottom right of the paddock atlas.
          uv.push(center + (flip ? -s : s) * span, h ? 0.49 : 0.08 + 0.19 * warmth);
        }
      }
      indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
      if (random() > (jump ? 0.27 : 0.09)) continue;
      // Short woody stems taper into the clusters. A solid texel inside the
      // leaf atlas lets the stems use the same cutout pass as the leaves.
      const stem = positions.length / 3;
      for (const side of [-1, 1, 0]) {
        const tip = side === 0;
        const along = tip ? lean * 0.8 : side * 0.005 - lean * 0.56;
        const out = tip ? width * 0.15 : -0.013;
        positions.push(
          insideRail(p.x + dx * along + n.x * out),
          p.y + (tip ? 0.15 : -0.66) * height,
          p.z + dz * along + n.z * out
        );
        normals.push(n.x, 0.43 + n.y, n.z);
        colors.push(0.47, 0.18, 0.16);
        uv.push(0.875, 0.24);
      }
      indices.push(stem, stem + 1, stem + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, data, size] of [
    ["position", positions, 3],
    ["normal", normals, 3],
    ["color", colors, 3],
    ["uv", uv, 2],
  ] as const) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  }
  geometry.setIndex(indices);
  return geometry;
}

/** Two shared crowns, each with short and tall shoots, keep the whole row
 * within six draws. Sample the shoots from the actual deformed surface. */
export function hedgeBatches(
  source: THREE.BufferGeometry,
  matrices: THREE.Matrix4[],
  body: THREE.Material,
  leaves: THREE.Material,
  jump: boolean,
  random: () => number
) {
  const batches: THREE.Matrix4[][] = jump ? [[]] : [[], []];
  // Only ends facing an access opening are exposed. Check the original
  // row order before grouping by profile; a half-turn swaps the ends.
  const openEnds = new Map<THREE.Matrix4, [number, number]>();
  if (!jump)
    matrices.forEach((matrix, i) => {
      const e = matrix.elements;
      if (e[5] <= 1.5) return;
      let left = 1,
        right = 1;
      for (const neighbor of [matrices[i - 1], matrices[i + 1]]) {
        if (!neighbor || neighbor.elements[5] <= 1.5) continue;
        const dx = neighbor.elements[12] - e[12],
          dz = neighbor.elements[14] - e[14];
        if (dx * dx + dz * dz >= 8 * 8) continue;
        if (dx * e[0] + dz * e[2] < 0) left = 0;
        else right = 0;
      }
      if (left || right) openEnds.set(matrix, [left, right]);
    });
  for (const matrix of matrices) {
    const variant = jump ? 0 : Math.floor(random() * batches.length);
    batches[variant].push(matrix);
  }
  const result: THREE.InstancedMesh[] = [];
  for (const [variant, batch] of batches.entries()) {
    if (!batch.length) continue;
    const crown = jump ? source.clone() : clippedHedge(source, variant);
    if (jump) {
      roundBrushFence(crown);
      setHedgeNormals(crown, true);
      crown.computeBoundingBox();
      crown.computeBoundingSphere();
    }
    const hedge = new THREE.InstancedMesh(crown, body, batch.length);
    if (!jump) {
      const sites = new THREE.InstancedBufferAttribute(new Float32Array(batch.length * 4), 4);
      const ends = new THREE.InstancedBufferAttribute(new Float32Array(batch.length * 2), 2);
      batch.forEach((matrix, i) => {
        const left = hedgeSite(matrix, -3),
          right = hedgeSite(matrix, 3);
        sites.setXYZW(i, left.opening, left.growth, right.opening, right.growth);
        const open = openEnds.get(matrix);
        if (open) ends.setXY(i, open[0], open[1]);
      });
      crown.setAttribute("hedgeSites", sites);
      crown.setAttribute("hedgeEnds", ends);
    }
    batch.forEach((matrix, i) => hedge.setMatrixAt(i, matrix));
    // The depth pass cuts the clipped foliage out with an atlas this geometry has no
    // coordinates for, and nothing of it remains. Its shade is laid on the ground instead.
    hedge.castShadow = jump;
    hedge.receiveShadow = true;
    result.push(hedge);
    for (const tall of [false, true]) {
      const group = batch.filter(m => m.elements[5] > 1.5 === tall);
      if (!group.length) continue;
      // Sample the jump on the undeformed model, then bend its sprays to
      // match. This preserves the leaf count and the seeded sequence.
      const geometry = hedgeSprays(jump ? source : crown, jump, tall, random);
      if (jump) roundBrushFence(geometry);
      const mesh = new THREE.InstancedMesh(geometry, leaves, group.length);
      group.forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix);
        const site = jump ? undefined : hedgeSite(matrix, 0);
        const variation = random();
        const tone = site ? THREE.MathUtils.lerp(variation, site.growth, 0.84) : variation;
        const tint = new THREE.Color(0.75 + 0.48 * tone, 0.82 + 0.21 * tone, 1.15 - 0.3 * tone);
        mesh.setColorAt(i, site ? tint.multiplyScalar(0.65 + 0.61 * site.opening) : tint);
      });
      mesh.receiveShadow = true;
      result.push(mesh);
    }
  }
  return result;
}
