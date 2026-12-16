import * as THREE from "three";
import type { CoatShade } from "./coatShade";
import { drapedCloth } from "./horseAnatomy";
import { STIRRUP_TREAD } from "./jockeyPose";

const { smoothstep, lerp } = THREE.MathUtils;

/** Keep the printed coordinates on the fitted pattern. Add closely spaced
 * rows just across the folded binding, where a uniform grid misses the roll. */
export function boundPanel(side: number) {
  const cut = drapedCloth(side);
  const { widthSegments: nx, heightSegments: ny } = cut.parameters;
  // Binary fractions keep the mirrored interpolation bit-identical
  // across the uncut bridge at the spine.
  const columns = [
    0,
    0.125,
    0.375,
    0.6875,
    ...Array.from({ length: nx - 1 }, (_, i) => i + 1),
    nx - 0.6875,
    nx - 0.375,
    nx - 0.125,
    nx,
  ];
  const rows = [...Array.from({ length: ny }, (_, i) => i), ny - 0.71, ny - 0.38, ny - 0.15, ny];
  const g = new THREE.PlaneGeometry(1, 1, columns.length - 1, rows.length - 1);
  const { position, uv } = g.attributes;
  // The two prints share a sheet. Keep the complete 0..1 coordinates
  // for the binding, the folded return and the moving shadow on the coat.
  const print = new THREE.Uint16BufferAttribute(2 * position.count, 2, true);
  g.setAttribute("uv1", print);
  // Signed distances from the two folds and their opening. Keep the
  // narrow shadow registered with the same pleat as the hem moves.
  const folds = new THREE.Int16BufferAttribute(3 * position.count, 3, true);
  g.setAttribute("panelFolds", folds);
  let i = 0;
  for (const row of rows)
    for (const col of columns) {
      const ix = Math.min(nx - 1, Math.floor(col)),
        iy = Math.min(ny - 1, Math.floor(row));
      const a = ix + iy * (nx + 1),
        b = a + nx + 1;
      const sample = (attr: typeof position, k: number) => {
        const read = (j: number) => lerp(attr.getComponent(j, k), attr.getComponent(j + 1, k), col - ix);
        return lerp(read(a), read(b), row - iy);
      };
      const x = sample(cut.attributes.position, 0),
        y = sample(cut.attributes.position, 1);
      const z = sample(cut.attributes.position, 2);
      const u = sample(cut.attributes.uv, 0),
        v = sample(cut.attributes.uv, 1);
      const free = 1 - smoothstep(v, 0.72, 0.96);
      const edge = Math.min(0.712 * Math.min(u, 1 - u), 0.54 * v);
      const roll = smoothstep(edge, 0, 0.004) * (1 - smoothstep(edge, 0.008, 0.019));
      // The leather presses a small fan into the front of the panel. The
      // upper ridge bows under the seat, the lower one falls away as it
      // travels towards the haunch. Leave the full bridge undisturbed.
      const back = smoothstep(-x, -0.08, 0.55);
      const slack = free * back;
      const span = Math.max(0, -x - 0.016);
      const pull = free * smoothstep(span, 0, 0.15) * smoothstep(v, 0.015, 0.16);
      const upper = v - (0.433 + span * (0.87 - 1.06 * span) + 0.029 * Math.sin(14 * span + side));
      const lower = v - (0.408 - span * (0.46 + 0.053 * side) + 0.049 * Math.sin(10 * span + 0.53 * side));
      folds.setXYZ(i, upper, lower, pull);
      const crest =
        pull *
        (Math.exp(-((upper / (0.058 + 0.032 * back)) ** 2)) +
          0.83 * Math.exp(-((lower / (0.054 + 0.022 * back)) ** 2)));
      // The cantle holds the cloth down while the free back edge drapes
      // around the haunch. A short opposing fold breaks up the long fan.
      const rear = slack * smoothstep(span, 0.29, 0.48);
      const tuck = rear * Math.exp(-(((span - 0.315 - 0.32 * (0.83 - v)) / 0.046) ** 2));
      const curl = slack * (1 - smoothstep(v, 0, 0.18));
      const wave = Math.sin(30 * x + 1.2 * side + 0.42 * Math.cos(19 * x - 5 * v));
      // Turn the rear seam down onto the croup, clear of the cantle.
      // Most of the air under the skirt belongs in the moving hem.
      const hip = smoothstep(-x, 0.45, 0.55);
      const bridge = hip * smoothstep(v, 0.61, 0.95);
      const lift =
        crest * (0.012 + 0.004 * back) * (1 - 0.51 * rear) +
        0.014 * tuck +
        curl * (0.007 + 0.005 * wave) +
        0.0048 * free * roll -
        0.012 * free * smoothstep(-x, 0.36, 0.52);
      position.setXYZ(
        i,
        x + slack * 0.006 * Math.sin(11 * v + side) - 0.003 * crest,
        y + 0.009 * curl * wave + 0.006 * crest - 0.006 * slack - 0.009 * tuck - 0.009 * bridge,
        z + side * lift
      );
      print.setXY(i, (side < 0 ? u : u + 1) * 0.5, v);
      uv.setXY(i++, u, v);
    }
  g.computeVertexNormals();
  cut.dispose();
  return g;
}

// Only computed when cutting the shared pattern. The two mirrored panels
// see the same leather seat and the same right-hand flap in this space.
export function saddleContact(cloth: THREE.BufferGeometry, seat: THREE.BufferGeometry, flap: THREE.BufferGeometry) {
  const p = cloth.attributes.position,
    shade = new Float32Array(p.count);
  const v = new THREE.Vector3(),
    probe = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    if (v.y < 1.49) continue;
    v.z = Math.abs(v.z);
    let d2 = 0.13 ** 2;
    for (const points of [seat.attributes.position, flap.attributes.position]) {
      for (let j = 0; j < points.count; j++) {
        d2 = Math.min(d2, v.distanceToSquared(probe.fromBufferAttribute(points, j)));
      }
    }
    const d = Math.sqrt(d2);
    shade[i] = 0.43 * (1 - smoothstep(d, 0.015, 0.126)) + 0.57 * (1 - smoothstep(d, 0.011, 0.056));
  }
  cloth.setAttribute("contact", new THREE.BufferAttribute(shade, 1));
}

type Shader = Parameters<THREE.MeshStandardMaterial["onBeforeCompile"]>[0];

// Approximate the fraction of sky hidden by a nearby segment of the
// rider. Positions, normals and joints are all in the horse's body frame.
const SEAT_COVER = /* glsl */ `
  float seatBlocker(vec3 p, vec3 n, vec3 a, vec3 b, float radius) {
    vec3 axis = b - a;
    float t = clamp(dot(p - a, axis) / max(0.0001, dot(axis, axis)), 0.0, 1.0);
    vec3 ray = a + t * axis - p;
    float invDist = inversesqrt(max(dot(ray, ray), radius * radius));
    float facing = clamp((dot(n, ray) + 0.46 * radius) * invDist, 0.0, 1.0);
    return facing * radius * radius * invDist * invDist;
  }

  float seatCover(vec3 p, vec3 n) {
    vec3 pelvis = 0.5 * (uRider[0] + uRider[6]);
    vec3 chest = 0.5 * (uRider[3] + uRider[9]);
    float cover = 0.72 * seatBlocker(p, n, pelvis, chest, 0.21);
    for (int side = 0; side < 2; ++side) {
      int i = 6 * side;
      float thigh = seatBlocker(p, n, uRider[i], uRider[i+1], 0.106);
      float boot = seatBlocker(p, n, uRider[i+1], uRider[i+2], 0.087);
      cover += 0.78 * max(thigh, boot);
    }
    return min(0.84, cover);
  }
`;

/** The stirrup is fixed but the heel rocks. Recover the foot axis from
 * the ankle joint, keeping the ambient shadow in the same body frame. */
export function shadeSaddle(shader: Shader, shade: CoatShade, cloth: boolean, sweat = { value: 0 }) {
  const varying =
    "centroid varying float vTackShade;\n" +
    (cloth ? "centroid varying vec4 vFolds; centroid varying float vBillow;\n" : "");
  Object.assign(shader.uniforms, { uMounted: shade.uMounted, uRider: shade.uRider });
  if (cloth) shader.uniforms.uSweat = sweat;
  shader.vertexShader =
    varying +
    `
    uniform bool uMounted;
    uniform vec3 uRider[12];
    ${SEAT_COVER}
    ${cloth ? "attribute float contact; attribute vec3 panelFolds;" : ""}
    float bootCover(vec3 p) {
      vec3 ankle = p.z < 0.0 ? uRider[2] : uRider[8];
      vec2 stirrup = vec2(${STIRRUP_TREAD.x}, ${STIRRUP_TREAD.y});
      vec2 axis = normalize(mat2(-0.128, -0.072, 0.072, -0.128) * (ankle.xy - stirrup));
      vec2 foot = (p.xy - stirrup) * mat2(axis, vec2(-axis.y, axis.x));
      vec2 d = foot - vec2(clamp(foot.x, -0.151, 0.043), 0.037);
      float gap = max(0.0, abs(ankle.z) - abs(p.z) - 0.053);
      return 1.0 - smoothstep(0.025, 0.128, sqrt(dot(d,d) + gap*gap));
    }
  ` +
    shader.vertexShader.replace(
      "#include <project_vertex>",
      `
    vTackShade = ${cloth ? "0.81 * contact" : "0.0"};
    ${
      cloth
        ? `
      vFolds = vec4(panelFolds, contact);
      // The torso and near leg also block light along the number.
      // Use the flexed surface here and the sewn position for wear.
      if (uMounted && position.y > 1.48) {
        float riderShade = seatCover(transformed, normalize(objectNormal)) * smoothstep(1.48, 1.58, position.y);
        vTackShade += 0.76 * (1.0 - vTackShade) * riderShade;
      }
      vBillow = 34.0 * (abs(transformed.z) - abs(position.z));
    `
        : ""
    }
    if (uMounted && ${cloth ? "position.x > -0.12" : "uv.x > 7.9 && uv.x < 8.9"}) {
      vTackShade = max(vTackShade, 0.73 * bootCover(transformed));
    }
    ${cloth ? "" : "if (uMounted && uv.x > 8.9) vTackShade = seatCover(transformed, normal);"}
    #include <project_vertex>
  `
    );
  shader.fragmentShader =
    varying +
    shader.fragmentShader.replace(
      "#include <aomap_fragment>",
      `
    #include <aomap_fragment>
    reflectedLight.indirectDiffuse *= 1.0 - vTackShade;
    reflectedLight.indirectSpecular *= 1.0 - 0.86 * vTackShade;
  `
    );
  if (cloth)
    shader.fragmentShader =
      "uniform float uSweat;\n" +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
    // The nap on the turned edge catches the sky as the hem lifts.
    // Hold detail on the light inks and white cloth in full sun.
    vec3 sky = inverseTransformDirection(normal, viewMatrix);
    float turn = smoothstep(-0.02, 0.42, sky.y);
    float glancing = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.2);
    float sheen = (0.056 * turn + 0.094 * glancing + 0.033 * binding) * (1.0 - vTackShade);
    outgoingLight += (0.44 + 0.25 * twill.r + 0.90 * crest + 0.46 * wear + 0.43 * vBillow) * sheen
      * (1.0 - ink) * sqrt(max(diffuseColor.rgb, vec3(0.0)));
    float bright = dot(outgoingLight, vec3(0.213, 0.715, 0.072));
    // Keep the waxy glare off dense dyes. A gentler response near
    // white still shows the creases through the printed characters.
    float litPanel = max(0.0, 1.0 - mix(0.055, 0.49, ink) / max(0.001, bright));
    outgoingLight *= 1.0 - (0.54 + 0.18 * pleat) * litPanel;
    #include <opaque_fragment>
  `
      );
}

export const NUMBER_CLOTH = /* glsl */ `
  float ink = smoothstep(0.22, 0.66, dot(diffuseColor.rgb, vec3(0.25, 0.62, 0.13)));
  float pixel = max(0.0007, 0.57 * length(fwidth(cp)));
  float resolved = 1.0 - smoothstep(0.004, 0.020, pixel);
  // A raised return and two lines of recessed stitching, in registration
  // with the 5 and 8 unit insets on the original 256 by 192 print.
  vec2 border = vec2(0.712, 0.54) * vec2(min(vPanel.x, 1.0 - vPanel.x), vPanel.y);
  float edge = min(border.x, border.y);
  float binding = (1.0 - smoothstep(0.018, 0.027 + pixel, edge))
    * resolved * (1.0 - smoothstep(0.91, 1.0, vPanel.y));
  float groove = min(abs(edge - 0.014), abs(edge - 0.022));
  float channel = 1.0 - smoothstep(0.0008, 0.0025 + pixel, groove);
  float run = (border.x < border.y ? 0.54 * vPanel.y : 0.712 * vPanel.x) * 102.0;
  float thread = mix(0.47, smoothstep(-0.67, 0.14, cos(6.2831853 * run)),
    1.0 - smoothstep(0.19, 0.60, fwidth(run)));
  float braid = binding * (1.0 - smoothstep(0.0, 0.0018 + 0.4 * pixel, groove));
  float welt = 1.0 - smoothstep(0.002, 0.006 + pixel, abs(edge - 0.006));
  ridge += binding * (0.73 * channel - 0.46 * welt) - 0.41 * braid * thread;
  diffuseColor.rgb *= 1.0 + binding * (0.32 * welt - 0.39 * channel);
  diffuseColor.rgb += braid * thread * vec3(0.055, 0.048, 0.039);
  // The print bends with the cloth. Shading the trough from the dye
  // would also turn every edge of a glyph into a ridge in the normal.
  vec2 nap = noise3(cp * vec3(1.11, 1.56, 1.08) + uGroom).rg - 0.5;
  vec2 dart = vFolds.xy + nap * 0.036;
  float pull = vFolds.z * (1.0 - smoothstep(0.010, 0.034, pixel));
  vec2 shadow = (dart + vec2(0.073, 0.061)) / vec2(0.039, 0.029);
  vec2 top = dart / vec2(0.068, 0.053);
  float rear = smoothstep(0.30, 0.49, -cp.x);
  float pleat = pull * dot(exp(-shadow * shadow), vec2(0.92, 0.76)) * (1.0 - 0.49 * rear);
  float crest = pull * dot(exp(-top * top), vec2(0.78, 0.55)) * (1.0 - 0.46 * rear);
  // A narrow return from the back of the cantle runs into the
  // travelling hem. Let light into it as the binding lifts.
  float turnback = (-cp.x - 0.331 - 0.32 * (0.83 - vPanel.y) + 0.010 * nap.g) / 0.031;
  float returnFold = rear * (1.0 - smoothstep(0.69, 0.91, vPanel.y)) * resolved;
  pleat += 0.85 * returnFold * exp(-(turnback + 1.32) * (turnback + 1.32)) * (1.0 - vBillow);
  crest += 0.86 * returnFold * exp(-turnback * turnback);
  // The short pinch at the bottom of the saddle flap opens out and
  // disappears towards the binding, below the printed number.
  float below = 1.62 - cp.y;
  float pinchLine = cp.x - 0.063 + below * (0.60 + 2.35 * below) + 0.008 * nap.r;
  float gather = resolved * smoothstep(0.0, 0.039, below) * (1.0 - smoothstep(0.094, 0.23, below));
  float width = 0.014 + 0.14 * max(0.0, below);
  float crease = pinchLine / width;
  pleat += 0.99 * gather * exp(-crease * crease);
  crest += 0.86 * gather * exp(-(crease - 1.43) * (crease - 1.43));
  pleat = min(pleat, 1.36);
  ridge += 1.32 * pleat - 0.66 * crest;
  // Sweat wicks from the seat, not the moving boot. Polished fibres
  // remain on the rubbing edge of the leather and the lower binding.
  float contactEdge = 1.0 - smoothstep(0.01, 0.34, abs(vFolds.w - 0.34));
  float wear = (contactEdge + 0.74 * binding) * (0.62 + 0.66 * nap.r + 0.48 * threads.g);
  float damp = uSweat * smoothstep(0.014, 0.50, vFolds.w + 0.22 * nap.g);
  // Use the same filtered weave across the whole print. Static hatch
  // marks in the diffuse map produce stripes on an oblique pan.
  float grain = fibres * (0.21 * threads.g + 0.31 * twill.r);
  diffuseColor.rgb *= (1.0 - 0.38 * vTackShade - 0.27 * damp)
    * (0.96 - 0.43 * pleat + 0.17 * crest + 0.15 * wear + 0.18 * nap.r + 0.16 * vBillow + grain);
  finish = 0.10 * ink - 0.10 * welt * binding - 0.10 * crest - 0.10 * wear - 0.10 * damp;
`;
