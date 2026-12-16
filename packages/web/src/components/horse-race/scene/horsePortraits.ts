import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { EYE, maneTexture } from "./horseAnatomy";
import type { CoatUniforms } from "./horseCoat";
import { COURSE_REFLECTION } from "./courseReflection";

/** All runners share the mane and portrait maps. The coat renders while the photographs load. */
let users = 0;
let plates:
  | { coat: THREE.Texture; neck: THREE.Texture; horse: THREE.Texture; rider: THREE.Texture; hair: THREE.Texture }
  | undefined;
export function acquirePortraits() {
  if (!plates) {
    const loader = new THREE.TextureLoader();
    const get = (name: string) => {
      const map = loader.load(`${import.meta.env.BASE_URL}textures/race/${name}.webp`);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      return map;
    };
    plates = {
      coat: get("thoroughbred-coat"),
      neck: get("thoroughbred-neck"),
      horse: get("thoroughbred-head"),
      rider: get("paddock-grooms"),
      hair: maneTexture(),
    };
  }
  users++;
  return {
    ...plates,
    dispose() {
      if (--users === 0) {
        plates?.coat.dispose();
        plates?.neck.dispose();
        plates?.horse.dispose();
        plates?.rider.dispose();
        plates?.hair.dispose();
        plates = undefined;
      }
    },
  };
}

// Local X stations on the sculpt with the corresponding photographic outline,
// and an interior anatomical landmark (eye, cheekbone, nostril or lip).
const PROFILE = [
  [-0.09, 0.002, 0.42, 0.93, 0.012, 0.66],
  [-0.012, 0.085, 0.269, 0.95, 0.03, 0.54],
  [0.083, 0.214, 0.183, 0.988, 0.046, 0.47],
  [EYE.x, 0.35, 0.213, 0.981, EYE.y, 0.411],
  [0.309, 0.477, 0.292, 0.964, 0.034, 0.49],
  [0.425, 0.653, 0.354, 0.95, 0.007, 0.54],
  [0.53, 0.774, 0.376, 0.916, 0.0, 0.533],
  [0.624, 0.924, 0.426, 0.913, 0.006, 0.566],
  [0.68, 0.958, 0.456, 0.889, -0.015, 0.623],
  [0.722, 0.995, 0.593, 0.797, -0.045, 0.731],
];

/** Project the same face plate onto both sides. UVs follow the model's actual
 * cross-sections so that the eye, nostril cavity and lips sit on their relief. */
export function fitHeadPortrait(geometry: THREE.BufferGeometry, sides: number) {
  const uv = geometry.getAttribute("uv"),
    position = geometry.getAttribute("position");
  let index = 1;
  for (let first = 0; first < position.count; first += sides) {
    const x = position.getX(first),
      top = position.getY(first),
      bottom = position.getY(first + sides / 2);
    while (index < PROFILE.length - 1 && x > PROFILE[index][0]) index++;
    const a = PROFILE[index - 1],
      b = PROFILE[index];
    const t = THREE.MathUtils.clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
    const field = (i: number) => THREE.MathUtils.lerp(a[i], b[i], t);
    const u = field(1),
      brow = field(2),
      jaw = field(3),
      relief = field(4),
      mid = field(5);
    for (let j = 0; j < sides; j++) {
      const y = position.getY(first + j);
      const v =
        y >= relief
          ? THREE.MathUtils.lerp(mid, brow, (y - relief) / Math.max(0.001, top - relief))
          : THREE.MathUtils.lerp(jaw, mid, (y - bottom) / Math.max(0.001, relief - bottom));
      uv.setXY(first + j, u, 1 - v);
    }
  }
  return geometry;
}

type RiderSpray = Pick<CoatUniforms, "uGroom" | "uSand" | "uSpray">;

// The rider and silks share the accumulated dose behind other horses.
// Keep flecks fixed to each surface through the stride and a replay seek.
const RIDER_SPRAY = /* glsl */ `
  uniform vec3 uGroom;
  uniform vec2 uSand;
  uniform float uSpray;
  vec4 dirtFlecks(vec3 p) {
    vec4 grit = noise3(p * vec3(10.7, 9.3, 11.7) + uGroom);
    vec4 fines = noise3(p * 20.4 + uGroom.zxy);
    float detail = 1.0 - smoothstep(0.002, 0.007, length(fwidth(p)));
    float speck = 1.0 - smoothstep(0.025, 0.135, grit.b - 0.13 * grit.a + 0.19 * (fines.g - 0.5));
    float dust = 1.0 - smoothstep(0.06, 0.23, fines.b - 0.12 * fines.a);
    float cover = 0.025 + (0.57 + 0.35 * uSand.y) * detail * (speck + 0.53 * dust);
    vec3 soil = mix(vec3(0.34, 0.232, 0.136), vec3(0.095, 0.058, 0.036), uSand.y);
    return vec4(soil * (0.48 + grit.g), min(1.0, cover * uSpray));
  }
`;

export function createRiderFace(map: THREE.Texture, portrait: number, { uGroom, uSand, uSpray }: RiderSpray) {
  const mat = Object.assign(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.71 }), {
    expression: { value: new THREE.Vector4(0, 0, 0, 0) },
    features: { value: new THREE.Vector3() },
  });
  mat.onBeforeCompile = shader => {
    centroidColors(shader);
    Object.assign(shader.uniforms, noise3DUniform(), { uGroom, uSand, uSpray });
    shader.uniforms.uPortrait = { value: map };
    shader.uniforms.uHalf = { value: portrait };
    shader.uniforms.uExpression = mat.expression;
    shader.uniforms.uFeatures = mat.features;
    const face =
      "uniform vec4 uExpression; uniform vec3 uFeatures; centroid varying vec3 vSkull, vFaceView; centroid varying float vContact, vLipLine, vBiteY;\n";
    shader.vertexShader =
      face +
      "attribute float contact, lipLine;\n" +
      shader.vertexShader
        .replace(
          "#include <begin_vertex>",
          `
      #include <begin_vertex>
      // Sample pigment in the resting skull frame. Three moves the jaw
      // and cheek, including their normals, via the expression targets.
      // The sculpt carries its unreformed section coordinates in uv.
      // Keeping those anchors through both morphs stops the lips and
      // nostrils from drifting across a wide jaw or a high nasal bridge.
      vSkull = vec3(position.x, uv);
      // The head turns independently of the camera and the torso.
      // Resolve the sight line in the same frame as the facial landmarks.
      vFaceView = -(modelViewMatrix * vec4(position, 1.0)).xyz * mat3(modelViewMatrix);
      vContact = contact;
      vLipLine = lipLine;
    `
        )
        .replace(
          "#include <morphtarget_vertex>",
          `
      #include <morphtarget_vertex>
      // The upper incisors stay with the maxilla, even as the lower
      // lip stretches down. Measure their level on the moving surface.
      vBiteY = transformed.y + 0.052 - 0.0025 * uFeatures.y;
    `
        );
    shader.fragmentShader =
      NOISE3D_GLSL +
      RIDER_SPRAY +
      face +
      "uniform sampler2D uPortrait; uniform float uHalf;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        // Match the eye and lip rows to the portrait. Fade the frontal
        // projection out over the zygoma, before the ear and jaw turn away.
        // Register each half of the 768px plate independently to the
        // fitted nose. Align both alae even for broad and narrow faces.
        float mouthY = vLipLine;
        float nostrilY = -0.024 - 0.002 * uFeatures.z;
        float nostrilX = 0.014 + 0.002 * uFeatures.x;
        float row = mix(490.0, 500.0, uHalf)
          + (nostrilY - vSkull.y) * (vSkull.y < nostrilY
            ? mix(85.0, 80.0, uHalf) / (nostrilY - mouthY) : 128.0 / (0.027 - nostrilY));
        float noseFit = 1.0 - smoothstep(0.003, 0.024, abs(vSkull.y - nostrilY));
        float mid = mix(201.0, 199.0, uHalf);
        float along = mid + vSkull.z * mix(2130.0, mix(26.0, 23.5, uHalf) / nostrilX, noseFit);
        // Wrap the outside of the cheek around the jaw. A straight
        // projection samples the ear twice and loses colour on the side.
        float sidePlane = smoothstep(0.046, 0.078, abs(vSkull.z));
        float outer = 109.0 + 589.0 * clamp(0.073 - vSkull.x, 0.0, 0.073);
        outer -= smoothstep(0.049,0.090,-vSkull.y)*21.0;
        along = mix(along, mid + sign(vSkull.z) * outer, sidePlane);
        vec2 photoUv = vec2(uHalf * 0.5 + clamp(along / 768.0, 0.038, 0.462), clamp(1.0 - row / 768.0, 0.015, 0.975));
        vec4 facial = texture2D(uPortrait, photoUv);
        float cheeks = smoothstep(0.005, 0.052, vSkull.x) * (1.0 - smoothstep(0.075, 0.095, abs(vSkull.z)));
        float mouthZone = (1.0 - smoothstep(0.031, 0.049, abs(vSkull.z)))
          * (1.0 - smoothstep(0.007, 0.019, abs(vSkull.y - mouthY)));
        // The source photograph already contains a dark nose shadow.
        // Let the raised wings and the moving apertures supply it here.
        float noseZone = noseFit * (1.0 - smoothstep(0.018, 0.032, abs(vSkull.z)));
        diffuseColor.rgb = mix(diffuseColor.rgb, facial.rgb * diffuse, cheeks * (0.80 - 0.51 * mouthZone) * (1.0 - 0.58 * noseZone)
          * step(0.01, dot(facial.rgb, vec3(1.0))));
        diffuseColor.rgb *= vec3(1.04, 0.98, 0.95);
        // Under the visor and the padded lower gasket, the eyes and
        // temples receive much less skylight than the projecting nose.
        vec2 lens = (vec2(abs(vSkull.z), vSkull.y) - vec2(0.051, 0.029)) / vec2(0.049, 0.041);
        float socket = 1.0 - smoothstep(0.78, 1.35, length(lens));
        float brow = smoothstep(-0.018, 0.040, vSkull.y);
        float stubble = smoothstep(0.036, 0.097, -vSkull.y) * smoothstep(-0.004, 0.051, vSkull.x);
        float footprint = length(fwidth(vSkull));
        float skinDetail = 1.0 - smoothstep(0.0012, 0.004, footprint);
        float aaSkin = min(0.005, footprint);
        vec3 skin = noise3(vSkull * 11.6 + uFeatures).rgb - 0.5;
        float pores = skin.g * skinDetail;
        float variation = noise3(vSkull * 1.37 + uFeatures.zyx).r - 0.5;
        diffuseColor.rgb *= (1.0 - 0.38 * socket - 0.25 * brow) * (1.0 + (0.16 + 0.37 * stubble) * pores);
        // Colour differences survive a medium shot where individual pores
        // no longer resolve. Keep the grain fixed to the face through a pan.
        float detail = 1.0 - smoothstep(0.003, 0.009, footprint);
        vec3 pigment = (noise3(vSkull * 4.8 + uFeatures.xzy).rgb - 0.5) * detail;
        float grain = pigment.b;
        diffuseColor.rgb *= vec3(1.0) + vec3(0.12, 0.24, 0.30) * variation
          + vec3(0.12, 0.26, 0.34) * pigment.r + vec3(0.17 + stubble * 0.22) * grain;
        vec3 sight = normalize(vFaceView);
        // The lower lid rises into a squint. The upper lid then sweeps
        // across the remaining gap on a blink, including at full effort.
        vec2 orbit = vec2(abs(vSkull.z) - 0.036, vSkull.y - 0.027 - 0.002 * uFeatures.x);
        orbit.y -= (0.076 + 0.053 * uFeatures.z) * orbit.x;
        float visibleEye = smoothstep(0.030, 0.060, vSkull.x);
        float arch = 1.0 - pow(min(abs(orbit.x) / 0.018, 1.0), 2.0);
        float slit = (0.0057 + 0.0006 * uFeatures.y) * arch;
        float bottom = -slit * (0.83 - 0.45 * uExpression.y);
        float lid = mix(slit * (1.04 - 0.29 * uExpression.y), bottom, uExpression.z);
        float eyelid = visibleEye * (1.0 - smoothstep(0.013, 0.022, abs(orbit.x)));
        float sideView = sign(vSkull.z) * sight.z;
        float eyeAA = 0.0006 + 0.47 * aaSkin;
        vec2 pupil = orbit + vec2(0.0003 - sign(vSkull.z) * uExpression.w * 0.003, -0.0005)
          - 0.0012 * vec2(sideView, sight.y);
        float iris = 1.0 - smoothstep(0.0059 - eyeAA, 0.0059 + eyeAA, length(pupil));
        vec3 gaze = mix(vec3(0.246, 0.212, 0.179), vec3(0.026, 0.013, 0.008), iris);
        gaze *= 0.27 + 0.73 * smoothstep(0.0, 0.007, lid - orbit.y);
        // The lens is a second surface. Keep the corneal reflection
        // behind it and extinguish it on closure or at a grazing angle.
        vec2 glint = (pupil - vec2(0.0038 * sideView, 0.0016 + 0.003 * sight.y)) / (0.0011 + 0.41 * aaSkin);
        float eyelight = smoothstep(-eyeAA, eyeAA, min(orbit.y - bottom, lid - orbit.y))
          * eyelid * smoothstep(0.0, 2.0 * eyeAA, lid - bottom);
        float cornea = exp(-dot(glint, glint)) * detail * eyelight * smoothstep(0.01, 0.48, sight.x);
        float lash = eyelid * (1.0 - smoothstep(0.0009, 0.0034 + eyeAA, abs(orbit.y - lid)));
        float bag = (orbit.y - bottom + 0.006 + 0.39 * abs(orbit.x)) / (0.0017 + eyeAA);
        diffuseColor.rgb *= 1.0 - eyelid * exp(-bag * bag) * (0.17 + 0.37 * uExpression.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, gaze, eyelight);
        diffuseColor.rgb *= 1.0 - 0.72 * lash;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.78, 0.86), stubble * (0.77 + uFeatures.x * 0.40));
        diffuseColor.rgb *= 0.69 + 0.31 * smoothstep(-0.098, -0.043, vSkull.x);
        // Lower lip under tension and the shadow of the nose. Limit the
        // aperture to the front of the mouth, never to the side of the jaw.
        float width = 0.026 + uFeatures.x * 0.002 + uFeatures.z * 0.0025
          + 0.0044 * uExpression.y - 0.0035 * uExpression.x * (1.0 - uExpression.y);
        // The centre of the upper lip hangs between the two peaks of
        // the bow. Keep the mouth corners tucked under the tense cheek.
        float edge = clamp(abs(vSkull.z) / width, 0.0, 1.0);
        float bow = 1.0 - smoothstep(0.0, 0.009, abs(vSkull.z));
        float line = vSkull.y - mouthY + 0.00043 * uExpression.x * (1.0 - edge);
        vec2 lip = vec2(vSkull.z, line);
        float corner = smoothstep(0.058, 0.080, vSkull.x);
        // The jaw morph already stretches this band on the exhale.
        float press = uExpression.y * (1.0 - uExpression.x);
        float opening = 0.00031 + (0.0033 - 0.00046 * bow) * uExpression.x
          * (0.60 + 0.40 * smoothstep(0.1, 0.6, uExpression.x));
        float lipBias = uFeatures.y * lip.x / width;
        float slitAA = 0.00057 + 0.22 * aaSkin;
        float gap = opening * (1.0 - edge * edge) * (1.0 + 0.39 * lipBias);
        gap *= 1.0 - press * (0.21 + 0.44*edge - 0.31*lipBias);
        float aperture = smoothstep(-slitAA, slitAA, gap - abs(lip.y)) * corner
          * (1.0 - smoothstep(0.82, 1.0, edge)) * min(1.0, opening * 2.0 / slitAA);
        float upper = (1.0 - smoothstep(0.0009, 0.0047, abs(lip.y - gap - 0.0026 + 0.0008 * bow)))
          * (1.0 - smoothstep(0.51, 1.02, edge)) * corner;
        float lower = (1.0 - smoothstep(0.0009, 0.0047, abs(lip.y + gap + 0.0034)))
          * (1.0 - smoothstep(0.41, 0.96, edge)) * corner;
        // The lips meet in shadow at the corners. Taper the colour
        // towards the cheek so the lower lip never reads as a stripe.
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.03, 0.75, 0.72), upper);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.31, 1.01, 0.95), lower);
        // Project through the moving opening onto the upper dental arch.
        // It remains with the skull while the chin rotates down. At a
        // grazing angle the near corner of the lip conceals the teeth.
        float frontal = smoothstep(0.14, 0.64, sight.x);
        vec2 bite = vec2(lip.x, vBiteY) - 0.0043 * sight.zy / max(0.26, sight.x);
        float arc = abs(bite.x) / 0.022;
        float enamel = 0.5 - 0.5 * cos(758.0 * bite.x) * detail;
        float incisors = bite.y - 0.0018 * arc * arc + 0.00032 * enamel
          + 0.0013 + 0.00042 * uFeatures.z;
        float teeth = frontal * smoothstep(0.14, 0.59, uExpression.x + 0.11*uFeatures.z + 0.093*uExpression.y)
          * smoothstep(-slitAA, slitAA, incisors) * (1.0 - smoothstep(0.61, 1.0, arc));
        float lipShadow = smoothstep(0.0, 0.0023 + aaSkin, gap - line);
        float light = (0.54 + 0.46 * lipShadow) * (0.76 + 0.24 * enamel) * (1.0 - 0.34 * edge);
        vec3 inside = mix(vec3(0.037, 0.009, 0.008), vec3(0.127, 0.034, 0.025),
          1.0 - smoothstep(-0.004, 0.0003, line));
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(inside, vec3(0.38, 0.30, 0.24) * light, teeth), aperture);
        float tuck = corner * (1.0 - smoothstep(0.010, 0.025, abs(lip.x)))
          * (1.0 - smoothstep(0.001, 0.006, abs(lip.y + opening + 0.009)));
        vec2 dimple = vec2(abs(lip.x) - width, lip.y + 0.0008) / vec2(0.005,0.0035);
        diffuseColor.rgb *= 1.0 - 0.09 * tuck - (0.23 + 0.34 * uExpression.y) * corner * exp(-dot(dimple,dimple));
        // The wing lifts unevenly on intake. Keep a thin rim of reflected
        // light under the shaded recess and inside the groove at its root.
        float draw = uExpression.x * (1.0 + 0.24 * sign(vSkull.z) * uFeatures.z);
        vec2 nare = vec2(abs(vSkull.z)-nostrilX, vSkull.y-nostrilY);
        nare.y -= 0.22 * nare.x;
        nare /= vec2(0.0053 + 0.0011 * draw, 0.00245 + 0.00078 * draw);
        // A raised viewpoint sees the wing rather than a dark opening.
        float exposure = smoothstep(-0.69, 0.56, sight.x - 1.8 * sight.y);
        float openingNose = (1.0 - smoothstep(0.39, 1.18 + 93.0 * aaSkin, length(nare))) * exposure;
        float rim = 1.0 - smoothstep(0.04, 0.55 + 120.0 * aaSkin, abs(length(nare) - 1.33));
        vec2 ala = (vec2(abs(vSkull.z) - nostrilX - 0.003, vSkull.y + 0.018)) / vec2(0.008, 0.009);
        float alarGroove = (1.0 - smoothstep(0.03, 0.48, abs(length(ala) - 1.0))) * smoothstep(0.1, 0.9, ala.x);
        diffuseColor.rgb *= 1.0 + corner * (0.14 * exp(-dot(ala, ala)) - 0.83 * openingNose
          + 0.21 * rim - (0.23 + 0.14 * draw) * alarGroove);
        // Leave a narrow bright ridge on either side of the philtrum.
        // The lower cheek, jaw and ears pick up less sky beneath the rim.
        float philtrum = corner * (1.0 - smoothstep(0.005, 0.015, abs(vSkull.y + 0.036)));
        float midline = 1.0 - smoothstep(0.001, 0.006 + aaSkin, abs(vSkull.z));
        float ridge = 1.0 - smoothstep(0.0005, 0.004 + aaSkin, abs(abs(vSkull.z) - 0.007));
        float jawline = smoothstep(0.033, 0.094, -vSkull.y) * (1.0 - smoothstep(0.024, 0.097, vSkull.x));
        // Portions below the webbing receive only bounce from the neck.
        float underEar = (1.0 - smoothstep(-0.023, 0.014, vSkull.x)) * smoothstep(0.013, 0.055, -vSkull.y);
        float temple = smoothstep(0.039, 0.081, abs(vSkull.z)) * smoothstep(-0.047, 0.018, vSkull.y);
        diffuseColor.rgb *= (1.0 + philtrum * (0.14 * ridge - 0.15 * midline))
          * (1.0 - 0.38 * jawline - 0.24 * temple) * (1.0 - 0.40 * underEar);
        float blush = smoothstep(0.024, 0.067, abs(vSkull.z)) * (1.0 - smoothstep(0.01, 0.054, abs(vSkull.y + 0.014)));
        float flush = blush * (0.36 + 0.78 * uExpression.y + 0.21 * uFeatures.z);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.15, 0.93, 0.87), flush);
        vec2 hollow = (vSkull.xy - vec2(0.042, -0.040)) / vec2(0.029, 0.021);
        hollow.y += 0.64 * hollow.x;
        vec2 malar = (vSkull.xy - vec2(0.047, -0.021)) / vec2(0.033, 0.014);
        malar.y += 0.495 * malar.x;
        float cheek = smoothstep(0.028, 0.061, abs(vSkull.z));
        vec2 jaw = (vSkull.xy - vec2(0.021, -0.051)) / vec2(0.013, 0.029);
        jaw.x -= 0.39 * jaw.y;
        float brace = uExpression.y * (1.0 + 0.26*sign(vSkull.z)*uFeatures.y);
        // Two folds fan away from the corner of the eye as the cheek
        // presses against the goggle. Fade before they become subpixel.
        vec2 squint = vSkull.xy - vec2(0.052, -0.012 + 0.002 * uFeatures.x);
        float fan = cheek * detail * (0.17 + 0.63 * brace + 0.13 * uFeatures.z)
          * (1.0 - smoothstep(0.002, 0.018, abs(squint.x + 0.005)));
        vec2 lines = abs(squint.y - (vec2(0.12, 0.32) + 0.11 * uFeatures.y) * squint.x
          + vec2(0.0, 0.004) + 0.0013 * grain);
        float crinkle = fan * (1.0 - smoothstep(0.0002, 0.0015 + aaSkin, min(lines.x, lines.y)));
        diffuseColor.rgb *= 1.0 - 0.25 * crinkle;
        diffuseColor.rgb *= 1.0 + cheek * (0.09 * exp(-dot(malar, malar))
          - (0.07 + 0.08 * brace + 0.05*uExpression.x) * exp(-dot(hollow, hollow))
          + 0.15 * brace * exp(-dot(jaw, jaw)));
        // Follow the cheek's fitted arch. It starts beside the nostril
        // and diffuses out over the rounded tissue beside the lips.
        float depth = clamp(-vSkull.y - 0.018, 0.0, 0.057);
        float crease = abs(vSkull.z) - (nostrilX + 0.009)
          - depth * (0.78 + 0.12 * uFeatures.y - 8.8 * depth + 0.06 * uExpression.y) + 0.0011 * grain;
        float fold = corner * smoothstep(0.014, 0.023, -vSkull.y)
          * (1.0 - smoothstep(0.012, 0.044, depth))
          * (0.121 + 0.17 * uExpression.y + 0.07 * uExpression.x - 0.065 * uFeatures.x);
        float softness = 0.0048 + 0.11 * depth + aaSkin;
        float channel = 1.0 - smoothstep(0.0, softness, abs(crease));
        diffuseColor.rgb *= 1.0 - fold * channel;
        diffuseColor.rgb *= 1.0 + 0.38 * fold * (1.0 - smoothstep(0.0, softness * 1.5, abs(crease - 0.008)));
        float compress = smoothstep(0.022, 0.039, depth) * (1.0 - smoothstep(0.043, 0.057, depth));
        float furrow = corner * compress * uExpression.y * detail
          * (1.0 - smoothstep(0.0003, 0.0019 + aaSkin, abs(crease - 0.0046 + 0.097 * depth)));
        // Moisture catches on the nose and cheekbones, leaving the
        // stubble matte. Keep the shine out from under the straps.
        vec2 bridge = (vec2(vSkull.z, vSkull.y) - vec2(0.0,-0.015)) / vec2(0.018, 0.021);
        float tip = corner * exp(-dot(bridge,bridge));
        float underside = corner * (1.0 - smoothstep(0.012, 0.029, abs(vSkull.z)))
          * (1.0 - smoothstep(0.001, 0.010, abs(vSkull.y - nostrilY + 0.004)));
        diffuseColor.rgb *= vec3(1.0) - vec3(0.22, 0.34, 0.35) * underside
          - vec3(0.04, 0.15, 0.16) * tip;
        float sweat = max(tip, flush * visibleEye)
          * (0.54 + 0.39 * uExpression.y + 0.35 * variation) * (1.0 - vContact);
        // Break up the moist upper edge of the cheek. Short whiskers
        // remain darker than the surrounding skin even in diffuse light.
        float droplets = smoothstep(0.19, 0.38, pigment.g + 0.79 * pores) * skinDetail;
        float shine = sweat * (0.24 + 0.49 * smoothstep(0.04, 0.32, grain + 0.51 * pores)
          + 0.55 * droplets);
        float beard = stubble * (1.0 - mouthZone) * (0.59 + 0.39*uFeatures.z - 0.13*uFeatures.x);
        float whiskers = beard * (1.0 - smoothstep(-0.39, -0.11, skin.b)) * skinDetail;
        diffuseColor.rgb *= 1.0 - 0.23 * whiskers;
        diffuseColor.rgb *= vec3(1.0) - vec3(0.59, 0.65, 0.68) * vContact;
        // Short temple hairs lie flush with the cheek rather than
        // clipping through it as the individual skull widths change.
        float templeX = vSkull.x - 0.17 * vSkull.y;
        float cut = vSkull.y + 0.011 - 0.007 * uFeatures.z + 0.006 * grain;
        float taper = 1.0 - smoothstep(0.0, 0.010, abs(templeX) - 0.23 * cut + 0.007 * pores);
        float hair = taper * smoothstep(-0.009, 0.008, cut) * smoothstep(0.070, 0.082, abs(vSkull.z));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.027, 0.016, 0.011) * (1.03 + grain + pores), hair);
        if (uSpray > 0.0) {
          vec4 dirt = dirtFlecks(vSkull);
          float exposed = smoothstep(0.012, 0.075, vSkull.x) * (1.0 - socket) * (1.0 - mouthZone)
            * (1.0 - smoothstep(-0.014, 0.013, vSkull.y)) * (1.0 - vContact);
          diffuseColor.rgb = mix(diffuseColor.rgb, dirt.rgb, exposed * dirt.a);
        }
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor - 0.23 * sweat - 0.44 * shine - 0.23 * lower - 0.12 * pores + 0.12 * stubble, 0.31, 0.9);
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 tx = cross(dy, normal), ty = cross(normal, dx);
        float det = dot(dx, tx);
        // The soft rolls on both lips travel with the breathing aperture.
        // Ease off the fine relief once the lip would cover only one pixel.
        float vermilion = detail * (0.00047 * lower + 0.00042 * upper - 0.00049 * aperture);
        float relief = vermilion + (0.00012 * skin.r + 0.00023 * skin.b) * skinDetail + 0.00022 * grain
          - 0.00046 * furrow - 0.00023 * crinkle + 0.00028 * sweat * droplets
          + 0.00053 * philtrum * (ridge - midline)
          + corner * detail * (0.00024*rim - 0.00069*openingNose - 0.00048*alarGroove)
          - 0.0025 * fold * channel;
        // Across the lip and nostril rims the fitted surface can be
        // almost tangent to the view. Limit the slope, not the colour.
        vec3 slope = (tx * dFdx(relief) + ty * dFdy(relief)) / max(1e-12, abs(det));
        normal = normalize(normal - sign(det) * slope * inversesqrt(1.0 + 4.0 * dot(slope,slope)));
      `
        )
        .replace(
          "#include <opaque_fragment>",
          `
        // The diffuse sky is also visible on a damp cheek in the
        // shadow of the peak. Keep the highlight tied to its normal.
        vec3 reflection = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
        float skylight = smoothstep(-0.12, 0.38, reflection.y);
        outgoingLight += vec3(0.074, 0.091, 0.112) * skylight * (shine + 0.31 * lower) * (1.0 - aperture);
        outgoingLight += vec3(0.22, 0.25, 0.28) * cornea;
        outgoingLight += aperture * teeth * vec3(0.066, 0.055, 0.043) * light;
        // A moist rim catches the sky from below the upper lip. Keep
        // the narrow glints on the raised side of each skin fold.
        float band = smoothstep(-0.37, 0.05, reflection.y) * (1.0 - smoothstep(0.06, 0.71, reflection.y));
        outgoingLight += vec3(0.11, 0.104, 0.1) * band
          * (0.43 * lower + sweat * (0.44 + 1.81 * droplets) + 0.22 * furrow) * (1.0 - aperture);
        // Light from the chin and cheek softens the turned-under lip
        // and underside of the nose. Preserve the shadow inside the mouth.
        outgoingLight += (vec3(0.039, 0.019, 0.017) * tuck + vec3(0.039, 0.019, 0.012) * underside) * (1.0 - aperture);
        outgoingLight *= 1.0 - corner * (0.26 * aperture + 0.45 * openingNose);
        // Roll off the bright lower face below the shade of the goggles.
        // Preserve the shape of the cheek even in grazing sun.
        float direct = smoothstep(0.31, 1.16, outgoingLight.r);
        float lowerFace = smoothstep(0.014, 0.076, vSkull.x) * (1.0 - socket);
        outgoingLight *= vec3(1.0) - direct * vec3(0.41, 0.52, 0.54)
          * (lowerFace + 0.13 * tip + 0.18 * philtrum);
        #include <opaque_fragment>
      `
        );
  };
  return mat;
}

/** Curved, wet surfaces pick up the sky and a narrow glint even without an
 * environment cubemap. Use the reflected view ray so the lights move in a pan. */
export function goggleMaterial(color: string, { uGroom, uSand, uSpray }: RiderSpray, track: THREE.Vector4) {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.16,
    specularIntensity: 0.76,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  material.customProgramCacheKey = () => "rider-goggle";
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), { uGroom, uSand, uSpray, uTrack: { value: track } });
    const lens = `
      centroid varying vec3 vLens, vBounce;
      centroid varying vec2 vGlass;
    `;
    shader.vertexShader =
      lens +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      vLens = position;
      vGlass = 2.0 * uv - 1.0;
      vec3 incident = normalize((modelViewMatrix * vec4(position, 1.0)).xyz);
      vBounce = inverseTransformDirection(reflect(incident, normalize(normalMatrix * normal)), modelViewMatrix);`
      );
    shader.fragmentShader =
      NOISE3D_GLSL +
      RIDER_SPRAY +
      COURSE_REFLECTION +
      lens +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
      vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
      float footprint = min(1.0, length(fwidth(ray)));
      // Intersect the reflected ray with the underside of the peak in
      // head space. Pitch and parallax move its edge across each lens.
      vec2 hit = vLens.xz + vBounce.xz * (0.601 - vLens.y) / max(0.026, vBounce.y);
      float brim = length((hit - vec2(0.477, 0.0)) / vec2(0.111, 0.106));
      float penumbra = 0.036 + min(0.38, fwidth(brim) * 0.54);
      float blocked = smoothstep(0.03, 0.14, vBounce.y)
        * (1.0 - smoothstep(1.0 - penumbra, 1.0 + penumbra, brim));
      // The distant treeline stays fixed in world space as the head turns.
      vec2 trees = noise3(vec3(ray.x, 0.0, ray.z) * 0.21).rg;
      float leaves = noise3(vec3(ray.x, 0.0, ray.z) * 2.1).b - 0.5;
      float skyline = ray.y - 0.050 - 0.24 * (trees.r - 0.5) - 0.022 * sin(9.0 * ray.x + ray.z * 4.0)
        - 0.086 * leaves * (1.0 - smoothstep(0.016, 0.12, footprint));
      float haze = 0.016 + 0.36 * footprint;
      vec3 site = cameraPosition - vViewPosition * mat3(viewMatrix);
      StandLight stand = standLight(site, ray, footprint);
      float sky = smoothstep(-haze, haze, skyline) * (1.0 - blocked) * (1.0 - stand.mask);
      float horizon = 1.0 - smoothstep(0.01, 0.16 + haze, abs(skyline));
      float edge = pow(clamp(1.0 - abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.4);
      // The square-to-disk map in racingGoggle keeps the same radial
      // distance to the seal on both lenses, including at the bridge.
      vec2 squared = vGlass * vGlass;
      float radius = sqrt(max(0.0, squared.x + squared.y - squared.x * squared.y));
      float feather = min(0.20, fwidth(radius));
      float rim = smoothstep(0.69, 0.99, radius);
      float bevel = (1.0 - smoothstep(0.012, 0.043 + feather, abs(radius - 0.84)))
        * (1.0 - smoothstep(0.030, 0.17, feather));
      // Light entering straight through the lens reveals more of the
      // rider. At grazing angles the reflected field dominates.
      float fresnel = 0.30 + 0.70 * edge;
      // Through the flat centre the rider's eyes are visible in the
      // shadow below the reflected sky. Retain a dense smoked rim.
      float transmission = (1.0 - smoothstep(0.50, 0.98, radius)) * (1.0 - 0.85 * sky);
      diffuseColor.a = mix(0.31 + 0.68 * diffuseColor.a - 0.15 * transmission, 0.97, max(edge, 0.66 * rim));
      outgoingLight *= vec3(0.42, 0.48, 0.49) * (1.0 - 0.82 * blocked);
      float turf = smoothstep(-0.74, -0.24, ray.y) * (1.0 - smoothstep(-0.18, -0.086, ray.y));
      // Use the same world-space sky as the eyes and the wet track.
      // The helmet peak cuts off the upper part of the reflected sky.
      vec3 clouds = vec3(0.38, 0.52, 0.68);
      #ifdef ENVMAP_TYPE_CUBE_UV
        clouds = getIBLRadiance(normalize(vViewPosition), normal, 0.075 + 0.21 * footprint);
      #endif
      vec3 daylight = min(1.6 * clouds, vec3(2.4)) + vec3(0.085, 0.116, 0.15);
      outgoingLight += daylight * sky * (0.10 + 0.41 * fresnel);
      float glass = stand.glass * (0.85 + 0.92 * leaves);
      vec3 apron = vec3(0.019, 0.026, 0.022) * horizon * (0.22 + trees.g);
      apron += stand.mask * vec3(0.029, 0.038, 0.049) * (0.56 + 0.36 * glass + 2.2 * stand.tier * glass);
      apron += vec3(0.018, 0.027, 0.009) * turf;
      float rail = trackRail(site, ray, footprint);
      outgoingLight += (apron + fresnel * vec3(0.50, 0.51, 0.44) * rail) * (1.0 - blocked);
      #if NUM_DIR_LIGHTS > 0
        vec3 sun = inverseTransformDirection(directionalLights[0].direction, viewMatrix);
        // Conserve the energy of a narrow glint as the lens shrinks
        // to a few pixels. In overcast light there is no distinct disk.
        float spread = 0.005 + 0.17 * footprint * footprint;
        float disk = exp((min(dot(ray, sun), 1.0) - 1.0) / spread);
        vec3 beam = directionalLights[0].color;
        outgoingLight += beam * smoothstep(1.1, 3.4, beam.r) * disk * (0.0023 / spread) * (1.0 - blocked);
      #endif
      // The visor masks the sky directly below its edge. A slim
      // crescent of light survives near the inside of each lens.
      float bridge = abs(vLens.z) - 0.043;
      float shade = smoothstep(0.558, 0.577, vLens.y + 3.7 * bridge * bridge);
      float glimmer = smoothstep(0.529, 0.565, vLens.y) * (1.0 - shade);
      outgoingLight *= 1.0 - 0.35 * shade;
      outgoingLight += vec3(0.014, 0.026, 0.035) * glimmer * (0.24 + 0.76 * horizon) * (1.0 - blocked);
      // Darken the gasket contact while preserving a narrow reflection
      // on the polished edge. Both remain anchored to the moving lens.
      outgoingLight *= 1.0 - 0.51 * rim;
      outgoingLight += vec3(0.060, 0.081, 0.093) * bevel * (0.24 + 0.76 * horizon);
      // Opaque deposits sit over the smoked lens and interrupt glints.
      // The upper edge is shielded by the peak of the helmet.
      if (uSpray > 0.0) {
        vec4 dirt = dirtFlecks(vLens);
        float cover = min(1.0, dirt.a * 1.48) * (1.0 - 0.87 * smoothstep(0.553, 0.582, vLens.y));
        outgoingLight = mix(outgoingLight, dirt.rgb * mix(0.54, 0.23, uSand.y), cover);
        diffuseColor.a = mix(diffuseColor.a, 1.0, cover);
      }
      #include <opaque_fragment>
    `
      );
  };
  return material;
}
