import * as THREE from "three";
import { VISION_WIDTH } from "./visionDimensions";

export const planterOffset = { side: 12, front: 4.7 } as const;

// This strip meets the service lane behind the chase rail. Reuse the
// infield road survey and the turf shader's filtered growth at the edges.
// Work in metres from the sign so both beds and their worn margins agree.
export const VISION_APRON_GLSL = /* glsl */ `
  vec2 yard = p.xz - uVisionBase;
  vec2 pixel = fwidth(yard);
  float reach = max(abs(yard.x) / 25.0, abs(yard.y + 12.0) / 12.0);
  if (reach < 1.0) {
    float local = 1.0 - smoothstep(0.82, 1.0, reach);
    // Filter the clumps in world space, including through the board zoom.
    float span = max(0.001, length(pixel));
    vec3 tuft = textureLod(uNoise3D, vec3(yard * vec2(0.31,0.17),
      0.29 + dot(yard, vec2(-0.061,0.129))), max(0.0, log2(9.0*span))).rgb;
    float scatter = 0.49*tuft.g + 0.31*tuft.r + 0.20*cover.g;
    float grass = smoothstep(0.30,0.72,0.46*cover.r + 0.27*field.rootDensity + 0.27*tuft.r);
    vec2 border = abs(vec2(abs(yard.x) - ${planterOffset.side.toFixed(1)}, yard.y + ${planterOffset.front})) - vec2(4.0,1.5);
    float edge = length(max(border,vec2(0.0))) + min(max(border.x,border.y),0.0);
    float gap = edge + 0.22*(scatter-0.5);
    float trim = 1.0 - smoothstep(0.03,0.24+0.33*grass+aa,gap);
    float path = 1.0 - smoothstep(0.04,0.61+aa,abs(gap-0.47-0.17*grass));
    float regrowth = smoothstep(0.48,0.72,scatter);
    float trodden = path*(1.0-grass*0.8)*(1.0-regrowth);
    // Grass immediately against the stones stays cool and uncut. The
    // mower turns just outside it, exposing scattered patches of loam.
    vec3 lawn = diffuseColor.rgb * mix(vec3(1.02,1.01,0.94),vec3(0.84,0.96,0.86),grass);
    lawn *= 1.0 + 0.46*(scatter-0.50) + 0.19*(tuft.b-0.53);
    lawn = mix(lawn,vergeColor,0.53*trodden);
    lawn *= 1.0 - trim*(0.44 + 0.23*regrowth) - 0.19*trodden;
    lawnSky *= 1.0 - local*trim*0.59;

    // Pale exposed stone, two polished wheel paths, and intermittent
    // cast iron drains interrupt the concrete gutter along the straight.
    float shoulderWear = smoothstep(1.51,1.97,d+0.32*(tuft.r-0.5));
    float grit = 0.23*(tuft.g-0.5) + 0.19*(tuft.r-0.5) + 0.14*(cover.g-0.5);
    float tracks = 1.0 - smoothstep(0.026,0.17+aa,abs(track+0.12*(tuft.r-0.5)));
    vec3 paving = diffuseColor.rgb * (0.97 + grit - 0.19*tracks - 0.10*shoulderWear);
    float joints = abs(fract(yard.x / 1.7 + 0.5)-0.5)*1.7;
    float seam = min(0.28,pixel.x);
    float expansion = (1.0 - smoothstep(0.0,0.022+seam,joints)) / (1.0+28.0*seam);
    float drain = abs(fract((yard.x-2.7)/13.6 + 0.5)-0.5)*13.6;
    float grate = (1.0-smoothstep(0.33,0.39+aa,drain))*
      (1.0-smoothstep(0.10,0.18+aa,abs(d-1.79)));
    float ribs = 0.5 + 0.5*cos(59.0*drain)*(1.0-smoothstep(0.022,0.057,pixel.x));
    paving *= 1.0 - 0.35*expansion*edging - grate*(0.49+0.35*ribs);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(paving,lawn,verge), local);
  }
`;

/** The service deck is only 1.4 m high. Keep the box hedge in front of
 * the access grilles below the deck and let it rise at the ends. Trim
 * both ends in world coordinates, including on half-turned sections. */
export function trimVisionHedge(matrix: THREE.Matrix4, board: { x: number; z: number }) {
  const e = matrix.elements;
  if (Math.abs(e[14] - board.z + 2) > 0.5) return;
  const cut = (end: number) => {
    const x = e[12] + end * e[0] - board.x;
    const outer = THREE.MathUtils.smoothstep(Math.abs(x) - VISION_WIDTH / 2, -3, 7);
    return (1 - outer) * (0.96 + 0.063 * Math.cos(0.59 * x));
  };
  const left = cut(-3),
    right = cut(3);
  // Tilt about the higher foot and bury the opposite end. The shared
  // clipped crown is at 1.60 m in the source mesh on both sides.
  e[1] -= (right - left) / 6;
  e[13] -= Math.abs(right - left) / 2;
  e[5] -= Math.min(left, right) / 1.6;
}

// FlowerBed in course_extras.py is 8 × 3 m, with soil at 33 cm and
// a 16 cm rim. The stand looks onto the negative-Z edge of both beds.
export function visionPlanting(palette: number[]) {
  const plants = [];
  let seed = 2741 + 831 * palette[0];
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // A clipped green base at the back, tall drifts through the centre,
  // low pansies and silver foliage spilling over the front coping.
  const phase = 2 * Math.PI * random();
  const tiers = [0.53, 0.61, 0.69, 0.76, 0.82, 0.86, 0.83, 0.72, 0.67];
  for (let row = 0; row < tiers.length; row++) {
    for (let col = 0; col < 26; col++) {
      const x = (col - 12.5) * 0.293 + ((row % 2) - 0.5) * 0.105 + (random() - 0.5) * 0.075;
      const z = (row - 4) * 0.3 + (random() - 0.5) * 0.095 - (row ? 0 : 0.045);
      const crest = Math.sin(2.6 * x + z + phase) + 0.52 * Math.sin(5.7 * x - 2.2 * z);
      const side = THREE.MathUtils.smoothstep(Math.abs(x), 3.17, 3.72);
      const lift = 0.086 * crest + 0.169 * (random() - 0.5);
      const y = 0.33 - (0.073 + 0.033 * random());
      const top = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(tiers[row], 0.58, 0.83 * side) + lift * (row ? 1 : 0.57),
        0.41,
        1.05
      );
      // Keep individual colours together across neighbouring rows, while
      // staggering the plant centres so gaps reveal foliage, not bare soil.
      const drift = x + 0.5 * z + 0.48 * Math.sin(1.3 * x - 1.6 * z + phase);
      const group = Math.floor(12 + drift + 0.32 * random());
      const slot = row === 8 ? 7 : row === 0 && group % 3 === 0 ? 5 : palette[group % palette.length];
      const width = (row === 8 ? 0.62 : row === 0 ? 0.54 : 0.44) + 0.125 * random();
      const shade = (0.68 + 0.26 * random() + 0.153 * crest) * (row === 8 ? 0.48 : row ? 1 : 0.61);
      plants.push({ x, y, z, width, height: top - y, slot, phase: Math.PI * random(), shade });
    }
  }
  return plants;
}

/** The mower misses the last few centimetres beside the plinth. Root the
 * fringe below its 75 mm footing and reuse the existing foliage pass. */
export function planterFringe(bed: number) {
  const tufts = [];
  for (let i = 0; i < 66; i++) {
    const wave = Math.sin(i * 4.7 + 6.4 * i * i + 9 * bed);
    const side = i >= 38;
    const x = side ? (i < 52 ? -1 : 1) * (4.105 + 0.081 * wave) : (i - 18.5) * 0.213 + 0.099 * wave;
    const z = side ? (((i - 38) % 14) - 6.5) * 0.212 : -1.59 - 0.066 * wave;
    const patch = 0.5 + 0.5 * Math.cos(0.68 * i + wave + bed);
    tufts.push({
      x,
      y: 0.045,
      z,
      width: 0.24 + 0.106 * wave,
      height: 0.048 + 0.085 * patch,
      slot: 7,
      phase: 1.3 * wave,
      shade: 0.37 + 0.21 * patch,
    });
  }
  return tufts;
}

// Match the coping joints to each bed instead of stretching the paving
// shader over the vertical stone. Keep the courses readable at a distance.
export function planterJoints(material: THREE.Material) {
  const concrete = material.onBeforeCompile.bind(material);
  material.customProgramCacheKey = () => "vision-bed";
  material.onBeforeCompile = (shader, renderer) => {
    concrete(shader, renderer);
    const varying = "varying vec3 vStone;\n";
    shader.vertexShader =
      varying + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vStone = position;");
    shader.fragmentShader =
      varying +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        /* glsl */ `
      #include <color_fragment>
      float along = abs(vStone.z) > 1.34 ? (vStone.x + 4.0) / 0.8 : (vStone.z + 1.34) / 0.67;
      float aa = min(0.20, 0.5 * fwidth(along));
      float gap = abs(fract(along + 0.5) - 0.5);
      float joint = 1.0 - smoothstep(0.004 - aa, 0.022 + aa, gap);
      float shade = 0.78 + 0.15 * sin(floor(along) * 5.61 + vStone.z);
      float moss = 1.0 - smoothstep(0.08, 0.256 + 0.063 * sin(along * 17.0), vStone.y);
      float returnEdge = smoothstep(0.28,0.37,vStone.y) * smoothstep(0.06,0.16,gap);
      diffuseColor.rgb *= (shade - joint * 0.30 + returnEdge * 0.12) * mix(vec3(1.0), vec3(0.39, 0.51, 0.27), moss);
    `
      );
  };
}

/** A narrow contact line follows the plinth around all four corners. The
 * softer edge widens on the side sheltered from the sun. The samples join
 * the existing terrain shadow mesh, so no extra blend pass is needed. */
export function planterShade(
  matrix: THREE.Matrix4,
  sun: THREE.Vector3,
  ground: (x: number, z: number) => number,
  positions: number[],
  patches: number[],
  indices: number[]
) {
  const e = matrix.elements;
  const cast = (i: number) => -(e[i] * sun.x + e[i + 2] * sun.z) / Math.max(0.3, sun.y);
  const dx = cast(0),
    dz = cast(8);
  const start = positions.length / 3;
  const rings = [
    [-0.12, 0, 0.74],
    [0.03, 0, 0.64],
    [0.18, 0.24, 0.36],
    [0.56, 0.49, 0.17],
    [1.25, 0.62, 0],
  ];
  const segments = [16, 6, 16, 6];
  const stride = segments.reduce((a, b) => a + b);
  for (const [border, height, alpha] of rings) {
    for (const [side, steps] of segments.entries()) {
      for (let i = 0; i < steps; i++) {
        const t = (2 * i) / steps - 1;
        const u = [t, 1, -t, -1][side],
          v = [-1, t, 1, -t][side];
        const turf = Math.sin(19.1 * u + 8.2 * v + 0.41 * e[12]);
        const margin = border * (1 + 0.13 * turf - 0.28 * (u * v) ** 6);
        const x = u * (4 + margin) + height * (dx + u * Math.abs(dx)) * 0.5;
        const z = v * (1.5 + margin) + height * (dz + v * Math.abs(dz)) * 0.5;
        const wx = e[12] + e[0] * x + e[8] * z,
          wz = e[14] + e[2] * x + e[10] * z;
        const k = positions.length / 3;
        positions.push(wx, ground(wx, wz) + 0.012, wz);
        patches.push(0, 0, alpha * (1 + 0.11 * turf));
        if (k < start + stride) continue;
        const next = (k - start + 1) % stride ? k + 1 : k + 1 - stride;
        indices.push(k - stride, next - stride, k, next - stride, next, k);
      }
    }
  }
}
