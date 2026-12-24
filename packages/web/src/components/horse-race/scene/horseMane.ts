import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { NECK_ANGLE, NECK_SECTIONS } from "./horseAnatomy";
import { computeVertexNormals } from "./vertexNormals";

/** Glove centres in the same frame as the moving locks. The reins and
 * rider live in the body frame, even on a banked turn. */
export class ManeContact {
  readonly gloves = [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0)];
  private readonly inverse = new THREE.Quaternion();

  pose(neck: THREE.Group, hands?: readonly [THREE.Vector3, THREE.Vector3]) {
    this.inverse.copy(neck.quaternion).invert();
    for (let i = 0; i < 2; i++) {
      if (!hands) this.gloves[i].set(0, -1, 0);
      else this.gloves[i].copy(hands[i]).sub(neck.position).add(gloveCentre).applyQuaternion(this.inverse);
    }
  }
}
const gloveCentre = new THREE.Vector3(-0.027, 0.014, 0);

// Max half-widths in metres: undercoat, locks and sub-mm flyaways.
const HALF_SPAN = [0.04, 0.02, 0.004] as const;
const ARC_SCALE = 0.004;
const WAVE_X = 0.021,
  WAVE_Y = 0.04,
  WAVE_Z = 0.024;

// Bake both frames, the swept arc and flutter slopes once, in eighteen bytes per vertex.
// The flutter and crosswind offsets are shared across each row, so the
// edges move with the centre even as the lock lifts away from the crest.
function fitHairFrames(g: THREE.BufferGeometry) {
  const { position, hairRibbon, uv } = g.attributes;
  const poses = g.morphAttributes.position!;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    delta = new THREE.Vector3();
  const prev = new THREE.Vector3(),
    next = new THREE.Vector3();
  const bend = new THREE.Int8BufferAttribute(position.count * 4, 4, true);
  const bow = new THREE.Vector3();
  for (const swept of [false, true]) {
    const along = new THREE.Int8BufferAttribute(position.count * 4, 4, true);
    const span = new THREE.Int8BufferAttribute(position.count * 3, 3, true);
    const point = (p: THREE.Vector3, i: number) => {
      p.fromBufferAttribute(position, i);
      if (swept) {
        p.add(delta.fromBufferAttribute(poses[0], i));
        if (poses[6]) p.add(delta.fromBufferAttribute(poses[6], i));
      }
      return p;
    };
    let odd = 0;
    for (let first = 0; first < position.count; first += 2) {
      // Never take a tangent across the gap between a tip and the next root.
      const last = first + 1;
      const before = uv.getY(first) === 1 ? 0 : -2;
      const after = uv.getY(first) === 0 ? 0 : 2;
      prev.copy(point(a, first + before)).add(point(b, last + before));
      next.copy(point(a, first + after)).add(point(b, last + after));
      if (swept && poses[6] && hairRibbon.getZ(first) >= 0) {
        // For a shallow arc the midpoint stands out by about a quarter
        // of the deviation from the chord spanning adjacent segments.
        // Both samples above are sums of the two ribbon edges.
        bow.setScalar(0);
        if (before && after) {
          bow
            .copy(point(a, first))
            .add(point(b, last))
            .addScaledVector(prev, -0.5)
            .addScaledVector(next, -0.5)
            .multiplyScalar(0.125 / ARC_SCALE)
            .clampScalar(-1, 1);
        }
        if (!before) odd = 0;
        for (let i = first; i <= last; i++) bend.setXYZW(i, bow.x, bow.y, bow.z, odd);
        odd = 1 - odd;
      }
      next.sub(prev);
      if (swept) {
        // Two quadrature waves drive the bend. Store their height
        // derivatives per metre of swept lock in the tangent bytes.
        // Each centre above is a sum, so its chord is twice as long.
        const x = poses[1].getY(first + after) - poses[1].getY(first + before);
        const y = poses[2].getY(first + after) - poses[2].getY(first + before);
        const scale = 2 / Math.sqrt(next.lengthSq() + 16 * (x * x + y * y) + 1e-6);
        for (let i = first; i <= last; i++) {
          g.attributes.lockTangent.setW(i, x * scale);
          along.setW(i, y * scale);
        }
      }
      next.normalize();
      const scale = HALF_SPAN[hairRibbon.getZ(first) + 1];
      point(a, last)
        .sub(point(b, first))
        .multiplyScalar(0.5 / scale)
        .clampScalar(-1, 1);
      for (let i = first; i <= last; i++) {
        along.setXYZ(i, next.x, next.y, next.z);
        span.setXYZ(i, a.x, a.y, a.z);
      }
    }
    g.setAttribute(swept ? "sweptTangent" : "lockTangent", along);
    g.setAttribute(swept ? "sweptSpan" : "lockSpan", span);
  }
  g.setAttribute("sweptBend", bend);
}

/** Keep each moving lock visible end-on, with the reflection running
 * across the fibre as it bends in the wind. */
export function groomedMane(color: string, body: string, map: THREE.Texture, contact: ManeContact) {
  const rootTint = new THREE.Color(body);
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color).lerp(rootTint, 0.13).multiplyScalar(1.39),
    vertexColors: true,
    roughness: 0.72,
    specularIntensity: 0.19,
    sheen: 0.26,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color("#8b776b"), 0.48),
    map,
    alphaTest: 0.44,
    transparent: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const height = { value: 720 },
    viewport = new THREE.Vector4();
  material.onBeforeRender = renderer => {
    height.value = Math.max(1, renderer.getCurrentViewport(viewport).w);
  };
  material.onBeforeCompile = shader => {
    centroidColors(shader);
    shader.uniforms.uGloves = { value: contact.gloves };
    shader.uniforms.uRootTint = { value: rootTint };
    shader.uniforms.uHairHeight = height;
    const ribbon =
      "centroid varying vec3 vRibbon, vStrand; centroid varying vec2 vHairUV; centroid varying vec4 vHairArea;\n";
    shader.vertexShader =
      ribbon +
      `
      uniform vec3 uGloves[2];
      uniform float uHairHeight;
      attribute float freeHair;
      attribute vec3 hairRibbon;
      attribute vec3 lockSpan, sweptSpan;
      attribute vec4 lockTangent, sweptTangent;
      attribute vec4 sweptBend;
    ` +
      shader.vertexShader
        .replace(
          "#include <morphtarget_vertex>",
          `
        #include <morphtarget_vertex>
        vRibbon = hairRibbon;
        vHairUV = uv;
        // Compress the hair against the neck underneath the hand after
        // the wind and stride have been applied. Leave the roots anchored.
        if (freeHair > 0.0) {
          vec3 hand = transformed.z < 0.0 ? uGloves[0] : uGloves[1];
          vec3 d = (transformed - hand) / vec3(0.089, 0.073, 0.10);
          float contact = freeHair * (1.0 - smoothstep(0.65, 2.3, dot(d, d)));
          float inset = max(0.0, abs(transformed.z) - abs(hand.z) + 0.060);
          transformed.z -= sign(hand.z) * inset * contact;
          transformed.y -= 0.019 * contact;
        }
      `
        )
        .replace(
          "#include <project_vertex>",
          `
        #include <project_vertex>
        // A bundle of round fibres retains thickness when viewed along
        // the plane of a hair card. Face its cross-section to the lens,
        // preserving the centreline and the bend of each animated lock.
        float draft = morphTargetInfluences[0];
        float scale = hairRibbon.z < 0.0 ? ${HALF_SPAN[0]} : hairRibbon.z > 0.0 ? ${HALF_SPAN[2]} : ${HALF_SPAN[1]};
        vec3 span = mat3(modelViewMatrix) * mix(lockSpan, sweptSpan, draft) * scale;
        vec3 lengthwise = mat3(modelViewMatrix) * mix(lockTangent.xyz, sweptTangent.xyz, draft);
        vec3 center = mvPosition.xyz - span * hairRibbon.x;
        vec3 lateral = cross(lengthwise, center);
        lateral *= inversesqrt(max(dot(lateral, lateral), 1e-12));
        // Let the glint follow the bending fibre without rolling the
        // coverage ribbon edge-on. Match the two wave shapes below.
        vec2 beat = vec2(morphTargetInfluences[1], morphTargetInfluences[2]);
        float liftSlope = dot(beat, vec2(lockTangent.w, sweptTangent.w));
        float swaySlope = dot(beat, vec2(sweptTangent.w, -lockTangent.w));
        vStrand = lengthwise + mat3(modelViewMatrix) * vec3(${WAVE_X / WAVE_Y} * liftSlope, liftSlope, ${WAVE_Z / WAVE_Y} * swaySlope);
        float projected = dot(lateral, span);
        // A swept lock turns almost edge-on to a tracking camera.
        // Keep the thickness of the shared core until its fibres part.
        float core = (1.0 - abs(hairRibbon.z)) * smoothstep(0.10, 0.52, uv.y);
        float width = max(abs(projected), length(span) * (0.39 + 0.18 * core + 0.23 * max(0.0, hairRibbon.z)));
        float pixel = max(1e-6, 2.0 * abs(center.z) / (uHairHeight * projectionMatrix[1][1]));
        // Give the rasterizer a soft edge even without multisampling.
        // The extra width is paid back in opacity, not added hair mass.
        float radius = sqrt(width * width + 1.69 * pixel * pixel);
        vHairArea = vec4(width / radius, pixel / radius, 0.0, sweptBend.w);
        #if MORPHTARGETS_COUNT > 4
          // Fit both chord and curved centreline inside one strip. Only
          // a resolved bend needs the extra coverage; the integrated
          // width remains that of the original fibre at all distances.
          float arc = dot(lateral, mat3(modelViewMatrix) * sweptBend.xyz) * ${ARC_SCALE} * draft;
          float offset = clamp(arc / radius, -1.2, 1.2);
          vHairArea.z = offset;
          vRibbon.x += 0.5 * (offset + hairRibbon.x * abs(offset));
        #endif
        vec3 covered = center + vRibbon.x * radius * lateral;
        #if MORPHTARGETS_COUNT > 4
          // The buried layer already follows the skin on the crest.
          if (hairRibbon.z < 0.0) {
            vHairArea.x = 1.0;
            covered = mvPosition.xyz;
          }
        #endif
        mvPosition.xyz = covered;
        gl_Position = projectionMatrix * mvPosition;
      `
        );
    shader.fragmentShader =
      ribbon +
      "uniform vec3 uRootTint;\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
      // At a grazing angle a hair can cover only one MSAA sample. Use a
      // covered point for the texture and the taper, including at the tips.
      vec4 sampledDiffuseColor = texture2D(map, vHairUV);
      diffuseColor.rgb *= sampledDiffuseColor.rgb;
      // Separate a lock into smaller tufts along its bend. The separation
      // stays in strand space when a gust or the rider's hand deforms it.
      // The alternating row phase goes from one endpoint to the other
      // in either direction. The parabola meets both endpoints exactly.
      float across = vRibbon.x - 4.0 * vHairArea.z * vHairArea.w * (1.0 - vHairArea.w);
      float fineHair = max(0.0, vRibbon.z);
      float undercoat = max(0.0, -vRibbon.z);
      float footprint = vHairArea.y;
      float part = (7.0 + 4.0 * vRibbon.y) * across + 51.0 * vRibbon.y + 1.9 * sin(6.0 * vHairUV.y + 14.0 * vRibbon.y);
      float detail = 1.0 - smoothstep(0.14, 0.55, footprint);
      float tuft = sin(part) * detail;
      float roots = smoothstep(0.67, 0.96, vHairUV.y);
      // The interpolated axis stays continuous across triangles, even
      // when the support is narrower than the MSAA derivative quad.
      vec3 axis = vStrand * inversesqrt(max(dot(vStrand, vStrand), 1e-12));
      float base = undercoat * smoothstep(0.04, 0.42, vHairUV.y);
      // Each lock has a dense spine, with only its edges and the last
      // few centimetres separating into individual shafts. Keep the
      // far scenery out of focus through the body of the mane.
      float bundle = (1.0 - undercoat - fineHair) * smoothstep(0.08, 0.43, vHairUV.y);
      float split = (1.0 - roots) * (1.0 - base - 0.64 * bundle);
      float edge = abs(across + 0.105 * split * tuft);
      float rim = smoothstep(0.19 + 0.39 * undercoat + 0.21 * bundle, 1.07, edge);
      float tips = 1.0 - smoothstep(0.0, 0.63, vHairUV.y);
      // The map contains separate filaments. Below their resolving
      // distance, integrate the tapered lock instead of sampling holes.
      float taper = smoothstep(0.01, 0.23 + 0.17 * vRibbon.y, vHairUV.y);
      float veil = mix(taper, sampledDiffuseColor.a, 0.49 * detail);
      float density = mix(veil, 1.0, roots);
      density *= 1.0 - rim * (0.63 + 0.32 * split);
      density *= 1.0 - split * (0.22 + 0.29 * tips) * (1.0 - tuft);
      float spine = bundle * (1.0 - smoothstep(0.16, 0.78, edge));
      float strand = max(base * (1.0 - 0.52 * rim) + spine, density * (1.0 - 0.25 * fineHair));
      float narrow = veil * (1.0 - smoothstep(0.24 * undercoat, 1.0, edge))
        * (1.0 - 0.24 * fineHair - 0.20 * tips);
      float integrated = mix(strand, narrow, smoothstep(0.24, 0.75, footprint));
      diffuseColor.a = integrated * mix(sqrt(vHairArea.x), vHairArea.x, fineHair);
      diffuseColor.a *= 1.0 - smoothstep(0.99, 1.14, abs(across));
      diffuseColor.rgb *= 0.81 + sampledDiffuseColor.g * 0.49 - 0.20 * roots + 0.20 * tuft - 0.14 * spine;
    `
        )
        .replace(
          "#include <alphatest_fragment>",
          `
      float coverage = clamp(diffuseColor.a, 0.0, 1.0);
      diffuseColor.a = mix(coverage, smoothstep(0.06, 0.89, coverage),
        max(undercoat, 0.33 * (1.0 - fineHair)) * vHairArea.x);
      // A nearly clear edge must not bring a sharp strip of scenery
      // forward to the focus plane. The flyaway pass writes no depth.
      float focus = smoothstep(0.07, 0.31, footprint);
      if (diffuseColor.a < mix(0.018, alphaTest, 0.16 + 0.84 * focus)) discard;
      diffuseColor.a += alphaTest * focus * (1.0 - diffuseColor.a);
    `
        )
        .replace(
          "#include <normal_fragment_begin>",
          `
      #include <normal_fragment_begin>
      // Project the rest normal across the bent lock. A bundle of round
      // fibres has a lit side even when its support ribbon turns edge-on.
      vec3 eye = normalize(vViewPosition);
      vec3 radial = eye - axis * dot(axis, eye);
      vec3 bent = (normal - axis * dot(axis, normal)) * mix(0.34, 0.10, smoothstep(0.22, 0.74, footprint));
      vec3 visible = bent + radial * 0.78 + cross(eye, axis) * 0.32 * across;
      normal = normalize(visible + eye * (0.15 + max(0.0, -dot(eye, visible))));
    `
        )
        .replace(
          "#include <opaque_fragment>",
          `
      #ifdef RE_IndirectDiffuse
        // The reflection on a cylinder runs around the fibre, independently
        // of which face of a ribbon happens to be visible. Filter the band
        // as the lock shrinks to a pixel, leaving only diffuse skylight.
        vec3 acrossSky = eye - 2.0 * dot(axis, eye) * axis;
        float sky = smoothstep(-0.28, 0.47, dot(acrossSky, viewMatrix[1].xyz));
        float windowLight = mix(0.48, sky, 1.0 - smoothstep(0.24, 0.74, footprint));
        float grain = (0.24 + 1.24 * sampledDiffuseColor.g + 0.24 * tuft)
          * (1.0 - 0.36 * undercoat - 0.29 * spine) * (1.0 - 0.36 * roots);
        outgoingLight += irradiance * vec3(0.032, 0.031, 0.032) * grain;
        outgoingLight += vec3(0.018, 0.020, 0.024) * grain * windowLight;
        // Multiple scattering at the base picks up the colour of the
        // surrounding coat, particularly on pale and chestnut runners.
        outgoingLight += (diffuse * (0.09 + 0.30 * grain) + vec3(0.013, 0.012, 0.012) * grain) * roots;
        outgoingLight += irradiance * uRootTint * (0.075 * roots);
      #endif
      #if NUM_DIR_LIGHTS > 0
        vec3 halfVector = normalize(directionalLights[0].direction + eye);
        // The reflected band rolls along a curved lock. A smaller
        // warm lobe follows the transmitted light toward its free end.
        float along = dot(axis, halfVector) + 0.086 * (0.50 - vRibbon.y) * split;
        float shine = pow(clamp(1.0 - along * along, 0.0, 1.0), 15.0);
        float value = dot(reflectedLight.directDiffuse, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 0.001);
        // Warm light transmitted through the ends of the outer locks.
        float back = max(0.0, -dot(directionalLights[0].direction, eye));
        float through = back * back * split * (0.24 + 0.62 * rim + 0.30 * tips);
        float lobe = (0.002 + 0.028 * smoothstep(0.015, 0.2, value))
          * shine * sampledDiffuseColor.r * (0.32 + 0.68 * vColor.r) * (1.0 - 0.74 * roots);
        outgoingLight += directionalLights[0].color * (lobe * (1.0 + 0.49 * tuft)
          + vec3(0.012, 0.008, 0.006) * through * (0.62 + vRibbon.y));
      #endif
      #include <opaque_fragment>
    `
        );
  };
  return material;
}

// The withers rise above the isolated neck cross-section on the fused
// skin. Root hair follows that contour until the neck takes over.
function crestSection(x: number) {
  let index = 1;
  while (index < NECK_SECTIONS.length - 1 && x > NECK_SECTIONS[index][0]) index++;
  const a = NECK_SECTIONS[index - 1],
    b = NECK_SECTIONS[index];
  const f = THREE.MathUtils.clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
  const top = THREE.MathUtils.lerp(a[1], b[1], f);
  return {
    top: Math.max(top, 0.485 - 0.355 * x - 0.615 * x * x),
    half: (top - THREE.MathUtils.lerp(a[2], b[2], f)) * 0.5,
    radius: THREE.MathUtils.lerp(a[3], b[3], f),
  };
}

// Bake rest and swept shapes separately. Wind lifts and straightens the
// same lock around the neck rather than pulling its tip through the skin.
function locks(seed: number, brow?: number) {
  const forelock = brow !== undefined;
  const positions: number[] = [],
    colors: number[] = [],
    uvs: number[] = [];
  // Keep vertex and morph order stable, but lay down both sides of
  // the dense crest before a translucent wisp can write depth over it.
  const layers: number[][] = [[], [], [], []];
  const ribbons: number[] = [];
  const draft: number[] = [],
    waveA: number[] = [],
    waveB: number[] = [],
    wind: number[] = [];
  const shoulderSin: number[] = [],
    shoulderCos: number[] = [],
    stream: number[] = [];
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const comb = random() < 0.5 ? 1 : -1;
  const parting = random() * 2 * Math.PI;

  // Bend each pair of ribbon edges together. A loose tip passes the
  // withers while its root still lies on a much flatter neck section.
  // Relax abrupt changes of slope in each shape before computing the
  // swept tangents. A linear blend keeps the same smoothing in motion.
  const bends = [positions, draft, stream, waveA, waveB];
  const left: number[] = [];
  function softenBends(base: number, steps: number) {
    for (let row = 1; row < steps; row++) {
      const v = 2 * (base + row * 2) + 1;
      left[row] = (0.64 * (uvs[v] - uvs[v + 4])) / (uvs[v - 4] - uvs[v + 4]);
    }
    // Six components per row. Save the previous unmodified value for
    // the next interval so the two passes do not pull towards the root.
    for (const shape of bends) {
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < 6; k++) {
          let i = 3 * base + k,
            prev = shape[i];
          for (let row = 1; row < steps; row++) {
            i += 6;
            const value = shape[i];
            shape[i] = prev * left[row] + 0.36 * value + shape[i + 6] * (0.64 - left[row]);
            prev = value;
          }
        }
      }
    }
    // Hair beneath the rider's hands remains pinned to the crest.
    for (let i = base + 2; i < base + 2 * steps; i++) {
      if (positions[3 * i] < 0.26) stream[3 * i] = stream[3 * i + 1] = stream[3 * i + 2] = 0;
    }
  }

  function layer(side: number, count: number, kind: "locks" | "under" | "wisps" | "poll") {
    const wisps = kind === "wisps",
      under = kind === "under",
      behindEars = kind === "poll";
    const freedom = !forelock ? 1 : under ? 0.08 : wisps ? 0.52 : 0.32;
    function intervals(i: number) {
      if (forelock) return behindEars ? 14 : under ? 8 : wisps ? 10 : 12;
      if (under) return 5;
      if (!wisps) return i < 14 ? 6 : 8;
      if (i < 12) return 6;
      return i >= count - 8 ? 7 : 9;
    }
    for (let i = 0; i < count; i++) {
      const u = (i + 0.06 + 0.88 * random()) / count,
        span = Math.sin(u * Math.PI);
      const base = positions.length / 3;
      const poll = forelock ? 0 : THREE.MathUtils.smoothstep(u, 0.84, 1);
      const clearHands = forelock ? 0 : 1 - THREE.MathUtils.smoothstep(u, 0.08, 0.36);
      // Shade the round cross section in the fragment shader and spend
      // the available vertices on the curves along each strand instead.
      const broad = kind === "locks" && !forelock && i % 6 === 0;
      const steps = intervals(i);
      const width =
        (((forelock ? 0.12 : 0.82) * (wisps ? 0.34 : broad ? 2.37 : 1.92)) / count) *
        (0.74 + random() * 0.53) *
        (1 - 0.28 * poll);
      // The thicker flyaways can fill a broadcast pixel and keep
      // their own focus. Leave the gaps between them to the background.
      const fine = wisps && !forelock && width < 0.00466;
      const indices = layers[fine ? 3 : wisps ? 2 : under ? 0 : 1];
      const twist = (random() - 0.5) * (wisps ? 1.26 : under ? 0.25 : 0.88);
      const uvStart = 0.91 * random();
      // Neighbours share the broad bend but have distinct flyaway tips.
      const group = Math.sin(33.8 * u + parting + side) + 0.52 * Math.sin(71 * u + parting);
      const lock = !forelock && !under && !wisps;
      const length = (under ? 0.78 : 1) * (1 + (random() - 0.5) * (lock ? 0.19 : 0.3) + 0.09 * group);
      const curl = (random() - 0.5) * (wisps ? 0.045 : lock ? 0.014 : 0.028) + 0.009 * group;
      const phase = -13.7 * u + (wisps ? 1.9 : lock ? 0.44 : 0.88) * random() + 0.83 * side + parting;
      const tint = (0.63 + 0.75 * random()) * (wisps ? 1.48 : 1);
      const envelope = (0.48 + 0.46 * Math.sqrt(span) + 0.19 * u * u) * (1 - 0.17 * poll);
      const loose = (wisps ? 0.18 + 0.55 * random() : 0.2 * random()) * (0.62 + 0.68 * u);
      const lay = side === comb ? 1 : 0.76;
      const reach =
        (0.805 + (lock ? 0.16 : 0.31) * (random() - 0.5) + 0.12 * group + 0.34 * loose) *
        (under ? 0.63 : 1) *
        (1 - 0.41 * clearHands);
      // A lock of the same length wraps farther around the narrow poll.
      const fall = lay * (0.97 + 0.71 * u) - 0.29 * loose;
      const sweep = (under ? 0.086 : 0.14) + 0.056 * random() + 0.027 * Math.sin(19 * u + parting);
      // A few exposed tufts break away together above the swept inner
      // layer. The rest stay combed against the flank of the neck.
      const crest = THREE.MathUtils.smoothstep(u, 0.28, 0.51) * (1 - 0.83 * poll);
      const tuft = THREE.MathUtils.smoothstep(group + 2.1 * loose, -0.25, 1.33);
      const catchWind = under ? 0 : crest * tuft * (wisps ? 1 : broad ? 0.63 : 0.86);
      // A few neighbouring roots leave the comb together. Keep their
      // positions distinct between horses, and their free ends out of
      // phase with the shorter hair underneath.
      const waveFront = Math.sin(38 * u + parting + 0.33 * side) + 0.36 * Math.sin(61 * u - parting);
      const looseGroup = under ? 0 : THREE.MathUtils.smoothstep(waveFront, 0.39, 1.05);
      const lifted = looseGroup * (forelock ? span : crest) * (0.81 + 0.19 * lay);
      // Centred behind the browband, a few fine neighbours sweep back
      // between the ears instead of following the part down the forehead.
      const whorlLift =
        forelock && wisps ? span * span * THREE.MathUtils.smoothstep(Math.cos(24.3 * u - parting), 0.18, 0.85) : 0;
      // Carry the hair from behind the poll, over the forehead and past
      // the browband. The centre grows longer and sweeps to one side.
      const whorl = -0.054 + 0.006 * group;
      const end = under
        ? 0.143 + 0.03 * span + 0.051 * (length - 1)
        : 0.168 + 0.073 * span + 0.117 * (length - 1) + 0.02 * Math.cos(parting) + 0.038 * comb * (u - 0.5);
      const loft = under ? 0.004 : 0.019 + 0.006 * group + 0.022 * loose;
      for (let j = 0; j <= steps; j++) {
        // The arc changes direction fastest partway along its length.
        // Bring the vertices closer there while leaving both ends fixed.
        const fraction = j / steps;
        const t = !forelock && !under && j < steps ? fraction + 0.044 * Math.sin(Math.PI * 2 * fraction) : fraction;
        const arch = Math.sin(Math.PI * t);
        const free = t * t * envelope * length * (behindEars ? 0.38 : 1 - 0.49 * clearHands);
        const flutter = free * (wisps ? 1.12 : 0.76);
        for (let k = 0; k < 2; k++) {
          const edge = k - 0.5;
          // Keep enough surface near the tip to filter the separate tufts.
          let flight: number;
          // The visible tip is a handful of separate hairs, even on a
          // lock lifted by the wind. Avoid broad flags at full speed.
          const taper = under ? 0.71 : wisps ? 0.74 : 0.91 - 0.066 * lifted;
          const across = edge * width * (1 - taper * t * t);
          const ridge = across * twist * t;
          const ripple = curl * Math.sin(7.8 * t + phase) * t;
          if (behindEars) {
            // These shorter hairs ride with the skull in the gap between
            // the ear bases and the first long roots on the neck.
            const rise = i % 2 ? -0.008 : 0.008;
            // Follow the curve behind each ear. The outer tufts fan out
            // along the sides of the poll instead of vanishing into it.
            const fan = Math.abs(u - 0.5) * 2;
            // The rear locks grow across the whorl before falling back.
            // Overlap the front roots, including when seen from above.
            const x =
              0.002 - 0.143 * Math.sin(1.62 * t) + 0.4 * ripple - (rise + 0.009 * group + 0.039 * (1 - t)) * arch;
            const y =
              0.151 - t * (0.256 + 0.045 * span) * length + 0.31 * t * (1 - t) ** 6 + 0.021 * arch + 0.36 * ripple;
            const z = (u - 0.5) * (0.076 + 0.178 * t) + across + 0.62 * ripple;
            const bridge = arch * THREE.MathUtils.smoothstep(t, 0.1, 0.44) * (1 - 0.67 * fan * fan);
            const settle = (1 - looseGroup) * bridge;
            positions.push(x + 3.7 * z * z + 0.032 * t * t * fan - ridge + 0.014 * settle, y, z);
            // The longer locks behind the ears pick up the draft only
            // once clear of the roots. Keep the outer pair below the cups.
            flight = looseGroup * t * arch * (1 - fan * fan);
            draft.push(-0.017 * free - 0.018 * bridge - 0.045 * flight, -0.03 * free - 0.061 * flight, 0);
          } else if (forelock) {
            // Clear the steep rise between the ears before turning down
            // over this horse's brow. Change the reach at the free end
            // only, so even short locks emerge together at the whorl.
            const x = whorl + t * (0.172 + (end - whorl - 0.172 + 0.064 * lifted) * t) + 0.23 * ripple;
            const spread = (u - 0.5) * (0.09 + 0.024 * t);
            const drape = (under ? 0 : 0.003) * Math.sin(parting + 8.4 * u + 3.6 * t) * arch;
            const z =
              spread + across + (0.037 + 0.035 * lifted * t) * t * comb + drape + curl * t * arch + 0.57 * ripple;
            const slope = THREE.MathUtils.lerp(0.181, brow, THREE.MathUtils.smoothstep(x, 0, 0.09));
            const crown = slope - (slope - 0.11 - 0.006 * group) * (1 - t) ** 5;
            // The dense layer stays close to the skin and rests on the
            // leather. Only the longer, lighter locks catch the wind.
            const band = 1 - THREE.MathUtils.smoothstep(Math.abs(x - 0.11), 0.006, 0.067);
            const y = crown + loft * arch - (4.1 - 1.9 * t) * z * z + ridge + 0.19 * ripple;
            positions.push(x, y + (under ? 0.011 : 0.004) * band + (wisps ? 0.022 : 0.008) * free, z);
            const blown = free * (under ? 0.13 : 1);
            // The browband pins the short underlayer. Neighbouring
            // locks lift at the whorl, then peel off towards the part.
            flight = lifted * (free + 0.56 * t * arch) * (wisps ? 1.16 : 0.58);
            const looseEnd = whorlLift * t * t * (1 - 0.3 * lifted);
            draft.push(
              -(0.029 + 0.042 * loose) * blown - 0.094 * flight - 0.112 * looseEnd,
              (0.009 + 0.027 * loose) * blown + 0.058 * flight + 0.056 * looseEnd,
              (0.037 * flight - 0.017 * blown) * comb - 0.52 * z * looseEnd
            );
          } else {
            const root = 0.214 + 0.765 * u + across;
            // At rest the weight of a lock pulls its free end back along
            // the top line. Keep the arch under the rider's hands short.
            const trail = (sweep - 0.041 * u) * (1 - 0.36 * clearHands);
            const x = root - trail * envelope * t * length + curl * arch + ripple * 0.36;
            const rest = crestSection(x);
            const shoulder = 1 - THREE.MathUtils.smoothstep(x, 0.18, 0.37);
            // Shorter hairs behind the ears lie flatter on the poll. Tuck
            // the dense base inside the long locks as the skull pitches.
            const angle = fall * t * envelope * length * (under ? 1 - 0.16 * poll : 1 + 0.23 * poll);
            const lift =
              arch * ((under ? 0.023 : 0.036 + 0.005 * group) + 0.024 * loose) * envelope +
              ridge +
              0.33 * ripple -
              (0.009 + 0.012 * poll + (under ? 0.018 : 0)) * (1 - t) ** 3 +
              0.015 * loose * free;
            const y = rest.top - rest.half * (1 - Math.cos(angle)) + lift - 0.063 * shoulder * t;
            const z = (rest.radius + (under ? 0.008 : 0.018)) * Math.sin(angle) + t * 0.011 + ridge + 0.38 * ripple;
            positions.push(x, y, side * z);
            const dx = -0.189 * reach * envelope * length * t * (0.56 + 0.44 * t);
            const swept = crestSection(x + dx);
            const bend = angle * (1 - 0.53 * reach) * (1 - 0.43 * lifted);
            const raised =
              Math.min(swept.top, rest.top + 0.057) -
              swept.half * (1 - Math.cos(bend)) +
              lift +
              (0.011 + 0.042 * loose) * free -
              0.093 * shoulder * t;
            const spread =
              (swept.radius + (under ? 0.006 : 0.026)) * Math.sin(bend) + t * 0.024 + ridge + 0.38 * ripple;
            const clear = THREE.MathUtils.smoothstep(x + dx, 0.26, 0.5);
            // Lift only the outer ridge. The crest falls away beneath
            // the sweep, so the free ends can separate from the shoulder
            // without pulling their roots out of the skin.
            // Air carries a loose end on past the high point instead
            // of curling it sharply back down towards the withers.
            flight = lifted * clear * t * (0.98 + 0.5 * arch);
            draft.push(
              dx - 0.036 * flight,
              raised - y + (wisps ? 0.071 : 0.094) * flight,
              side * (spread - z + flight * (0.013 * arch - 0.034 * t))
            );
            // As a lock trails aft its ribbon would become edge-on to a
            // tracking lens. Roll some of its width across the crest.
            // Let the ends settle back before they reach the rider's grip.
            const exposed = catchWind * clear * THREE.MathUtils.smoothstep(t, 0, 0.47);
            const arc = (0.034 + 0.025 * loose + 0.012 * group) * (0.48 + 0.52 * arch);
            const turn = across * (0.83 + 0.35 * Math.sin(phase + t * 6.2));
            stream.push(
              -0.021 * exposed * t,
              exposed * (arc + turn + 0.65 * ripple),
              side * exposed * (0.013 * arch - 0.3 * spread)
            );
            // At the withers the skin itself is partly bound to the
            // barrel. Factor the same relative rotation into two shapes.
            const trunk = 1 - THREE.MathUtils.smoothstep(root, -0.04, 0.4);
            shoulderSin.push(-trunk * y, trunk * x, 0);
            shoulderCos.push(trunk * x, trunk * y, 0);
          }
          const sway = flutter * freedom + 0.52 * flight;
          // The two wave channels sum to cos(beat - wave). Keep
          // increasing the delay all the way to the end of each lock.
          const wave = phase + 0.24 * group + (2.16 + 0.86 * loose + 0.62 * lifted + 0.36 * t) * t;
          const tilt = Math.sin(wave) * sway,
            roll = Math.cos(wave) * sway;
          waveA.push(WAVE_X * tilt, WAVE_Y * tilt, WAVE_Z * roll);
          waveB.push(WAVE_X * roll, WAVE_Y * roll, -WAVE_Z * tilt);
          wind.push(0, 0.008 * side * free, (forelock ? 0.029 : 0.037) * free);
          const light = (under ? 0.68 : 1) * tint * (0.47 + 0.87 * t + 0.36 * arch) * (1 - 0.61 * edge * edge);
          colors.push(light, light * 0.98, light * 0.95);
          // Three signed bytes: across the ribbon (-1..1), stable phase
          // and layer (-1 dense, 0 groomed, 1 flyaway).
          ribbons.push(254 * edge, Math.round(127 * uvStart), wisps ? 127 : under ? -127 : 0);
          uvs.push(uvStart + k * (wisps ? 0.006 : 0.026) + 0.0025 * Math.sin(4.2 * t + phase), 1 - t);
          if (j < steps && k === 0) {
            const p = base + j * 2,
              q = p + 2;
            if (side > 0) indices.push(p, q, p + 1, p + 1, q, q + 1);
            else indices.push(p, p + 1, q, p + 1, q + 1, q);
          }
        }
      }
      if (!forelock && !under) softenBends(base, steps);
    }
  }
  for (const side of forelock ? [1] : [-1, 1]) {
    layer(side, forelock ? 13 : 36, "under");
    layer(side, forelock ? 28 : 99, "locks");
    layer(side, forelock ? 32 : 72, "wisps");
    if (forelock) layer(side, 30, "poll");
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  const free = new THREE.Uint8BufferAttribute(positions.length / 3, 1, true);
  if (!forelock) {
    for (let i = 0; i < free.count; i++) {
      free.setX(i, THREE.MathUtils.smoothstep(1 - uvs[2 * i + 1], 0, 0.32));
    }
  }
  g.setAttribute("freeHair", free);
  g.setAttribute("hairRibbon", new THREE.Int8BufferAttribute(ribbons, 3, true));
  // Bucket the quads in a 40 cm band across the neck, halfway between
  // the rest and swept poses. Draw the far side first in each layer so
  // the depth of a faint wisp never hides the entire opposite side.
  const order: number[] = [];
  const stops = [0];
  const depth = (i: number) => positions[3 * i + 2] + 0.5 * draft[3 * i + 2];
  for (const layer of layers) {
    const bins = Array.from({ length: 64 }, () => [] as number[]);
    for (let i = 0; i < layer.length; i += 6) {
      const z = (depth(layer[i]) + depth(layer[i + 5])) * 0.5;
      const bin = bins[THREE.MathUtils.clamp(Math.floor(32 + z * 160), 0, 63)];
      for (let j = 0; j < 6; j++) bin.push(layer[i + j]);
    }
    for (const bin of bins) order.push(...bin);
    stops.push(order.length);
  }
  g.setIndex(order);
  computeVertexNormals(g);
  g.morphTargetsRelative = true;
  const shapes = [draft, waveA, waveB, wind];
  if (!forelock) shapes.push(shoulderSin, shoulderCos, stream);
  g.morphAttributes.position = shapes.map(a => new THREE.Float32BufferAttribute(a, 3));
  fitHairFrames(g);
  return { geometry: g, stops };
}

function hairMesh(seed: number, material: THREE.MeshPhysicalMaterial, brow?: number) {
  const { geometry, stops } = locks(seed, brow);
  const part: THREE.Mesh = new THREE.Mesh(geometry, material);
  if (brow === undefined) {
    // A thin flyaway can cover just a fraction of a pixel. Keep it
    // depth-tested against the neck and the opaque part of the mane
    // without moving the rail behind it into the camera's focal plane.
    const flyaway = material.clone();
    flyaway.onBeforeCompile = material.onBeforeCompile;
    flyaway.onBeforeRender = material.onBeforeRender;
    flyaway.depthWrite = false;
    flyaway.alphaTest = 0.018;
    material.addEventListener("dispose", () => flyaway.dispose());
    part.material = [material, flyaway];
    geometry.addGroup(0, stops[3], 0);
    geometry.addGroup(stops[3], stops[4] - stops[3], 1);
  }
  const view = new THREE.Vector3(),
    side = new THREE.Vector3();
  let direction = 1;
  // The simplified meshes (runnerDetail.ts) keep the same order, layer by layer.
  part.userData.layers = stops;
  part.userData.farSide = 0;
  part.onBeforeRender = (_, __, camera) => {
    view.setFromMatrixPosition(camera.matrixWorld).sub(side.setFromMatrixPosition(part.matrixWorld)).normalize();
    side.setFromMatrixColumn(part.matrixWorld, 2).normalize();
    // Only swap sides on crossing the centre line. Allow for nod and
    // side sway so a head-on lens doesn't change the order every stride.
    if (direction * view.dot(side) >= -0.1) return;
    direction *= -1;
    part.userData.farSide = direction < 0 ? 1 : 0;
    const index = geometry.getIndex()!;
    const a = index.array;
    for (let layer = 1; layer < stops.length; layer++) {
      for (let i = stops[layer - 1], j = stops[layer] - 6; i < j; i += 6, j -= 6) {
        for (let k = 0; k < 6; k++) {
          const tmp = a[i + k];
          a[i + k] = a[j + k];
          a[j + k] = tmp;
        }
      }
    }
    index.needsUpdate = true;
  };
  return part;
}

export class HorseMane {
  readonly crest: THREE.Mesh;
  readonly forelock: THREE.Mesh;
  private readonly offset: number;
  private draft = 0;
  private crosswind = 0;
  private pressure = 0;

  constructor(seed: number, material: THREE.MeshPhysicalMaterial, brow = 0.186) {
    this.offset = (seed % 179) * 0.002 - 0.18;
    this.crest = hairMesh(seed, material);
    this.forelock = hairMesh(seed ^ 0x2bc15, material, brow);
    this.crest.name = "Mane";
    this.forelock.name = "Forelock";
    for (const part of [this.crest, this.forelock]) {
      // The ears also use transparency for their fringe. Submit them
      // before any translucent hair can prevent the far ear drawing.
      part.renderOrder = 1;
      part.castShadow = part.receiveShadow = true;
    }
  }

  setWind(world: THREE.Vector3, yaw: number) {
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    this.draft = world.x * cos - world.z * sin;
    this.crosswind = world.x * sin + world.z * cos;
  }

  update(dt: number, speed: number, phase: number, time: number, cut: boolean) {
    const pressure = THREE.MathUtils.smoothstep(speed - this.draft, 0, 18);
    this.pressure = cut ? pressure : THREE.MathUtils.damp(this.pressure, pressure, 10, dt);
    // There are two nods per walking stride, one per gallop stride. Delay
    // the loose tips slightly behind the neck and pick up crosswind gusts.
    const walk = THREE.MathUtils.smoothstep(speed, 0.05, 1.5);
    const gallop = THREE.MathUtils.smoothstep(speed, 2, 7);
    // Blend the waves, not the unbounded stride counters. Accelerating
    // after a long walk must not spin through all the elapsed strides.
    const idle = 1 - walk,
      doubleBeat = walk * (1 - gallop),
      run = walk * gallop;
    const sin = idle * Math.sin(time * 1.8) + doubleBeat * Math.sin(phase * 2) + run * Math.sin(phase);
    const cos = idle * Math.cos(time * 1.8) + doubleBeat * Math.cos(phase * 2) + run * Math.cos(phase);
    // A slower gust pattern keeps the free ends from resetting at the
    // same point in every stride. Use phase so race seeks remain exact.
    const gust = this.pressure * run * Math.sin(phase * 0.39 + this.offset * 9);
    const amplitude = 0.1 + 0.21 * walk + 0.61 * this.pressure + 0.11 * gust;
    const wind = Math.tanh(this.crosswind * 0.16 + 0.21 * gust);
    this.pose(this.crest, sin, cos, 0.73, amplitude, wind);
    this.pose(this.forelock, sin, cos, 0.42, amplitude, wind);
    const angle = NECK_ANGLE - (this.crest.parent?.rotation.z ?? NECK_ANGLE);
    const weights = this.crest.morphTargetInfluences!;
    weights[4] = Math.sin(angle);
    weights[5] = Math.cos(angle) - 1;
    // The neck starts down before the outer locks follow. Keep this extra
    // loft out of the walking pose, even with a headwind in the paddock.
    weights[6] = run * this.pressure * (0.94 + 0.13 * gust + 0.14 * Math.sin(phase - 1.02));
  }

  private pose(part: THREE.Mesh, sin: number, cos: number, delay: number, amplitude: number, wind: number) {
    const weights = part.morphTargetInfluences!;
    const s = Math.sin(this.offset - delay),
      c = Math.cos(this.offset - delay);
    weights[0] = this.pressure;
    weights[1] = (sin * c + cos * s) * amplitude;
    weights[2] = (cos * c - sin * s) * amplitude;
    weights[3] = wind;
  }
}
