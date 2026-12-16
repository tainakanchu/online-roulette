import * as THREE from "three";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { BUMP_GLSL } from "./surfaceCommon";

// 使い込まれた塗装金属のマテリアル（スタートゲートの鉄骨・パイプ・扉）。
// 剥がれ・錆・雨だれ・塗膜の凹凸は、ゲート用の 3D テクスチャ（gateTextures.ts）をワールド座標で引く。
//   R: 塗装の剥がれ  G: 錆の濃さ  B: 汚れ・雨だれ  A: 塗膜の高さ

const WORN_VERTEX = /* glsl */ `
  #include <begin_vertex>
  #ifdef USE_INSTANCING
    mat4 wornModel = modelMatrix * instanceMatrix;
  #else
    mat4 wornModel = modelMatrix;
  #endif
  vWornWorld = (wornModel * vec4(transformed, 1.0)).xyz;
  vWornNormal = normalize(mat3(wornModel) * objectNormal);
  vGateFrame = position.xy;
`;

const WORN_COLOR = /* glsl */ `
  vec3 wornCoord = vWornWorld / uWornScale;
  vec4 wornDetail = texture(uWornDetail, wornCoord);
  // 剥がれ: テクスチャの欠けは一様に散らばっているので、共有の 3D ノイズで「傷みやすい区域」を大きく絞る。
  // 錆びやすさが大きいほど区域が広がり、欠けのしきい値も下がる
  float wornZone = smoothstep(0.62 - uWear * 0.8, 0.72 - uWear * 0.8, noise3(vWornWorld * 0.12).r);
  float wornChip = smoothstep(0.72 - uWear * 0.6, 0.8 - uWear * 0.6, wornDetail.r) * wornZone;
  float wornGrime = smoothstep(0.35, 0.85, wornDetail.b);
  vec3 wornPaint = diffuseColor.rgb;
  // 剥がれの周りの塗装には錆が滲み、雨だれの筋は塗装をくすませる
  wornPaint = mix(wornPaint, wornPaint * vec3(0.85, 0.68, 0.52), smoothstep(0.35, 0.8, wornDetail.g) * uWear);
  wornPaint *= 1.0 - 0.32 * wornGrime;
  // 剥がれた所は、錆の薄いところでは灰色の地金が見え、濃いところほど赤茶から黒ずんだ錆になる
  vec3 wornRust = mix(vec3(0.45, 0.16, 0.06), vec3(0.14, 0.06, 0.03), wornDetail.g);
  wornRust = mix(vec3(0.32, 0.32, 0.33), wornRust, smoothstep(0.15, 0.5, wornDetail.g));
  diffuseColor.rgb = mix(wornPaint, wornRust, wornChip);
  // The partition posts below the truss do not receive the same sky as
  // the end frame. Use gate-local metres so the shade follows the apparatus.
  float underBeam = smoothstep(2.45, 3.43, vGateFrame.y);
  float inside = 1.0 - smoothstep(-1.9, 2.32, vGateFrame.x);
  float foot = 1.0 - smoothstep(0.12, 0.83, vGateFrame.y + 0.23 * wornGrime);
  float rail = min(abs(vGateFrame.y - 1.84), abs(vGateFrame.y - 2.72));
  float collar = 1.0 - smoothstep(0.03, 0.105, rail);
  float lower = (1.0 - smoothstep(3.45, 3.72, vGateFrame.y));
  float padEdge = 1.0 - smoothstep(0.04, 0.16, abs(vGateFrame.y - 1.17) - 0.6);
  float occlusion = lower * (0.32 * underBeam + 0.34 * inside + 0.17 * collar + 0.39 * foot);
  float gateShelter = inside * (0.27 + 0.32 * padEdge) * lower;
  diffuseColor.rgb *= vec3(1.0) - vec3(1.0, 0.98, 0.94) * occlusion;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.87, 0.74, 0.52), foot * wornGrime);
`;

const WORN_ROUGHNESS = /* glsl */ `
  roughnessFactor = mix(roughnessFactor, 0.92, wornChip);
  roughnessFactor = min(1.0, roughnessFactor + 0.12 * wornGrime);
  metalnessFactor = mix(metalnessFactor, 0.05, wornChip);
`;

const WORN_NORMAL = /* glsl */ `
  {
    // 塗膜の高さ（剥がれは 1cm ほど凹む）で法線を傾ける。遠くでは凹凸を平らに寄せてちらつかせない
    float wornFine = 1.0 - clamp(length(fwidth(wornCoord)) * 40.0, 0.0, 1.0);
    vec3 wornNormal = bumpNormal(vWornWorld, normalize(vWornNormal) * faceDirection, wornDetail.a * 0.005 * wornFine);
    normal = normalize((viewMatrix * vec4(wornNormal, 0.0)).xyz);
  }
`;

export interface WornPaintOptions {
  paint: THREE.ColorRepresentation;
  /** 錆びやすさ 0..1（剥がれの面積と、塗装への錆の滲み） */
  wear: number;
  roughness: number;
  metalness: number;
  /** ゲート用の 3D テクスチャ（createGateDetail） */
  detail: THREE.Data3DTexture;
  /** テクスチャ 1 周期のワールド単位 */
  scale: number;
}

export const createWornPaintMaterial = (options: WornPaintOptions) => {
  const material = new THREE.MeshStandardMaterial({
    color: options.paint,
    roughness: options.roughness,
    metalness: options.metalness,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), {
      uWornDetail: { value: options.detail },
      uWornScale: { value: options.scale },
      uWear: { value: options.wear },
    });
    shader.vertexShader =
      "varying vec3 vWornWorld;\nvarying vec3 vWornNormal;\nvarying vec2 vGateFrame;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", WORN_VERTEX);
    shader.fragmentShader =
      "varying vec3 vWornWorld;\nvarying vec3 vWornNormal;\nvarying vec2 vGateFrame;\nuniform sampler3D uWornDetail;\nuniform float uWornScale;\nuniform float uWear;\n" +
      NOISE3D_GLSL +
      BUMP_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + WORN_COLOR)
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\n" + WORN_ROUGHNESS)
        .replace(
          "#include <aomap_fragment>",
          `
          #include <aomap_fragment>
          reflectedLight.indirectDiffuse *= 1.0 - gateShelter;
          reflectedLight.indirectSpecular *= 1.0 - gateShelter;
        `
        )
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + WORN_NORMAL);
  };
  return material;
};

/** Four 1.15 m vinyl pads per partition. The broad faces only have corner
 * vertices in the GLB. Evaluate piping and upholstery relief per fragment
 * to avoid interpolating a seam across the whole cushion. */
export function gateCushion(detail: THREE.Data3DTexture) {
  const material = new THREE.MeshStandardMaterial({ color: "#414441", roughness: 0.59 });
  material.onBeforeCompile = shader => {
    shader.uniforms.uPad = { value: detail };
    const coord = "centroid varying vec3 vPad;\n";
    shader.vertexShader =
      coord +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vPad = position;
    `
      );
    shader.fragmentShader =
      coord +
      "uniform sampler3D uPad;\n" +
      BUMP_GLSL +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        vec2 edge = vec2(abs(mod(vPad.x + 0.575, 1.15) - 0.575), 0.6 - abs(vPad.y - 1.17));
        float seam = min(edge.x, edge.y);
        float rim = smoothstep(0.0, 0.10, seam);
        float cord = 1.0 - smoothstep(0.0, 0.014, abs(seam - 0.042));
        // Horizontal scuffing at shoulder height, dull dried mud below.
        vec4 rub = texture(uPad, vPad * vec3(0.48, 2.4, 0.43));
        float buff = smoothstep(0.27, 0.73, rub.g) * (1.0 - smoothstep(0.09, 0.45, abs(vPad.y - 1.23)));
        float soil = (1.0 - smoothstep(0.55, 0.98, vPad.y)) * rub.b;
        float opening = smoothstep(-1.9, 2.34, vPad.x);
        diffuseColor.rgb *= (0.37 + 0.57 * rim + 0.21 * cord) * (0.57 + 0.42 * opening + 0.18 * rub.g);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.095, 0.059), 0.33 * soil);
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor += 0.16 * soil - 0.19 * buff;
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        float loft = (0.018 * rim + 0.003 * cord + 0.002 * rub.g) * smoothstep(0.002, 0.04, seam);
        normal = bumpNormal(-vViewPosition, normal, loft);
      `
        )
        .replace(
          "#include <aomap_fragment>",
          `
        #include <aomap_fragment>
        reflectedLight.indirectSpecular *= 0.27 + 0.56 * rim;
      `
        );
  };
  return material;
}
