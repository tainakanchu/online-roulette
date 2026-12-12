import * as THREE from "three";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";

// 馬の毛並みのシェーダー。共有の 3D テクスチャ（noise3）を「馬の体の座標」で引くソリッドテクスチャなので、
// 胴・胸・尻・首のように別々の部品でも芦毛のまだらが継ぎ目なくつながる。
// 体の座標は、各部品のワールド座標に馬全体（root）の逆行列を掛けて求める（毎フレーム syncCoatSpace で更新）。

/** 1 頭ぶんの毛並みで共有するユニフォーム */
export interface CoatUniforms {
  /** 汗のツヤ 0..1 */
  uSweat: { value: number };
  /** 馬全体（root）のワールド行列の逆行列 */
  uRootInverse: { value: THREE.Matrix4 };
  /** GitHub アイコンから選んだ斑の 2 色（リニア）と、その濃さ 0..1（0 なら元の毛色のまま） */
  uAccentA: { value: THREE.Color };
  uAccentB: { value: THREE.Color };
  uAccent: { value: number };
}

export const createCoatUniforms = (): CoatUniforms => ({
  uSweat: { value: 0 },
  uRootInverse: { value: new THREE.Matrix4() },
  uAccentA: { value: new THREE.Color() },
  uAccentB: { value: new THREE.Color() },
  uAccent: { value: 0 },
});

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
  /**
   * 模様を引く座標。"horse" は馬の体の座標（部品をまたいでつながる）、
   * "part" は部品自身の座標（大きく振れる脚に使う。体の座標だと脚の振りで模様が滑って見える）
   */
  space: "horse" | "part";
  /** 顔の白斑（このマテリアルを顔の部品に使うときだけ。部品自身の座標で判定する） */
  marking?: CoatMarking;
  facePlate?: THREE.Texture;
  skin?: { socks: number; darkPoints: boolean };
}

const COAT_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vCoatPart = position;
  #ifdef COAT_HORSE_SPACE
    vCoatPos = (uRootInverse * modelMatrix * vec4(transformed, 1.0)).xyz;
  #else
    vCoatPos = position;
  #endif
  vCoatUp = normalize(mat3(modelMatrix) * objectNormal).y;
  // Hair lies caudally over the ribs, turns on the shoulder and down the limbs.
  float flow = 0.28 + 0.44 * cos(3.0 * position.x - 2.0 * position.y);
  #ifdef COAT_SKIN
    flow = mix(1.46, flow, smoothstep(0.68, 1.2, position.y));
  #endif
  vHairFlow = mat3(modelViewMatrix) * vec3(cos(flow), sin(flow), 0.0);
`;

const COAT_COLOR = /* glsl */ `
  float along = vCoatPos.x + 0.30 * vCoatPos.y;
  float across = vCoatPos.y - 0.38 * sin(1.8 * vCoatPos.x) + 0.12 * sin(2.7 * vCoatPos.y + vCoatPos.x);
  vec4 coatGrain = noise3(vec3(along * 0.70, across * 5.5, vCoatPos.z * 4.5));
  vec4 coatCloud = noise3(vCoatPos * vec3(0.84, 0.97, 1.07) + 0.37);
  float hair = coatGrain.g;
  {
    // アイコンの色: 地の毛色を 2 色目へ大きく寄せ、なめらかなノイズの山に 1 色目の斑を乗せる。
    // 毛並み・腹側の陰・汗はこの後に掛けるので、斑も同じように陰る
    if (uAccent > 0.0) {
      diffuseColor.rgb = mix(diffuseColor.rgb, uAccentB, 0.75 * uAccent);
      float spots = noise3(vCoatPos * 0.8 + 0.53).r;
      diffuseColor.rgb = mix(diffuseColor.rgb, uAccentA, smoothstep(0.55, 0.65, spots) * 0.85 * uAccent);
    }
    // Grain, broad changes of pigment and the lighter tips never drift over the skin.
    diffuseColor.rgb *= (0.84 + 0.29 * hair) * mix(vec3(0.72, 0.68, 0.70), vec3(1.35, 1.19, 1.12), coatCloud.r);
    diffuseColor.rgb *= mix(0.63, 1.04, smoothstep(-0.82, 0.55, vCoatUp));
    #ifdef COAT_DAPPLE
      // 芦毛のまだら: セル（Worley）の中心は明るく、縁は暗い輪になる
      vec4 cells = noise3(vCoatPos * 0.9 + 0.37);
      diffuseColor.rgb *= mix(1.18, 0.78, smoothstep(0.25, 0.5, cells.b)) * (0.9 + 0.2 * cells.a);
    #endif
    #ifdef COAT_SKIN
      // The loins and gaskin have warm short hair, while the shoulder seam and
      // underside of the barrel are shaded by longer, denser growth.
      vec2 flank = (vCoatPart.xy - vec2(-0.39, 1.31)) / vec2(0.43, 0.30);
      float copper = exp(-dot(flank, flank));
      vec2 shoulder = (vCoatPart.xy - vec2(0.53, 1.57)) / vec2(0.13, 0.40);
      shoulder.x += shoulder.y * 0.85;
      float seam = exp(-dot(shoulder, shoulder));
      diffuseColor.rgb *= (1.0 - 0.16 * seam) * mix(vec3(1.0), vec3(1.30, 1.16, 1.04), copper);
      float leg = step(0.0, vCoatPart.z) + 2.0 * step(0.0, vCoatPart.x);
      #ifdef COAT_POINTS
        diffuseColor.rgb *= mix(vec3(0.24, 0.29, 0.34), vec3(1.0), smoothstep(0.33, 1.11, vCoatPart.y));
      #endif
      float stocking = 1.0 - smoothstep(0.31, 0.341, vCoatPart.y + 0.055 * sin(leg * 3.72) + (hair - 0.5) * 0.05);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.72, 0.65), stocking * step(leg + 0.5, uSocks));
    #endif
    #ifdef COAT_MUZZLE
      // Short sparse hair around the lips and nostrils reveals the dark skin.
      float muzzle = smoothstep(0.49, 0.67, vCoatPart.x + (hair - 0.5) * 0.032);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.066, 0.043, 0.036), 0.72 * muzzle);
      // Recolour the photographic cheek against the individual base coat. The
      // grey muzzle and tear duct retain their natural, less saturated skin.
      vec4 plate = texture2D(uHorseFace, vFaceUv);
      float sideMask = smoothstep(0.12, 0.72, abs(vFaceNormal.z)) * plate.a;
      vec3 scale = clamp(plate.rgb / vec3(0.155, 0.062, 0.033), 0.065, 2.70);
      vec3 pigment = diffuseColor.rgb * mix(vec3(dot(scale, vec3(0.28, 0.54, 0.18))), scale, 0.42);
      vec2 orbit = (vCoatPart.xy - vec2(0.127, 0.057)) / vec2(0.045, 0.022);
      float cornea = 1.0 - smoothstep(0.72, 1.16, dot(orbit, orbit));
      pigment = mix(pigment, plate.rgb, max(0.76 * muzzle, cornea));
      diffuseColor.rgb = mix(diffuseColor.rgb, pigment, sideMask);
      vec2 nostrilXY = vCoatPart.xy - vec2(0.624,0.006);
      nostrilXY.y -= nostrilXY.x * 0.31;
      float nostril = length(nostrilXY / vec2(0.048,0.026));
      float alarRim = 1.0 - smoothstep(0.04,0.22,abs(nostril-1.06));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.102,0.073,0.066), 0.21 * alarRim);
      diffuseColor.rgb = mix(vec3(0.007,0.0045,0.005), diffuseColor.rgb, smoothstep(0.63,1.0,nostril));
    #endif
    #ifdef COAT_BLAZE
      float brow = 1.0 - smoothstep(0.005, 0.03, abs(vCoatPart.z - 0.007 * sin(12.0 * vCoatPart.x)));
      float bridge = smoothstep(-0.035, 0.08, vCoatPart.x) * (1.0 - smoothstep(0.53, 0.65, vCoatPart.x));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.79, 0.70), brow * bridge * smoothstep(0.0, 0.055, vCoatPart.y));
    #endif
    #ifdef COAT_STAR
      float star = 1.0 - smoothstep(0.028, 0.049, length((vCoatPart - vec3(0.115, 0.137, 0.0)) * vec3(0.78, 1.0, 1.1)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.79, 0.70), star);
    #endif
    // 汗をかくと毛が濡れて少し暗くなる
    diffuseColor.rgb *= 1.0 - 0.15 * uSweat;
  }
`;

const COAT_ROUGHNESS = /* glsl */ `
  roughnessFactor += (coatCloud.r - 0.5) * 0.23 + (hair - 0.5) * 0.10;
  roughnessFactor = clamp(roughnessFactor - 0.05 * max(vCoatUp, 0.0) - 0.12 * uSweat, 0.42, 0.84);
`;

// Directional reflection on the short fibre tips. Normals and tangent share
// view space, so the sheen changes sides as the camera pans around the field.
const COAT_LIGHT = /* glsl */ `
  #if NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0
    #if NUM_SUN_LIGHTS > 0
      vec3 sunDir = sunLights[0].direction;
      vec3 sunColor = sunLights[0].color;
    #else
      vec3 sunDir = directionalLights[0].direction;
      vec3 sunColor = directionalLights[0].color;
    #endif
    vec3 projected = vHairFlow - normal * dot(vHairFlow, normal);
    vec3 flow = projected / max(length(projected), 0.001);
    vec3 halfDir = normalize(sunDir + normalize(vViewPosition));
    float strand = pow(clamp(1.0 - (dot(flow, halfDir) - 0.12) * (dot(flow, halfDir) - 0.12), 0.0, 1.0), 24.0);
    float grazing = pow(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 2.5);
    float sheen = (0.006 + 0.024 * grazing) * strand * smoothstep(-0.08, 0.82, dot(sunDir, normal));
    outgoingLight += sunColor * sheen * (0.4 + coatCloud.r + hair * 0.4) * vec3(0.74, 0.77, 0.82);
  #endif
`;

const COAT_NORMAL = /* glsl */ `
  vec3 ex = dFdx(-vViewPosition), ey = dFdy(-vViewPosition);
  vec3 by = cross(normal, ex), bx = cross(ey, normal);
  float det = dot(ex, bx);
  float hairHeight = (hair + coatGrain.r * 0.4) * 0.00036;
  normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * (dFdx(hairHeight) * bx + dFdy(hairHeight) * by));
`;

export const createCoatMaterial = (uniforms: CoatUniforms, options: CoatOptions) => {
  const material = new THREE.MeshPhysicalMaterial({
    specularIntensity: 0.47,
    sheen: 0.44,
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
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, noise3DUniform(), { uSocks: { value: options.skin?.socks ?? 0 } });
    if (options.facePlate) {
      shader.uniforms.uHorseFace = { value: options.facePlate };
      shader.vertexShader = "varying vec2 vFaceUv; varying vec3 vFaceNormal;\n" + shader.vertexShader.replace(
        "#include <beginnormal_vertex>", "#include <beginnormal_vertex>\n vFaceUv = uv; vFaceNormal = objectNormal;"
      );
      shader.fragmentShader = "uniform sampler2D uHorseFace; varying vec2 vFaceUv; varying vec3 vFaceNormal;\n" + shader.fragmentShader;
    }
    shader.vertexShader =
      "uniform mat4 uRootInverse;\nvarying vec3 vCoatPos;\nvarying vec3 vCoatPart;\nvarying float vCoatUp;\nvarying vec3 vHairFlow;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", COAT_VERTEX);
    shader.fragmentShader =
      "uniform float uSocks;\nuniform float uSweat;\nuniform vec3 uAccentA;\nuniform vec3 uAccentB;\nuniform float uAccent;\nvarying vec3 vCoatPos;\nvarying vec3 vCoatPart;\nvarying float vCoatUp;\nvarying vec3 vHairFlow;\n" +
      NOISE3D_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + COAT_COLOR)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + COAT_NORMAL)
        .replace("#include <opaque_fragment>", COAT_LIGHT + "\n#include <opaque_fragment>")
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + COAT_ROUGHNESS);
  };
  return material;
};
