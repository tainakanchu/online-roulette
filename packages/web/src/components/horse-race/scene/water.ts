import * as THREE from "three";
import { getNoise3D, NOISE3D_GLSL } from "./noise3d";
import { bankRadius } from "./pondBank";
import { COURSE_UNIFORMS_GLSL, SKY_GLSL, type CourseUniforms } from "./surfaceCommon";

// 水面のシェーダー（内馬場の池）。
// 波は向きと波長の違う正弦波と 3D ノイズ（z 軸を時間で送る）のさざ波を重ねた「傾き」だけを求めて法線に使い、頂点は動かさない。
// 水面から対岸までの距離で植栽と空の反射を分ける。反射専用の描画は不要。

const WATER_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  varying vec2 vLocal;
  varying vec2 vAxes;
  void main() {
    // 円形ジオメトリのローカル座標（中心 0、岸 1）。岸からの距離に使う
    vLocal = vec2(position.x, -position.y);
    vAxes = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  ${COURSE_UNIFORMS_GLSL}
  ${NOISE3D_GLSL}
  ${SKY_GLSL}
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uShore;
  uniform sampler2D uSkyMap;
  uniform bool uSkyLoaded;
  varying vec3 vWorld;
  varying vec2 vLocal;
  varying vec2 vAxes;

  // 1 本の正弦波の傾き（高さ a・sin(k(d・p - ct)) の勾配）
  vec2 waveSlope(vec2 p, vec2 dir, float wavelength, float amplitude, float speed) {
    float k = 6.28318 / wavelength;
    return dir * (amplitude * k * cos(k * (dot(dir, p) - uTime * speed)));
  }

  // さざ波の高さ。3 次元目を時間にした 3D ノイズを風下へ流す
  // noise3 の R チャンネル（なめらか fBm）と G チャンネル（細かいノイズ）を合成する
  float ripple(vec2 p) {
    // R（fBm）は 1 周期に 4〜16 個、G は 32〜64 個の山があるので、R を細かめ・G を粗めに引いて
    // 波長 0.3〜1 単位ほどのさざ波にそろえる
    vec3 pA = vec3(p * 0.6 - uWindDir * (uTime * 0.12), uTime * 0.08);
    vec3 pB = vec3(p * 0.09 + uWindDir.yx * (uTime * 0.02), uTime * 0.05 + 0.37);
    return noise3(pA).r * 0.6 + noise3(pB).g * 0.4;
  }

  void main() {
    vec2 p = vWorld.xz;
    vec2 soil = noise3(vec3(p * 0.065, 0.43)).rg;
    float radius = length(vLocal);
    float depth = smoothstep(0.0, 0.25, ${bankRadius} - radius + 0.13 * (soil.x - 0.5));
    // 遠くでは細かい波を弱めて、きらめきのちらつきを抑える
    float detail = 1.0 - clamp(length(fwidth(p)) * 1.5, 0.0, 1.0);
    vec2 slope = waveSlope(p, uWindDir, 6.0, 0.012, 1.4)
      + waveSlope(p, normalize(uWindDir + vec2(0.4, -0.7)), 3.1, 0.018, 1.0)
      + waveSlope(p, normalize(uWindDir + vec2(-0.6, 0.5)), 1.7, 0.008, 0.8);
    vec2 e = vec2(0.05, 0.0);
    slope += vec2(ripple(p + e.xy) - ripple(p - e.xy), ripple(p + e.yx) - ripple(p - e.yx)) / (2.0 * e.x) * 0.06 * detail;
    // 遮風される水際では波が弱まり、沖では風に押された波がまとまって走る。
    float breeze = noise3(vec3(p * 0.036 - uWindDir * uTime * 0.019, 0.27)).r;
    slope *= mix(0.46, 0.95, detail) * mix(0.34, 1.0, depth)
           * (0.31 + 0.84 * clamp(uWindStrength, 0.0, 1.6)) * (0.56 + 0.72 * breeze);
    vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));

    vec3 viewDir = normalize(vWorld - cameraPosition);
    vec3 reflected = reflect(viewDir, normal);
    // Intersect the reflected ray with the mean shoreline in the unit
    // disc. Its height there determines how much sky can clear the trees.
    vec2 ray = reflected.xz / vAxes;
    float a = max(dot(ray, ray), 1e-8);
    float b = dot(ray, vLocal);
    float t = (sqrt(max(0.0, b * b + a * (${bankRadius * bankRadius} - radius * radius))) - b) / a;
    vec2 opposite = p + max(0.0, t) * reflected.xz;
    vec2 foliage = noise3(vec3(opposite * 0.026, 0.34)).rg;
    float crown = 0.59 + 3.36 * smoothstep(0.24, 0.78, foliage.x) + 0.67 * foliage.y;
    float bank = 1.0 - smoothstep(-1.12, 1.48, reflected.y * max(t, 0.0) - crown);
    reflected.y = abs(reflected.y);
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(-viewDir, normal), 0.0), 5.0);

    // 水の中の色: 岸に近いほど浅く緑がかり、中央ほど深い青。太陽が低いほど暗い
    vec3 body = mix(uDeep, uShallow, 1.0 - 0.57 * depth) * vec3(1.21, 0.84, 0.76)
      * (0.55 + 0.45 * normalize(uSunDir).y * 2.0);
    // Shallow angles see the opposite, tree-lined bank. Above it reflect
    // the same HDR sky as the dome. The wave normals break up the skyline.
    vec3 sky = skyColor(reflected);
    vec2 uv = vec2(atan(reflected.z, reflected.x) / 6.2831853 + 0.5, asin(clamp(reflected.y, 0., 1.)) / 3.14159265 + 0.5);
    if (uSkyLoaded) {
      vec3 daylight = min(texture2D(uSkyMap, uv).rgb, vec3(2.6));
      sky = mix(sky, daylight, 1.0 - smoothstep(0.1, 0.94, uWetness));
    }
    vec3 trees = vec3(0.055, 0.077, 0.049) * (0.51 + foliage.x + 0.69 * foliage.y);
    vec3 reflectedLight = mix(sky * vec3(0.76, 0.80, 0.70), trees, bank);
    vec3 color = mix(body, reflectedLight, fresnel * 0.80);
    // 太陽のきらめき（波の斜面が太陽を鏡のように映す点）
    float glint = pow(max(dot(reflected, normalize(uSunDir)), 0.0), 500.0);
    color += uSkySun * glint * 10.0 * detail * (1.0 - bank);

    // The actual cut bank overlaps the disc. Wet silt remains visible
    // through the last shallow strip of water and shades the toe.
    color = mix(uShore * (0.65 + soil.y), color, 0.72 + 0.28 * depth);
    color *= 0.68 + 0.32 * depth;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export interface WaterOptions {
  /** 深いところの水の色 */
  deep: THREE.ColorRepresentation;
  /** 浅いところ（岸寄り）の水の色 */
  shallow: THREE.ColorRepresentation;
  /** 岸の濡れた土の色 */
  shore: THREE.ColorRepresentation;
}

/** 岸の下まで延ばした円形ジオメトリを、池の長径・短径に合わせて拡縮する。 */
export const createWaterMaterial = (uniforms: CourseUniforms, options: WaterOptions) =>
  new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    uniforms: {
      ...uniforms,
      uSkyMap: { value: null },
      uSkyLoaded: { value: false },
      uNoise3D: { value: getNoise3D() },
      uDeep: { value: new THREE.Color(options.deep) },
      uShallow: { value: new THREE.Color(options.shallow) },
      uShore: { value: new THREE.Color(options.shore) },
    },
  });

