import { LIMB_TRAVEL, LimbMotion, type MovingHorse } from "./limbMotion";
import * as THREE from "three";
import { LiveSampling, LIVE_RESOLVE } from "./liveSampling";
import { MAX_HORSES } from "@tainakanchu/roulette-core";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";

// レース映像用のポストプロセス（深度フォグ・レンズフレア）。
// どちらもトーンマッピング前のリニア HDR 色で計算する。

const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// ----- 深度フォグ -----
const FOG_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform highp sampler2D tDepth;
  uniform mat4 uProjectionInverse;
  uniform mat4 uCameraWorld;
  uniform vec3 uCameraPos;
  uniform vec3 uFogColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uDensity;
  uniform float uHeightFalloff;
  uniform float uStart;
  uniform float uAirlight;
  uniform float uSkyHaze;
  varying vec2 vUv;

  // Pair opposite horizon angles. The two slopes cancel on a flat, tilted
  // surface. Reject depth discontinuities instead of outlining silhouettes.
  float horizon(vec2 uv, float z, float span) {
    float d = texture2D(tDepth, uv).r;
    float sampleZ = 1.0 / (uProjectionInverse[2][3] * (2.0 * d - 1.0) + uProjectionInverse[3][3]);
    float dz = z - sampleZ;
    float angle = dz * inversesqrt(span * span + dz * dz);
    // A lifted hoof can be within the distance cutoff but many sampling
    // radii above the dirt in a close-up. Suppress that near-vertical
    // depth step before it stamps a second shoe at the sampling offset.
    float discontinuity = max(smoothstep(0.32, 0.75, abs(dz)), smoothstep(0.69, 0.96, abs(angle)));
    return mix(angle, -1.0, discontinuity);
  }

  float valley(vec2 offset, vec2 pixel, float z, float scale) {
    float span = length(offset) * scale;
    vec2 delta = pixel * offset;
    float a = horizon(vUv + delta, z, span);
    float b = horizon(vUv - delta, z, span);
    return max(a + b - 0.13, 0.0);
  }

  // Work in metres even when the broadcast lens changes focal length.
  // Use whole texels and fixed axes so that a paused frame has no dither.
  float contactLight(float z) {
    vec2 pixel = 1.0 / vec2(textureSize(tDepth, 0));
    float scale = 2.0 * z * uProjectionInverse[1][1] * pixel.y;
    if (scale > 0.13 || z > 240.0) return 1.0;
    // Keep the same physical recesses under the saddle, rider and rails
    // when a high-density screen resolves several times as many pixels.
    float density = clamp(1.0 / (1080.0 * pixel.y), 1.0, 4.0);
    float small = clamp(floor(0.052 / scale + 0.5), 1.0, floor(5.0 * density));
    float large = clamp(floor(0.119 / scale + 0.5), 1.0, floor(11.0 * density));
    float ao = valley(vec2(small, 0.0), pixel, z, scale)
             + valley(vec2(0.0, small), pixel, z, scale)
             + valley(vec2(large, large), pixel, z, scale)
             + valley(vec2(-large, large), pixel, z, scale);
    // A much tighter pair catches seams and the contact between tack and
    // coat without turning the whole flank grey.
    if (small >= 4.0) {
      float edge = floor(small * 0.25 + 0.5);
      float detail = valley(vec2(edge, edge), pixel, z, scale)
                   + valley(vec2(-edge, edge), pixel, z, scale);
      ao += 0.65 * detail * smoothstep(3.0, 6.0, small);
    }
    return 1.0 - min(0.55, ao * 0.16) * (1.0 - smoothstep(0.05, 0.13, scale))
      * (1.0 - smoothstep(175.0, 240.0, z));
  }

  // One non-finite half float can contaminate the entire bloom pyramid
  // and subsequent frames. Repair only that texel, before any filtering.
  vec4 sceneSample(float depth) {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    vec4 base = texelFetch(tDiffuse, pixel, 0);
    if (!any(isnan(base)) && !any(isinf(base))) return base;
    // Prefer the same surface across a silhouette. Keep rail coverage
    // in alpha, including when the damaged sample was at the frame edge.
    ivec2 limit = textureSize(tDiffuse, 0) - 1;
    float best = 2.0;
    vec4 result = vec4(0.0, 0.0, 0.0, 1.0);
    for (int i = 0; i < 4; ++i) {
      ivec2 stepPx = i < 2 ? ivec2(1, 0) : ivec2(0, 1);
      ivec2 at = clamp(pixel + (i % 2 == 0 ? stepPx : -stepPx), ivec2(0), limit);
      vec4 tap = texelFetch(tDiffuse, at, 0);
      float gap = abs(texelFetch(tDepth, at, 0).r - depth);
      if (gap < best && !any(isnan(tap)) && !any(isinf(tap))) {
        result = tap;
        best = gap;
      }
    }
    return result;
  }

  void main() {
    float depth = texture2D(tDepth, vUv).x;
    vec4 base = sceneSample(depth);
    // 深度からワールド座標を復元する（空は深度を書かないので遠平面上の点になる）
    vec4 view = uProjectionInverse * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
    vec3 world = (uCameraWorld * vec4(view.xyz / view.w, 1.0)).xyz;
    vec3 ray = world - uCameraPos;
    float dist = length(ray);
    vec3 dir = ray / dist;

    // 太陽の方向を向くほど霞が光を散らして明るく暖かく見える（前方散乱の近似）
    float sunAmount = pow(max(dot(dir, uSunDir), 0.0), 8.0);
    vec3 fogColor = mix(uFogColor, uSunColor, sunAmount * 0.45);

    float fog;
    if (depth >= 1.0) {
      // 空は地平線付近だけ霞ませて、遠くの地面と境目なくつなぐ
      fog = uSkyHaze * (1.0 - smoothstep(0.0, 0.1, dir.y));
    } else {
      base.rgb *= contactLight(1.0 / view.w);
      // 手前の馬群にもレンズまでの空気の層がある。長い焦点距離でも
      // 被写体だけが背景から浮かないよう、薄い散乱光を別に積算する。
      float skip = min(dist, uStart);
      float len = dist - skip;
      float originY = uCameraPos.y + dir.y * skip;
      // 高さ方向に指数関数で薄くなる霧を視線に沿って積分する（地面近くほど濃い）
      float k = uHeightFalloff * dir.y;
      float path = abs(k) > 1e-5 ? (1.0 - exp(-k * len)) / k : len;
      // 高い撮影台からだと、地表の霞だけでは奥の屋根ほど鮮明になってしまう。
      // 馬群の先の光路には高さによらず混じる粒子の散乱も足す。
      float elevated = smoothstep(9.0, 30.0, uCameraPos.y) * smoothstep(90.0, 230.0, uStart);
      float mixedPath = max(0.0, len - 0.22 * skip);
      float opticalDepth = uDensity * (exp(-uHeightFalloff * originY) * path + 0.86 * elevated * mixedPath);
      fog = 1.0 - exp(-opticalDepth);
      float nearPath = skip * exp(-uHeightFalloff * (uCameraPos.y + 0.5 * dir.y * skip));
      float air = uAirlight * (1.0 - exp(-uDensity * nearPath));
      vec3 skylight = mix(vec3(dot(fogColor, vec3(0.21, 0.72, 0.07))), fogColor, 0.34);
      fogColor = mix(fogColor, skylight, elevated * 0.63);
      base.rgb = mix(base.rgb, skylight, air);
    }
    gl_FragColor = vec4(mix(base.rgb, fogColor, fog), base.a);
  }
`;

export interface DepthFogOptions {
  /** 霞の色（空の地平線の色に合わせる） */
  color: THREE.ColorRepresentation;
  /** 太陽方向の霞の色 */
  sunColor: THREE.ColorRepresentation;
  /** 太陽の方向（正規化済み） */
  sunDirection: THREE.Vector3;
  /** 地表付近での濃さ（1 ワールド単位あたり） */
  density: number;
  /** 高さ 1 単位あたりの減衰率。大きいほど霧が地面に張り付く */
  heightFalloff: number;
  /** カメラからこの距離までは霧をかけない */
  start: number;
  /** 地平線付近の空にかける霞の最大量 */
  skyHaze: number;
}

/**
 * シーンの深度バッファから距離と高さを求めてかける霧。
 * three.js 標準の Fog と違い、高さで濃さが変わり、太陽方向は明るく色づく。
 * シーンの色と深度を独立したレンダーターゲットから読む。
 */
export class DepthFogPass extends Pass {
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly baseDensity: number;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly sceneImage: THREE.WebGLRenderTarget,
    options: DepthFogOptions
  ) {
    super();
    this.baseDensity = options.density;
    this.material = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: FOG_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        uProjectionInverse: { value: new THREE.Matrix4() },
        uCameraWorld: { value: new THREE.Matrix4() },
        uCameraPos: { value: new THREE.Vector3() },
        uFogColor: { value: new THREE.Color(options.color) },
        uSunColor: { value: new THREE.Color(options.sunColor) },
        uSunDir: { value: options.sunDirection.clone().normalize() },
        uDensity: { value: options.density },
        uHeightFalloff: { value: options.heightFalloff },
        uStart: { value: options.start },
        uAirlight: { value: 0 },
        uSkyHaze: { value: options.skyHaze },
      },
    });
    this.quad = new FullScreenQuad(this.material);
  }

  /** 霞の色（空の地平線の色に合わせる）と、太陽方向の霞の色 */
  setColors(color: THREE.ColorRepresentation, sunColor: THREE.ColorRepresentation) {
    this.material.uniforms.uFogColor.value.set(color);
    this.material.uniforms.uSunColor.value.set(sunColor);
  }

  setClearDistance(distance: number, airlight = 0) {
    this.material.uniforms.uStart.value = distance;
    this.material.uniforms.uAirlight.value = airlight;
  }

  /** 霧の濃さを基準値の何倍にするか */
  setDensityScale(scale: number) {
    this.material.uniforms.uDensity.value = this.baseDensity * scale;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget) {
    const u = this.material.uniforms;
    u.tDiffuse.value = this.sceneImage.texture;
    u.tDepth.value = this.sceneImage.depthTexture;
    u.uProjectionInverse.value.copy(this.camera.projectionMatrixInverse);
    u.uCameraWorld.value.copy(this.camera.matrixWorld);
    u.uCameraPos.value.setFromMatrixPosition(this.camera.matrixWorld);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}

// ----- レンズフレア -----
const FLARE_SAMPLES = 24;

const FLARE_VERTEX = /* glsl */ `
  uniform sampler2D tDepth;
  uniform vec2 uSun;
  uniform float uAspect;
  varying vec2 vUv;
  varying float vVisible;

  void main() {
    vUv = uv;
    // 太陽のまわりの深度を調べ、空（何も描かれず深度 1.0 のまま）が見えている割合を可視度にする。
    // 全画面三角形の 3 頂点ぶんだけ読めばよいので、ピクセルごとに読むより安い
    float visible = 0.0;
    for (int i = 0; i < ${FLARE_SAMPLES}; i++) {
      float fi = float(i);
      float angle = fi * 2.39996; // 黄金角で円盤内に均等に散らす
      float radius = sqrt((fi + 0.5) / ${FLARE_SAMPLES}.0) * 0.022;
      vec2 offset = vec2(cos(angle), sin(angle)) * radius / vec2(uAspect, 1.0);
      // 画面外の太陽は、画面の縁で一番近い場所の空の見え具合で代用する
      vec2 p = clamp(uSun + offset, 0.002, 0.998);
      visible += step(0.999999, texture2D(tDepth, p).x);
    }
    vVisible = visible / ${FLARE_SAMPLES}.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLARE_FRAGMENT = /* glsl */ `
  uniform vec2 uSun;
  uniform float uAspect;
  uniform float uIntensity;
  uniform vec3 uTint;
  varying vec2 vUv;
  varying float vVisible;

  // 6 枚羽根の絞りの形（六角形の距離関数）
  float hexagon(vec2 p) {
    p = abs(p);
    return max(p.x * 0.866025 + p.y * 0.5, p.y);
  }

  // 絞りの形をしたゴースト。縁を少し明るくしてレンズ内の反射らしくする
  float ghostShape(vec2 p, float radius) {
    float d = hexagon(p) / radius;
    return smoothstep(1.0, 0.86, d) * (0.5 + 0.5 * smoothstep(0.4, 1.0, d));
  }

  // 色収差で RGB ごとに大きさをずらしたゴースト
  vec3 ghost(vec2 p, vec2 center, float radius, vec3 color) {
    vec2 q = p - center;
    return color * vec3(
      ghostShape(q, radius),
      ghostShape(q, radius * 1.04),
      ghostShape(q, radius * 1.08)
    );
  }

  void main() {
    vec2 aspect = vec2(uAspect, 1.0);
    vec2 p = (vUv - 0.5) * aspect;
    vec2 sun = (uSun - 0.5) * aspect;
    vec2 toSun = p - sun;
    float d = length(toSun);

    vec3 col = vec3(0.0);
    // 太陽まわりのにじみ
    col += uTint * (exp(-d * 10.0) * 1.1 + exp(-d * 3.0) * 0.06);
    // 光条（絞り羽根による 6 本 + 細い 6 本）
    float angle = atan(toSun.y, toSun.x);
    float rays = pow(abs(cos(angle * 3.0 + 0.4)), 80.0) + 0.5 * pow(abs(cos(angle * 3.0 + 1.45)), 160.0);
    col += uTint * rays * exp(-d * 4.5) * 0.9;
    // アナモルフィックレンズ風の青白い横筋
    col += vec3(0.4, 0.6, 1.0) * exp(-abs(toSun.y) * 160.0) * exp(-abs(toSun.x) * 1.4) * 0.45;

    // ゴーストは太陽 → 画面中心 → 反対側の直線上に並ぶ
    col += ghost(p, sun * 0.62, 0.035, vec3(1.0, 0.72, 0.4)) * 0.18;
    col += ghost(p, sun * 0.28, 0.018, vec3(0.5, 1.0, 0.6)) * 0.24;
    col += ghost(p, sun * -0.22, 0.07, vec3(0.45, 0.65, 1.0)) * 0.07;
    col += ghost(p, sun * -0.55, 0.035, vec3(1.0, 0.45, 0.75)) * 0.14;
    col += ghost(p, sun * -0.9, 0.11, vec3(0.55, 0.85, 1.0)) * 0.05;
    col += ghost(p, sun * -1.35, 0.05, vec3(1.0, 0.85, 0.45)) * 0.1;

    // 画面中心を囲む虹色の輪（太陽のある側だけ見える）
    float r = length(p);
    float side = pow(max(0.0, dot(p / max(r, 1e-4), sun / max(length(sun), 1e-4))), 3.0);
    // pow() は底が負だと未定義なので、二乗は掛け算で書く
    vec3 ring = (vec3(r) - vec3(0.44, 0.46, 0.48)) * 28.0;
    vec3 halo = exp(-ring * ring);
    col += halo * side * 0.08;

    gl_FragColor = vec4(col * uIntensity * vVisible, 1.0);
  }
`;

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export interface LensFlareOptions {
  /** 太陽の方向（正規化済み） */
  sunDirection: THREE.Vector3;
  /** フレアの色 */
  tint: THREE.ColorRepresentation;
  /** 全体の強さ */
  intensity: number;
  /** 遮蔽判定に使うシーンの深度 */
  depth: () => THREE.Texture | null;
}

/**
 * 太陽によるレンズフレアを入力に加算で描く。
 * 太陽が建物や馬に隠れると深度で判定して弱まり、画面外でも縁に近ければうっすら残る。
 */
export class LensFlarePass extends Pass {
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly sunDirection: THREE.Vector3;
  private readonly sunNdc = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly intensity: number;
  /** 天気による強さの倍率（曇り空では太陽が隠れてフレアはほとんど出ない） */
  private intensityScale = 1;
  private readonly depth: () => THREE.Texture | null;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    options: LensFlareOptions
  ) {
    super();
    // 加算なので入力を読む必要がなく、バッファの入れ替えも不要
    this.needsSwap = false;
    this.sunDirection = options.sunDirection.clone().normalize();
    this.intensity = options.intensity;
    this.depth = options.depth;
    this.material = new THREE.ShaderMaterial({
      vertexShader: FLARE_VERTEX,
      fragmentShader: FLARE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      // 色だけ足し込み、アルファは入力のまま残す
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      uniforms: {
        tDepth: { value: null },
        uSun: { value: new THREE.Vector2() },
        uAspect: { value: 1 },
        uIntensity: { value: 0 },
        uTint: { value: new THREE.Color(options.tint) },
      },
    });
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const strength = this.sunStrength() * this.intensityScale;
    const depth = this.depth();
    if (strength <= 0.001 || !depth) return;
    const u = this.material.uniforms;
    u.tDepth.value = depth;
    u.uSun.value.set(this.sunNdc.x * 0.5 + 0.5, this.sunNdc.y * 0.5 + 0.5);
    u.uAspect.value = this.camera.aspect;
    u.uIntensity.value = this.intensity * strength;
    // 入力に足し込むので、描画前の自動クリアを止める
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(readBuffer);
    this.quad.render(renderer);
    renderer.autoClear = autoClear;
  }

  setIntensityScale(scale: number) {
    this.intensityScale = scale;
  }

  /** 太陽が画面のどこにあるかを求め、画面外へ出るほど弱める（0..1） */
  private sunStrength(): number {
    this.camera.getWorldDirection(this.forward);
    const facing = this.forward.dot(this.sunDirection);
    // 真横より後ろでは投影が破綻するので、その前に消しておく
    if (facing <= 0.2) return 0;
    this.sunNdc.copy(this.sunDirection).multiplyScalar(1000).add(this.camera.position).project(this.camera);
    const edge = Math.max(Math.abs(this.sunNdc.x), Math.abs(this.sunNdc.y));
    return (1 - smoothstep(1.0, 1.7, edge)) * smoothstep(0.2, 0.45, facing);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}

// ----- モーションブラーと被写界深度 -----
// The spiral and shutter strata are constant for the entire pass. Only
// the rotation of the pupil and the sub-stratum time vary per pixel.
function aperturePattern(samples: number) {
  const pattern = new Float32Array(samples * 4);
  for (let i = 0; i < samples; i++) {
    const radius = Math.sqrt((i + 0.5) / samples);
    pattern.set(
      [radius * Math.cos(i * 2.39996), radius * Math.sin(i * 2.39996), radius, (((i * 7) % samples) + 0.5) / samples],
      i * 4
    );
  }
  return pattern;
}

const BLUR_FRAGMENT = (samples: number) => /* glsl */ `
  uniform vec4 uAperture[${samples}];
  uniform sampler2D tColor;
  uniform highp sampler2D tDepth;
  uniform mat4 uProjectionInverse;
  uniform mat4 uCameraWorld;
  uniform mat4 uPrevViewProjection;
  uniform vec3 uCameraPos;
  uniform vec3 uFieldMin;
  uniform vec3 uFieldMax;
  uniform float uRunnerFloor;
  uniform int uCount;
  uniform vec4 uRunner[${MAX_HORSES}];
  uniform vec4 uDelta[${MAX_HORSES}];
  ${LIMB_TRAVEL}
  uniform float uShutter;
  uniform float uPanShutter;
  uniform float uTracking;
  uniform float uMaxMotion;
  uniform float uFocusDistance;
  uniform float uFocusRange;
  uniform float uCocScale;
  uniform float uMaxCoc;
  uniform float uAspect;
  varying vec2 vUv;

  ${LIVE_RESOLVE}

  vec3 worldAt(vec2 uv, float depth) {
    vec4 view = uProjectionInverse * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    return (uCameraWorld * vec4(view.xyz / view.w, 1.0)).xyz;
  }

  // 距離は光軸に沿って測る。画面端でも同じ奥行きの馬にはピントが合う。
  float cocAt(float depth) {
    float invZ = uProjectionInverse[2][3] * (2.0 * depth - 1.0) + uProjectionInverse[3][3];
    float defocus = abs(1.0 - uFocusDistance * invZ);
    // 薄レンズでは、合焦面を挟んで同じ距離だけ離れても手前の方が大きくぼける。
    if (uCocScale > 0.0) {
      // 競馬場を横切る望遠のときだけ、馬群の奥に見える細い枝や瓦の
      // 像に大気の揺らぎが重なる。角度の広がりを画面高に換算する。
      float behind = 1.0 - uFocusDistance * invZ;
      float air = smoothstep(200.0, 320.0, uFocusDistance) * smoothstep(0.02, 0.23, behind);
      float spread = 0.000048 * air / uProjectionInverse[1][1];
      return min(uMaxCoc, length(vec2(uCocScale * defocus, spread)));
    }
    float outside = max(0.0, defocus - uFocusRange * invZ);
    // A defocused point grows approximately linearly with the difference
    // in reciprocal depth. Ease only at the edges of the focus band.
    return uMaxCoc * min(1.0, 1.72 * outside) * smoothstep(0.0, 0.078, outside);
  }

  // 馬ごとの向きに沿って軌跡を戻す。間を透かして見える芝やラチは
  // カメラのパンだけで流れ、コーナーや追い越しでも各馬の速度は独立する。
  vec3 runnerTravel(vec3 world, inout float runner, inout float distal, inout vec3 correction) {
    if (uCount == 0 || any(lessThan(world, uFieldMin)) || any(greaterThan(world, uFieldMax))) return vec3(0.0);
    // 馬群の箱の大半は馬場。どの馬の足元よりも低い画素は、下の高さの判定を 1 頭も通らない。
    if (world.y <= uRunnerFloor) return vec3(0.0);
    for (int i = 0; i < ${MAX_HORSES}; ++i) {
      if (i >= uCount) break;
      vec3 p = world - uRunner[i].xyz;
      if (p.y <= 0.025 || p.y >= 2.95) continue;
      vec2 axis = vec2(uRunner[i].w, uDelta[i].w);
      float along = dot(p.xz, axis);
      vec2 d = p.xz - axis * clamp(along, -2.10, 2.10);
      float side = dot(d, d);
      if (side < 0.44) {
        runner = 1.0;
        float mask = (1.0 - smoothstep(0.25, 0.44, side)) * smoothstep(0.025, 0.092, p.y);
        vec3 travel = uDelta[i].xyz;
        float weight = smoothstep(0.91, 1.18, p.y);
        if (weight < 1.0 && side < 0.20) {
          travel += limbTravel(i, p, distal, correction) * (1.0 - weight);
          correction *= (1.0 - weight) * mask;
          distal *= 1.0 - weight;
        }
        if (weight > 0.0) travel += upperTravel(i, p, along) * weight;
        return travel * mask;
      }
    }
    return vec3(0.0);
  }

  // A planted hoof moves across the sensor with the ground. In flight it
  // can cross the same patch of grass in the opposite direction. A shutter
  // gather on the turf alone clips both trails at the current silhouette.
  // Use that gather to locate a nearby leg, then integrate only the part
  // of its own path that actually passes in front of this pixel.
  vec3 passingFoot(vec3 ground, vec3 hit, float depth, float pixel) {
    vec3 point = worldAt(hit.xy, hit.z);
    float runner = 0.0, distal = 0.0;
    vec3 correction = vec3(0.0);
    vec3 travel = runnerTravel(point, runner, distal, correction);
    if (distal <= 0.0) return ground;
    vec4 past = uPrevViewProjection * vec4(point - travel - correction, 1.0);
    vec2 path = (hit.xy - 0.5 - 0.5 * past.xy / past.w) * mix(uShutter, uPanShutter, distal);
    float span = length(path * vec2(uAspect, 1.0));
    if (span < 2.0 * pixel) return ground;
    path *= min(1.0, uMaxMotion / span);
    vec4 light = vec4(0.0);
    const int taps = ${samples >= 16 ? 12 : 6};
    for (int i = 0; i < taps; ++i) {
      float t = (float(i) + 0.5) / float(taps) - 0.5;
      vec2 at = vUv + path * t;
      vec4 sampleColor = texture2D(tColor, at);
      if (sampleColor.a >= 1.0 || texture2D(tDepth, at).x >= depth) continue;
      light += vec4(sampleColor.rgb, 1.0) * (1.0 - sampleColor.a);
    }
    float amount = distal * smoothstep(2.0, 5.0, span / pixel);
    return ground + (light.rgb - ground * light.a) * (amount / float(taps));
  }

  vec4 railLight(vec2 uv, float depth) {
    vec4 tap = texture2D(tColor, uv);
    if (tap.a <= 1.0 || texture2D(tDepth, uv).r >= depth) return vec4(0.0);
    return vec4(tap.rgb, 1.0) * clamp(tap.a - 1.0, 0.0, 1.0);
  }

  // The tracked horse may barely move on the sensor while a foreground
  // upright sweeps across it. Sample that separate exposure on the horse
  // side of the silhouette; the near side is already gathered below.
  // Alpha in the first pass tags rails, including partial MSAA coverage.
  vec3 passingRail(vec3 subject, vec3 world, float depth, float width) {
    vec4 fixedClip = uPrevViewProjection * vec4(world, 1.0);
    float sweep = 1.0 + 0.23 * uTracking;
    vec2 pan = (vUv - 0.5 - 0.5 * fixedClip.xy / fixedClip.w) * (sweep * uPanShutter);
    float span = length(pan * vec2(uAspect, 1.0));
    pan *= min(1.0, sweep * uMaxMotion / max(span, 1e-5));
    // Even a rail *inside* the depth of field moves across the subject.
    // A zero circle of confusion must not reject the shutter samples.
    const int taps = ${samples >= 16 ? 8 : 4};
    vec4 light = vec4(0.0);
    // On a fast pan the pupil must not bunch up the shutter samples
    // along the path. Spread them across the post instead.
    vec2 filmPan = pan * vec2(uAspect, 1.0);
    float pixels = length(filmPan) * float(textureSize(tColor, 0).y);
    float fast = smoothstep(0.75, 2.5, pixels / float(taps));
    vec2 axis = filmPan / max(1e-6, length(filmPan));
    vec2 last = vUv;
    vec4 previous = vec4(0.0);
    for (int i = 0; i < taps; i++) {
      float f = float(i);
      float t = (f + 0.5) / float(taps) - 0.5;
      float angle = 2.4 * min(f, float(taps - 1) - f);
      vec2 disc = vec2(cos(angle), sin(angle)) * (sign(t) * width);
      disc -= axis * (fast * dot(disc, axis));
      vec2 at = vUv + t * pan + disc / vec2(uAspect, 1.0);
      vec4 tap = railLight(at, depth);
      // Refine the interval where the edge crosses the runner. On a
      // uniform surface the trapezoid is exact; no extra reads there.
      if (i > 0 && fast > 0.0 && abs(previous.a - tap.a) > 0.025) {
        vec4 mid = railLight(0.5 * (last + at), depth);
        light += 0.5 * fast * (mid - 0.5 * (tap + previous));
      }
      light += tap;
      last = at;
      previous = tap;
    }
    return subject + (light.rgb - subject * light.a) / float(taps);
  }

  void main() {
    float depth = texture2D(tDepth, vUv).x;
    vec3 world = worldAt(vUv, depth);
    bool sky = depth >= 1.0;
    vec4 scene = texture2D(tColor, vUv);
    // Rails carry coverage above 1 in the HDR scene's alpha (rails.ts).
    // A post can be inside the runner capsule but never moves with it.
    float rail = clamp(scene.a - 1.0, 0.0, 1.0);
    float runner = 0.0, distal = 0.0;

    // 動きのベクトル: 今の位置を 1 フレーム前のカメラで写した位置との差。
    // 空は無限遠なので、方向だけを写す（w = 0）
    vec4 prevClip;
    vec3 correction = vec3(0.0);
    if (sky) {
      prevClip = uPrevViewProjection * vec4(normalize(world - uCameraPos), 0.0);
    } else {
      vec3 travel = rail > 0.5 ? vec3(0.0) : runnerTravel(world, runner, distal, correction);
      prevClip = uPrevViewProjection * vec4(world - travel, 1.0);
    }
    vec2 prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
    // Keep reprojection geometrically exact. Only adjust the exposure
    // footprint: retain detail in distant trees and let nearby posts sweep
    // through more of the frame, leaving horse and rider motion intact.
    float invZ = uProjectionInverse[2][3] * (2.0 * depth - 1.0) + uProjectionInverse[3][3];
    float viewZ = 1.0 / invZ;
    float relative = uFocusDistance * invZ;
    // Vary continuously through the ground behind each post, or a narrow
    // dark fringe remains where the moving tube meets the turf.
    float foreground = smoothstep(0.82, 1.14, relative);
    float distant = 1.0 - smoothstep(0.44, 0.91, relative);
    float span = 1.0 + uTracking * (1.0 - runner) * (0.23 * foreground - 0.16 * distant);
    float duration = mix(uShutter, uPanShutter, max(1.0 - runner, distal));
    // Keep the exact previous coordinates for history. Only the shutter
    // follows the instantaneous direction of the accelerating limb.
    vec2 shutterUv = prevUv;
    if (any(notEqual(correction, vec3(0.0)))) {
      vec4 past = prevClip - uPrevViewProjection * vec4(correction, 0.0);
      shutterUv = 0.5 + 0.5 * past.xy / past.w;
    }
    vec2 velocity = (vUv - shutterUv) * (duration * span);
    float motion = length(velocity * vec2(uAspect, 1.0));
    float limit = uMaxMotion * span;
    velocity *= min(1.0, limit / max(motion, 1e-5));
    motion = min(motion, limit);

    float coc = cocAt(depth);
    // A small aperture footprint softens adjacent in-focus rails on both
    // sides of the occlusion boundary, including cuts onto a long lens.
    float pixel = 1.0 / float(textureSize(tColor, 0).y);
    float railSpread = min(uMaxCoc * 0.115, 1.35 * pixel);
    // A hoof strikes and rolls rather than translating rigidly. Give
    // a fast toe a narrow cross-track footprint over the exposure.
    coc = max(coc, distal * min(0.12 * motion, 1.45 * pixel));
    // The run-out portrait dials back the pan but rails still cross
    // the frame. Expose both sides of each rail as soon as motion resumes.
    bool raceExposure = uCount > 0 && uPanShutter > 0.0;
    coc = max(coc, rail * float(raceExposure) * railSpread);
    vec3 center = scene.rgb;
    // ぶれもぼけもほとんどない所は、そのまま出す（大半のピクセルはここで終わるので軽い）
    float footprint = max(motion * 0.5, coc) / pixel;
    bool passing = raceExposure && runner > 0.0;
    if (footprint < 0.46) {
      if (passing) center = passingRail(center, world, depth, railSpread);
      gl_FragColor = resolveExposure(center, viewZ, prevUv, prevClip.w, motion, runner);
      return;
    }

    // 動きの線に沿った点と、ぼけの円の中の点を一緒に拾って平均する（黄金角で円の中に均等に散らす）
    // With the same pupil at every pixel, a moving white rail leaves a
    // row of equally spaced copies. Interleave the pupil and shutter
    // samples across neighbours. Keep the pattern fixed in sensor space
    // so paused backgrounds and locked off shots never shimmer.
    float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    // Near focus a full turn of the pupil between adjacent pixels leaves
    // a mesh pattern on moving hooves and narrow posts. Keep the shutter
    // strata nearly uniform here and open up the jitter for distant bokeh.
    float defocus = smoothstep(0.5, 3.5, coc / pixel);
    float rotation = 6.2831853 * mix(0.5, noise, 0.14 + 0.86 * defocus);
    float stride = motion / (pixel * ${samples}.0);
    float wide = (1.0 - runner) * smoothstep(0.82, 2.05, stride);
    float jitter = (noise - 0.5) * max(0.12 + 0.56 * defocus, 0.43 * wide) / ${samples}.0;
    vec2 rot = vec2(cos(rotation), sin(rotation));
    mat2 pupil = mat2(rot, vec2(-rot.y, rot.x));
    // For a long streak, sample the aperture mainly across its width.
    // Jitter along the path would clump several shutter times together.
    vec2 axis = velocity * vec2(uAspect, 1.0) / max(motion, 0.00001);
    float streak = smoothstep(2.0, 8.0, motion / max(pixel, coc));
    // Transform both pupil axes once. All shutter strata use the same
    // ellipse, film aspect and depth conversion at this pixel.
    vec2 squeeze = axis * (streak * 0.94);
    vec2 film = vec2(coc / uAspect, coc);
    pupil[0] = (pupil[0] - squeeze * dot(pupil[0], axis)) * film;
    pupil[1] = (pupil[1] - squeeze * dot(pupil[1], axis)) * film;
    float depthScale = 2.0 * uProjectionInverse[2][3] * uFocusDistance * uFocusDistance;
    float weightSum = mix(1.0, 0.14, smoothstep(0.65, 3.2, footprint));
    vec3 sum = center * weightSum;
    vec3 foot = vec3(0.0);
    float best = 0.0;
    bool track = raceExposure && rail == 0.0 && runner == 0.0 && motion > 2.0 * pixel;
    // The reflection on an upright can be narrower than a shutter
    // interval. Detect it on either end of the streak too, or half the
    // stripes remain over the grass. Leave the runner to passingRail.
    float refine = float(raceExposure) * (1.0 - runner) * smoothstep(0.88, 1.75, stride)
      * (1.0 - smoothstep(1.5, 3.0, coc / pixel));
    if (refine > 0.0 && rail < 1.0) {
      vec2 edge = velocity * 0.42;
      float coverage = max(texture2D(tColor, vUv - edge).a, texture2D(tColor, vUv + edge).a);
      refine *= max(rail, clamp(coverage - 1.0, 0.0, 1.0));
    }
    // Two samples at the quarters of the interval, opposite each other
    // on the pupil. Half the radius gives the variance of a uniform disc
    // across the pan. Balance the offsets even at partial coverage.
    vec2 railPair = velocity * (0.25 / ${samples}.0) - vec2(-axis.y / uAspect, axis.x) * (0.5 * coc);
    float balance = refine / (2.0 - refine);
    jitter *= 1.0 - refine;
    // A fixed camera panning across the course carries the clock, its
    // supports and the distant hedge together. The aperture still
    // separates depths when its circle dominates the shutter sweep.
    float pan = raceExposure && runner == 0.0 ? smoothstep(0.5, 2.5, motion / max(pixel, coc)) : 0.0;
    for (int i = 0; i < ${samples}; i++) {
      vec4 stratum = uAperture[i];
      // Decouple pupil radius from shutter time: a growing spiral along a
      // pan smears one side of the highlight and leaves the other sharp.
      float along = stratum.w - 0.5 + jitter;
      float radius = stratum.z * coc;
      vec2 offset = velocity * along + mix(pupil * stratum.xy, -railPair, balance);
      vec2 sampleUv = clamp(vUv + offset, vec2(0.001), vec2(0.999));
      float sampleDepth = texture2D(tDepth, sampleUv).x;
      vec4 tap = texture2D(tColor, sampleUv);
      if (refine > 0.0) {
        vec3 other = texture2D(tColor, vUv + velocity * along + railPair).rgb;
        tap.rgb = mix(tap.rgb, other, 0.5 * refine);
      }
      // 手前にあるピントの合ったもの（馬など）が、奥のぼけた背景へにじみ出さないようにする
      float weight = 1.0;
      float dz = (sampleDepth - depth) * depthScale;
      if (track && tap.a < 1.0 && dz > 0.0) {
        // A bilinear sliver may carry the depth of the grass. Prefer a
        // sample well inside the leg, then the nearest one in time.
        float confidence = smoothstep(0.28, 0.93, 1.0 - tap.a) * (1.0 - abs(along));
        if (confidence > best) {
          foot = vec3(sampleUv, sampleDepth);
          best = confidence;
        }
        // Do not count an in-focus leg a second time along the pan.
        weight = tap.a;
      }
      if (dz > 0.4) {
        // Also reject sharp foreground edges when the background is panning
        // inside the focus plane. Ignore sub-metre changes along the track.
        float occlusion = smoothstep(0.4, 1.6, dz);
        float sampleCoc = cocAt(sampleDepth);
        float blur = max(max(radius, abs(along) * motion), 0.00001);
        if (pan > 0.0) {
          // Only release the foreground rejection outside the field.
          // Horse and rider silhouettes keep their own exposure even
          // against a background moving several pixels per sample.
          vec3 point = worldAt(sampleUv, sampleDepth);
          if (any(lessThan(point, uFieldMin)) || any(greaterThan(point, uFieldMax))) occlusion *= 1.0 - pan;
        }
        weight *= mix(1.0, min(1.0, sampleCoc / blur), occlusion);
        // Thin supports crossing the turf expose neighbouring pixels.
        // Preserve the exclusion of sharp silhouettes on all other taps.
        float coverage = clamp(tap.a - 1.0, 0.0, 1.0);
        // Rail light on a runner is gathered on its own trajectory in
        // passingRail. Do not expose it a second time along the leg.
        weight = mix(weight, 1.0 - runner, float(raceExposure) * coverage);
      }
      sum += tap.rgb * weight;
      weightSum += weight;
    }
    vec3 exposed = mix(center, sum / weightSum, smoothstep(0.46, 0.97, footprint));
    // A toe travelling vertically can clear the horizontal pan entirely.
    // Probe across the shutter path only near the track, and let a real
    // depth hit determine the direction of the exposure.
    if (track && best < 0.54 && world.y < uFieldMax.y && motion > 5.0 * pixel) {
      vec2 across = vec2(-axis.y / uAspect, axis.x) * (0.23 * motion);
      for (int j = 0; j < 2; ++j) {
        vec2 uv = vUv + (j == 0 ? across : -across);
        float confidence = 0.57 * smoothstep(0.28, 0.93, 1.0 - texture2D(tColor, uv).a);
        if (confidence <= best) continue;
        float d = texture2D(tDepth, uv).x;
        if (d >= depth) continue;
        foot = vec3(uv, d);
        best = confidence;
      }
    }
    if (best > 0.0) exposed = mix(exposed, passingFoot(exposed, foot, depth, pixel), smoothstep(0.0, 0.54, best));
    if (passing) exposed = passingRail(exposed, world, depth, railSpread);
    // Reprojecting the old grass at this point drags a second hoof along
    // the pan. A single shutter already integrates the whole exposure.
    if (best > 0.0 || (distal > 0.0 && motion > 2.0 * pixel)) {
      gl_FragColor = vec4(exposed, viewZ);
      return;
    }
    gl_FragColor = resolveExposure(exposed, viewZ, prevUv, prevClip.w, motion, runner);
  }
`;

/**
 * 合焦面での画面の高さから、無限遠の点が作るぼけの半径を画面高比で求める。
 * 2/3型の中継用ズーム（FUJINON UA125×8）の縦画角と開放値を参考に、
 * 撮像面の高さを5.4mm、入射瞳の直径の上限を200mmとし、F2で撮る。
 * 距離・高さはメートル。解像度やフレームレートには依存しない。
 */
export function broadcastCocScale(distance: number, fieldHeight: number) {
  if (distance <= 0 || fieldHeight <= 0) return 0;
  const sensorHeight = 0.0054;
  const focalLength = (distance * sensorHeight) / (fieldHeight + sensorHeight);
  const pupil = Math.min(0.2, focalLength / 2);
  return pupil / (2 * fieldHeight);
}

export interface BlurSettings {
  /** 露光時間を 1/60 秒単位で指定する */
  shutter: number;
  /** パンで流れる背景と蹄の露光時間。省略時は被写体と同じ。 */
  panShutter?: number;
  /** 馬群を追うパンでは、手前を横切るラチと遠景の流れを分ける */
  tracking: boolean;
  /** ピントを合わせる距離（ワールド単位） */
  focusDistance: number;
  /** レース中の合焦面での画面の高さ（m）。指定すると中継レンズのぼけを使う。 */
  fieldHeight?: number;
  /** 掲示板・パドックなどでピントを保つ範囲の半幅（m） */
  focusRange?: number;
  /** 一番ぼけたときの半径（画面の高さに対する割合） */
  maxCoc: number;
}

/** 遅い機械で使う版の点の数 */
const LIGHT_SAMPLES = 10;

const blurMaterial = (samples: number, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: BLUR_FRAGMENT(samples),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...uniforms,
      uAperture: { value: aperturePattern(samples) },
      uMaxMotion: { value: samples >= 16 ? 0.033 : 0.024 },
    },
  });

/**
 * カメラの動きによるモーションブラーと、被写界深度のぼけ。
 * 深度からワールド座標を求め、1 フレーム前のカメラで写した位置との差で、ぶれの向きと長さを出す。
 * 馬ごとに前回の描画から進んだ距離を差し引く。
 */
export class CinematicBlurPass extends Pass {
  private readonly material: THREE.ShaderMaterial;
  /** 点を減らした版。点の並びと軌跡の長さのほかは、元の版と uniform を共有する */
  private light: THREE.ShaderMaterial | null = null;
  private lightState: "compiling" | "compiled" | "ready" = "compiling";
  private readonly quad: FullScreenQuad;
  private readonly prevViewProjection = new THREE.Matrix4();
  private readonly viewProjection = new THREE.Matrix4();
  private hasPrevious = false;
  private readonly positions = Array.from({ length: MAX_HORSES }, () => new THREE.Vector4());
  private readonly previous = this.positions.map(() => new THREE.Vector3());
  private readonly travel = this.positions.map(() => new THREE.Vector4());
  private readonly limbs = new LimbMotion();
  private elapsed = 0;
  private shutter = 0;
  private panShutter = 0;
  private tracking = false;
  private readonly sampling = new LiveSampling();
  temporalSampling = false;
  /** 拾う点の数。減らした版は、用意ができるまで元の版で代える */
  samples: number;
  /** 減らした版を用意してよいか。シェーダーを作るので、レースの外でだけ立てる */
  preparesLight = false;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly depth: THREE.Texture,
    private readonly fullSamples: number
  ) {
    super();
    this.samples = fullSamples;
    this.material = blurMaterial(fullSamples, {
      tHistory: { value: null },
      uHasHistory: { value: false },
      tColor: { value: null },
      tDepth: { value: null },
      uProjectionInverse: { value: new THREE.Matrix4() },
      uCameraWorld: { value: new THREE.Matrix4() },
      uPrevViewProjection: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uFieldMin: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
      uFieldMax: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
      uRunnerFloor: { value: -1e9 },
      uCount: { value: 0 },
      uRunner: { value: this.positions },
      uDelta: { value: this.travel },
      uLimbs: { value: this.limbs.texture },
      uShutter: { value: 0.5 },
      uPanShutter: { value: 0.5 },
      uTracking: { value: 0 },
      uFocusDistance: { value: 20 },
      uFocusRange: { value: 8 },
      uCocScale: { value: 0 },
      uMaxCoc: { value: 0 },
      uAspect: { value: 1 },
    });
    this.quad = new FullScreenQuad(this.material);
  }

  /** ピントとシャッター（毎フレーム、カメラのカットに合わせて変える） */
  setSettings(settings: BlurSettings) {
    const u = this.material.uniforms;
    this.shutter = settings.shutter;
    this.panShutter = settings.panShutter ?? settings.shutter;
    this.tracking = settings.tracking;
    u.uFocusDistance.value = settings.focusDistance;
    u.uFocusRange.value = Math.max(0.5, settings.focusRange ?? 0);
    u.uCocScale.value = broadcastCocScale(settings.focusDistance, settings.fieldHeight ?? 0);
    u.uMaxCoc.value = settings.maxCoc;
  }

  setRunners(horses: readonly MovingHorse[], dt: number) {
    const u = this.material.uniforms;
    const count = Math.min(horses.length, MAX_HORSES);
    if (u.uCount.value !== count) this.markCut();
    u.uCount.value = count;
    this.elapsed += dt;
    if (count === 0) return;
    const min: THREE.Vector3 = u.uFieldMin.value.setScalar(Infinity);
    const max: THREE.Vector3 = u.uFieldMax.value.setScalar(-Infinity);
    for (let i = 0; i < count; i++) {
      const { position: p, rotation } = horses[i].root;
      this.positions[i].set(p.x, p.y, p.z, Math.cos(rotation.y));
      this.travel[i].w = -Math.sin(rotation.y);
      this.limbs.pose(i, horses[i]);
      min.min(p);
      max.max(p);
    }
    // シェーダーは 0.025 以下を捨てる。単精度の丸めで馬に当たる画素まで落とさないよう、わずかに低く取る。
    u.uRunnerFloor.value = min.y + 0.0249;
    min.addScalar(-2.8);
    max.addScalar(3);
  }

  /** 前の映像は捨てる。連続した走行中だけ、新しい撮影台から見た直前の構図で露光を始める。 */
  markCut(incoming?: THREE.PerspectiveCamera) {
    this.sampling.reset();
    if (incoming && this.hasPrevious && this.elapsed === 0) {
      this.prevViewProjection.multiplyMatrices(incoming.projectionMatrix, incoming.matrixWorldInverse);
      return;
    }
    this.hasPrevious = false;
    this.elapsed = 0;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    this.viewProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const u = this.material.uniforms;
    if (!this.hasPrevious) {
      // Camera and subject must both start at rest in the new shot.
      this.prevViewProjection.copy(this.viewProjection);
    }
    // Compare rendered poses, even when several simulation steps occurred
    // between frames. Keep the same exposure time at 30, 60 and 120 Hz.
    for (let i = 0; i < u.uCount.value; i++) {
      const p = this.positions[i],
        prev = this.previous[i],
        delta = this.travel[i];
      if (!this.hasPrevious) prev.set(p.x, p.y, p.z);
      delta.set(p.x - prev.x, p.y - prev.y, p.z - prev.z, delta.w);
      prev.set(p.x, p.y, p.z);
    }
    this.limbs.expose(u.uCount.value, this.hasPrevious, this.elapsed);
    this.sampling.begin(writeBuffer.width, writeBuffer.height, this.temporalSampling && !this.renderToScreen);
    u.tHistory.value = this.sampling.previous ?? null;
    u.uHasHistory.value = this.hasPrevious && !!this.sampling.previous && this.elapsed > 0 && this.elapsed < 0.065;
    const scale = this.hasPrevious ? 1 / Math.max(0.5, this.elapsed * 60) : 0;
    u.uShutter.value = this.shutter * scale;
    u.uPanShutter.value = this.panShutter * scale;
    u.uTracking.value = this.tracking && this.hasPrevious && u.uCount.value > 0 ? 1 : 0;
    this.elapsed = 0;
    u.tColor.value = readBuffer.texture;
    u.tDepth.value = this.depth;
    u.uProjectionInverse.value.copy(this.camera.projectionMatrixInverse);
    u.uCameraWorld.value.copy(this.camera.matrixWorld);
    u.uPrevViewProjection.value.copy(this.prevViewProjection);
    u.uCameraPos.value.setFromMatrixPosition(this.camera.matrixWorld);
    u.uAspect.value = this.camera.aspect;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.preparesLight && this.fullSamples > LIGHT_SAMPLES) this.prepareLight(renderer);
    const light = this.samples < this.fullSamples && this.lightState === "ready" ? this.light : null;
    this.quad.material = light ?? this.material;
    this.quad.render(renderer);
    this.sampling.save(renderer);
    this.prevViewProjection.copy(this.viewProjection);
    this.hasPrevious = true;
  }

  /**
   * コンパイルは裏で進み、その間も元の版で描ける。最初の描画にも uniform の問い合わせが残るので、
   * できあがったら元の版の下に一度だけ描き、カットで切り替えるフレームに持ち越さない。
   */
  private prepareLight(renderer: THREE.WebGLRenderer) {
    if (!this.light) {
      this.light = blurMaterial(LIGHT_SAMPLES, this.material.uniforms);
      // 全画面の三角形と同じプログラムになるよう、位置だけを持つ形で作る。
      const triangle = new THREE.BufferGeometry();
      triangle.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
      void renderer.compileAsync(new THREE.Mesh(triangle, this.light), this.camera).then(() => {
        this.lightState = "compiled";
      });
    } else if (this.lightState === "compiled") {
      this.quad.material = this.light;
      this.quad.render(renderer);
      this.lightState = "ready";
    }
  }

  dispose() {
    this.limbs.texture.dispose();
    this.sampling.dispose();
    this.material.dispose();
    this.light?.dispose();
    this.quad.dispose();
  }
}

// ----- 画面の上に重ねる文字（馬名のラベル） -----

/**
 * 指定したレイヤーのものだけを、ポストプロセスの途中の画像の上に重ねて描く。
 * 馬名のラベルはシーン本体と一緒に描くと霧・ぶれ・ぼけ・ブルームがかかって読みにくいので、それらの後から描く
 */
export class LayerOverlayPass extends Pass {
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly layer: number
  ) {
    super();
    // 入力の上に描き足すだけなので、バッファは入れ替えない
    this.needsSwap = false;
  }

  render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const mask = this.camera.layers.mask;
    const autoClear = renderer.autoClear;
    // 影はシーン本体を描いたときに更新済み。ここでもう一度影を描かない
    const shadowAuto = renderer.shadowMap.autoUpdate;
    this.camera.layers.set(this.layer);
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(readBuffer);
    renderer.render(this.scene, this.camera);
    renderer.shadowMap.autoUpdate = shadowAuto;
    renderer.autoClear = autoClear;
    this.camera.layers.mask = mask;
  }
}

// ----- 映画風の画づくり -----

const CINEMA_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform highp sampler2D tDepth;
  uniform mat4 uProjectionInverse;
  uniform float uFocus;
  uniform float uBacklight;
  uniform float uStandShade;
  uniform float uIrisLift;
  uniform float uAmount;
  uniform bool uBroadcast;
  uniform float uAspect;
  varying vec2 vUv;

  // Standard zoom lenses resolve broad, low-contrast features on a coat
  // better than single-pixel glints. Keep the grain and the muscle tones
  // separate: a one-pixel sharpening kernel alone exaggerates aliasing.
  const vec3 weights = vec3(0.2126, 0.7152, 0.0722);
  vec4 neighbours(vec2 span) {
    return vec4(dot(texture2D(tDiffuse, vUv + vec2(span.x, 0.0)).rgb, weights),
                dot(texture2D(tDiffuse, vUv - vec2(span.x, 0.0)).rgb, weights),
                dot(texture2D(tDiffuse, vUv + vec2(0.0, span.y)).rgb, weights),
                dot(texture2D(tDiffuse, vUv - vec2(0.0, span.y)).rgb, weights));
  }

  float relief(float y, vec4 sampleY) {
    vec4 c = (y - sampleY) / (0.065 + y + sampleY);
    // A tap across the silhouette must contribute neither a dark line
    // on the bright side nor a bright line along the shaded shoulder.
    vec4 same = 1.0 - smoothstep(vec4(0.11), vec4(0.37), abs(c));
    return 0.25 * dot(c, same);
  }

  void main() {
    vec2 centered = vUv - 0.5;
    // Keep white rails and silks achromatic. Grade in linear light, retaining
    // detail under the horse and rolling off highlights before the ACES pass.
    vec3 color = texture2D(tDiffuse, vUv).rgb;
    float luma = dot(color, weights);
    // Recover fine detail lost to the lens and bloom. Work on luminance
    // only, and fade the correction away at high-contrast edges (rails,
    // silhouettes and specular glints) rather than giving them a dark halo.
    vec2 px = 1.0 / vec2(textureSize(tDiffuse, 0));
    vec4 nearY = neighbours(px);
    float local = dot(nearY, vec4(0.25));
    bool live = uBroadcast && uFocus > 0.0;
    float contrast = (luma - local) / (0.025 + luma + local);
    // Only a light or dark sample outside *all four* neighbours is a
    // candidate. A continuous strand, rail or shadow has support on at
    // least one side, even with the direction of the pan reversed.
    vec2 low = min(nearY.xy, nearY.zw), high = max(nearY.xy, nearY.zw);
    float supported = clamp(luma, min(low.x, low.y), max(high.x, high.y));
    float speck = smoothstep(0.10, 0.47, abs(luma - supported) / (0.048 + luma + supported));
    float textureGain = 1.0 - smoothstep(0.10, 0.34, abs(contrast));
    float diffuse = 0.0;
    if (live) {
      float depth = texture2D(tDepth, vUv).r;
      float invZ = uProjectionInverse[2][3] * (2.0 * depth - 1.0) + uProjectionInverse[3][3];
      diffuse = smoothstep(0.095, 0.34, abs(1.0 - uFocus * invZ));
      // Recombine the interleaved aperture samples on each side of the
      // focal plane. Subpixel offsets give a separable 3x3 tent using
      // four bilinear fetches. Limit cross-talk at occluding edges.
      if (diffuse > 0.0) {
        vec2 halfPx = px * 0.58;
        vec3 tent = texture2D(tDiffuse, vUv + halfPx).rgb + texture2D(tDiffuse, vUv - halfPx).rgb
                  + texture2D(tDiffuse, vUv + vec2(halfPx.x, -halfPx.y)).rgb
                  + texture2D(tDiffuse, vUv - vec2(halfPx.x, -halfPx.y)).rgb;
        float edge = smoothstep(0.13, 0.45, abs(contrast));
        // A sliver of sky between moving hairs has sky depth. Its large
        // contrast used to bypass the filter exactly where it was needed.
        color = mix(color, 0.25 * tent, diffuse * mix(0.87 - 0.73 * edge, 1.0, speck));
      }
    }
    float gain = 2.25 * contrast * textureGain;
    if ((!uBroadcast || uFocus > 0.0) && diffuse < 1.0) {
      vec2 slope = nearY.xz - nearY.yw;
      float strength = length(slope);
      float edge = smoothstep(0.18, 0.76, strength / (0.038 + local + luma));
      float fine = smoothstep(0.13, 0.40, abs(contrast));
      if (edge > 0.0 || fine > 0.0) {
        // Integrate along the contour, not across the whole picture.
        // Only a narrow fraction of a pixel crosses the edge. Keep the
        // original chroma on isolated threads, reins and coloured silks.
        vec2 tangent = vec2(-slope.y, slope.x) / max(strength, 0.00001);
        vec2 span = px * tangent * 1.16;
        vec3 line = 0.5 * (texture2D(tDiffuse, vUv + span).rgb + texture2D(tDiffuse, vUv - span).rgb);
        float lineY = dot(line, weights);
        float continuity = 1.0 - smoothstep(0.17, 0.49, abs(lineY - luma) / (lineY + luma + 0.042));
        color = mix(color, line, edge * (0.16 + 0.46 * continuity));
        // Thin hairs and diagonals can nearly disappear between samples.
        // Estimate coverage in perceptual light so a bright sky beside
        // the mane does not wash out the dark half of the contour.
        float centerY = sqrt(0.006 + luma);
        vec4 ring = sqrt(max(vec4(0.006), nearY + 0.006));
        float ringY = dot(ring, vec4(0.25));
        // Three or four neighbours on the same side of a large
        // luminance step indicate a subpixel tip, not a broad contour.
        // Keep long, unbroken edges sharp while integrating those tips.
        vec4 polarity = (ring - centerY) / (ring + centerY);
        float isolated = abs(dot(clamp(polarity * 6.0, -1.0, 1.0), vec4(0.25)));
        float tip = smoothstep(0.48, 0.91, isolated);
        float cover = clamp(ringY / centerY - 1.0, -0.67, 1.16);
        float blend = 0.21 * edge + 0.23 * fine + 0.26 * tip;
        float response = 1.0 + mix(blend, 0.87, speck * tip) * cover;
        color *= response * response;
      }
      float radius = clamp(0.0041 / px.y, 2.4, 8.0);
      vec4 surround = neighbours(px * radius);
      // A small amount of light scatters across the image of a bright
      // object. Use the same footprint as the detail pass. A single
      // hot pixel should not put a second outline on the horse.
      if (live) {
        float field = dot(min(surround, vec4(1.35)), vec4(0.25));
        float spill = mix(local, field, 0.54) - luma;
        float scatter = (0.026 + 0.037 * uBacklight) * (1.0 - diffuse);
        color += vec3(1.0, 0.992, 0.978) * (scatter * clamp(spill, -0.4, 0.33));
      }
      float detail = live ? mix(0.30, 0.84, smoothstep(0.016, 0.18, luma)) : 1.14;
      gain = detail * contrast * textureGain * (1.0 - edge)
        + 1.82 * relief(luma, surround) * (1.0 - max(edge, fine));
    }
    color *= 1.0 + uAmount * gain * (1.0 - diffuse);
    luma = dot(color, weights);
    float shadow = 1.0 - smoothstep(0.035, 0.20, luma);
    float highlight = smoothstep(0.52, 2.5, luma);
    color = mix(vec3(luma), color, 1.0 + uAmount * 0.18);
    color *= 1.0 + uAmount * (shadow * 0.24 - 0.10 - highlight * 0.27);
    if (uBroadcast) {
      // Meter for a horse in open shade. Preserve the black point and
      // highlights on the sky, saddle numbers and white breeches. Ease
      // the correction away from the plane on which the operator focused.
      float shade = smoothstep(0.003, 0.046, luma) * (1.0 - smoothstep(0.29, 0.91, luma));
      // Open the iris as the pack passes under the cantilever. The
      // skylight is cooler than the fill used for a backlit run-out.
      float fill = shade * (1.0 - diffuse * 0.64);
      vec3 bounce = uBacklight * vec3(0.56, 0.49, 0.39);
      color *= vec3(1.0) + fill * max(bounce, uStandShade * vec3(0.37, 0.43, 0.54));
      // Keep the shoulder of the response smooth on pale silks and rails.
      // The red channel in particular used to clip on sunlit chestnuts.
      float peak = max(color.r, max(color.g, color.b));
      // Recover the upper stops compressed by the filmic output curve.
      // The white rail and breeches are bright diffuse reflectors. Limit
      // lift on saturated silks and leave the emissive tote alone.
      if (uFocus > 0.0) {
        float neutral = min(color.r, min(color.g, color.b)) / max(0.001, peak);
        float light = dot(color, weights);
        float shoulder = smoothstep(0.21, 0.715, light);
        float whiteGain = smoothstep(0.30, 0.93, neutral);
        float whites = 1.0 + shoulder * (0.19 + 0.81 * whiteGain);
        // Keep separation in the dark mane and roll off before the
        // sunlit grey coat loses its markings to the output curve.
        float meter = mix(0.28, 1.0, smoothstep(0.010, 0.137, light))
                    * (1.0 - 0.78 * smoothstep(0.31, 1.43, light));
        float response = whites * (1.0 + uIrisLift * meter);
        // Match white fabric and pale coats as the pack enters open shade.
        vec3 balance = vec3(1.0) + uStandShade * whiteGain * vec3(0.051, 0.004, -0.072);
        color *= response * balance;
        peak = max(color.r, max(color.g, color.b));
      }
      // The final ACES pass already rolls off the whites. Preserve the
      // slope through highlights on fabric, keeping the tote on its own curve.
      float compression = live ? 0.061 : 0.18;
      float knee = max(0.0, peak - 0.76);
      color *= (min(peak, 0.76) + knee / (1.0 + compression * knee)) / max(peak, 0.0001);
      // Compress only highly saturated highlights. A green key here also
      // changed the colour of racing caps and the tote display.
      float chroma = peak - min(color.r, min(color.g, color.b));
      float gamut = smoothstep(0.40, 1.35, chroma);
      color = mix(color, vec3(dot(color, weights)), 0.095 * gamut * highlight);
      // Cool skylight fills shadows. The warmed bounce is restricted to
      // midtones so the white balance stays neutral on white saddle numbers.
      float mids = smoothstep(0.035, 0.40, luma) * (1.0 - smoothstep(0.40, 1.3, luma));
      color *= vec3(0.972, 1.014, 1.056) + mids * vec3(0.032, 0.011, -0.019);
      // Airlight already depends on actual subject depth in DepthFogPass.
      // Keep only the lens pedestal so a cut to a longer lens doesn't
      // wash out eyes, tack and the shadows below a horse.
      color += vec3(0.0031, 0.0033, 0.0036) * shadow;
      color *= 1.0 + 0.072 * mids;
      if (uFocus > 0.0) {
        // Restore the separation of dark coats and sunlit turf that is
        // lost in the filmic output curve. Anchor the toe, roll off the
        // boost before the white rail and keep the board on its own curve.
        float y = dot(color, weights);
        float toe = smoothstep(0.005, 0.036, y) * (1.0 - smoothstep(0.045, 0.19, y));
        float body = smoothstep(0.085, 0.40, y) * (1.0 - smoothstep(0.45, 1.6, y));
        float floorRGB = min(color.r, min(color.g, color.b));
        float headroom = clamp(floorRGB / max(0.002, y), 0.0, 1.0);
        // Reintroduce colour only where no channel is near black.
        color += (color - vec3(y)) * (0.025 + 0.17 * body) * headroom;
        color *= 1.0 + 0.09 * body - 0.055 * toe;
      }
    }
    // 周辺減光（横長の画面に合わせた楕円）
    vec2 v = centered * vec2(uAspect, 1.0) / uAspect;
    float falloff = uBroadcast && uFocus > 0.0 ? 0.23 : 0.55;
    color *= 1.0 - smoothstep(0.25, 0.75, length(v) * 1.1) * falloff * uAmount;
    gl_FragColor = vec4(max(color, 0.0), 1.0);
    // Three applies these only when drawing to the display. If labels
    // follow, keep HDR linear until OutputPass has composited them.
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 色調・周辺減光をトーンマッピングの前にかける。
 * 強さ uAmount は 0 で素通し、1 で最大。レース中だけ強めて、レース前の画面はすっきりさせる
 */
export class CinemaGradePass extends Pass {
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;

  constructor(camera: THREE.PerspectiveCamera, depth: THREE.DepthTexture) {
    super();
    this.material = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: CINEMA_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: depth },
        uProjectionInverse: { value: camera.projectionMatrixInverse },
        uFocus: { value: 0 },
        uBacklight: { value: 0 },
        uStandShade: { value: 0 },
        uIrisLift: { value: 0 },
        uAmount: { value: 0 },
        uBroadcast: { value: false },
        uAspect: { value: 16 / 9 },
      },
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setAmount(
    amount: number,
    broadcast: boolean,
    focusDistance: number,
    backlight: number,
    standShade: number,
    sunshine: number
  ) {
    // Meter the field, never the passing whites in the viewfinder. Allow
    // for the long path across the infield and the stand shadow, without
    // bringing the previous camera's gain into the next shot. Even the
    // inside runner is in open shade at the line. The shader already
    // fills the shadows, so keep the iris lift below the overcast one.
    const distance = THREE.MathUtils.smoothstep(focusDistance, 92, 250);
    this.material.uniforms.uIrisLift.value =
      broadcast && focusDistance > 0
        ? 0.235 + 0.19 * distance + 0.17 * standShade + 0.095 * backlight + 0.22 * (1 - sunshine)
        : 0;
    this.material.uniforms.uFocus.value = focusDistance;
    this.material.uniforms.uBacklight.value = backlight;
    this.material.uniforms.uStandShade.value = standShade;
    this.material.uniforms.uBroadcast.value = broadcast;
    this.material.uniforms.uAmount.value = amount;
  }

  setSize(width: number, height: number) {
    this.material.uniforms.uAspect.value = width / Math.max(1, height);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}
