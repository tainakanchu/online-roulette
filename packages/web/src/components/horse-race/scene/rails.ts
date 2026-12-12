import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { takeNode } from "./models";
import { addDetail } from "./newsMaterials";
import { BUMP_GLSL, COURSE_UNIFORMS_GLSL, type CourseUniforms } from "./surfaceCommon";

// 柵（ラチ）。Blender で作った 1 区間（長さ 3、支柱 1 本 + 手すり）を、コースに沿ってインスタンス描画で並べる。
// 白い塗装の汚れ・泥はね・擦り傷・凹凸は、柵用の 3D テクスチャ（railTextures.ts）をワールド座標で引く。
//   R: 汚れ・雨だれ  G: 泥はね  B: 擦り傷・小さな欠け  A: 表面の高さ

/** 柵用の 3D テクスチャ 1 周期のワールド単位 */
const DETAIL_SCALE = 3;

const RAIL_VERTEX = /* glsl */ `
  #include <begin_vertex>
  #ifdef USE_INSTANCING
    mat4 railModel = modelMatrix * instanceMatrix;
  #else
    mat4 railModel = modelMatrix;
  #endif
  vRailHeight = position.y;
  if (aTube.y > 0.0) {
    // Below one pixel a white tube otherwise breaks into a dotted line when
    // the camera pans. Conserve its contrast as the footprint is widened.
    vec4 mv = viewMatrix * railModel * vec4(position, 1.0);
    float depth = projectionMatrix[3][3] == 0.0 ? max(0.0, -mv.z) : 1.0;
    float pixel = 2.0 * depth / (uRailViewport * projectionMatrix[1][1]);
    float radius = clamp(0.52 * pixel, aTube.y, aTube.y + 0.095);
    transformed.yz += (position.yz - vec2(aTube.x, 0.0)) * (radius / aTube.y - 1.0);
    vRailCoverage = aTube.y / radius;
  } else {
    vRailCoverage = 1.0;
  }
  vRailWorld = (railModel * vec4(transformed, 1.0)).xyz;
  vRailNormal = normalize(mat3(railModel) * objectNormal);
`;

const RAIL_COLOR = /* glsl */ `
  vec3 railCoord = vRailWorld / ${DETAIL_SCALE.toFixed(1)};
  vec4 railDetail = texture(uRailDetail, railCoord);
  // 泥はねは低い所ほど多く、馬場が渋るほど増える
  float railLow = 1.0 - smoothstep(0.08, 0.82, vRailHeight);
  float railMud = smoothstep(0.15, 0.5, railDetail.g) * (0.3 + 0.7 * railLow) * (0.6 + 0.8 * uWetness);
  float railGrime = smoothstep(0.12, 0.6, railDetail.r);
  float railScuff = smoothstep(0.3, 0.6, railDetail.b);
  float underside = 0.5 - 0.5 * normalize(vRailNormal).y;
  vec3 railColor = diffuseColor.rgb * (1.0 - (0.09 + underside * 0.14) * railGrime);
  railColor = mix(railColor, vec3(0.22, 0.15, 0.09), clamp(railMud, 0.0, 0.9));
  // 擦れて塗装の下の灰色の地が見える
  railColor = mix(railColor, vec3(0.42, 0.42, 0.43), railScuff * 0.8);
  diffuseColor.rgb = railColor * (0.72 + 0.28 * vRailCoverage);
`;

const RAIL_ROUGHNESS = /* glsl */ `
  roughnessFactor = clamp(roughnessFactor + 0.12 * railGrime + 0.36 * railMud - 0.11 * uWetness, 0.20, 1.0);
`;

const RAIL_NORMAL = /* glsl */ `
  {
    // 欠けは 1cm ほど凹む。遠くでは凹凸を平らに寄せてちらつかせない
    float railFine = 1.0 - clamp(length(fwidth(railCoord)) * 40.0, 0.0, 1.0);
    vec3 railNormal = bumpNormal(vRailWorld, normalize(vRailNormal) * faceDirection, railDetail.a * 0.02 * railFine);
    normal = normalize((viewMatrix * vec4(railNormal, 0.0)).xyz);
  }
`;

const createRailPaintMaterial = (uniforms: CourseUniforms, detail: THREE.Data3DTexture, color: THREE.Color) => {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.05 });
  const height = { value: 720 };
  const viewport = new THREE.Vector4();
  material.onBeforeRender = renderer => { height.value = Math.max(1, renderer.getCurrentViewport(viewport).w); };
  const varyings = "varying vec3 vRailWorld;\nvarying vec3 vRailNormal;\nvarying float vRailHeight;\nvarying float vRailCoverage;\n";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uRailDetail: { value: detail }, uRailViewport: height });
    shader.vertexShader =
      varyings + "attribute vec2 aTube;\nuniform float uRailViewport;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", RAIL_VERTEX);
    shader.fragmentShader =
      varyings + "uniform sampler3D uRailDetail;\n" +
      COURSE_UNIFORMS_GLSL +
      BUMP_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + RAIL_COLOR)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + RAIL_ROUGHNESS)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + RAIL_NORMAL);
  };
  return material;
};

/** 横棒が影のテクセルより細いときだけ、深度描画で最低限の太さを確保する。 */
export function createRailShadow(kind: "course" | "paddock") {
  const depth = new THREE.MeshDepthMaterial();
  const height = { value: 2048 };
  const course = kind === "course";
  const expand = course ? `
    if (aTube.y > 0.0) {
      float radius = max(aTube.y, minRadius);
      transformed.yz += (position.yz - vec2(aTube.x, 0.0)) * (radius / aTube.y - 1.0);
    }` : `
    // パドックの手すりは曲線に沿う半径 6.5 cm のパイプ。
    transformed += normal * max(0.0, minRadius - 0.065);`;
  depth.customProgramCacheKey = () => `rail-shadow-${kind}`;
  depth.onBeforeCompile = shader => {
    shader.uniforms.uShadowHeight = height;
    shader.vertexShader = (course ? "attribute vec2 aTube;\n" : "") + "uniform float uShadowHeight;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        float minRadius = 0.68 * 2.0 / (uShadowHeight * projectionMatrix[1][1]);
        ${expand}`);
  };
  return {
    apply(mesh: THREE.Mesh) {
      mesh.customDepthMaterial = depth;
      mesh.onBeforeShadow = renderer => {
        // Both sun cascades occupy the full height of the shadow atlas.
        height.value = renderer.getRenderTarget()?.height ?? 2048;
      };
    },
    dispose() { depth.dispose(); },
  };
}

export interface RailLayout {
  inner: THREE.Matrix4[];
  outer: THREE.Matrix4[];
}

/**
 * glb の柵を並べる。ノードが欠けていたら例外にして、呼び出し側で手続き生成の柵のままにする。
 * glb の区間は「走路が +Z 側」で作ってあるので、走路が -Z 側にある内ラチは Y 軸まわりに半回転させて置く
 */
export const createModelRails = (gltf: GLTF, uniforms: CourseUniforms, layout: RailLayout, detail: THREE.Data3DTexture) => {
  const group = new THREE.Group();
  const railShadow = createRailShadow("course");
  const disposables: Array<{ dispose: () => void }> = [railShadow];
  const sides = [
    { node: "InnerRailSegment", matrices: layout.inner },
    { node: "OuterRailSegment", matrices: layout.outer },
  ];
  for (const side of sides) {
    const segment = takeNode(gltf, side.node);
    if (!segment?.parts.length) throw new Error(`rails.glb: ${side.node} not found`);
    // A camera covering ten metres of home straight must not submit every
    // post on the far side of the oval, or draw their shadows again.
    const sectors = new Map<string, THREE.Matrix4[]>();
    for (const matrix of side.matrices) {
      const x = Math.floor(matrix.elements[12] / 195), z = Math.floor(matrix.elements[14] / 195);
      const key = `${x},${z}`;
      let sector = sectors.get(key);
      if (!sector) sectors.set(key, sector = []);
      sector.push(matrix);
    }
    for (const part of segment.parts) {
      const hasTubes = part.materialName === "RailWhite";
      if (hasTubes) {
        const positions = part.geometry.getAttribute("position");
        const tube = new THREE.Float32BufferAttribute(positions.count * 2, 2);
        const inner = side.node === "InnerRailSegment";
        for (let i = 0; i < positions.count; i++) {
          const x = positions.getX(i), y = positions.getY(i);
          if (Math.min(Math.abs(x), Math.abs(x - 3)) > 0.001) continue;
          const top = inner ? 1.037 : 1.045;
          if (Math.abs(y - top) < 0.066) tube.setXY(i, top, inner ? 0.06 : 0.055);
          else if (!inner && Math.abs(y - 0.55) < 0.036) tube.setXY(i, 0.55, 0.034);
        }
        part.geometry.setAttribute("aTube", tube);
      }
      const material =
        part.materialName === "RailWhite"
          ? createRailPaintMaterial(uniforms, detail, part.color)
          : addDetail(new THREE.MeshStandardMaterial({ color: "#3a3c40", roughness: 0.6, metalness: 0.3 }), {
            texture: detail, period: 0.72, space: "world",
            color: `diffuseColor.rgb *= 1.0 - 0.30 * detail.r;
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.081, 0.052), 0.54 * detail.g);`,
            roughness: "roughnessFactor += 0.25 * detail.g;", bump: 0.0012,
          });
      disposables.push(part.geometry, material);
      for (const matrices of sectors.values()) {
        const mesh = new THREE.InstancedMesh(part.geometry, material, matrices.length);
        if (hasTubes) railShadow.apply(mesh);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        mesh.computeBoundingSphere();
        if (mesh.boundingSphere) mesh.boundingSphere.radius += 0.10;
        group.add(mesh);
        disposables.push(mesh);
      }
    }
  }
  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
};
