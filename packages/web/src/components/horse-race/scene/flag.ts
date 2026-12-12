import * as THREE from "three";

// 旗の布のシェーダー（発走委員の赤い旗）。
// 布の動きと法線は Jolt の頂点から得る。
// 布は薄いので、太陽の向こうから見ると光が透けて明るく見える。

/** 旗の布の大きさ（竿の側 x = 0 から先端 x = 0.9、上端 y = 0 から下端 y = -0.6） */
export const FLAG_SIZE = { width: 0.9, height: 0.6 };

const FLAG_TRANSLUCENCY = /* glsl */ `
  {
    // 逆光で布が透ける。透け具合は布の厚み（縁や袋縫いは二重・三重で透けにくい）に従う
    vec3 flagView = normalize(vFlagWorld - cameraPosition);
    float backlit = pow(max(dot(flagView, normalize(uFlagSunDir)), 0.0), 3.0);
    float translucency = FLAG_TRANSLUCENCY_VALUE;
    outgoingLight += diffuseColor.rgb * backlit * translucency * 1.6;
  }
`;

export interface FlagUniforms {
  uFlagSunDir: { value: THREE.Vector3 };
}

export const createFlagUniforms = (sunDirection: THREE.Vector3): FlagUniforms => ({
  uFlagSunDir: { value: sunDirection.clone().normalize() },
});

export interface FlagMaterialOptions {
  color: THREE.ColorRepresentation;
  /** 布の色のテクスチャ（u = 竿 0 → 先端 1、v = 下 0 → 上 1） */
  map?: THREE.Texture | null;
  /** 布の凹凸と透け具合（R: 布目の高さ G: 縫い目の高さ B: 透け具合） */
  detail?: THREE.Texture | null;
  /**
   * 物理エンジンで動かす布（clothFlag.ts）。変形後の頂点位置とは別に、
   * 布の上の位置は aFlagUv 属性から読む
   */
  simulated?: boolean;
}

/** 旗の布（平面のジオメトリ。竿の側 x = 0、上端 y = 0） */
export const createFlagMaterial = (uniforms: FlagUniforms, options: FlagMaterialOptions) => {
  const material = new THREE.MeshStandardMaterial({
    color: options.map ? "#ffffff" : options.color,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const hasMap = Boolean(options.map);
  const hasDetail = Boolean(options.detail);
  const simulated = Boolean(options.simulated);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, {
      uFlagMap: { value: options.map ?? null },
      uFlagDetail: { value: options.detail ?? null },
    });
    const worldVarying = "#include <project_vertex>\n  vFlagWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;";
    const uv = simulated ? "aFlagUv" : `vec2(position.x / ${FLAG_SIZE.width}, 1.0 + position.y / ${FLAG_SIZE.height})`;
    shader.vertexShader = (simulated ? "attribute vec2 aFlagUv;\n" : "") +
      "varying vec2 vFlagUv;\nvarying vec3 vFlagWorld;\n" + shader.vertexShader
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n  vFlagUv = ${uv};`)
        .replace("#include <project_vertex>", worldVarying);
    const translucency = hasDetail ? "texture2D(uFlagDetail, vFlagUv).b" : "0.75";
    shader.fragmentShader =
      "varying vec2 vFlagUv;\nvarying vec3 vFlagWorld;\nuniform sampler2D uFlagMap;\nuniform sampler2D uFlagDetail;\nuniform vec3 uFlagSunDir;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\n" +
            (hasMap ? "  diffuseColor.rgb *= texture2D(uFlagMap, vFlagUv).rgb;\n" : "") +
            (hasDetail
              ? "  diffuseColor.rgb *= 0.9 + 0.2 * texture2D(uFlagDetail, vFlagUv).r;\n"
              : "")
        )
        .replace("#include <opaque_fragment>", FLAG_TRANSLUCENCY.replace("FLAG_TRANSLUCENCY_VALUE", translucency) + "\n#include <opaque_fragment>");
  };
  // 色のテクスチャと凹凸のテクスチャの有無でシェーダーが変わるので、キャッシュを分ける
  material.customProgramCacheKey = () => `flag-${hasMap}-${hasDetail}-${simulated}`;
  return material;
};
