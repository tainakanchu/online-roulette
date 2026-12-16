import * as THREE from "three";
import { EYE, type headSurface } from "./horseAnatomy";

/** Equipment belongs to the individual throughout the parade, race and replay.
 * Select pairs independently of coat colour, white socks and head proportions. */
export function raceGear(seed: number) {
  const wrap = (seed >>> 23) % 11;
  return { fore: wrap < 3 || wrap === 5, hind: wrap < 5, hood: (seed >>> 13) % 7 === 4 };
}

// Rest heights in metres. The final turn cradles the back of the fetlock
// but climbs above the crease at the front so the pastern can still fold.
export const bandageCut = { heel: 0.123, front: 0.192, foreTop: 0.474, hindTop: 0.499 } as const;

export const WRAP_GLSL = /* glsl */ `
  uniform vec2 uWrap;
  varying float vCollar;
  vec2 bandageEdges(vec3 p) {
    float fore = step(0.0, p.x);
    float x = p.x - mix(-0.64, 0.62, fore);
    float bottom = mix(${bandageCut.heel}, ${bandageCut.front}, smoothstep(-0.065, 0.056, x));
    float top = mix(${bandageCut.hindTop}, ${bandageCut.foreTop}, fore) - 0.045 * x;
    return vec2(p.y - bottom, top - p.y) - (1.0 - mix(uWrap.y, uWrap.x, fore));
  }
`;

// Follow the tendon load before skinning. Use the same footprint for the
// normal and thickness, tapering the padding where it bends over the joint.
export const WRAP_NORMAL = /* glsl */ `
  vec2 wrapOffset = vec2(0.0);
  vec2 hem = bandageEdges(position);
  if (hem.x > -0.03 && hem.y > -0.014) {
    vec2 centre = position.x > 0.0 ? vec2(0.62, 0.225) : vec2(-0.64, 0.23);
    vec2 radius = position.xz - vec2(centre.x, sign(position.z) * centre.y);
    float shaft = smoothstep(0.15, 0.255, position.y);
    radius.x += 0.012 * shaft;
    vec3 sleeve = vec3(0.63 * radius.x, 0.038 * objectNormal.y, radius.y);
    float covered = smoothstep(-0.03, 0.031, hem.x) * smoothstep(-0.014, 0.013, hem.y);
    float taut = (0.29 + 0.41 * shaft) * covered;
    objectNormal = mix(objectNormal, sleeve / max(length(sleeve), 0.001), taut);
    float cuff = 1.0 - smoothstep(0.044, 0.083, hem.y);
    float support = smoothstep(0.134, 0.195, position.y) * (1.0 - smoothstep(0.207, 0.31, position.y));
    wrapOffset = objectNormal.xz * (covered * (0.0034 + 0.0021 * cuff + 0.0027 * support));
  }
`;

// The chest slides under the taut centre of the breastplate. Measure
// its height in the body frame *after* skinning, keeping the two ends
// anchored at the saddle. Limit slip so that the folded knees can't
// pick up a second stripe. Both padding and shading use this distance.
export const BREASTPLATE = /* glsl */ `
  vCollar = position.y - 1.408;
  if (uWebbing < 1.5) {
    float t = clamp((position.x - 0.20) * 1.28, 0.0, 1.0);
    float drop = 0.359 + 0.058 * (uGroom.x - 0.5);
    float centre = 1.767 - drop * t - 0.063 * sin(3.14159 * t);
    float slip = smoothstep(0.52, 0.90, position.x) * clamp(transformed.y - position.y, -0.116, 0.116);
    vCollar = (position.y + slip - centre) / (0.86 + 0.28 * uGroom.y);
    // The broad pad spans several rows even on the distant mesh.
    // The fragment shader resolves the stitching and the rolled lip.
    float pad = (1.0 - smoothstep(0.012, 0.074, abs(vCollar))) * smoothstep(0.167, 0.325, position.x);
    transformed += objectNormal * (0.008 * pad);
  }
`;

export const BANDAGE = /* glsl */ `
  if (uWrap.x + uWrap.y > 0.0) {
    vec2 hem = bandageEdges(vCoatPart);
    float edge = min(hem.x, hem.y);
    float w = clamp(0.62 * fwidth(edge), 0.0007, 0.04);
    float h = hem.y;
    float stripeWidth = clamp(0.6 * fwidth(h), 0.0007, 0.04);
    if (edge > -0.055) {
      float fore = step(0.0, vCoatPart.x);
      float dx = vCoatPart.x - mix(-0.64, 0.62, fore);
      float dz = abs(vCoatPart.z) - mix(0.23, 0.225, fore);
      vec4 knit = noise3(vCoatPart * vec3(9.5, 11.0, 9.5) + uGroom.zxy);
      // Vary the pitch as the winding crosses the broad joint. The last
      // diagonal return overlaps the spiral and follows the lower cut.
      float turn = (h - 0.06) / 0.048 + 0.30 * smoothstep(0.13, 0.25, h);
      float phase = 6.283185 * turn + atan(dz, dx) + 0.65 * coatCloud.g + 0.26 * knit.r;
      float resolvedLap = 1.0 - smoothstep(0.005, 0.021, w);
      float spiral = smoothstep(0.065, 0.078, h) * smoothstep(0.025, 0.069, hem.x);
      float overlap = hem.x - 0.036 + 0.22 * dx;
      float lap = spiral * smoothstep(0.69, 1.0, cos(phase))
        + 1.0 - smoothstep(0.001, 0.005 + w, abs(overlap));
      float overhang = spiral * smoothstep(0.15, 1.0, cos(phase - 0.93))
        + 1.0 - smoothstep(0.002, 0.009 + w, abs(overlap + 0.008));
      float rim = 1.0 - smoothstep(0.001, 0.006 + w, abs(edge - 0.004));
      float braid = abs(h - 0.039);
      float colour = 1.0 - smoothstep(0.023 - stripeWidth, 0.023 + stripeWidth, braid);
      float key = 1.0 - smoothstep(0.009 - stripeWidth, 0.009 + stripeWidth, braid);
      vec3 racingBand = mix(uTrim * 0.59, vec3(0.018, 0.016, 0.022), key);
      vec3 linen = mix(vec3(0.64, 0.637, 0.602), racingBand, colour);
      // A doubled fastening tab sits on the outer face of the cannon.
      float tab = dx - 0.009 + 0.17 * (h - 0.039);
      float cuff = smoothstep(0.0, 0.025, dz) * (1.0 - smoothstep(0.031, 0.036 + w, braid));
      float seam = cuff * (1.0 - smoothstep(0.0006, 0.0024 + w, abs(tab)));
      float stitch = cuff * (1.0 - smoothstep(0.0002, 0.0012 + w, abs(tab - 0.004)));
      float fineKnit = 1.0 - smoothstep(0.0012, 0.0038, pixelSpan);
      stitch *= fineKnit * smoothstep(-0.7, 0.0, cos(h * 1090.0));
      // Small round stains follow the cloth, independent of the direction
      // of the underlying hair. Sand spray is applied over this layer.
      float fleck = 1.0 - smoothstep(0.055, 0.25, knit.b + 0.13 * (0.5 - knit.a));
      float stain = (0.45 * coatCloud.g + 0.93 * fleck) * smoothstep(0.09, 0.34, h) * uSweat;
      linen *= mix(vec3(1.0), vec3(0.27, 0.19, 0.065), min(1.0, stain));
      float weft = cos(phase * 12.0) * fineKnit * (0.34 + 0.84 * knit.g);
      linen *= 0.86 + 0.28 * knit.g + 0.043 * weft + 0.18 * stitch
        + resolvedLap * (-0.22 * lap + 0.077 * overhang - 0.16 * rim - 0.22 * seam);
      fabric = smoothstep(-w, w, edge);
      float contact = 1.0 - smoothstep(0.0, 0.013 + w, abs(edge));
      diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.38 * contact), linen, fabric);
      raisedEdge *= 1.0 - 0.93 * smoothstep(-0.012, 0.014, edge);
      raisedEdge += fabric * resolvedLap * (0.0011 * rim + 0.0013 * overhang - 0.00056 * lap
        + 0.00027 * colour + 0.000032 * weft - 0.00039 * seam + 0.00019 * stitch);
      shine *= 1.0 - fabric;
    }
  }
`;

const rx = 0.061,
  ry = 0.047;

/** Keep the hood under the cheekpiece and browband. The eye opening is cut
 * from the same ellipse as the rolled lip of the guard below. */
export const HOOD = /* glsl */ `
  if (uHood > 0.5) {
    vec3 p = vCoatPart;
    float hole = length(orbit / vec2(${rx}, ${ry})) - 1.0;
    float rear = p.x - 0.001 + 0.28 * p.y;
    float cheek = p.y + 0.183 - 0.28 * p.x;
    float nose = 0.423 - p.x - 0.088 * abs(p.z) + 0.19 * p.y;
    // Round the corner under the jaw and form a small dart at the nose.
    vec2 corner = vec2(rear, cheek) - 0.086;
    float jaw = 0.086 - length(min(corner, 0.0)) + max(min(corner.x, corner.y), 0.0);
    float cut = min(jaw, min(nose, hole * ${ry}));
    float w = clamp(fwidth(cut) * 0.60, 0.0006, 0.024);
    fabric = smoothstep(-w, w, cut);
    float binding = 1.0 - smoothstep(0.009 - w, 0.009 + w, cut);
    float thread = 1.0 - smoothstep(0.0006, 0.0020 + w, abs(cut - 0.012));
    float dart = 0.44 * p.x + p.y - 0.172;
    float crease = exp(-abs(dart) * 97.0) * smoothstep(0.272, 0.366, p.x);
    float stitch = 0.5 + 0.5 * cos(742.0 * (p.x + p.y + abs(p.z)));
    float meshUV = 0.30 * p.x + p.y - 0.67 * abs(p.z);
    float weave = cos(1730.0 * meshUV) * cos(1750.0 * p.x) *
      (1.0 - smoothstep(0.0008, 0.0023, length(fwidth(p))));
    vec3 cloth = mix(vec3(0.021, 0.025, 0.037), vec3(0.006, 0.007, 0.010), binding);
    cloth += vec3(0.091, 0.081, 0.059) * thread * (0.42 + 0.58 * stitch) * (1.0 - smoothstep(0.002, 0.006, w));
    cloth *= max(0.28, 0.73 + 0.40 * coatGrain.g + 0.25 * fibres.g + 0.24 * coatCloud.r - 0.44 * crease + 0.31 * weave);
    float occlusion = 1.0 - smoothstep(0.0, 0.016 + w, abs(cut));
    diffuseColor.rgb = mix(diffuseColor.rgb, cloth, fabric) * (1.0 - 0.32 * occlusion);
    raisedEdge += (0.0016 + 0.002 * binding + 0.0006 * thread - 0.0014 * crease + 0.00022 * weave) * fabric;
    shine *= 1.0 - fabric;
    sweatFilm *= 1.0 - fabric;
  }
`;

// Cross-section from the outside mounting flange, over the round lip,
// back down the inside of the cup. The forward half is just a rolled seam.
const rim = [
  [1.25, 0.0, 0, 0x100f0f],
  [1.2, 0.004, 0, 0x272423],
  [1.16, 0.006, 0.1, 0x181719],
  [1.09, 0.008, 0.86, 0x262428],
  [1.07, 0.009, 0.99, 0x433e39],
  [1.01, 0.009, 1.0, 0x34312e],
  [0.97, 0.006, 0.98, 0x171618],
  [0.98, 0.004, 0.12, 0x100f10],
  [0.98, -0.002, 0, 0x100f10],
] as const;

export function blinkerCups(face: ReturnType<typeof headSurface>) {
  const steps = 64;
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const c = Math.cos(EYE.angle),
    s = Math.sin(EYE.angle);
  for (const side of [-1, 1]) {
    for (const [row, [radius, offset, lift, tone]] of rim.entries()) {
      const color = new THREE.Color(tone);
      const start = vertices.length / 3;
      for (let i = 0; i < steps; i++) {
        const a = (2 * Math.PI * i) / steps;
        const u = Math.cos(a),
          v = Math.sin(a);
        const x = EYE.x + radius * (rx * u * c - ry * v * s);
        const y = EYE.y + radius * (rx * u * s + ry * v * c);
        const depth = THREE.MathUtils.smoothstep(-u + 0.15 * v, -0.28, 0.95) * 0.037;
        vertices.push(x, y, side * (face.flank(x, y) + offset + lift * depth));
        colors.push(color.r, color.g, color.b);
        if (row === 0) continue;
        const j = start + i,
          k = start + ((i + 1) % steps);
        const left = side > 0 ? j : k,
          right = side > 0 ? k : j;
        indices.push(left - steps, right - steps, left, left, right - steps, right);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
