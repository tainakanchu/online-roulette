import * as THREE from "three";
import { DEFAULT_WIND_SPEED, gustDelay } from "./wind";

// 空・芝・ダートのシェーダーで共有するユニフォームと GLSL 関数

export interface CourseUniforms {
  uTime: { value: number };
  uWindDir: { value: THREE.Vector2 };
  /** 風の強さ（風速 3m/s を 1 とする。芝の倒れ方・木のしなりの大きさ） */
  uWindStrength: { value: number };
  /** 風下へ1ワールド単位進む時間。揺れの振幅とは別に旗や尻尾と共有する。 */
  uGustDelay: { value: number };
  /** 馬場の水分 0（良）..1（不良） */
  uWetness: { value: number };
  uSkyTop: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uSkySun: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  /** 雲の量 0（快晴）..1（一面の曇り） */
  uCloudCover: { value: number };
  /** 雲の水平移動量、時間方向の位置、直射光の減衰率。空と被写体で共有する。 */
  uCloudDrift: { value: THREE.Vector4 };
  /** 平行光源のシャドウマップが覆う幅と奥行き（m） */
  uShadowSpan: { value: THREE.Vector2 };
  uStallFrame: { value: THREE.Vector4 };
  uStallGrid: { value: THREE.Vector2 };
  /** 遠くのラチの影。コース上でラチがある区画だけに画像を割り当てる。 */
  uRailArea: { value: THREE.Vector4 };
  uRailCells: { value: THREE.DataTexture | null };
  uRailAtlas: { value: THREE.DataTexture | null };
}

/** 天気ごとの空の色。馬場状態（水分）に合わせて快晴〜曇天の間で補間する */
export const CLEAR_SKY = { top: "#1d5ccf", horizon: "#9fc8ee", cloudCover: 0.2 };
export const OVERCAST_SKY = { top: "#7e8895", horizon: "#b2b9c1", cloudCover: 0.93 };

/** 馬場の水分 0..1 から曇り具合 0..1 へ。稍重までは青空が残り、不良で一面の曇り空になるよう、ゆるやかに立ち上げる */
export const overcastAmount = (wetness: number) => Math.pow(Math.min(1, Math.max(0, wetness)), 1.5);

export const createCourseUniforms = (sunDirection: THREE.Vector3): CourseUniforms => ({
  uTime: { value: 0 },
  uWindDir: { value: new THREE.Vector2(0.86, 0.5).normalize() },
  uWindStrength: { value: 1 },
  uGustDelay: { value: gustDelay(DEFAULT_WIND_SPEED) },
  uWetness: { value: 0 },
  uSkyTop: { value: new THREE.Color(CLEAR_SKY.top) },
  uSkyHorizon: { value: new THREE.Color(CLEAR_SKY.horizon) },
  uSkySun: { value: new THREE.Color("#fff3d6") },
  uSunDir: { value: sunDirection.clone().normalize() },
  uCloudCover: { value: CLEAR_SKY.cloudCover },
  uCloudDrift: { value: new THREE.Vector4(0, 0, 0, 0) },
  uShadowSpan: { value: new THREE.Vector2() },
  uStallFrame: { value: new THREE.Vector4() },
  uStallGrid: { value: new THREE.Vector2() },
  uRailArea: { value: new THREE.Vector4(0, 0, 0, 0) },
  uRailCells: { value: null },
  uRailAtlas: { value: null },
});

export const COURSE_UNIFORMS_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindStrength;
  uniform float uGustDelay;
  uniform float uWetness;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkySun;
  uniform vec3 uSunDir;
  uniform float uCloudCover;
`;

/** 2D のハッシュとバリューノイズ（0..1） */
export const NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
`;

/** 風の強さ 0..1。風下へ流れる大きな波に、横方向のゆっくりした強弱を掛ける（芝と木で共有） */
export const WIND_GLSL = /* glsl */ `
  float windStrength(vec2 p) {
    // Travel with the gust sampled by CourseWind, even on a tailwind
    // strong enough to saturate the foliage displacement limit.
    float t = uTime - dot(p, uWindDir) * uGustDelay;
    float wave = sin(0.42 * t) + 0.58 * sin(0.79 * t + 0.9) + 0.24 * sin(0.17 * t - 1.2);
    float pulse = sign(wave) * smoothstep(0.55, 1.45, abs(wave));
    return clamp(0.44 + 0.64 * pulse + 0.045 * sin(0.74 * t + 0.9), 0.0, 1.0);
  }
`;

// 空から見た雲と地面に落ちる陰を同じ高さ・風・時刻で投影する。
export function updateCloudDrift(weather: CourseUniforms) {
  const t = weather.uTime.value;
  const offset = -0.0083 * weather.uWindStrength.value * t;
  const wind = weather.uWindDir.value;
  // 曇天時は太陽光自体が既に弱い。雲の切れ目の明暗差もなくす。
  const clear = 1 - THREE.MathUtils.smoothstep(weather.uCloudCover.value, 0.44, 0.9);
  weather.uCloudDrift.value.set(wind.x * offset, wind.y * offset, t * 0.002, 0.79 * clear);
}

// 影には広い成分だけを使い、葉や毛並みの上に細かいノイズを重ねない。
export const CLOUD_GLSL = /* glsl */ `
  uniform vec4 uCloudDrift;
  vec2 cloudPlane(vec3 origin, vec3 dir) {
    const float altitude = 360.0;
    // Only bend rays close to the horizon. Points on a ray to the
    // sun must project to the same place on the cloud layer.
    float up = dir.y + 0.12 * (1.0 - smoothstep(0.0, 0.35, dir.y));
    return (origin.xz + dir.xz * ((altitude - origin.y) / up)) / altitude + uCloudDrift.xy;
  }
  float cloudMass(vec2 plane) {
    vec2 layers = noise3(vec3(plane * 0.18, uCloudDrift.z)).rg;
    return layers.r + 0.18 * (layers.g - 0.5);
  }
`;

/** 空の色。空のドームと、濡れた馬場に映り込む空で同じ式を使う */
export const SKY_GLSL = /* glsl */ `
  vec3 skyColor(vec3 dir) {
    float h = clamp(dir.y, 0.0, 1.0);
    // 地平線のすぐ上から青くなる（地平線付近だけが白っぽい）
    vec3 col = mix(uSkyHorizon, uSkyTop, pow(h, 0.4));
    // 太陽の円盤と光輪は、雲が厚いほど隠れる
    float sun = max(dot(dir, normalize(uSunDir)), 0.0);
    float sunVisible = 1.0 - smoothstep(0.5, 0.95, uCloudCover);
    return col + uSkySun * (pow(sun, 600.0) * 4.0 * sunVisible + pow(sun, 12.0) * 0.25 * (0.3 + 0.7 * sunVisible));
  }
`;

/**
 * 濡れた芝に空を映す（フレネル反射）。gloss は 0..1。
 * 環境マップを用意せず、空のドームと同じ式で反射方向の空の色を求める
 */
export const WET_REFLECTION_GLSL = /* glsl */ `
  vec3 wetReflection(vec3 color, vec3 worldPos, vec3 worldNormal, float gloss) {
    vec3 viewDir = normalize(worldPos - cameraPosition);
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(-viewDir, worldNormal), 0.0), 5.0);
    // Along the turf, the next row of leaves screens the horizon.
    // Keep sky glints from the upward-facing facets of the wet blades.
    vec3 reflected = reflect(viewDir, worldNormal);
    float openSky = smoothstep(-0.02, 0.29, reflected.y);
    vec3 incoming = mix(color * vec3(0.76, 0.95, 0.70), skyColor(reflected), 0.16 + 0.84 * openSky);
    return mix(color, incoming, fresnel * gloss);
  }
`;

/**
 * 高さ（ワールド単位）の画面上の変化から、ワールド空間の法線 n を傾ける（Mikkelsen のバンプマッピング）。
 * 接線属性を持たない面でも使える。位置の微分は正規化しない（正規化すると凹凸の強さが距離で変わり、遠くでちらつく）
 */
export const BUMP_GLSL = /* glsl */ `
  vec3 bumpNormal(vec3 worldPos, vec3 n, float height) {
    vec3 sigmaX = dFdx(worldPos);
    vec3 sigmaY = dFdy(worldPos);
    vec3 r1 = cross(sigmaY, n);
    vec3 r2 = cross(n, sigmaX);
    float det = dot(sigmaX, r1);
    vec3 grad = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
    return normalize(abs(det) * n - grad);
  }
`;

/** 地面系のマテリアルで使う共通の宣言と関数 */
export const SURFACE_GLSL = COURSE_UNIFORMS_GLSL + NOISE_GLSL + WIND_GLSL + SKY_GLSL + WET_REFLECTION_GLSL + BUMP_GLSL;
