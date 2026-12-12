import * as THREE from "three";
import type { CoursePath } from "../../../utils/trackPath";
import { getNoise3D, NOISE3D_GLSL } from "./noise3d";
import { COURSE_UNIFORMS_GLSL, SURFACE_GLSL, type CourseUniforms } from "./surfaceCommon";
import { WIND_GLSL } from "./wind";

// A common mowing direction and texture scale keep intersecting turf strips
// continuous. Wear uses lateral coordinates to follow the rails around turns.
const TURF_COLOR = /* glsl */ `
  vec2 turfXZ = vTurfWorld.xz;
  vec2 detailUV = mat2(0.8, 0.6, -0.6, 0.8) * turfXZ / 1.38;
  vec3 detailA = texture2D(map, detailUV).rgb;
  vec3 detailB = texture2D(map, turfXZ.yx * vec2(-0.44, 0.44) + vec2(2.13, 3.48)).rgb;
  float wornPatch = noise3(vec3(turfXZ * 0.088, 0.32)).r;
  float broad = noise3(vec3(turfXZ * 0.019, 0.14)).g;
  vec3 turfColor = mix(detailA, detailB, 0.18 + wornPatch * 0.14);
  vec2 toCamera = normalize(cameraPosition.xz - turfXZ + vec2(0.0001, 0.0));
  float nap = 1.0 - 2.0 * smoothstep(-0.11, 0.11, sin((turfXZ.x + 0.9 * sin(turfXZ.y * 0.012)) * 0.392699));
  float sheen = nap * (0.034 + 0.055 * toCamera.x);
  // Short, irregular divots cluster near the inside of the racing line.
  vec2 cellSize = vec2(0.85, 0.67);
  vec2 courseUV = vRaceCoord.xy / cellSize;
  vec2 cell = floor(courseUV);
  vec2 offset = vec2(hash21(cell + 12.6), hash21(cell + 55.2)) - 0.5;
  vec2 divotUV = (fract(courseUV) - 0.5 - offset * 0.64) * vec2(6.5, 10.2);
  float marked = step(0.958 - 0.058 * smoothstep(-3.0, 9.0, vRaceCoord.y), hash21(cell + 87.3));
  float divot = (1.0 - smoothstep(0.23, 0.89, length(divotUV))) * marked
    * (1.0 - smoothstep(0.26, 0.74, length(fwidth(courseUV))));
  vec3 base = turfColor * vec3(0.82, 1.04, 0.89);
  float laneWear = smoothstep(3.0, 11.0, vRaceCoord.y) * smoothstep(0.36, 0.74, broad) * (1.0 - verge);
  base = mix(base, vec3(0.15, 0.13, 0.065), 0.12 * laneWear);
  base *= 0.86 + 0.19 * broad + 0.1 * wornPatch;
  base *= 1.0 + sheen * (1.0 - verge);
  base = mix(base, base * vec3(1.19, 0.93, 0.82), smoothstep(0.49, 0.66, wornPatch) * 0.47);
  base = mix(base, vec3(0.105, 0.074, 0.033), divot * (1.0 - verge) * 0.78);
  diffuseColor.rgb = base * mix(vec3(1.0), vec3(0.59, 0.67, 0.62), uWetness)
    * mix(1.0, 0.83, verge);
`;

export function createTurfMaterial(map: THREE.Texture, uniforms: CourseUniforms, verge = false) {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.84 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { verge: {value: Number(verge)}, uNoise3D: { value: getNoise3D() } });
    shader.vertexShader = "attribute vec4 raceCoord;\nvarying vec4 vRaceCoord;\nvarying vec3 vTurfWorld;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        vRaceCoord = raceCoord;
        vTurfWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = "uniform float verge;\nvarying vec4 vRaceCoord;\nvarying vec3 vTurfWorld;\n" +
      NOISE3D_GLSL + SURFACE_GLSL + shader.fragmentShader
        .replace("#include <map_fragment>", TURF_COLOR)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
          float bladeHeight = (dot(turfColor, vec3(0.26, 0.59, 0.15)) * 0.012 - divot * 0.011);
          vec3 turfNormal = bumpNormal(vTurfWorld, normalize(cross(dFdx(vTurfWorld), dFdy(vTurfWorld))), bladeHeight);
          normal = normalize(mat3(viewMatrix) * turfNormal);`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.54, uWetness);`)
        .replace("#include <opaque_fragment>", `outgoingLight = wetReflection(outgoingLight, vTurfWorld, turfNormal, uWetness * 0.13);
          #include <opaque_fragment>`);
  };
  return material;
}

// ----- 芝の葉 -----
// A short, sampled strip follows the leader through bends, chutes and lap changes.
// Interpolate the same centreline and elevation used by the hoof and the ground mesh.
const TRACK_GLSL = /* glsl */ `
  uniform vec3 uTrackSamples[33];
  uniform float uStripStart;
  uniform float uLapLength;
  uniform float uTurfEnd;
  vec3 trackToWorld(vec3 p) {
    float u = clamp((p.x - uStripStart) * 0.25, 0.0, 31.9999);
    int i = int(u);
    vec3 a = uTrackSamples[i];
    vec3 b = uTrackSamples[i + 1];
    vec2 forward = normalize(b.xz - a.xz);
    return mix(a, b, fract(u)) + vec3(-forward.y * p.z, p.y, forward.x * p.z);
  }
`;
const BLADE_VERTEX = /* glsl */ `
  vec2 root = vec2(aBlade.x, sign(aBlade.y) * mix(uZone.x, uZone.y, abs(aBlade.y)));
  // 周期 uPeriod で並べた芝を、注視点に一番近い周期へ折り返す（芝自体は地面に対して動かない）
  root.x += uPeriod * floor((uCenter - root.x) / uPeriod + 0.5);
  float fromCenter = abs(root.x - uCenter) / (uPeriod * 0.5);
  // 帯の端へ向かって背を低くして、芝が生えている範囲の境目を見せない
  float height = uBladeHeight * (0.6 + 0.8 * aBlade.z) * (1.0 - smoothstep(0.35, 1.0, fromCenter));
  height *= 1.0 - step(uTurfEnd, root.x);
  float angle = aBlade.w * 6.28318;
  vec2 across = vec2(cos(angle), sin(angle)) * uBladeWidth * (0.75 + 0.40 * aBlade.z);
  float t = position.y;
  // 濡れた葉は重くてあまりなびかない
  vec2 wind = courseWindXZ(root) * (1.0 - 0.5 * uWetness);
  // 先端ほど風下へ倒し、倒れた分だけ背を縮める
  vec2 nap = vec2(-sin(angle), cos(angle)) * (0.12 + 0.28 * aBlade.z);
  vec2 lean = (nap + 0.42 * wind) * t * t * height;
  vec3 transformed = vec3(
    root.x + across.x * position.x + lean.x,
    t * height * (1.0 - min(0.28, 0.10 * length(wind)) * t),
    root.y + across.y * position.x + lean.y
  );
  // 根元は葉の陰で暗く、先端は光を透かして明るく。濡れると全体に暗くなる
  vBladeShade = mix(0.88, 1.08, t) * (0.93 + 0.14 * fract(aBlade.z * 7.0)) * mix(1.0, 0.68, uWetness);
  // 芝の面と同じ刈り込みの縞（帯ごとの明暗と、見る向きで変わるツヤ）をつけて、葉のある所とない所をなじませる
  vec2 worldRoot = trackToWorld(vec3(root.x, 0.0, root.y)).xz;
  float stripe = sign(sin((worldRoot.x + 0.9 * sin(worldRoot.y * 0.012)) * 6.283185 / uStripePeriod));
  vec2 toCamera = normalize(cameraPosition.xz - worldRoot + vec2(1e-4, 0.0));
  vBladeShade *= 1.0 + stripe * (0.034 + toCamera.x * 0.055);
  // ゴール線は芝の上から白く塗ってある
  // 周回コースなので、ゴール線との距離は 1 周の長さで折り返して測る
  float fromFinish = abs(mod(root.x - uFinish.x + uLapLength * 0.5, uLapLength) - uLapLength * 0.5);
  vBladePaint = (1.0 - step(0.25, fromFinish)) * (1.0 - step(uFinish.y, abs(root.y)));
  // ここまではコース上の位置（x = s、z = 横位置）。周回コースの形に曲げてワールドへ写す
  transformed = trackToWorld(transformed);
`;

export interface GrassFieldOptions {
  /** 葉の本数 */
  count: number;
  /** x 方向の周期。この長さの帯を注視点の近くへ折り返して使う */
  period: number;
  /** 芝の面と葉で共有する刈り込みの縞の周期（m） */
  stripePeriod: number;
  /** ゴール線の x 座標と、ゴール線を引く走路の半幅（線の上の葉は白く塗る） */
  finishX: number;
  trackHalfWidth: number;
  bladeHeight: number;
  bladeWidth: number;
  color: THREE.ColorRepresentation;
}

/**
 * カメラの近くだけに生やす芝の葉。コース全長に生やすと本数が膨大になるので、
 * 一定の周期で並べた帯を頂点シェーダーで注視点の近くへ折り返す。
 */
export class GrassField {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly center = { value: 0 };
  /** 葉を生やす |z| の範囲（内側, 外側） */
  private readonly zone = { value: new THREE.Vector2(0, 1) };

  private readonly samples = Array.from({length: 33}, () => new THREE.Vector3());
  private readonly stripStart = {value: Infinity};
  private readonly turfEnd = {value: 1e8};
  private readonly lapLength = {value: 1667.1};
  private path?: CoursePath;

  constructor(uniforms: CourseUniforms, options: GrassFieldOptions) {
    // 細長い 1 枚の葉（幅 -0.5..0.5、高さ 0..1）
    const shape = [-0.5, 0, 0.5, 0, -0.23, 0.55, 0.39, 0.55, 0.30, 1];
    const positions = new Float32Array(15);
    const normals = new Float32Array(15);
    for (let i = 0; i < 5; i += 1) {
      positions[i * 3] = shape[i * 2];
      positions[i * 3 + 1] = shape[i * 2 + 1];
      normals[i * 3 + 1] = 1;
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    this.geometry.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
    // x は周期内の位置、y は -1..1（符号で内外どちら側か、絶対値で zone 内の位置）
    const blades = new Float32Array(options.count * 4);
    for (let i = 0; i < options.count; i += 1) {
      blades[i * 4] = Math.random() * options.period;
      blades[i * 4 + 1] = Math.random() * 2 - 1;
      blades[i * 4 + 2] = Math.random();
      blades[i * 4 + 3] = Math.random();
    }
    this.geometry.setAttribute("aBlade", new THREE.InstancedBufferAttribute(blades, 4));
    this.geometry.instanceCount = options.count;

    this.material = new THREE.MeshStandardMaterial({
      color: options.color,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms, {
        uCenter: this.center,
        uZone: this.zone,
        uPeriod: { value: options.period },
        uStripePeriod: { value: options.stripePeriod },
        uFinish: { value: new THREE.Vector2(options.finishX, options.trackHalfWidth) },
        uBladeHeight: { value: options.bladeHeight },
        uBladeWidth: { value: options.bladeWidth },
        uTurfEnd: this.turfEnd, uTrackSamples: {value: this.samples}, uStripStart: this.stripStart, uLapLength: this.lapLength,
      });
      shader.vertexShader =
        "attribute vec4 aBlade;\nuniform float uCenter;\nuniform vec2 uZone;\nuniform float uPeriod;\nuniform float uStripePeriod;\nuniform vec2 uFinish;\nvarying float vBladePaint;\nuniform float uBladeHeight;\nuniform float uBladeWidth;\nvarying float vBladeShade;\n" +
        // 頂点シェーダーでは風の関数だけ使う（SURFACE_GLSL の凹凸関数はフラグメント専用の dFdx を含む）
        COURSE_UNIFORMS_GLSL +
        WIND_GLSL +
        TRACK_GLSL +
        shader.vertexShader
          // 葉は細いので向きどおりに陰影をつけるとちらつく。地面と同じ上向きの法線で照らす
          .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
          .replace("#include <begin_vertex>", BLADE_VERTEX);
      shader.fragmentShader =
        "varying float vBladeShade;\nvarying float vBladePaint;\n" +
        shader.fragmentShader
          .replace(
            "#include <color_fragment>",
            "#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb * vBladeShade, vec3(0.9) * vBladeShade, vBladePaint);"
          )
          // 裏面でも法線を反転させない（両面とも地面と同じ明るさにする）
          .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\n  normal = normalize(vNormal);");
    };

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    // 位置は頂点シェーダーで決まるので、境界球による視錐台カリングは使えない
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  /** 芝を生やす帯の中心（コース上の位置 s） */
  setCenter(x: number, path: CoursePath, turfEnd: number) {
    this.center.value = x;
    this.turfEnd.value = Math.min(1e8, turfEnd);
    const start = Math.floor((x - 60) / 4) * 4;
    if (this.path === path && this.stripStart.value === start) return;
    this.path = path;
    this.stripStart.value = start;
    this.lapLength.value = path.circumference;
    this.samples.forEach((sample, i) => {
      const p = path.pointAt(start + i * 4);
      sample.set(p.x, p.y, p.z);
    });
  }

  /** 芝を生やす |z| の範囲 */
  setZone(inner: number, outer: number) {
    this.zone.value.set(inner, outer);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
