import * as THREE from "three";
import { EYE, EYE_FRAME, MOUTH_GLSL, NECK_ANGLE, NECK_ROOT, nostrilShape } from "./horseAnatomy";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { CoatShade, COAT_INDIRECT, COAT_SHADE_VERTEX } from "./coatShade";
import { BANDAGE, BREASTPLATE, HOOD, WRAP_GLSL, WRAP_NORMAL, type raceGear } from "./raceGear";
import { PACK_LIGHT_VERTEX, PackLight } from "./packLight";
import { POLL_NORMAL } from "./pollProfile";

// An individual can have a coppery or smoky coat within the same colour
// family. Mix in linear light, then use the same tint on the ears and mane.
const coats = [
  { dark: "#51332a", light: "#794632", mane: "#151313" }, // 鹿毛
  { dark: "#77432a", light: "#a26740", mane: "#402a25" }, // 栗毛
  { dark: "#392621", light: "#5e4032", mane: "#141415" }, // 黒鹿毛
  { dark: "#27242a", light: "#473c37", mane: "#151417" }, // 青毛
  { dark: "#797774", light: "#c4c2bb", mane: "#575757" }, // 芦毛
  { dark: "#55312b", light: "#784735", mane: "#8d7665" }, // 栃栗毛
];

export function racingCoat(seed: number) {
  const index = (seed >>> 0) % coats.length;
  const { dark, light, mane } = coats[index];
  const tint = ((seed >>> 14) % 127) / 126;
  const body = new THREE.Color(dark).lerp(new THREE.Color(light), tint);
  return { body: "#" + body.getHexString(), mane, dapple: index === 4, darkPoints: index === 0 || index === 2 };
}

// 馬の毛並みのシェーダー。共有の 3D テクスチャ（noise3）を「馬の体の座標」で引くソリッドテクスチャなので、
// 胴・胸・尻・首のように別々の部品でも芦毛のまだらが継ぎ目なくつながる。
// 体の座標は、各部品のワールド座標に馬全体（root）の逆行列を掛けて求める（毎フレーム syncCoatSpace で更新）。

/** 1 頭ぶんの毛並みで共有するユニフォーム */
export interface CoatUniforms {
  shade: CoatShade;
  pack: PackLight;
  uHorseFur: { value: THREE.DataTexture };
  /** Per-horse origin in the shared periodic coat volume. */
  uGroom: { value: THREE.Vector3 };
  uNostril: { value: ReturnType<typeof nostrilShape> };
  /** Nasal dilation resumes at the current stride after a replay cut. */
  uFlare: { value: number };
  uJaw: { value: number };
  uLid: { value: number };
  uHeadToNeck: { value: THREE.Quaternion };
  uPoll: { value: THREE.DataTexture | null };
  uSand: { value: THREE.Vector2 };
  uSpray: { value: number };
  /** 汗のツヤ 0..1 */
  uSweat: { value: number };
  /** 馬全体（root）のワールド行列の逆行列 */
  uRootInverse: { value: THREE.Matrix4 };
  /** GitHub アイコンから選んだ斑の 2 色（リニア）と、その濃さ 0..1（0 なら元の毛色のまま） */
  uAccentA: { value: THREE.Color };
  uAccentB: { value: THREE.Color };
  uAccent: { value: number };
}

// The distance includes the run-out. A replay may start in the last
// furlong, so evaluating a curve here also avoids accumulating sweat
// during a long wait in the paddock.
export function coatDampness(seed: number, metres = 0) {
  const rate = ((seed >>> 11) % 173) / 172;
  const warmup = 0.035 + 0.068 * rate;
  return 0.97 - (0.97 - warmup) * Math.exp(-Math.max(0, metres) * (0.00051 + 0.00053 * rate));
}

export const createCoatUniforms = (fur: THREE.DataTexture, seed: number): CoatUniforms => ({
  shade: new CoatShade(),
  pack: new PackLight(),
  uHorseFur: { value: fur },
  uGroom: {
    value: new THREE.Vector3(((seed >>> 0) % 173) / 173, ((seed >>> 7) % 109) / 109, ((seed >>> 12) % 157) / 157),
  },
  uNostril: { value: nostrilShape(seed) },
  uFlare: { value: 0 },
  uJaw: { value: 0 },
  uLid: { value: 0 },
  uHeadToNeck: { value: new THREE.Quaternion() },
  uPoll: { value: null },
  uSand: { value: new THREE.Vector2() },
  uSpray: { value: 0 },
  uSweat: { value: coatDampness(seed) },
  uRootInverse: { value: new THREE.Matrix4() },
  uAccentA: { value: new THREE.Color() },
  uAccentB: { value: new THREE.Color() },
  uAccent: { value: 0 },
});

/** Most blinks cover only part of the cornea. At rest a full blink
 * averages 162 ms down, 316 ms up (Best et al., doi:10.2460/ajvr.79.6.650).
 * Pick a time and excursion per interval so replay cuts are deterministic. */
export function horseBlink(time: number, seed: number, gallop = 0) {
  const period = 2.74 + ((seed >>> 8) % 89) * 0.01;
  const slot = Math.floor(time / period);
  const key = Math.imul(seed ^ Math.imul(slot, 0x9e3779b1), 0x85ebca6b);
  const bits = key ^ (key >>> 16);
  const t = time - slot * period - 0.13 - ((period - 0.78) * ((bits >>> 9) & 255)) / 255;
  if (t <= 0 || t >= 0.54) return 0;
  // Shift some full closures to half blinks at racing speed. Keep the
  // event times stable as the horse accelerates or eases after the line.
  // A full closure at top speed is reserved for one event in sixteen.
  const type = bits & 255;
  const variation = (bits >>> 17) / 32768;
  const depth =
    type < 76
      ? 0.12 + 0.16 * variation
      : type < 162
        ? 0.34 + 0.29 * variation
        : type < 240
          ? 1 - (0.5 + 0.18 * variation) * gallop
          : 1;
  const durationScale = (0.86 + 0.26 * variation) * (0.47 + 0.53 * depth) * (1 - 0.29 * gallop);
  const phase = t / durationScale;
  return depth * THREE.MathUtils.smoothstep(phase, 0, 0.162) * (1 - THREE.MathUtils.smoothstep(phase, 0.162, 0.478));
}

/** 毛色にアイコンの色の斑を足す。ユニフォームを書き換えるだけなので、シェーダーは作り直さない */
export const setCoatAccent = (uniforms: CoatUniforms, [a, b]: [THREE.Color, THREE.Color]) => {
  uniforms.uAccentA.value.copy(a);
  uniforms.uAccentB.value.copy(b);
  uniforms.uAccent.value = 1;
};

export type CoatMarking = "none" | "star" | "blaze";

export interface CoatOptions {
  color: THREE.ColorRepresentation;
  roughness: number;
  metalness?: number;
  /** 芦毛のまだら */
  dapple: boolean;
  gear: ReturnType<typeof raceGear>;
  /**
   * 模様を引く座標。"horse" は馬の体の座標（部品をまたいでつながる）、
   * "part" は部品自身の座標（大きく振れる脚に使う。体の座標だと脚の振りで模様が滑って見える）
   */
  space: "horse" | "part";
  /** 顔の白斑（このマテリアルを顔の部品に使うときだけ。部品自身の座標で判定する） */
  marking?: CoatMarking;
  facePlate?: THREE.Texture;
  neck: THREE.Texture;
  skin?: { socks: number; darkPoints: boolean; webbing: number; trim: string; coat: THREE.Texture };
}

const MUZZLE = /* glsl */ `
  ${MOUTH_GLSL}
  uniform float uFlare;
  uniform float uJaw;
  uniform float uLid;
  struct Nostril { float x, y, slope, rx, ry, fold; };
  uniform Nostril uNostril;
  vec2 nostrilAt(vec3 p) {
    vec2 q = p.xy - vec2(uNostril.x, uNostril.y);
    q.y -= q.x * uNostril.slope;
    return q / vec2(uNostril.rx, uNostril.ry);
  }
`;

const COAT_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vCoatPart = position;
  #ifdef COAT_SKIN
    vCoatUV = vec4(coatProjection.xyz, neckProjection.w);
    vNeckUV = neckProjection.xyz;
    transformed.xz += wrapOffset;
  #endif
  #ifdef COAT_MUZZLE
    transformed += pollShift;
  #endif
  #if defined(COAT_HORSE_SPACE) && !defined(COAT_SKIN)
    vCoatPos = (uRootInverse * modelMatrix * vec4(transformed, 1.0)).xyz;
  #elif !defined(COAT_SKIN)
    vCoatPos = position;
  #endif
  vec3 coatWorldNormal = inverseTransformDirection(transformedNormal, viewMatrix);
  vCoatUp = coatWorldNormal.y;
  vPackSky = packSky(position, coatWorldNormal);
  // Hair lies caudally over the ribs, turns on the shoulder and down the limbs.
  float flow = 0.28 + 0.44 * cos(3.0 * position.x - 2.0 * position.y);
  #ifdef COAT_SKIN
    float crest = smoothstep(0.76, 1.14, position.x);
    flow = mix(1.46, mix(flow, 0.74, crest), smoothstep(0.68, 1.25, position.y));
    flow += 0.45 * sin(7.3 * position.x - 2.0 * position.y) * smoothstep(0.9, 1.44, position.y);
  #endif
  #ifdef COAT_MUZZLE
    flow = mix(1.55, flow, smoothstep(-0.02, 0.18, position.x + position.y * 0.13));
  #endif
  vec3 fibre = vec3(cos(flow), sin(flow), 0.0);
  #ifdef COAT_SKIN
    // The coat sweeps down the shoulder but changes direction around
    // the stifle. Carry this pattern on the unposed hide. Do not turn
    // the tips at the poll, where they have to match the head.
    vec2 scapula = (position.xy - vec2(0.55, 1.37)) / vec2(0.26, 0.36);
    vec2 quarters = (position.xy - vec2(-0.64, 1.31)) / vec2(0.32, 0.35);
    float slope = 1.02 + 0.57 * scapula.x - 0.30 * scapula.y;
    float turn = 0.89 + 0.94 * quarters.x - 0.66 * quarters.y;
    float side = smoothstep(0.075, 0.24, abs(position.z));
    fibre.xy = mix(fibre.xy, vec2(cos(slope), sin(slope)), side * exp(-0.81 * dot(scapula, scapula)));
    fibre.xy = mix(fibre.xy, vec2(cos(turn), sin(turn)), side * exp(-0.75 * dot(quarters, quarters)));
  #endif
  #ifdef COAT_MUZZLE
    // Short hairs fan out from the forehead whorl and turn down the
    // nasal bridge. Their tangent, not just the pigment, turns the sheen.
    vec2 whorl = position.xz - vec2(0.205 + 0.072 * uGroom.x, 0.027 * (uGroom.y - 0.5));
    vec2 sweep = whorl + vec2(-whorl.y, whorl.x) * (0.91 - 1.82 * uGroom.z);
    vec2 part = mix(sweep / max(length(sweep), 0.011), vec2(1.0, 0.0), smoothstep(0.055, 0.166, length(whorl)));
    fibre = mix(fibre, vec3(part.x, -0.21 * part.x, part.y), smoothstep(0.042, 0.140, position.y));
    // Carry the lie of the neck hairs over the rotating seam.
    float crest = 0.74 + 0.45 * sin(7.3 * vPoll.x - 2.0 * vPoll.y);
    vec2 axis = vec2(cos(crest), sin(crest)) * neckFrame;
    vec3 comb = turnHead(vec4(-uHeadToNeck.xyz, uHeadToNeck.w), vec3(axis, 0.0));
    fibre = mix(fibre, comb, vPoll.w);
  #endif
  #ifdef USE_SKINNING
    fibre = mat3(skinMatrix) * fibre;
  #endif
  vHairFlow = mat3(modelViewMatrix) * fibre;
`;

// Relief below the resolution of the skinned surface. The coordinates are
// taken before skinning, so the contours stretch with the shoulder and thigh.
const COAT_RELIEF = /* glsl */ `
  uniform sampler2D uHorseFur;
  uniform vec3 uGroom;
  uniform sampler2D uNeckImage;
  varying vec3 vNeckUV;
  // The same volume supplies a clod centre, the size of that particular
  // splash and the grit that breaks off its rim. Pull the edges along
  // the guard hairs, less so on woven wraps. Fade to the mean coverage
  // before the small deposits can sparkle in a tracking shot.
  vec2 sandMarks(vec4 cell, vec4 grain, float hair, float cloth, float wet, float span) {
    float resolved = 1.0 - smoothstep(0.004, 0.017, span);
    float fibres = (0.41 * (grain.g - 0.5) + 0.33 * (hair - 0.5)) * (1.0 - 0.43 * cloth);
    float grains = 0.62 * (cell.g - 0.5) + fibres;
    float radius = 0.026 + 0.245 * cell.a * cell.a + 0.076 * wet;
    float rim = 0.15 - 0.081 * wet + min(0.17, 14.0 * span);
    float clod = smoothstep(-rim, rim, radius - cell.b + grains + 0.24 * (cell.r - 0.5));
    float flakes = smoothstep(0.074, 0.265, grains + 0.28 * (cell.r - 0.5));
    return mix(vec2(0.026 + 0.049 * wet, 0.11), vec2(clod, flakes), resolved);
  }
  vec2 neckPlane(vec2 rest) {
    const vec2 axis = vec2(${Math.cos(NECK_ANGLE)}, ${Math.sin(NECK_ANGLE)});
    vec2 delta = rest - vec2(${NECK_ROOT[0]}, ${NECK_ROOT[1]});
    return vec2(dot(delta, axis), dot(delta, vec2(-axis.y, axis.x)));
  }
  vec2 neckRows(vec3 p) {
    // Round the change of direction at the base of the neck. A hard
    // corner gives two different tangents on either side of a single hair.
    float bend = p.x - 0.69;
    float grain = p.y - 0.15 * p.x + 0.56 * p.z - 0.046 * sin(6.8 * p.x + 0.68 * p.y)
      - 0.092 * sin(3.5 * p.x - 1.6 * p.y) - 0.435 * (bend + sqrt(bend * bend + 0.0081));
    // Increase the number of roots along the neck, rather than scaling
    // the whole UV about the origin. The hair stays short through the
    // bend, without a pinched patch where it meets the shoulder.
    vec2 neck = neckPlane(p.xy);
    float run = smoothstep(-0.17, 0.275, neck.x);
    float throat = smoothstep(-0.185, 0.22, -neck.y);
    float span = max(neck.x + 0.43, 0.0);
    float roots = span * span / (span + 0.28);
    float along = dot(p, vec3(1.0, 0.26, 0.31)) + roots * (3.33 + 0.26 * throat);
    // From the mane the rows curve down the side of the neck. Under
    // the jaw they turn back along the throat. The same rows supply
    // the head and the tangent of the moving reflection at the poll.
    float fan = smoothstep(-0.075, 0.34, neck.x) - 0.57 * smoothstep(0.37, 0.80, neck.x);
    grain += 0.49 * neck.y * fan - 0.23 * p.z * smoothstep(-0.06, 0.58, neck.x);
    grain += run * ((0.38 - 0.53 * throat) * (0.44 - neck.x)
      + 0.024 * sin(10.7 * neck.x - 4.2 * neck.y + 1.1 * (uGroom.x - 0.5)));
    return vec2(along, grain);
  }
  // Reconstruct a row of hair on the deformed surface. In profile
  // the row can collapse to a point, and it reverses on the far side
  // of the body. Keep the skinned tangent for the sign and fallback.
  vec3 followHair(vec3 direction, vec3 row, float weight) {
    row *= inversesqrt(max(1e-18, dot(row, row)));
    float alignment = dot(row, direction);
    return mix(direction, row * sign(alignment), weight * smoothstep(0.08, 0.47, abs(alignment)));
  }
  float ridge(vec2 p, vec2 radii, float slope) {
    p.x -= slope * p.y;
    p /= radii;
    return exp(-dot(p, p));
  }
  // Follow the centre and rake of the jugular groove in horseMuscles.
  // A second offset channel would split the reflected light at the jaw.
  vec2 jugular(vec2 p) {
    vec2 q = p - vec2(1.205 + 0.014 * (uGroom.y - 0.5), 1.907);
    q.x -= (0.807 + 0.052 * (uGroom.x - 0.5)) * q.y;
    return q;
  }
  // Return the high-frequency part so a pale coat can scatter light
  // into the broad shadows without losing the individual strands.
  float neckDetail(vec3 rest, float weight, inout float relief, inout float bump) {
    vec2 uv = vNeckUV.xy + (uGroom.zx - 0.5) * vec2(0.073, 0.092) * vNeckUV.z;
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    float side = clamp(weight * vNeckUV.z, 0.0, 1.0);
    if (side < 0.001) return 0.0;
    vec3 value = vec3(0.37, 0.49, 0.14);
    vec3 n = textureGrad(uNeckImage, uv, dx, dy).rgb;
    vec3 low = textureLod(uNeckImage, uv, 4.4).rgb;
    float base = dot(value, low);
    float fine = clamp((dot(value, n) - base) / (base + 0.024), -0.39, 0.4);
    fine *= 1.0 - smoothstep(0.010, 0.031, length(abs(dx) + abs(dy)));
    // Do not differentiate the colour key at hair resolution. Tiny
    // pigment changes would punch pits into the whole muscle underneath.
    float mask = side * smoothstep(0.009, 0.043, low.r - low.b);
    float muscle = clamp((base - 0.126) * 4.63, -0.37, 0.29);
    // Let the diffuse colour carry the fine texture. A stripe of studio
    // light must not stay painted across the neck as it flexes.
    float hairs = 0.88 * mask * fine;
    relief += hairs + 0.30 * mask * muscle;
    bump += (0.00017 * fine + 0.0028 * muscle) * mask;
    // The splenius fans out below the mane. The hollow at its lower
    // border and the deeper groove below the brachiocephalicus shade
    // the roots even when the profile is turned away from the sun.
    float splenius = ridge(rest.xy - vec2(0.977, 1.956), vec2(0.128, 0.202), 0.76);
    float hollow = ridge(rest.xy - vec2(1.057, 1.916), vec2(0.077, 0.186), 0.95);
    float band = ridge(rest.xy - vec2(1.125, 1.907), vec2(0.082, 0.213), 0.91);
    float channel = ridge(jugular(rest.xy), vec2(0.046, 0.20), 0.0);
    float breadth = smoothstep(0.049, 0.154, abs(rest.z)) * side;
    relief -= breadth * (0.095 * hollow + 0.10 * channel);
    bump += breadth * (0.006 * splenius - 0.003 * hollow + 0.004 * band - 0.0013 * channel);
    return hairs;
  }
  #ifdef COAT_DAPPLE
    // A grey retains dark roots along the mane and a mixture of white
    // and pigmented hair on the neck. Use the same field at the poll
    // on both skins. Long parallel hair fibres alone look like stripes.
    float greyNeck(vec3 rest, vec4 roots, float fleck, float whitened) {
      vec2 plane = neckPlane(rest.xy);
      float run = plane.x, height = plane.y;
      // Pigmented roots under the crest continue over the withers and
      // across the upper shoulder instead of ending at the neck joint.
      float neck = smoothstep(-0.46, 0.34, run);
      float dark = 1.0 - 0.83 * whitened;
      float crest = smoothstep(0.06, 0.25, height + 0.13 * run + 0.064 * (roots.r - 0.5))
        * (1.0 - smoothstep(0.025, 0.18, abs(rest.z)));
      float cloud = 0.48 * (roots.r - 0.5) + 0.23 * (roots.g - 0.5);
      float mottling = cloud - 0.16 * smoothstep(0.38, 0.76, roots.b + 0.65 * cloud)
        - 0.34 * crest;
      return neck * (dark * max(-0.58, mottling - 0.18) - 0.43 * fleck);
    }
  #endif
  float neckMoisture(vec2 rest, float body, float patchiness) {
    float groove = ridge(rest - vec2(1.12, 1.90), vec2(0.159, 0.26), 0.88);
    float zone = clamp(body + 0.81 * groove, 0.0, 1.0);
    return uSweat * smoothstep(0.47, 0.92, zone * 0.46 + patchiness + 0.12 * uSweat);
  }
  #ifdef COAT_SKIN
    float muscleRelief(vec3 rest, float footprint) {
      vec2 p = rest.xy;
      // Bump normals differentiate the height across adjacent pixels.
      // Fade continuously between cannon and shoulder to avoid a bright seam.
      float tendon = 0.0;
      if (p.y < 1.0) {
        // The groove fades out where the suspensory branches diverge
        // towards the two sesamoids on the back of the fetlock.
        vec2 cannon = p - vec2(p.x > 0.0 ? 0.62 : -0.64, 0.35);
        tendon = 0.0028 * ridge(cannon + vec2(0.039, 0.0), vec2(0.015, 0.16), -0.046)
          - 0.0021 * ridge(cannon + vec2(0.021, 0.0), vec2(0.012, 0.14), -0.045);
        if (p.y < 0.37) {
          vec2 fetlock = cannon + vec2(0.0, 0.21);
          float side = abs(abs(rest.z) - (p.x > 0.0 ? 0.225 : 0.23));
          // Smaller branches cross the side of the pastern diagonally
          // and merge into the extensor at the front, above the hoof.
          float branch = ridge(fetlock + vec2(0.032, -0.05), vec2(0.016, 0.064), 0.21);
          float slip = ridge(fetlock + vec2(0.004, 0.021), vec2(0.022, 0.031), -1.48);
          float joint = ridge(fetlock - vec2(0.012, 0.009), vec2(0.026, 0.032), -0.14);
          tendon += (0.0037 * branch + 0.0023 * slip + 0.0037 * joint)
            * smoothstep(0.011, 0.035, side) * (1.0 - smoothstep(0.005, 0.019, footprint));
        }
      }
      if (p.y <= 0.84) return tendon;
      vec2 shoulder = p - vec2(0.57, 1.48);
      vec2 thigh = p - vec2(-0.68, 1.39);
      // The moving skin already carries the edge of the scapula and
      // the deltoid groove. Let the hair round over those forms without
      // carving a second pair of parallel grooves into the normals.
      vec2 blade = shoulder + vec2(0.84 * shoulder.y * shoulder.y, 0.0);
      float scapula = 0.0056 * ridge(blade, vec2(0.123, 0.245), -0.39)
        + 0.0048 * ridge(shoulder + vec2(0.04, 0.23), vec2(0.118, 0.16), 0.57);
      float haunch = 0.009 * ridge(thigh - vec2(0.075, 0.095), vec2(0.141, 0.22), 0.34)
        - 0.0024 * ridge(thigh + vec2(0.07, 0.035), vec2(0.072, 0.22), -0.34)
        + 0.0054 * ridge(thigh + vec2(0.145, 0.076), vec2(0.108, 0.18), -0.37);
      // Keep the relief in bind space. The vessels stretch with the
      // overlying skin and disappear beneath the breastplate. Taper at
      // the fork and broaden the ridge as its width approaches a pixel.
      float vessels = 0.0;
      if (footprint < 0.020) {
        float phase = 6.283 * uGroom.y + 0.68 * sign(rest.z);
        float width = 0.0058 + 0.52 * footprint;
        float offset = 0.036 * (uGroom.x - 0.5) + 0.011 * sin(32.0 * p.y + phase)
          + 0.003 * sin(75.0 * p.y + 2.0 * phase);
        if (p.x > 0.29) {
          // A straight, raised tube reads as a cut across the shoulder
          // when the hide stretches. Taper the vein around the deltoid
          // and split it into two softer branches below the collar.
          vec2 branch = shoulder - vec2(0.13 + offset, -0.11);
          branch.x += 1.4 * branch.y * branch.y;
          float trunk = ridge(branch, vec2(width * 1.63, 0.137), 0.48);
          float fork = ridge(branch, vec2(width * 1.19, 0.113), -0.29) * smoothstep(0.0, 0.045, branch.y);
          float neck = ridge(jugular(p) - vec2(0.61 * offset, 0.0), vec2(1.7 * width, 0.21), 0.0);
          vessels = 0.00089 * trunk + 0.00064 * fork + 0.0017 * neck;
        } else if (p.x < -0.20) {
          vec2 branch = thigh - vec2(0.061 + offset, -0.025);
          branch.x -= 0.41 * sqrt(branch.y * branch.y + 0.00054);
          float trunk = ridge(branch, vec2(width * 1.35, 0.205), 0.21);
          float fork = ridge(branch, vec2(width, 0.124), -0.61) * smoothstep(0.0, 0.026, branch.y);
          vessels = 0.0024 * trunk + 0.0016 * fork;
        }
        vessels *= (0.46 + 0.31 * uGroom.z + 0.80 * uSweat) * (1.0 - smoothstep(0.003, 0.020, footprint));
      }
      float upper = (0.68 * scapula + 0.74 * haunch + vessels)
        * smoothstep(0.07, 0.20, abs(rest.z));
      return mix(tendon, upper, smoothstep(0.84, 1.0, p.y));
    }
  #endif
`;

const COAT_COLOR = /* glsl */ `
  // Unposed coordinates prevent hairs sliding at full reach. Wrap over
  // the top of the neck, sweep back on the flank, then turn down the legs.
  #ifdef COAT_SKIN
    vec3 pelt = vCoatPart;
    #ifdef COAT_DAPPLE
      // Keep the grey's dark knees and the shared pigment at the poll.
      // The silver hairs continue over the point of the shoulder and
      // around the breast, even where the forearm slopes down.
      float greyForehand = smoothstep(0.22, 0.56, pelt.x) * (1.0 - smoothstep(1.15, 1.43, pelt.x))
        * smoothstep(0.81, 1.19, pelt.y);
    #endif
  #else
    vec3 pelt = vCoatPos;
  #endif
  float pixelSpan = length(fwidth(vCoatPart));
  #ifdef COAT_SKIN
    vec2 rows = neckRows(pelt);
    float down = (1.0 - smoothstep(0.77, 1.24, pelt.y)) * smoothstep(0.29, 0.46, abs(pelt.x));
    float limbX = pelt.x - (pelt.x < 0.0 ? -0.64 : 0.62);
    float across = mix(rows.y, 0.91 - limbX + 0.74 * pelt.z, down);
    float along = rows.x + down * (pelt.y - 1.0);
  #else
    float along = pelt.x + 0.26 * pelt.y + 0.31 * pelt.z;
    float across = pelt.y - 0.15 * pelt.x + 0.56 * pelt.z;
  #endif
  #ifdef COAT_MUZZLE
    // Map the two sides onto a shared sheet across the forehead. Bend
    // the grain around the root in rest space, without an angular UV seam.
    vec2 tuft = pelt.xz - vec2(0.205 + 0.072 * uGroom.x, 0.027 * (uGroom.y - 0.5));
    float face = smoothstep(0.023, 0.115, pelt.y);
    float twist = (0.95 - 1.9 * uGroom.z) * exp(-132.0 * dot(tuft, tuft));
    along = mix(along, pelt.x + twist * tuft.y, face);
    across = mix(across - 0.018 * sin(16.0 * pelt.x - pelt.y), pelt.z - twist * tuft.x, face);
  #elif !defined(COAT_SKIN)
    across -= 0.018 * sin(16.0 * pelt.x - pelt.y);
  #endif
  vec4 coatCloud = noise3(pelt * vec3(0.84, 0.97, 1.07) + uGroom);
  vec4 coatGrain = noise3(vec3(along * 2.1, across * 6.8, pelt.z * 4.2) + uGroom.zxy);
  vec2 fibreUV = vec2(along, across) * vec2(3.8, 4.7) + 0.065 * coatCloud.rg + uGroom.xy;
  // Gather the guard hairs into longer locks over the fine undercoat.
  // Preserve the shorter growth on the face and use the neck scale again
  // under the poll so that both layers continue across the moving joint.
  const vec2 lockScale = vec2(0.36, 0.57);
  #ifdef COAT_SKIN
    vec4 guard = texture2D(uHorseFur, fibreUV * lockScale + uGroom.yz) - 0.5;
  #else
    vec4 guard = texture2D(uHorseFur, fibreUV * vec2(0.68, 1.35) + uGroom.yz) - 0.5;
  #endif
  vec2 fibres = mix(texture2D(uHorseFur, fibreUV).rg - 0.5, guard.rg, 0.44);
  #ifdef COAT_SKIN
    // A standing coat turns almost a right angle between rib and
    // forearm. Blending their coordinates pinches whole locks into
    // whorls when the elbow opens. Blend sampled hairs instead.
    float nearSkin = 1.0 - smoothstep(0.018, 0.054, pixelSpan);
    float armCoat = nearSkin * smoothstep(0.24, 0.41, pelt.x) * (1.0 - smoothstep(0.79, 1.01, pelt.x))
      * smoothstep(0.46, 0.74, pelt.y) * (1.0 - smoothstep(1.23, 1.51, pelt.y));
    // The elbow corrective relaxes the folded triangles before skinning.
    // Sample the rows on that relaxed patch, keeping the underlying
    // pigment on the bind pose so spots cannot swim across the hide.
    vec3 arm = vCoatPos;
    float elbowRise = max(0.0, arm.y - 0.94);
    float row = 0.62 - arm.x + 0.10 * arm.y + 0.69 * elbowRise * elbowRise + 0.13 * arm.z;
    #ifdef COAT_DAPPLE
      // Across the breast the profile projection folds back on itself,
      // turning the silver hairs into a pair of whorls. Carry the rows
      // over the sternum with the transverse coordinate instead.
      float breastHair = smoothstep(0.61, 0.84, pelt.x) * smoothstep(0.80, 1.02, pelt.y)
        * (1.0 - smoothstep(1.32, 1.61, pelt.y));
      float breastRow = abs(arm.z) * (0.82 + 0.51 * (arm.y - 1.2)) - 0.21 + 0.13 * arm.z;
      row = mix(row, breastRow, breastHair);
      armCoat = max(armCoat, nearSkin * breastHair);
    #endif
    vec2 armUV = vec2(arm.y + 0.15 * (arm.x - 0.62) + 0.18 * arm.z, row) * vec2(4.8, 5.4) + uGroom.xy;
    vec2 armDx = dFdx(armUV), armDy = dFdy(armUV);
    if (armCoat > 0.001) {
      // Short straight growth runs along the radius and fans out
      // over the triceps. Keep the larger colour variations in place.
      vec2 roots = textureGrad(uHorseFur, armUV, armDx, armDy).rg - 0.5;
      vec4 tips = textureGrad(uHorseFur, armUV * lockScale + uGroom.yz, armDx * lockScale, armDy * lockScale) - 0.5;
      coatGrain.rg = mix(coatGrain.rg, 0.5 + 0.52 * (coatCloud.rg - 0.5) + 0.43 * tips.rg, armCoat);
      guard = mix(guard, tips, armCoat);
      fibres = mix(fibres, mix(roots, tips.rg, 0.44), armCoat);
    }
  #endif
  #ifdef COAT_MUZZLE
    // Crossfade two fixed sets of fibres. Interpolating coordinates
    // would stretch a single strand across the joint as the head turns.
    float join = clamp(vPoll.w, 0.0, 1.0);
    vec2 comb = neckRows(vPoll.xyz);
    vec4 rootsAtPoll = noise3(vPoll.xyz * vec3(0.84, 0.97, 1.07) + uGroom);
    vec4 grainAtPoll = noise3(vec3(comb * vec2(2.1, 6.8), vPoll.z * 4.2) + uGroom.zxy);
    vec2 uvAtPoll = comb * vec2(3.8, 4.7) + 0.065 * rootsAtPoll.rg + uGroom.xy;
    vec4 under = texture2D(uHorseFur, uvAtPoll * lockScale + uGroom.yz) - 0.5;
    vec2 pollHair = mix(texture2D(uHorseFur, uvAtPoll).rg - 0.5, under.rg, 0.44);
    coatCloud = mix(coatCloud, rootsAtPoll, join);
    coatGrain = mix(coatGrain, grainAtPoll, join);
    guard = mix(guard, under, join);
    fibres = mix(fibres, pollHair, join);
  #endif
  float hair = clamp(0.53 * coatGrain.g + 0.47 * coatGrain.r + 0.60 * fibres.g, 0.0, 1.0);
  float patchiness = 0.45 * coatCloud.r + 0.26 * coatCloud.g + 0.29 * hair;
  float shine = 1.0;
  float fabric = 0.0;
  float sweatFilm = 0.0;
  float coatRelief = 0.0;
  float raisedEdge = 0.0;
  vec2 leatherSlope = vec2(0.0);
  float fitting = 0.0;
  vec2 spraySpots = vec2(0.0);
  float wetMud = 0.0;
  #ifdef COAT_MUZZLE
    float facialHair = 0.0;
    float cavity = 0.0;
    float innerFold = 0.0;
    float vestibule = 0.0;
    float wetSkin = 0.0;
  #endif
  {
    // アイコンの色: 地の毛色を 2 色目へ大きく寄せ、なめらかなノイズの山に 1 色目の斑を乗せる。
    // 毛並み・腹側の陰・汗はこの後に掛けるので、斑も同じように陰る
    if (uAccent > 0.0) {
      diffuseColor.rgb = mix(diffuseColor.rgb, uAccentB, 0.75 * uAccent);
      float spots = noise3(pelt * 0.8 + 0.53).r;
      diffuseColor.rgb = mix(diffuseColor.rgb, uAccentA, smoothstep(0.55, 0.65, spots) * 0.85 * uAccent);
    }
    // Let hemisphere light and the shadowed sky model the underside.
    // Multiplying the pigment by the full falloff a second time would
    // black out the flexor side of a bay's legs and the lower barrel.
    diffuseColor.rgb *= mix(0.84, 1.0, smoothstep(-0.82, 0.55, vCoatUp));
    #ifdef COAT_DAPPLE
      float fleck = 0.52 * (hair - 0.5) + 0.24 * (coatGrain.g - 0.5);
      float pepper = smoothstep(0.55, 0.76, 0.50 * coatGrain.r + 0.50 * coatGrain.g - 0.37 * guard.r);
      vec3 greyTint = mix(vec3(0.83, 0.89, 0.96), vec3(1.08, 1.05, 1.01), coatCloud.r);
      // Use the original coat rather than the player's accent colours
      // to fade dark roots and dapples as white hairs replace pigment.
      float whitened = smoothstep(0.24, 0.54, diffuse.g);
      #ifdef COAT_SKIN
        // Scattered clusters break up over the ribs. Keep the neck and
        // the leading edge of the shoulder mostly clear of large spots.
        float quarters = 1.0 - smoothstep(-0.56, 0.73, pelt.x);
        vec3 lay = vec3(pelt.x + 0.10 * across, pelt.y - 0.21 * pelt.x, pelt.z);
        vec3 warp = (coatCloud.rgb - 0.5) * vec3(0.071, 0.087, 0.065);
        vec4 cells = noise3(lay * vec3(1.67, 2.04, 1.81) * (0.91 + 0.23 * uGroom.y) + warp + uGroom);
        float radius = cells.b + 0.31 * (coatGrain.r - 0.5) + 0.21 * (cells.g - 0.5);
        float pale = 1.0 - smoothstep(0.13, 0.55, radius);
        float edge = smoothstep(0.29, 0.62, radius) * smoothstep(0.28, 0.70, cells.r);
        float clusters = smoothstep(0.19, 0.62, 0.58 * cells.a + 0.42 * coatCloud.r);
        float islands = (0.35 * pale - 0.32 * edge) * (0.22 + 0.78 * quarters)
          * (1.0 - 0.70 * whitened) * clusters;
        float silver = smoothstep(0.51, 1.48 - 0.23 * whitened, pelt.y
          + 0.11 * (cells.r - 0.47) + 0.085 * (coatCloud.g - 0.5));
        silver += (1.0 - silver) * greyForehand * (0.36 + 0.14 * whitened);
        float soot = (1.0 - silver) * (0.34 + 0.46 * coatCloud.g);
        greyTint *= mix(vec3(1.0), vec3(0.66, 0.79, 0.925), soot);
        float pattern = mix(0.21 + 0.10 * whitened, 0.91 + 0.09 * whitened, silver)
          * (1.0 + islands + fleck - pepper * (0.14 + 0.27 * soot)
            + greyNeck(pelt, coatCloud, fleck, whitened));
      #elif defined(COAT_MUZZLE)
        // Keep pigmented roots under the lighter temples and nasal
        // bridge. The white star and stripe are separate markings.
        float silverBrow = smoothstep(0.01, 0.124, pelt.y + 0.033 * fleck)
          * (1.0 - smoothstep(0.36, 0.54, pelt.x));
        float greyCheek = ridge(pelt.xy - vec2(0.132, -0.046), vec2(0.129, 0.103), 0.31);
        float greyRoots = 0.41 * (coatCloud.r - 0.5) + 0.32 * (coatCloud.g - 0.5) - 0.17 * pepper;
        float greyFace = (0.13 * silverBrow - 0.09 * greyCheek + greyRoots - 0.12) * (1.0 - 0.76 * whitened);
        float pollShade = greyNeck(vPoll.xyz, rootsAtPoll, fleck, whitened);
        float pattern = mix(0.94 + greyFace, 0.91 + 0.09 * whitened + pollShade, join)
          + fleck - pepper * 0.14;
      #else
        float pattern = 0.98 + fleck - pepper * 0.14;
      #endif
      diffuseColor.rgb *= greyTint * max(0.045, pattern);
    #else
      diffuseColor.rgb *= (0.79 + 0.42 * hair) * mix(vec3(0.79, 0.78, 0.80), vec3(1.26, 1.15, 1.06), coatCloud.r);
    #endif
    #ifdef COAT_SKIN
      // The loins and gaskin have warm short hair, while the shoulder hollow and
      // underside of the barrel are shaded by longer, denser growth.
      vec2 flank = (vCoatPart.xy - vec2(-0.39, 1.31)) / vec2(0.43, 0.30);
      float copper = exp(-dot(flank, flank));
      float hollow = ridge(vCoatPart.xy - vec2(0.47, 1.53), vec2(0.119, 0.243), -0.40);
      // Hair turns into the shallow hollows on either side of the
      // moving blade. As the shoulder rolls, less light reaches the
      // roots on the downturned side, especially under a pale coat.
      float leadingHollow = ridge(vCoatPart.xy - vec2(0.746, 1.59), vec2(0.097, 0.192), -0.53);
      float shadeRoll = (1.0 - smoothstep(-0.29, 0.58, vCoatUp)) * smoothstep(0.12, 0.27, abs(vCoatPart.z));
      float bladeShade = 0.12 * hollow + shadeRoll * (0.29 * hollow + 0.24 * leadingHollow);
      diffuseColor.rgb *= (1.0 - bladeShade) * mix(vec3(1.0), vec3(1.22, 1.10, 1.03), copper);
      // Separate photographed relief from studio light. A local low pass
      // follows the shoulder and hip but leaves veins and hair in the detail
      // band. The horse keeps its own pigment and the scene supplies the sun.
      vec3 coatTexel = texture2D(uCoatImage, vCoatUV.xy).rgb;
      vec3 lowPass = textureLod(uCoatImage, vCoatUV.xy, 4.9).rgb;
      vec3 value = vec3(0.37, 0.49, 0.14);
      float localY = dot(lowPass, value);
      float sampledY = dot(coatTexel, value);
      // Leave the flexing hock to the short hair shader. The side view
      // of the haunch would stretch across both folds when it closes.
      float localMask = smoothstep(0.815, 1.12, vCoatPart.y) * vCoatUV.z
        * smoothstep(0.012, 0.055, coatTexel.r - coatTexel.b);
      float scale = length(fwidth(vCoatUV.xy)) * 1024.0;
      float contrast = (sampledY - localY) / (localY + 0.023);
      float textureBand = clamp(contrast, -0.36, 0.42) * (1.0 - smoothstep(9.0, 32.0, scale));
      // Keep the medium-scale modelling of muscles from the plate. The
      // fine band supplies shallow changes of hair direction, not pigment.
      float volume = clamp((localY - 0.119) * 4.6, -0.34, 0.34);
      coatRelief = (0.75 * textureBand + volume) * localMask;
      // A dark crease on the standing horse becomes a row of highlights
      // when stretched across a moving elbow. Keep the pigment, but let
      // the articulated surface supply that fold's slope. Filter the
      // chroma key at the same scale as the height it modulates.
      float reliefMask = smoothstep(0.92, 1.29, vCoatPart.y) * vCoatUV.z
        * smoothstep(0.012, 0.055, lowPass.r - lowPass.b);
      raisedEdge += (0.00020 * textureBand + 0.0058 * volume) * reliefMask;
      // The photographic relief should give us hair detail without
      // stamping the same dark neck crease into the entire field.
      float neckFibre = neckDetail(vCoatPart, 1.0, coatRelief, raisedEdge);
      #ifdef COAT_DAPPLE
        // The plate and the sculpted neck both carry a jugular shadow.
        // Keep the fine texture and the normal relief, but let the skin
        // turn out of that shadow as the head lifts and the blade rolls.
        float lowShade = min(0.0, coatRelief - 0.75 * textureBand * localMask - neckFibre);
        coatRelief -= 0.55 * greyForehand * lowShade;
      #endif
      // Dark creases occlude skylight. Avoid baking the light streaks
      // on the source shoulder and rump into every runner's pigment.
      diffuseColor.rgb *= 1.0 + 0.80 * min(coatRelief, 0.0) + 0.33 * max(coatRelief, 0.0);
      // The saddle and mane occlude the short hair beneath them.
      float withers = smoothstep(1.68, 1.83, vCoatPart.y) * (1.0 - smoothstep(0.29, 0.51, abs(vCoatPart.x + 0.10)));
      float crest = smoothstep(0.79, 1.24, vCoatPart.x) * (1.0 - smoothstep(0.02, 0.20, abs(vCoatPart.z)));
      diffuseColor.rgb *= 1.0 - 0.38 * withers - 0.22 * crest;
      float leg = step(0.0, vCoatPart.z) + 2.0 * step(0.0, vCoatPart.x);
      #ifdef COAT_POINTS
        diffuseColor.rgb *= mix(vec3(0.24, 0.29, 0.34), vec3(1.0), smoothstep(0.33, 1.11, vCoatPart.y));
      #endif
      // A white marking replaces the pigment, but leaves the hair, tendons
      // and the shadow below the fetlock visible. Keep the surface in bind
      // space so the fringe follows the flexion all the way to the coronet.
      float fringe = pelt.y + 0.055 * sin(leg * 3.72) + 0.054 * (hair - 0.5)
        + 0.072 * (coatCloud.r - 0.5) + 0.021 * guard.r;
      // White hairs end at different heights on either side of the
      // cannon. Break up the outline without moving it as the leg bends.
      float coronet = pelt.y + 0.22 * limbX;
      fringe += limbX * (0.43 * sin(1.83 * leg + 4.2 * uGroom.x) - 0.21)
        + 0.033 * (coatCloud.b - 0.38);
      float stocking = (1.0 - smoothstep(0.301, 0.344, fringe)) * step(leg + 0.5, uSocks);
      float behind = 1.0 - smoothstep(-0.034, 0.042, limbX);
      float foldLine = pelt.y - 0.102 + 0.27 * limbX + 0.008 * fibres.g;
      float heel = (1.0 - smoothstep(0.005, 0.041, abs(foldLine))) * behind;
      float ends = 1.0 - smoothstep(0.024, 0.186, pelt.y + 0.064 * (coatGrain.r - 0.5));
      float root = 0.98 + 0.55 * (hair - 0.5) + 0.37 * (coatCloud.g - 0.5)
        + 0.47 * fibres.r - 0.27 * heel - 0.12 * behind;
      vec3 whiteHair = mix(vec3(0.69, 0.66, 0.60), vec3(0.52, 0.435, 0.339), ends * uSweat);
      diffuseColor.rgb = mix(diffuseColor.rgb, whiteHair * max(0.26, root), stocking);
      // The flexor folds compress behind the fetlock. Shorter hairs
      // below the joint turn towards the rim of the hoof and pick up
      // a warm reflection from the horn, even on a white marking.
      float flexor = ridge(vec2(limbX + 0.021, coronet - 0.10), vec2(0.027, 0.033), -0.54);
      float cuff = 1.0 - smoothstep(0.029, 0.12, coronet + 0.014 * fibres.g);
      diffuseColor.rgb *= (1.0 - 0.24 * flexor - 0.10 * heel)
        * mix(vec3(1.0), vec3(0.92, 0.88, 0.81), cuff * (0.50 + 0.50 * stocking));
      raisedEdge -= 0.0019 * heel + 0.0018 * flexor;
      // Under the shoulder, behind the elbow and around the gaskin the
      // coat receives less sky light and has a denser, cooler undercoat.
      float inner = (1.0 - smoothstep(0.074, 0.235, abs(vCoatPart.z)))
        * (1.0 - smoothstep(0.72, 1.19, vCoatPart.y));
      float pocket = ridge(vCoatPart.xy - vec2(0.414, 1.246), vec2(0.095, 0.159), 0.31);
      float sternum = ridge(vCoatPart.zy - vec2(0.0, 1.31), vec2(0.069, 0.236), 0.0)
        * smoothstep(0.76, 0.88, vCoatPart.x);
      // The jugular is already shaded in neckDetail at its actual position.
      float channel = ridge(vCoatPart.xy - vec2(-0.74, 1.37), vec2(0.067, 0.24), -0.30);
      diffuseColor.rgb *= (1.0 - 0.36 * inner)
        * (1.0 - 0.19 * pocket - 0.16 * channel - 0.30 * sternum);
      // A tensioned girth follows the animated rib cage at every point. Rest
      // coordinates keep the stitching anchored even at full front-leg reach.
      float band = abs(vCoatPart.x - 0.253 + 0.037 * (vCoatPart.y - 1.36));
      float aa = max(0.0008, fwidth(band) * 0.7);
      float girth = (1.0 - smoothstep(0.036 - aa, 0.036 + aa, band)) * (1.0 - smoothstep(1.69, 1.76, vCoatPart.y));
      float seamLine = 1.0 - smoothstep(0.0, 0.003 + aa, abs(band - 0.029));
      float stitch = 0.56 + 0.44 * cos(349.1 * (vCoatPart.y + 0.34 * abs(vCoatPart.z)))
        * (1.0 - smoothstep(0.002,0.008,aa));
      vec3 strap = vec3(0.020, 0.012, 0.008) + vec3(0.15, 0.111, 0.064) * seamLine * stitch;
      // Racing girths use two pale elastic edges against the dark webbing.
      // Filter both edges over the pixel footprint as the lens zooms out.
      float binding = 1.0 - smoothstep(0.006 - aa, 0.006 + aa, abs(band - 0.025));
      vec3 braid = mix(vec3(0.69, 0.62, 0.48), vec3(0.18, 0.13, 0.094), step(1.5, uWebbing));
      // Elastic yarn runs across the girth. Average out its ribs before
      // they flicker in a pan and leave the two folded edges visible.
      float weft = (vCoatPart.y + 0.46 * abs(vCoatPart.z)) * 945.0;
      float rib = cos(weft) * (1.0 - smoothstep(1.3, 3.8, fwidth(weft)));
      strap += braid * binding * (0.71 + 0.25 * stitch + 0.13 * rib);
      strap *= (0.83 + 0.29 * coatGrain.g) * (1.0 - 0.49 * smoothstep(1.514, 1.646, vCoatPart.y));
      diffuseColor.rgb *= 0.63 + 0.37 * smoothstep(0.032, 0.062, band);
      diffuseColor.rgb = mix(diffuseColor.rgb, strap, girth);
      // Keep narrow creases out of distant shots to avoid sparkling in a pan.
      raisedEdge += (0.0048 + 0.0012 * seamLine + 0.0012 * binding + 0.00015 * rib) * girth
        + nearSkin * muscleRelief(vCoatPart, pixelSpan);
      fabric = girth;
      // Dark damp hair gathers in the crook of the neck and behind the girth.
      float fold = 0.62 * hollow + 0.81 * exp(-pow(abs(vCoatPart.x - 0.172) * 12.0, 2.0));
      // Sweat collects in the jugular groove and under the girth first.
      // Narrow damp locks follow the local grain and merge into larger
      // pools of darker pigment under the saddle and over the haunches.
      float zone = fold + 0.34 * copper + 0.40 * channel + 0.48 * pocket;
      sweatFilm = neckMoisture(vCoatPart.xy, zone, patchiness) * smoothstep(0.70, 1.29, vCoatPart.y) * (1.0 - girth);
      // A broken narrow line of pale lather where the strap rubs the hair.
      float lather = 1.0 - smoothstep(0.002, 0.014, abs(band - 0.042 + 0.010 * (coatCloud.g - 0.5)));
      lather *= nearSkin * sweatFilm * smoothstep(0.51, 0.76, coatGrain.g + 0.19 * fibres.r);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.37, 0.30, 0.22), 0.60 * lather);
      // The short hair on the croup darkens where the dock emerges.
      // Vary the boundary with the coat fibres in bind space.
      vec2 dock = vCoatPart.zy - vec2(0.0, 1.635 + 0.29 * (vCoatPart.x + 0.925));
      float rootDistance = length(dock) + 0.029 * fibres.r + 0.015 * (hair - 0.5);
      float dockShade = (1.0 - smoothstep(0.046, 0.119, rootDistance))
        * (1.0 - smoothstep(-0.952, -0.89, vCoatPart.x));
      diffuseColor.rgb *= 1.0 - 0.76 * dockShade;
      shine = (1.0 - max(girth, withers)) * (1.0 - 0.36 * inner) * (1.0 - 0.61 * dockShade);
      ${BANDAGE}

      // Pale dust gathers at the fetlocks. In wet going, heavier drops
      // cling to the fronts of the cannons and reach the lower chest.
      // Use bind coordinates, never the rotating leg's world height.
      if (uSand.x > 0.0) {
        float wet = uSand.y;
        vec4 spatter = noise3(vCoatPart * vec3(5.7, 3.7, 5.7) + uGroom);
        float low = 1.0 - smoothstep(0.08, 0.81, vCoatPart.y + 0.28 * (coatCloud.g - 0.5));
        float facing = smoothstep(0.61, 0.93, vCoatPart.x);
        float splash = (0.40 + 0.60 * facing) * (1.0 - smoothstep(0.68, 1.55, vCoatPart.y));
        vec2 marks = sandMarks(spatter, coatGrain, hair, fabric, wet, pixelSpan);
        spraySpots = marks;
        float dust = low * (0.20 + 0.61 * spatter.r + 0.21 * hair + 0.35 * marks.y);
        float spots = marks.x * (0.17 + 0.73 * wet) + 0.18 * marks.y;
        float stuck = uSand.x * min(0.94, dust + spots * splash);
        vec3 sand = mix(vec3(0.34, 0.232, 0.136), vec3(0.095, 0.058, 0.036), wet);
        diffuseColor.rgb = mix(diffuseColor.rgb, sand * (0.48 + spatter.g), stuck);
        raisedEdge += 0.00083 * stuck * spots * (1.0 - smoothstep(0.003, 0.012, pixelSpan));
        shine *= 1.0 - stuck * (0.93 - 0.51 * wet);
        sweatFilm += stuck * wet * 0.6;
      }

      // A breast collar follows the skinned chest from the saddle to the sternum.
      // Both edges follow the same pad as the chest slides underneath.
      if (uWebbing < 1.5) {
        float line = vCollar;
        vec2 acrossBand = vec2(dFdx(line), dFdy(line));
        // The cream binding is bright against a dark coat. Integrate
        // the edge in screen space as well as across its physical bevel.
        float width = length(vec2(0.00091, length(acrossBand) * 1.27));
        float offset = abs(line);
        float visible = smoothstep(0.167, 0.204, vCoatPart.x);
        float collar = (1.0 - smoothstep(0.023 - width, 0.023 + width, offset)) * visible;
        float edging = smoothstep(0.014 - width, 0.014 + width, offset);
        // Rounded brass slide with leather passing through its centre.
        float alongBuckle = (vCoatPart.x - 0.50) * 1.18 - line * 0.41;
        vec2 rim = abs(vec2(alongBuckle, line)) - vec2(0.020, 0.018);
        float ring = length(max(rim, 0.0)) + min(0.0, max(rim.x, rim.y)) - 0.007;
        float filterSize = max(width, fwidth(alongBuckle) * 0.53);
        float buckle = (1.0 - smoothstep(0.002, 0.0034 + filterSize, abs(ring)))
          * smoothstep(0.12, 0.19, abs(vCoatPart.z)) * min(1.0, 0.004 / filterSize);
        // Fold the loose end back through the slide. Cast a contact shadow
        // across the lower webbing and turn the rim into the light.
        float strapEnd = (1.0 - smoothstep(0.039, 0.043 + filterSize, alongBuckle))
          * smoothstep(0.006, 0.010 + filterSize, alongBuckle) * collar;
        float contact = (1.0 - smoothstep(0.0, 0.009 + filterSize, abs(ring)))
          * smoothstep(0.12, 0.19, abs(vCoatPart.z));
        fitting = buckle;
        vec3 trim = mix(vec3(0.054, 0.018, 0.013), uTrim, 0.26 + 0.32 * step(0.5, uWebbing));
        vec3 keeper = mix(trim, vec3(0.39, 0.315, 0.213), edging);
        // The shoulder rounds towards the midline. Continue the weave
        // around that turn even where the forward coordinate stops.
        float turn = smoothstep(0.64, 0.98, vCoatPart.x);
        float webU = 1.12 * (vCoatPart.x - 0.20) + turn * (0.37 - abs(vCoatPart.z));
        // The fibres run parallel to the binding. Keep the weave
        // attached to the webbing rather than the hair underneath.
        float weave = sin(webU * 1040.0 + 0.24 * sin(line * 1210.0))
          * (1.0 - smoothstep(0.0009, 0.0041, fwidth(webU)));
        float welt = 1.0 - smoothstep(0.0005, 0.0023 + width, abs(offset - 0.0135));
        float needle = 0.5 + 0.5 * sin(548.0 * webU);
        float seam = (1.0 - smoothstep(0.0, 0.0014 + width, abs(offset - 0.017)))
          * (1.0 - smoothstep(0.001, 0.006, filterSize));
        keeper *= 0.845 + 0.056 * weave - 0.32 * welt * min(1.0, 0.003 / width)
          + seam * (0.6 * needle - 0.37) - 0.35 * contact + 0.12 * strapEnd;
        // A thin, dark leather return below the binding and a narrow
        // contact line within the broader shadow on the coat.
        float underside = 1.0 - smoothstep(-0.023 - width, -0.016 + width, line);
        keeper *= 1.0 - 0.61 * underside;
        float occlusion = 1.0 - smoothstep(0.019, 0.049 + width, abs(line + 0.007));
        float undercut = 1.0 - smoothstep(0.020, 0.030 + width, abs(line + 0.003));
        float shadow = visible * (0.35 * occlusion + 0.44 * undercut * min(1.0, 0.012 / width));
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - shadow), keeper, collar);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.54, 0.45, 0.32), buckle);
        // Broad muscles still shape the collar. Smooth out the smaller
        // veins under it without taking derivatives of the coverage mask.
        vec2 skinSlope = vec2(dFdx(raisedEdge), dFdy(raisedEdge));
        raisedEdge += 0.0014 * strapEnd * nearSkin;
        // Differentiate the rolled edge analytically. Taking a finite
        // difference of a hard step lights alternate pixel pairs as the
        // horse moves. Widen the roll as it falls below the pixel footprint.
        float rollWidth = max(0.006, 1.5 * width);
        float t = clamp(0.5 + (offset - 0.021) / (2.0 * rollWidth), 0.0, 1.0);
        leatherSlope = -0.018 * visible * sign(line) * acrossBand * (t * (1.0 - t) / rollWidth);
        leatherSlope -= 0.77 * collar * skinSlope;
        // The slide is only a few pixels wide. Use the signed distance to
        // its centreline for the bevel, not a derivative of its coverage.
        vec2 acrossRim = vec2(dFdx(ring), dFdy(ring));
        leatherSlope -= acrossRim * (0.58 * buckle * ring / (0.0034 + filterSize));
        fabric = max(fabric, collar * (1.0 - buckle));
        shine *= (1.0 - max(collar, buckle)) * (1.0 - shadow);
      }
    #endif
    #ifdef COAT_MUZZLE
      // The short coat runs further down the paired nasal bones and
      // under the chin than on the stretching skin of the outer wing.
      float nasalHair = smoothstep(0.006, 0.063, vCoatPart.y)
        * (1.0 - smoothstep(0.026, 0.087, abs(vCoatPart.z)));
      float chinHair = 1.0 - smoothstep(-0.133, -0.081, vCoatPart.y);
      float bareAt = vCoatPart.x - 0.052 * nasalHair - 0.036 * chinHair
        + (hair - 0.5) * 0.032 + (coatCloud.r - 0.5) * 0.023;
      float muzzle = smoothstep(0.49, 0.67, bareAt);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.066, 0.043, 0.036), 0.72 * muzzle);
      // Recolour the photographic cheek against the individual base coat. The
      // grey muzzle and tear duct retain their natural, less saturated skin.
      vec4 plate = texture2D(uHorseFace, vFaceUv);
      float sideMask = smoothstep(0.12, 0.72, abs(vFaceNormal.z)) * plate.a;
      float behindEar = 1.0 - smoothstep(0.01, 0.15, vCoatPart.x + 0.10 * vCoatPart.y);
      sideMask *= (1.0 - behindEar) * smoothstep(-0.24, -0.10, vCoatPart.y) * (1.0 - join);
      vec2 orbit = ${EYE_FRAME} * (vCoatPart.xy - vec2(${EYE.x}, ${EYE.y}));
      float lid = length(orbit / vec2(0.041, 0.023)) + 0.07 * abs(orbit.x * orbit.y) / 0.0008;
      // On the portrait the bridge is lit almost twice as brightly as
      // the jaw. Remove that broad gradient before relighting the hair.
      // Preserve the bare skin at the eye, lips and nostrils.
      const vec3 portraitBase = vec3(0.155, 0.062, 0.033);
      facialHair = smoothstep(1.02, 2.02, lid) * (1.0 - smoothstep(0.47, 0.63, vCoatPart.x));
      float portraitLight = 1.0 + facialHair * (0.39 + 0.58 * smoothstep(0.035, 0.33, vCoatPart.x + 0.31 * vCoatPart.y));
      vec3 scale = clamp(plate.rgb / (portraitBase * portraitLight), 0.065, 2.70);
      // The photograph's brow fold already sits in shadow. Compress
      // its contrast before it receives the light on the moving head.
      float brow = smoothstep(0.009, 0.025, orbit.y) * (1.0 - smoothstep(1.57, 2.11, lid));
      // The transverse facial vein in the portrait has a baked highlight
      // and shadow. Reproject those two slopes as shallow relief so the
      // line softens on the shaded side when the horse turns its head.
      // Follow the lower cheek towards the bit, where the photograph
      // already has a strong shadow under the branch of the jaw.
      float masseter = (1.0 - smoothstep(0.25, 0.435, vCoatPart.x + 0.56 * min(0.0, vCoatPart.y + 0.024)))
        * (1.0 - smoothstep(-0.035, 0.052, vCoatPart.y));
      vec3 softPlate = sqrt(scale);
      scale = mix(scale, softPlate, max(0.76 * brow, masseter));
      scale = mix(scale, sqrt(softPlate), 0.84 * masseter);
      vec3 pigment = diffuseColor.rgb * mix(vec3(dot(scale, vec3(0.28, 0.54, 0.18))), scale, 0.42);
      pigment = mix(pigment, plate.rgb, 0.63 * muzzle);
      diffuseColor.rgb = mix(diffuseColor.rgb, pigment, sideMask);
      // Retain occlusion in the hollow behind the jaw. At the top of
      // the poll the head and the crest see the same open sky.
      float hollow = 1.0 - smoothstep(-0.12, 0.38, vCoatUp);
      float crestShade = 0.22 * (1.0 - smoothstep(0.02, 0.20, abs(vPoll.z)));
      diffuseColor.rgb *= 1.0 - mix((0.09 + 0.20 * hollow) * behindEar, crestShade, join);
      // The brow bone catches light over the thin, dark orbital skin.
      float socket = (1.0 - smoothstep(0.91, 2.04, lid + 0.19 * (hair - 0.5)))
        * smoothstep(0.073, 0.12, abs(vCoatPart.z));
      // The plate already contains both canthi and a shadow in the
      // orbit. Keep the sculpted folds above and below the globe from
      // joining into a second dark ring at either corner.
      float arch = smoothstep(0.001, 0.023, abs(orbit.y));
      // Continue the shorter hairs into the orbital fold. Move the
      // upper crease with the resting lid, leaving the lower rim in place.
      float browLift = smoothstep(0.002, 0.022, orbit.y);
      float browSet = (uGroom.x - 0.5) * browLift;
      float orbitFold = lid + 0.11 * browSet + 0.042 * (hair - 0.5);
      float crease = arch * (1.0 - smoothstep(0.025, 0.19, abs(orbitFold - 1.24 + 0.21 * uLid * browLift)));
      float browLine = (1.0 - smoothstep(0.03, 0.27, abs(orbitFold - 1.63))) * smoothstep(0.009, 0.026, orbit.y);
      float tear = exp(-pow(abs(orbit.y - 0.003 + 0.33 * orbit.x) / 0.006, 2.0))
        * smoothstep(0.023, 0.037, orbit.x) * (1.0 - smoothstep(0.046, 0.091, orbit.x));
      // Short pale hair returns below the orbital rim before it does
      // under the brow. Keep the exposed skin next to the lashes dark.
      float down = 1.0 - smoothstep(-0.019, 0.008, orbit.y);
      float taper = smoothstep(0.023, 0.054, abs(orbit.x));
      float fur = max(down, taper) * smoothstep(0.93, 1.71, lid + 0.24 * (hair - 0.5));
      #ifdef COAT_DAPPLE
        socket *= 1.0 - 0.56 * fur;
      #else
        socket *= 1.0 - 0.21 * fur;
      #endif
      float pigmentation = (0.81 - 0.29 * sideMask) * socket;
      pigmentation += 0.31 * socket * (1.0 - smoothstep(1.00, 1.38, lid)) * sideMask;
      // As the upper lid unrolls, the fold under the brow opens to
      // the sky. Leave the dark tear duct and lower rim in place.
      float unfold = uLid * smoothstep(0.003, 0.025, orbit.y) * (1.0 - smoothstep(0.022, 0.048, abs(orbit.x)));
      pigmentation *= 1.0 - 0.30 * unfold;
      // Shade the moist edge below the eye separately from the pale
      // hairs. Keep a narrow dark transition under strong side light.
      float eyelashShadow = (1.0 - smoothstep(0.88, 1.29 + 0.13 * down + 0.08 * uGroom.z, lid))
        * smoothstep(0.073, 0.12, abs(vCoatPart.z));
      socket = max(socket, eyelashShadow);
      pigmentation = mix(pigmentation, 0.96, eyelashShadow);
      vec3 eyeSkin = vec3(0.018, 0.014, 0.013) * (0.63 + 0.59 * uGroom.z);
      diffuseColor.rgb = mix(diffuseColor.rgb, eyeSkin, pigmentation);
      diffuseColor.rgb *= 1.0 - (0.36 - 0.21 * down - 0.16 * unfold) * crease * socket - 0.08 * browLine - 0.20 * tear;
      raisedEdge = (0.0010 * crease - 0.0011 * browLine) * socket - 0.0012 * tear;
      raisedEdge += 0.00055 * masseter * sideMask * (softPlate.g - 1.0);
      neckDetail(vPoll.xyz, join, coatRelief, raisedEdge);
      diffuseColor.rgb *= 1.0 + 0.71 * min(coatRelief, 0.0) + 0.38 * max(coatRelief, 0.0);
      // The facial vessels cross the edge of the masseter and fork
      // below the cheekbone. Let them disappear as the camera pulls out.
      float x = vCoatPart.x;
      float contour = (uGroom.z - 0.5) * 0.043 + 0.004 * sin(61.0 * x + 5.0 * uGroom.y)
        + 0.0017 * sin(108.0 * x) + 0.002 * (hair - 0.5);
      float cheekPath = vCoatPart.y + 0.122 - 0.35 * (x - 0.29) + contour;
      float vessel = exp(-pow(abs(cheekPath) / 0.006, 2.0))
        + 0.61 * exp(-pow(abs(cheekPath - 0.61 * (x - 0.37)) / 0.004, 2.0))
          * smoothstep(0.37, 0.39, x) * (1.0 - smoothstep(0.40, 0.45, x));
      vessel *= smoothstep(0.24, 0.31, x) * (1.0 - smoothstep(0.47, 0.55, x))
        * smoothstep(0.055, 0.106, abs(vCoatPart.z)) * (1.0 - smoothstep(0.002, 0.009, length(fwidth(vCoatPart))));
      // The portrait supplies a second fork here. Keep the relief
      // shallow and let the incident light shade it on the cheek.
      raisedEdge += (0.00072 + 0.00134 * uGroom.x) * vessel * (1.0 - 0.42 * sideMask);
      diffuseColor.rgb *= 1.0 - 0.15 * vessel * (1.0 - sideMask);
      // Local contact shadows under the noseband and the cheek strap.
      float cheekBand = abs(vCoatPart.y + 0.13 * vCoatPart.x - 0.01 - max(0.22 - vCoatPart.x, 0.0) * 0.27);
      float cheekRun = smoothstep(0.01, 0.10, vCoatPart.x) * (1.0 - smoothstep(0.47, 0.54, vCoatPart.x));
      float noseBand = abs(vCoatPart.x - 0.478 + 0.124 * vCoatPart.y);
      float browBand = abs(vCoatPart.x - 0.067 - 0.24 * vCoatPart.y) + max(0.04 - vCoatPart.y, 0.0);
      diffuseColor.rgb *= 1.0 - 0.44 * (1.0 - smoothstep(0.011, 0.034, min(noseBand, browBand)))
        - 0.37 * cheekRun * (1.0 - smoothstep(0.008, 0.038, cheekBand));
      // Follow the rest-space sweep of alarProfile. The medial fold
      // hangs over the opening at rest and retreats as the wing lifts.
      vec2 ala = nostrilAt(vCoatPart);
      float lift = clamp(uFlare * (1.0 + sign(vCoatPart.z) * (uGroom.z - 0.5) * 0.19), 0.0, 1.0);
      float overhang = exp(-6.4 * (ala.x - 0.14) * (ala.x - 0.14)) * smoothstep(-0.39, 0.51, ala.y);
      vec2 opening = vec2(ala.x + 0.12 * (ala.y - sqrt(ala.y * ala.y + 0.04)),
        ala.y * (1.0 + 0.09 * clamp(ala.x, -1.0, 1.0)));
      opening.y = mix(1.10, 0.94, lift) * opening.y + uNostril.fold * mix(1.32, 0.73, lift) * overhang;
      float nostril = length(opening) + 0.009 * (coatGrain.r - 0.5);
      // Stippled bare skin and a soft fold at the corner of the upper lip.
      float muzzleDetail = smoothstep(0.49, 0.59, vCoatPart.x)
        * (1.0 - smoothstep(0.002, 0.007, length(fwidth(vCoatPart))));
      // Follicles follow the skin in bind space even on the front of the
      // nose where the hair coordinates would stretch into stripes.
      vec3 skinGrain = noise3(vCoatPart * 11.6 + uGroom.yzx).rgb;
      float pores = smoothstep(0.52, 0.75, skinGrain.g + 0.29 * fibres.r) * muzzleDetail;
      float grain = muzzleDetail * (skinGrain.r + 0.44 * skinGrain.b - 0.67);
      float alarCrest = smoothstep(-0.40, 0.41, ala.y - 0.46 * ala.x);
      float alarRim = 1.0 - smoothstep(0.02, 0.29, abs(nostril - 1.05));
      // The skin drawn back onto the nasal bone puckers above the
      // cartilage. Break its highlight where the ridge fades into hair.
      float pull = (1.0 - smoothstep(0.04, 0.20, abs(nostril - 1.48 - 0.09 * coatGrain.r)))
        * alarCrest * (0.34 + 0.60 * lift) * muzzleDetail;
      // Tension runs from the inner wing up the bridge. It relaxes at
      // the upper lip, where the skin bunches around the central groove.
      float cord = abs(vCoatPart.z) - 0.046 - 0.012 * ala.x + 0.006 * (coatCloud.b - 0.5);
      float bridgeSkin = muzzleDetail * smoothstep(0.014, 0.057, vCoatPart.y) * (0.45 + 0.55 * lift);
      float nasalCrease = bridgeSkin * (1.0 - smoothstep(0.0, 0.008, abs(cord)));
      float tension = bridgeSkin * (1.0 - smoothstep(0.0, 0.015, abs(cord + 0.012)));
      float nose = smoothstep(0.51, 0.65, bareAt);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.50, 0.54, 0.62), nose);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.066, 0.043, 0.040), 0.34 * alarRim);
      diffuseColor.rgb *= 1.0 - 0.31 * pull - 0.27 * nasalCrease + 0.13 * tension;
      float soft = min(0.21, 0.51 * fwidth(nostril));
      cavity = 1.0 - smoothstep(0.77 - soft, 1.03 + soft, nostril + 0.038 * alarCrest);
      // The airway recedes towards the cheek. A broad crescent of the
      // floor is visible on the lip side, thinning to a slit under the
      // outer wing as it stretches. Keep the recess off the rim axis.
      float floorLight = smoothstep(-0.26, 0.57, opening.x * 0.75 - opening.y);
      vec2 airway = opening + vec2(0.24 - 0.085 * lift, -0.086);
      float sill = 1.0 - smoothstep(0.018, 0.16 + soft, abs(nostril - 0.74 + 0.09 * opening.x));
      vestibule = smoothstep(0.30 + 0.10 * lift, 0.96, length(airway)) * (0.12 + 0.72 * floorLight)
        + 0.22 * sill * floorLight * (0.51 + 0.86 * skinGrain.g);
      // Follow the folded cartilage in skin coordinates. The rounded
      // end projects into the opening and casts a shadow below it.
      float fold = ala.y - 0.12 - 0.16 * lift + 0.22 * ala.x + 0.38 * ala.x * ala.x;
      float foldTip = smoothstep(-0.04, 0.39, ala.x) * (1.0 - smoothstep(0.68, 0.96, ala.x));
      innerFold = (1.0 - smoothstep(0.018, 0.36 + soft, abs(fold))) * foldTip
        * (0.33 + 0.25 * lift) * (0.72 + 0.53 * coatGrain.b) * cavity;
      vestibule *= 1.0 - 0.69 * foldTip * (1.0 - smoothstep(0.06, 0.35, abs(fold + 0.26)));
      raisedEdge += 0.005 * innerFold - 0.0015 * pull + 0.0012 * (tension - nasalCrease);
      float lip = smoothstep(0.51, 0.54, vCoatPart.x);
      float split = lipDistance(vCoatPart);
      // The upper lip folds in at its centre. A shallow groove runs down
      // from the bare skin between the nostrils into the mouth.
      float frontLip = smoothstep(0.661, 0.712, vCoatPart.x)
        * (1.0 - smoothstep(-0.012, 0.046, vCoatPart.y));
      float sideLip = abs(vCoatPart.z + 0.0018 * (coatCloud.g - 0.5));
      float philtrum = frontLip * (1.0 - smoothstep(0.001, 0.009, sideLip));
      // Two soft lobes with short satin hair. The lower roll catches
      // bounced light from the racetrack even under the shadow of the nose.
      float lobes = frontLip * smoothstep(0.001, 0.021, sideLip)
        * (1.0 - smoothstep(0.039, 0.067, sideLip));
      float stipple = frontLip * muzzleDetail * smoothstep(0.51, 0.73, coatGrain.r + 0.37 * fibres.r);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.074, 0.063, 0.056), 0.69 * lobes);
      // The bit parts the lips at the corners. Their edges come back
      // together towards the middle instead of outlining the whole jaw.
      float corner = 1.0 - smoothstep(0.56, 0.69, vCoatPart.x);
      // The front edge turns under the upper pad and disappears behind it.
      // Fade its contact shadow before it can paint a line across the chin.
      float lipSide = smoothstep(0.021, 0.073, sideLip);
      float gap = 0.0008 + (0.0017 + uJaw * 0.0032) * corner;
      float mouth = (1.0 - smoothstep(gap, gap + 0.0045, abs(split))) * lip * (0.54 + 0.46 * lipSide);
      float roll = lip * (1.0 - smoothstep(0.001, 0.013, abs(split + 0.010 + gap)))
        * (0.32 + 0.68 * corner) * (0.66 + 0.62 * coatGrain.g);
      // A little lather collects against the mouthpiece, breaking into
      // flecks along the lower lip as the race progresses.
      float bit = lip * (1.0 - smoothstep(0.554, 0.634, vCoatPart.x));
      float saliva = bit * (1.0 - smoothstep(0.003, 0.017, abs(split + 0.004))) *
        smoothstep(0.46, 0.76, coatGrain.g + 0.20 * fibres.r + 0.12 * coatGrain.r);
      // Foam clings in flecks to the exposed lower lip, especially by
      // the bit. It follows the flexing skin as the mouth parts.
      float froth = roll * smoothstep(0.07, 0.53, uSweat)
        * smoothstep(0.48, 0.72, skinGrain.r + 0.60 * fibres.r) * muzzleDetail;
      // Folds fan outward from the bit. The skin at the corners shines
      // in the light, while the short hair below the chin stays matte.
      float wrinkle = sin(681.0 * vCoatPart.x + 194.0 * split + 6.2 * coatGrain.r + 3.1 * hair);
      float folds = muzzleDetail * exp(-pow(abs(split) / 0.018, 2.0))
        * smoothstep(0.08, 0.98, wrinkle) * smoothstep(0.024, 0.073, abs(vCoatPart.z));
      float edge = (1.0 - smoothstep(0.02, 0.14 + soft, abs(nostril - 0.98))) * (0.21 + 0.79 * alarCrest);
      float dew = smoothstep(0.47, 0.73, skinGrain.b + 0.15 * fibres.r) * muzzleDetail;
      wetSkin = (0.15 * nose + 0.08 * alarRim + edge * (0.31 + 1.19 * dew)
        + sill * (0.25 + 0.68 * dew) * floorLight + 0.48 * roll + 0.77 * saliva)
        * (0.62 + 0.74 * coatGrain.r + 0.54 * grain - 0.28 * pores) * (1.0 - mouth);
      // The projecting wing shields the softer sidewall of the upper
      // lip. It casts a wider, softer shadow as the nostril opens.
      float underWing = lipSide * (1.0 - smoothstep(0.46, 1.22, abs(ala.x)))
        * (1.0 - smoothstep(0.000, 0.016 + 0.009 * lift, abs(split - 0.029)));
      diffuseColor.rgb *= (1.0 - 0.65 * mouth + 0.22 * roll) * (1.0 - 0.29 * philtrum - 0.24 * stipple)
        * (1.0 - (0.19 + 0.25 * lift) * underWing);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.67, 0.61, 0.49),
        min(1.0, saliva * (0.08 + 0.89 * uSweat) + 0.76 * froth));
      diffuseColor.rgb *= 1.0 + 0.31 * grain - 0.22 * pores - 0.17 * folds;
      raisedEdge += 0.0015 * alarRim - 0.00073 * mouth + 0.00055 * roll - 0.00016 * pores + 0.00031 * grain
        - 0.0017 * philtrum - 0.00038 * folds + 0.0009 * edge + 0.0016 * (saliva + froth)
        + 0.0014 * lobes - 0.00025 * stipple;
      wetSkin = max(0.0, wetSkin + (0.43 * lobes + 0.25 * frontLip + 0.21 * roll + 1.34 * froth) * (1.0 - mouth));
      sweatFilm = min(1.0, 0.57 * wetSkin + 0.84 * saliva + 0.36 * behindEar * uSweat);
      sweatFilm = mix(sweatFilm, neckMoisture(vPoll.xy, 0.0, patchiness), join);
      shine = (1.0 - cavity) * (1.0 - 0.52 * muzzle - 0.61 * socket + 0.24 * alarRim + 0.83 * roll + 0.72 * saliva)
        * (1.0 - 0.49 * behindEar * (1.0 - join));
    #endif
    #if defined(COAT_BLAZE) || defined(COAT_STAR)
      // Follow the nasal bone in rest space. The star narrows below
      // the whorl, sometimes trailing into a separate white snip.
      float alongFace = vCoatPart.x;
      float poll = alongFace - (0.166 + 0.084 * uGroom.x);
      float drift = 0.029 * (uGroom.y - 0.5) + 0.046 * poll * (uGroom.x - 0.5);
      float lateral = vCoatPart.z - drift - 0.006 * sin(29.0 * poll + 7.0 * uGroom.z);
      // The stripe runs through the whorl. Break up the longer edges at
      // the scale of hair bundles before filtering individual pale tips.
      vec3 roots = noise3(vec3(tuft * vec2(1.53, 3.36), 0.46 * alongFace) + uGroom.zyx).rgb;
      lateral += 0.023 * (roots.r - 0.5) + 0.030 * twist * tuft.y;
      float whiteWidth = 0.018 + 0.027 * uGroom.z;
      vec2 crown = vec2(poll * (0.52 + 0.27 * uGroom.y), lateral + poll * (uGroom.y - 0.5) * 0.55);
      float star = mix(length(crown), abs(crown.x) + abs(crown.y), 0.46)
        - 0.17 * poll - whiteWidth;
      float mark = star;
      #ifdef COAT_BLAZE
        float end = 0.43 + 0.202 * uGroom.y;
        float stripe = 0.009 + 0.021 * uGroom.x + 0.004 * sin(22.0 * alongFace + 5.0 * uGroom.z);
        float bridge = max(abs(lateral) - stripe, max(-poll, alongFace - end));
        float snip = length(vec2(0.46 * (alongFace - 0.60), lateral + (alongFace - 0.61) * 0.21))
          - (0.004 + 0.028 * uGroom.x);
        mark = min(star, min(bridge, snip));
      #endif
      float fringe = max(0.006, 0.56 * fwidth(mark));
      mark += 0.018 * (coatGrain.r - 0.5) + 0.037 * (hair - 0.5)
        + 0.019 * (coatCloud.g - 0.5) + 0.026 * (roots.b - 0.52);
      float coverage = (1.0 - smoothstep(-fringe, fringe, mark)) * smoothstep(0.025, 0.061, vCoatPart.y);
      vec3 paleHair = vec3(0.76, 0.73, 0.66) * (0.57 + 0.53 * hair + 0.30 * coatCloud.g);
      paleHair *= 1.0 - 0.37 * (1.0 - smoothstep(0.012, 0.036, min(noseBand, browBand)));
      paleHair *= 1.0 - 0.32 * smoothstep(0.52, 0.65, alongFace);
      diffuseColor.rgb = mix(diffuseColor.rgb, paleHair, coverage);
    #endif
    #ifdef COAT_MUZZLE
      ${HOOD}
      float sprayShield = 0.0;
      if (uSpray > 0.0) {
        // Bind the flecks to the face even as the nostrils open. Keep the
        // airway, eyelids and inside of the mouth free of the sand layer.
        vec4 splash = noise3(vCoatPart * vec3(4.1, 6.1, 6.5) + uGroom);
        float wet = uSand.y;
        sprayShield = (1.0 - frontLip) * smoothstep(1.0, 1.28, nostril)
          * (1.0 - lip * (1.0 - smoothstep(0.013, 0.043, abs(split))));
        float exposed = smoothstep(-0.054, 0.090, vCoatPart.y + 0.32 * (vCoatPart.x - 0.22))
          * smoothstep(0.068, 0.25, vCoatPart.x) * (1.0 - socket) * (1.0 - cavity) * (1.0 - mouth);
        exposed *= mix(1.0, sprayShield, smoothstep(0.35, 0.70, wet));
        vec2 marks = sandMarks(splash, coatGrain, hair, fabric, wet, pixelSpan);
        spraySpots = marks;
        float deposit = uSpray * exposed * (0.106 * splash.r + 0.19 * marks.y + (0.14 + 0.64 * wet) * marks.x);
        vec3 loam = mix(vec3(0.35, 0.24, 0.135), vec3(0.118, 0.071, 0.041), wet);
        diffuseColor.rgb = mix(diffuseColor.rgb, loam * (0.54 + splash.g), min(deposit, 0.92));
        raisedEdge += 0.00091 * deposit * wet * (1.0 - smoothstep(0.003, 0.012, pixelSpan));
        shine *= max(0.0, 1.0 - deposit);
      }
    #endif
    // The short glossy tips reveal the darker roots between locks.
    // Preserve white markings, bandages and metalwork.
    float coatLuma = dot(diffuseColor.rgb, vec3(0.25, 0.62, 0.13));
    float depth = 1.0 - smoothstep(0.024, 0.23, coatLuma);
    float density = clamp(0.45 + 0.35 * coatCloud.g + 0.64 * sweatFilm, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 - 0.29 * sweatFilm - 0.31 * depth * shine * density;
    #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
      // Splash from the horse in front reaches above the runner's own
      // fetlock spray. Accumulate on the breast collar and hood as well
      // as the hair. Use the same replayable exposure as the rider.
      float plume = uSpray * smoothstep(0.35, 1.0, uSand.y);
      if (plume > 0.0) {
        vec3 rest = vCoatPart;
        #ifdef COAT_MUZZLE
          float bridge = smoothstep(-0.10, 0.103, rest.y + 0.17 * (rest.x - 0.22));
          float impact = bridge * smoothstep(0.025, 0.183, rest.x) * (1.0 - socket) * sprayShield;
        #else
          // The throat and shoulders shelter the flank. Low flying sand
          // reaches the front of the hind legs below the belly.
          float leading = smoothstep(0.21, 0.81, rest.x) * (1.0 - smoothstep(1.44, 2.00, rest.y));
          float under = (1.0 - smoothstep(0.51, 1.20, rest.y)) * smoothstep(-0.87, -0.32, rest.x);
          float impact = max(leading, 0.53 * under);
        #endif
        // A second, coarser set of clods survives when individual grains
        // merge in the long lens. Keep the thin wash around their edges.
        vec4 chunk = noise3(rest * vec3(2.39, 1.86, 2.53) + uGroom.yzx + 0.025 * (coatCloud.rgb - 0.5));
        float brokenEdge = 0.31 * (coatGrain.g - 0.5) + 0.22 * (chunk.g - 0.5) + 0.44 * (hair - 0.5);
        float mudEdge = 0.083 + 0.22 * chunk.a * chunk.a - chunk.b + brokenEdge;
        float aaMud = 0.045 + min(0.26, 6.4 * pixelSpan);
        float clay = smoothstep(-aaMud, aaMud, mudEdge);
        float wash = smoothstep(-0.41, -0.01, mudEdge);
        float flecks = dot(spraySpots, vec2(1.06, 0.94)) * (0.47 + 0.63 * chunk.r + 1.26 * wash);
        float fines = smoothstep(0.16, 0.30, coatGrain.g - 0.49 + 0.31 * fibres.r)
          * (1.0 - smoothstep(0.002, 0.009, pixelSpan));
        wetMud = min(0.98, plume * impact * (1.02 * clay + 0.26 * wash + flecks
          + (0.36 + wash) * fines + 0.08 * chunk.r));
        vec3 mud = mix(vec3(0.082, 0.044, 0.026), vec3(0.356, 0.245, 0.152), chunk.r);
        diffuseColor.rgb = mix(diffuseColor.rgb, mud * (0.39 + chunk.g + 0.37 * spraySpots.y), wetMud);
        raisedEdge += 0.00136 * plume * impact * smoothstep(-0.12, 0.07, mudEdge);
        shine *= 1.0 - wetMud;
      }
    #endif
  }
`;

const COAT_ROUGHNESS = /* glsl */ `
  float napSpread = 0.0;
  #ifdef COAT_SKIN
    // A sliver at the silhouette may cover an MSAA sample but miss the
    // pixel centre. Extrapolating this weight below -1/1.9 reverses the
    // exponent in the solar lobe, overflowing the HDR buffer before bloom.
    napSpread = clamp(vCoatUV.w * (1.0 - fabric), 0.0, 1.0);
  #endif
  roughnessFactor += (0.052 * (uGroom.y - 0.5) - 0.032 * coatRelief) * shine;
  roughnessFactor += (coatCloud.r - 0.5) * 0.11 + (hair - 0.5) * 0.14;
  roughnessFactor = clamp(roughnessFactor - shine * (0.047 + 0.027 * max(vCoatUp, 0.0) + 0.177 * sweatFilm), 0.39, 0.84);
  // Sweat darkens the undercoat before it gathers on exposed guard hairs.
  // Keep a broad reflection underneath the much narrower strand highlights.
  #ifdef COAT_SKIN
    float shortCoat = smoothstep(0.86, 1.31, vCoatPart.y);
    float fetlockHair = 1.0 - smoothstep(0.135, 0.27, vCoatPart.y);
    roughnessFactor += 0.103 * fetlockHair;
  #elif defined(COAT_MUZZLE)
    // Fine, divergent hairs over the brow and bridge spread the glint
    // over a wider angle than the smooth skin of the muzzle.
    facialHair *= 1.0 - fabric;
    float shortCoat = mix(facialHair, 1.0, join);
    napSpread = 0.62 * facialHair * (1.0 - join);
  #endif
  #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
    float wetTips = smoothstep(0.41, 0.73, coatGrain.r + 0.52 * fibres.g + 0.94 * guard.a) * sweatFilm;
    roughnessFactor += shortCoat * shine * (0.077 + 0.127 * sweatFilm - 0.117 * wetTips);
  #endif
  roughnessFactor += napSpread * (0.102 - 0.042 * sweatFilm);
  roughnessFactor = mix(roughnessFactor, 0.30, fitting);
  roughnessFactor = mix(roughnessFactor, 0.81, fabric);
  roughnessFactor = mix(roughnessFactor, 0.43, wetMud);
`;

// Directional reflection on the short fibre tips. Normals and tangent share
// view space, so the sheen changes sides as the camera pans around the field.
const COAT_LIGHT = /* glsl */ `
  #if NUM_DIR_LIGHTS > 0
    vec3 peltNormal = normal;
    #ifdef COAT_SKIN
      // Guard hairs cross the edges of the muscles. The reflection
      // averages that transverse slope while diffuse shading still sees
      // the whole muscle and the smaller veins moving underneath.
      float slopeAcross = vCoatPart.x > 0.0 ? 0.38 : 0.07;
      vec3 transverse = normalize(mat3(viewMatrix) * (vec4(1.0, slopeAcross, 0.0, 0.0) * uRootInverse).xyz);
      peltNormal = normalize(normal - transverse * (dot(normal, transverse) * napSpread * 0.62));
    #endif
    vec3 combed = vHairFlow;
    #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
      // Use the same cross-grain coordinate that locates the strands.
      // Exclude the tiny UV jitter between clumps from the broad glint.
      vec3 rowTangent = ex * dFdy(across) - ey * dFdx(across);
      float fit = 1.0 - smoothstep(0.019, 0.078, pixelSpan);
      #ifdef COAT_MUZZLE
        vec3 crestTangent = ex * dFdy(comb.y) - ey * dFdx(comb.y);
        // Orient the two tangents separately before crossing the poll.
        combed = mix(followHair(combed, rowTangent, 0.67 * fit),
          followHair(combed, crestTangent, 0.82 * fit), join);
      #else
        combed = followHair(combed, rowTangent, 0.82 * fit * (1.0 - armCoat));
      #endif
    #endif
    #ifdef COAT_SKIN
      // Use the actual deformed row tangent. A weighted average of
      // bone rotations misses the shear between the blade and elbow.
      if (armCoat > 0.001) {
        vec3 alongRow = ex * armDy.y - ey * armDx.y;
        combed = followHair(combed, alongRow, armCoat);
      }
    #endif
    vec3 projected = combed - peltNormal * dot(combed, peltNormal);
    vec3 flow = projected / max(length(projected), 0.001);
    vec3 sunDir = directionalLights[0].direction;
    vec3 viewDir = normalize(vViewPosition);
    vec3 halfDir = normalize(sunDir + viewDir);
    float resolved = 1.0 - smoothstep(0.002, 0.024, pixelSpan);
    // The long outer hairs split into locks as they get damp. Integrate
    // over their tilt distribution once the lens no longer resolves them.
    float fine = 1.0 - smoothstep(0.0009, 0.0065, pixelSpan);
    float clump = (coatCloud.g - 0.5) + fine * (0.35 * (coatGrain.r - 0.5) + 0.45 * guard.r);
    float lay = 0.042 + 0.085 * uGroom.x + 0.19 * (coatCloud.r - 0.5)
      + (0.18 + 0.17 * sweatFilm) * clump * resolved;
    // Each lock is a low ridge. Its two slopes reflect opposite sides
    // of the sky. A damp lock holds its shape and catches a narrower glint.
    float ridgeTilt = guard.b * (0.088 + 0.22 * sweatFilm) * resolved;
    vec3 crossFlow = cross(peltNormal, flow);
    float pitch = dot(flow, halfDir) - lay;
    // The solar reflection is an ellipse on the local tangent plane.
    // Constrain it in both directions so the hot spot turns with the
    // shoulder rather than stretching into a stripe around the barrel.
    float crossPitch = dot(crossFlow, halfDir) - ridgeTilt;
    float gloss = 41.0 + 23.0 * uGroom.z + (19.0 + 45.0 * sweatFilm) * resolved;
    // Spread the solar lobe along both axes. Its peak falls in inverse
    // proportion to its area so broad highlights retain the coat colour.
    float spread = 1.0 + 1.90 * napSpread;
    #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
      // The short, splayed tips reflect a wider patch of sky than
      // the slick back. Wet locks gather into a narrower highlight.
      float neckScatter = clamp(vNeckUV.z, 0.0, 1.0) * (1.0 - 0.62 * sweatFilm);
      #ifdef COAT_MUZZLE
        neckScatter *= join;
      #endif
      spread += 0.52 * neckScatter;
    #endif
    #ifdef COAT_SKIN
      // Coarser hairs fan out below the cannon. Broaden their glint
      // as the joint rolls over the hoof, less so when matted by mud.
      spread += 1.85 * fetlockHair * (1.0 - 0.5 * sweatFilm);
    #endif
    float strand = exp2(-gloss * (pitch * pitch + 0.35 * crossPitch * crossPitch) / spread) / spread;
    strand *= smoothstep(0.025, 0.32, dot(projected, projected));
    float grazing = pow(1.0 - clamp(dot(normal, viewDir), 0.0, 1.0), 2.5);
    // The broad reflected sky breaks over the muscles while the narrower
    // lobe follows the lie of the hair as the neck and shoulder rotate.
    vec3 skyRay = inverseTransformDirection(reflect(-viewDir, normal), viewMatrix);
    float skyBand = smoothstep(-0.12, 0.38, skyRay.y) * (1.0 - 0.59 * smoothstep(0.51, 1.0, skyRay.y));
    // Only the lit tips catch a narrow reflection. Attenuating it across
    // the grain avoids a stripe down the entire length of the neck.
    float facing = max(0.0, dot(halfDir, peltNormal));
    float sunSheen = (0.049 + 0.060 * grazing) * strand * smoothstep(0.28, 0.97, facing)
      * smoothstep(0.01, 0.72, dot(sunDir, normal));
    // The open sky spans the whole upper hemisphere. At a low camera
    // angle the highlights turn along the grain instead of forming a
    // bright ring around every muscle. Shadowed dark coats show this most.
    float tilt = dot(flow, viewDir) - lay;
    float reflection = skyRay.y + 0.58 * tilt * dot(flow, viewMatrix[1].xyz);
    float broad = smoothstep(-0.43, 0.26, reflection);
    float skySheen = (0.009 + 0.028 * grazing) * skyBand + 0.003 * max(0.0, vCoatUp);

    // Recover sun visibility from the already shadowed Lambert term. The
    // saddle and rider should block direct highlights as well as diffuse light.
    float key = dot(reflectedLight.directDiffuse, vec3(1.0)) / max(0.001, dot(diffuseColor.rgb, vec3(1.0)));
    float lit = smoothstep(0.01, 0.17, key);
    float dark = 1.0 - smoothstep(0.034, 0.24, dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)));
    vec3 scattered = vec3(0.0);
    // Broad bounce from the track on the shaded side of brown and dark
    // coats. Retain the existing occlusion between limbs and neighbours.
    float fill = (0.005 + 0.010 * dark) * (0.62 + 0.43 * broad) * (1.0 - 0.72 * lit);
    vec3 ambient = vec3(0.78, 0.88, 1.0) * skySheen
      + mix(vec3(0.90, 0.75, 0.61), vec3(0.88, 0.95, 1.0), broad) * fill;
    #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
      // The surface of the guard hairs reflects the sky, while light
      // scattered below it takes on the colour of the coat. Steer the
      // reflection with the local tangent, including its skinned rotation.
      vec3 fibreNormal = normalize(peltNormal + flow * (lay - 0.31 * tilt) + crossFlow * ridgeTilt);
      vec3 light = vec3(0.31, 0.36, 0.42);
      #ifdef ENVMAP_TYPE_CUBE_UV
        float blur = 0.32 + 0.18 * (1.0 - resolved) - 0.075 * sweatFilm + 0.16 * napSpread + 0.068 * neckScatter;
        light = min(getIBLRadiance(viewDir, fibreNormal, blur), vec3(2.5));
      #endif
      vec3 tint = sqrt(max(vec3(0.0), diffuseColor.rgb));
      // The broad, pigmented return under the outer reflection follows
      // the opposite side of the hair axis. As locks mat, less light
      // diffuses back out and more of the direct glint survives.
      float innerPitch = pitch + 1.66 * lay;
      float secondary = exp2(-15.0 * (innerPitch * innerPitch + 0.55 * crossPitch * crossPitch) / spread);
      secondary *= facing * facing * smoothstep(0.02, 0.63, dot(normal, sunDir)) / spread;
      // A lock contains many fibres with different inclinations.
      // Average the chroma of the sky over them without flattening
      // the reflected clouds, especially on chestnuts in open shade.
      light = mix(light, vec3(dot(light, vec3(0.29, 0.59, 0.12))), 0.79);
      float local = clamp(0.65 + 0.66 * coatRelief + 0.91 * clump * resolved, 0.14, 1.34);
      float crest = dot(reflect(-viewDir, fibreNormal), viewMatrix[1].xyz);
      float upper = smoothstep(-0.24, 0.31, crest);
      float edge = 1.0 - smoothstep(0.20, 0.86, crest);
      float sparkle = upper * edge * (0.14 + 0.86 * local * local);
      float exposure = smoothstep(-0.38, 0.17, vCoatUp);
      float guardLight = (0.024 + 0.104 * local + 0.040 * grazing) * sparkle;
      // Over large muscles a wider range of hair angles sees the sky at
      // once. Carry the underlying colour through the scattered light.
      float fan = smoothstep(-0.62, 0.29, crest) * (1.0 - 0.68 * smoothstep(0.24, 0.99, crest));
      // The same reflected strip of sky crosses the shoulder and
      // splenius. Blend their lobes through the shared neck projection.
      float mantleSpread = max(napSpread, 0.63 * neckScatter);
      guardLight = mix(guardLight, fan * (0.017 + 0.036 * local + 0.020 * grazing), mantleSpread);
      light *= mix(vec3(1.0), vec3(0.69) + 0.88 * tint, mantleSpread);
      vec3 undercoat = (0.20 + tint) * (0.004 + 0.011 * broad) * (1.0 - lit * 0.55);
      vec3 fibresLit = ((0.015 - 0.005 * napSpread) * upper + guardLight) * light + undercoat;
      float cover = exposure * (0.50 + 0.43 * shortCoat);
      ambient = mix(ambient, fibresLit, cover);
      scattered = (0.005 + 0.076 * tint) * (secondary * cover * (1.0 - 0.49 * sweatFilm));
      // At a grazing angle the tips pick up diffuse skylight even
      // when the underlying skin reflects the darker horizon.
      float skyWrap = smoothstep(0.10, 0.85, vCoatUp) * grazing;
      ambient += vec3(0.039, 0.044, 0.051) * skyWrap * (1.0 - 0.4 * sweatFilm);
      #ifdef COAT_SKIN
        // A broad patch of reflected track light reveals the rounding
        // above the elbow even on dark coats in the rider's shade.
        // Follow the loaded surface normal as it rolls towards the ground.
        float underArm = napSpread * smoothstep(0.25, 0.50, vCoatPart.x)
          * (1.0 - smoothstep(1.41, 1.74, vCoatPart.y));
        float facingTrack = 1.0 - smoothstep(-0.57, 0.21, vCoatUp);
        ambient += (vec3(0.43, 0.39, 0.32) + tint) * underArm * dark
          * (0.008 + 0.021 * facingTrack) * (1.0 - 0.86 * lit);
        float bodyShade = dark * (1.0 - lit) * (1.0 - fabric)
          * smoothstep(0.10, 0.28, vCoatPart.y) * (1.0 - smoothstep(1.49, 1.83, vCoatPart.y));
        #ifdef COAT_DAPPLE
          // The dark cannon takes the same reflection as a bay. Silver
          // hair scatters light even when its pigment is already pale.
          bodyShade *= 1.0 - smoothstep(0.48, 0.74, vCoatPart.y);
          float paleFold = greyForehand * (1.0 - lit) * (1.0 - fabric);
          bodyShade += (0.17 + 0.10 * dark) * paleFold;
          // The lower neck sees a broad area of turf or sand through
          // the hairs. Follow the moving surface, not the standing pose.
          float downSlope = dot(fibreNormal, viewMatrix[1].xyz);
          float groundView = 1.0 - smoothstep(-0.70, 0.35, downSlope);
          ambient += paleFold * tint * ground * (0.016 + 0.069 * groundView);
        #endif
        if (bodyShade > 0.0) {
          // In the shadow of the stand the open infield is still bright.
          // The short hair picks up that broad patch of sky as a muscle
          // rolls into it. Keep the underside, feet and tack in shade.
          vec3 fieldSky = normalize(1.45 * viewMatrix[1].xyz - sunDir);
          // The opening above the rail spans many locks of hair. Aim its
          // broad reflection with the skinned muscle. Keep the perturbed
          // normal for the smaller glints and the direct sun.
          vec3 mantle = normalize(mix(nonPerturbedNormal, fibreNormal, 0.36 - 0.19 * napSpread));
          vec3 halfway = 0.78 * fieldSky + viewDir;
          float fieldFacing = dot(mantle, fieldSky);
          float tiltToField = dot(mantle, halfway) * inversesqrt(max(0.01, dot(halfway, halfway)));
          float scatter = smoothstep(-0.50, 0.82, fieldFacing);
          float glint = smoothstep(0.44, 0.97, tiltToField);
          // The forward-facing breast sees the open sky. The flank and
          // finer leg hairs pick up a weaker reflection. Keep the brown
          // of the underlying coat in the scattered light.
          float breast = smoothstep(0.20, 0.55, vCoatPart.x) * smoothstep(0.68, 1.17, vCoatPart.y);
          vec3 fieldLight = (vec3(0.12) + 3.30 * tint) * (0.021 * scatter)
            + (vec3(0.54, 0.57, 0.62) + 1.56 * tint) * (0.029 * glint * glint * (0.50 + 0.50 * scatter));
          // At the edge of the grandstand's shadow, the open half of
          // the sky is still visible in the rounded shoulder and flank.
          float fieldReturn = smoothstep(-0.17, 0.77, fieldFacing);
          fieldLight += (vec3(0.09,0.105,0.127) + 1.63 * tint)
            * (0.071 * fieldReturn * fieldReturn) * (0.79 + 0.31 * local);
          // The bright strip of open sky above the rails reflects in
          // the short fibres. Use the moving normal as well as the lie
          // of the hair so the highlight crosses the joint as it rolls.
          float horizon = dot(reflect(-viewDir, mantle), viewMatrix[1].xyz);
          float strip = (horizon - 0.23) / (0.31 + 0.14 * napSpread + 0.13 * (1.0 - resolved));
          float skyLine = exp2(-1.82 * strip * strip) * (0.38 + 0.62 * scatter);
          float edgeReturn = smoothstep(-0.12, 0.51, horizon) * grazing;
          vec3 skylight = vec3(0.61, 0.72, 0.87) + 1.35 * tint;
          fieldLight += skylight * (0.029 * skyLine + 0.052 * edgeReturn)
            * (0.78 + 0.30 * local) * (1.0 - 0.31 * sweatFilm);
          // The lower crescent sees the track instead of the sky.
          // Keep the colour in the coat and lose the return as the
          // surface turns all the way under the body.
          vec3 track = mix(vec3(0.93,0.97,0.76), vec3(1.10,0.87,0.69), uSand.x);
          float groundArc = smoothstep(-0.95, -0.47, horizon) * (1.0 - smoothstep(-0.40, 0.06, horizon));
          fieldLight += (0.18 + 1.67 * tint) * track * (0.026 * groundArc) * (0.52 + 0.48 * facingTrack);
          // Average the bright infield and the darker stand over the
          // same lobe. Adding both returns makes a black shoulder silver.
          ambient = ambient * (1.0 - bodyShade * (0.20 + 0.18 * breast) * (0.60 + 0.40 * scatter))
            + bodyShade * fieldLight * (0.58 + 0.41 * breast);
        }
        ambient *= localSky;
        float fetlock = 1.0 - smoothstep(0.11, 0.24, vCoatPart.y);
        sunSheen *= 1.0 - 0.42 * fetlock;
        ambient *= 1.0 - 0.40 * fetlock;
        scattered *= localSky * (1.0 - 0.40 * fetlock);
      #endif
    #endif
    vec3 lustre = directionalLights[0].color * ((vec3(sunSheen) + scattered * vPackSky) * lit)
      + ambient * (vec3(vPackSky) + 0.68 * vPackBounce);
    #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
      // A damp patch resolves into light and dark locks instead of a
      // continuous white line along the shoulder.
      lustre *= 1.0 - shortCoat * (0.16 + 0.33 * sweatFilm - 0.52 * wetTips);
    #endif
    float wetStreak = smoothstep(0.32, 0.84, 0.50 * coatGrain.r + 0.50 * hair);
    float tipLight = (1.0 + coatRelief * 0.67) * (0.33 + 0.34 * coatCloud.r + hair * 0.96 + 0.46 * fibres.r)
      * (0.83 + (0.34 + 0.80 * wetStreak) * sweatFilm);
    #ifdef COAT_SKIN
      // In open shade each lock sees a patch of sky spanning many
      // fibres. Average their glints across the muscle. Keep the sun
      // reflection narrow and let the darker roots show through.
      tipLight = mix(tipLight, 0.79 + 0.49 * sweatFilm + 0.21 * coatRelief, 0.63 * mantleSpread * (1.0 - lit));
    #endif
    outgoingLight += lustre * shine * tipLight;
  #endif
  #ifdef COAT_MUZZLE
    float rimView = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
    // Bare skin picks up the moving sky and a soft warm reflection from
    // the ground. The damp rolled edge reflects a narrower band of sky.
    float skyHeight = dot(reflect(-normalize(vViewPosition), normal), viewMatrix[1].xyz);
    float damp = exp2(-31.0 * (skyHeight - 0.29) * (skyHeight - 0.29));
    vec3 skin = mix(vec3(0.027, 0.021, 0.018), vec3(0.030, 0.035, 0.042),
      smoothstep(-0.3, 0.65, skyHeight));
    skin += vec3(0.067, 0.071, 0.079) * (rimView * rimView + damp * (0.44 + 0.74 * rimView));
    outgoingLight += wetSkin * skin * vPackSky;
    vec3 lining = vec3(0.0026, 0.0018, 0.0021) + 0.019 * outgoingLight;
    lining += (vec3(0.032, 0.019, 0.017) * vPackSky + 0.27 * outgoingLight + 0.40 * damp * skin) * vestibule;
    // Only the wet fold facing the light reflects a warm translucent
    // colour. The recess remains dark on the shaded side of the head.
    vec3 blush = mix(vec3(0.058, 0.036, 0.032), vec3(0.132, 0.047, 0.038), uGroom.y)
      * (0.52 + 0.48 * smoothstep(-0.6, 0.3, skyHeight));
    lining += (blush * vPackSky + 0.25 * outgoingLight + 0.63 * damp * skin) * innerFold;
    outgoingLight = mix(outgoingLight, lining, cavity);
  #endif
`;

const COAT_NORMAL = /* glsl */ `
  vec3 ex = dFdx(-vViewPosition), ey = dFdy(-vViewPosition);
  vec3 by = cross(normal, ex), bx = cross(ey, normal);
  float det = dot(ex, bx);
  float hairHeight = (0.00013 * coatGrain.r + 0.00005 * hair + 0.00009 * fibres.r
    + (0.00013 + 0.00028 * sweatFilm) * guard.a) * shine + raisedEdge;
  vec2 slope = vec2(dFdx(hairHeight), dFdy(hairHeight)) + leatherSlope;
  normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * (slope.x * bx + slope.y * by));
`;

export const createCoatMaterial = (uniforms: CoatUniforms, options: CoatOptions) => {
  const material = new THREE.MeshPhysicalMaterial({
    specularIntensity: 0.31,
    sheen: 0.29,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(options.color).lerp(new THREE.Color("#bba995"), 0.47),
    color: options.color,
    roughness: options.roughness,
    metalness: options.metalness ?? 0,
  });
  const defines: Record<string, string> = {};
  if (options.space === "horse") defines.COAT_HORSE_SPACE = "";
  if (options.facePlate) defines.COAT_MUZZLE = "";
  if (options.skin) defines.COAT_SKIN = "";
  if (options.skin?.darkPoints) defines.COAT_POINTS = "";
  if (options.dapple) defines.COAT_DAPPLE = "";
  if (options.marking === "blaze") defines.COAT_BLAZE = "";
  if (options.marking === "star") defines.COAT_STAR = "";
  // MeshStandardMaterial は実行時に STANDARD を define している（型定義には defines がない）ので、上書きせずに足す。
  // defines はプログラムのキャッシュキーにも入るので、模様の違うマテリアルが同じシェーダーを使い回すことはない
  if ("defines" in material && material.defines && typeof material.defines === "object") {
    Object.assign(material.defines, defines);
  }
  material.onBeforeCompile = shader => {
    const { shade, pack, ...shared } = uniforms;
    shader.uniforms.uPack = { value: pack.lobes };
    shader.uniforms.uPackReturn = { value: pack.returnLight };
    Object.assign(shader.uniforms, shared, noise3DUniform());
    shader.uniforms.uNeckImage = { value: options.neck };
    if (options.skin) {
      Object.assign(shader.uniforms, shade);
      shader.uniforms.uCoatImage = { value: options.skin.coat };
      const coatVarying =
        WRAP_GLSL +
        "uniform vec3 uGroom; uniform float uWebbing; centroid varying vec4 vCoatUV; varying vec3 vNeckUV;\n";
      shader.uniforms.uWrap = { value: new THREE.Vector2(+options.gear.fore, +options.gear.hind) };
      shader.vertexShader =
        "attribute vec4 coatProjection; attribute vec4 neckProjection;\n" +
        coatVarying +
        COAT_SHADE_VERTEX +
        shader.vertexShader
          .replace("#include <morphtarget_vertex>", "#include <morphtarget_vertex>\nvCoatPos = transformed;")
          .replace("#include <skinning_vertex>", "#include <skinning_vertex>\n" + BREASTPLATE)
          .replace("#include <skinnormal_vertex>", WRAP_NORMAL + "\n#include <skinnormal_vertex>")
          .replace(
            "#include <project_vertex>",
            "vCoatSky = vec4(coatProjection.w * coatSky(transformed, normalize(objectNormal), position), hemGap(transformed));\nvReinGap = reinGap(transformed);\n#include <project_vertex>"
          );
      shader.fragmentShader =
        "uniform mat4 uRootInverse; uniform vec2 uSand; uniform float uSpray; uniform sampler2D uCoatImage; varying vec4 vCoatSky; varying vec3 vReinGap; centroid varying vec4 vCoatUV;\n" +
        WRAP_GLSL +
        shader.fragmentShader;
      shader.uniforms.uSocks = { value: options.skin.socks };
      shader.uniforms.uWebbing = { value: options.skin.webbing };
      shader.uniforms.uTrim = { value: new THREE.Color(options.skin.trim) };
    }
    if (options.facePlate) {
      shader.uniforms.uHood = { value: +options.gear.hood };
      shader.uniforms.uHorseFace = { value: options.facePlate };
      shader.vertexShader =
        MUZZLE +
        POLL_NORMAL +
        "uniform vec3 uGroom; varying vec2 vFaceUv; varying vec3 vFaceNormal;\n" +
        shader.vertexShader.replace(
          "#include <beginnormal_vertex>",
          "#include <beginnormal_vertex>\n vFaceUv = uv; vFaceNormal = objectNormal; objectNormal = pollNormal(position, objectNormal);"
        );
      shader.fragmentShader =
        MUZZLE +
        "uniform float uHood; uniform vec2 uSand; uniform float uSpray; uniform sampler2D uHorseFace; varying vec2 vFaceUv; varying vec3 vFaceNormal; varying vec4 vPoll;\n" +
        shader.fragmentShader;
    }
    shader.vertexShader =
      PACK_LIGHT_VERTEX +
      "uniform mat4 uRootInverse;\nvarying vec3 vCoatPos;\nvarying vec3 vCoatPart;\nvarying float vCoatUp;\nvarying vec3 vHairFlow;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", COAT_VERTEX);
    shader.fragmentShader =
      "varying float vPackSky; varying vec3 vPackBounce;\n" +
      "uniform float uSocks;\nuniform float uWebbing;\nuniform vec3 uTrim;\nuniform float uSweat;\nuniform vec3 uAccentA;\nuniform vec3 uAccentB;\nuniform float uAccent;\nvarying vec3 vCoatPos;\nvarying vec3 vCoatPart;\nvarying float vCoatUp;\nvarying vec3 vHairFlow;\n" +
      NOISE3D_GLSL +
      COAT_RELIEF +
      shader.fragmentShader
        .replace("#include <aomap_fragment>", COAT_INDIRECT)
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + COAT_COLOR)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + COAT_NORMAL)
        .replace(
          "#include <metalnessmap_fragment>",
          "#include <metalnessmap_fragment>\n metalnessFactor = mix(metalnessFactor, 0.78, fitting);"
        )
        .replace(
          "#include <opaque_fragment>",
          COAT_LIGHT +
            `
          #include <opaque_fragment>
          #ifdef COAT_SKIN
            // passingFoot needs coverage (alpha < 1) across the entire
            // carpus/hock at 0.625 m, even folded above the belly. Fade
            // up the rest-pose forearm as limbMotion shortens the exposure.
            gl_FragColor.a = smoothstep(0.70, 0.94, vCoatPart.y);
          #endif
        `
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + COAT_ROUGHNESS);
  };
  return material;
};
