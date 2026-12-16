import * as THREE from "three";
import { DIRT_HALF_WIDTH, FINISH_S, NAKAYAMA_DIRT, TURF_HALF_WIDTH } from "../../../utils/trackPath";
import { LED_MODULE_SIZE, LEDS_PER_MODULE } from "./ledTextures";
import { VISION_HOOD_DEPTH, VISION_REVEAL_DEPTH } from "./visionDimensions";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { COURSE_UNIFORMS_GLSL, SKY_GLSL, type CourseUniforms } from "./surfaceCommon";

// 小物のシェーダー（コンクリートと舗装、ターフビジョンの LED）。
// 汚れやムラは共有の 3D テクスチャ（noise3）をワールド座標で引くので、柱のような曲面でも継ぎ目が出ない。

const CONCRETE_VERTEX = /* glsl */ `
  #include <begin_vertex>
  // インスタンス描画（花壇の縁石など、同じ形をいくつも置くもの）では個体ごとの配置を掛けてワールド座標にする
  #ifdef USE_INSTANCING
    mat4 concreteModel = modelMatrix * instanceMatrix;
  #else
    mat4 concreteModel = modelMatrix;
  #endif
  vConcreteWorld = (concreteModel * vec4(transformed, 1.0)).xyz;
  vConcreteNormal = normalize(mat3(concreteModel) * objectNormal);
`;

const CONCRETE_COLOR = /* glsl */ `
  vec3 concreteP = vConcreteWorld;
  vec3 concreteN = normalize(vConcreteNormal);
  float concreteUp = smoothstep(0.5, 0.8, concreteN.y);
  // 大小のムラと、壁面では上から流れた雨だれ（縦に引き伸ばして引く）
  float concreteStain = noise3(concreteP * 0.1).r * 0.6 + noise3(concreteP * 0.8).g * 0.4;
  float concreteDrip = noise3(vec3(concreteP.x * 0.8, concreteP.y * 0.04, concreteP.z * 0.8)).g * (1.0 - concreteUp);
  diffuseColor.rgb *= (0.78 + 0.35 * concreteStain) * (1.0 - 0.18 * smoothstep(0.55, 0.8, concreteDrip));
  // 舗装の目地（上を向いた面だけ）
  vec2 concreteTile = abs(fract(concreteP.xz / uJointSpacing) - 0.5) * 2.0;
  float concreteJoint = 1.0 - smoothstep(0.9, 0.95, max(concreteTile.x, concreteTile.y));
  diffuseColor.rgb *= mix(1.0, mix(0.6, 1.0, concreteJoint), concreteUp * uJoints);
  // 雨のあとは上を向いた面が濡れて暗くなる
  diffuseColor.rgb *= mix(1.0, 0.6, uWetness * concreteUp);
`;

const CONCRETE_ROUGHNESS = /* glsl */ `
  roughnessFactor = mix(roughnessFactor, 0.35, uWetness * concreteUp);
`;

const CONCRETE_OUTPUT = /* glsl */ `
  {
    // 濡れた舗装には空がうっすら映る
    vec3 viewDir = normalize(concreteP - cameraPosition);
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(-viewDir, concreteN), 0.0), 5.0);
    float gloss = uWetness * concreteUp * 0.5 * (0.6 + 0.4 * concreteStain);
    outgoingLight = mix(outgoingLight, skyColor(reflect(viewDir, concreteN)), fresnel * gloss);
  }
`;

export interface ConcreteOptions {
  color: THREE.ColorRepresentation;
  /** 上を向いた面に舗装の目地を入れる */
  joints?: boolean;
  /** 目地の間隔（ワールド単位） */
  jointSpacing?: number;
}

/** コンクリート（柱・脚・エプロンの舗装）。馬場が濡れていると舗装も濡れる */
export const createConcreteMaterial = (uniforms: CourseUniforms, options: ConcreteOptions) => {
  const material = new THREE.MeshStandardMaterial({ color: options.color, roughness: 0.9 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, noise3DUniform(), {
      uJoints: { value: options.joints ? 1 : 0 },
      uJointSpacing: { value: options.jointSpacing ?? 2 },
    });
    shader.vertexShader =
      "varying vec3 vConcreteWorld;\nvarying vec3 vConcreteNormal;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", CONCRETE_VERTEX);
    shader.fragmentShader =
      "varying vec3 vConcreteWorld;\nvarying vec3 vConcreteNormal;\nuniform float uJoints;\nuniform float uJointSpacing;\n" +
      COURSE_UNIFORMS_GLSL +
      NOISE3D_GLSL +
      SKY_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + CONCRETE_COLOR)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + CONCRETE_ROUGHNESS)
        .replace("#include <opaque_fragment>", CONCRETE_OUTPUT + "\n#include <opaque_fragment>");
  };
  return material;
};

// スタンド方向に反射する視線が、約115m先の客席の面に当たる位置。
// 映像と着順の境目をまたぐので、どちらもワールド座標で求める。
const dirtZ = NAKAYAMA_DIRT.pointAt(FINISH_S).z;
const railZ = new THREE.Vector4(-TURF_HALF_WIDTH, TURF_HALF_WIDTH, dirtZ - DIRT_HALF_WIDTH, dirtZ + DIRT_HALF_WIDTH);
export const LED_VERTEX_GLSL = /* glsl */ `
  varying vec4 vLedView;
  varying vec4 vRailHeight;
  varying vec3 vPanelSun;
  uniform vec4 uRailZ;
  uniform vec3 uSunDir;
  void ledView() {
    vPanelSun = uSunDir * mat3(modelMatrix);
    vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
    vec3 incident = world - cameraPosition;
    float distanceToPlane = -dot(incident, modelMatrix[2].xyz);
    vLedView.zw = incident.xy / max(1.0, distanceToPlane);
    vLedView.xy = world.xy + 115.0 * vLedView.zw;
    // 発光面は -Z 向き。反射光線が各ラチの真上を通る高さを求める。
    vRailHeight = world.y + (world.z - uRailZ) * vLedView.w;
  }
`;

/**
 * LED モジュールの見た目（ledTextures.ts のテクスチャ）。画面の UV と、画面に並ぶモジュールの数から引く。
 *   R: モジュールごとの明るさ  G: 継ぎ目  B: 色味のずれ  A: 輝度の落ちた素子
 */
export const LED_MODULE_GLSL = /* glsl */ `
  varying vec4 vLedView;
  varying vec4 vRailHeight;
  varying vec3 vPanelSun;
  uniform sampler2D uLedModules;
  uniform vec2 uModuleCount;
  uniform float uModulesPerTile;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyTop;
  uniform float uCloudCover;
  uniform float uWetness;
  // 3in1素子の丸い開口。1灯が2画素以下になる前に平均輝度へ移行し、モアレを防ぐ。
  float ledAperture(vec2 led) {
    vec2 footprint = fwidth(led);
    float span = max(footprint.x, footprint.y);
    if (span >= 0.49) return 1.0;
    float dotMask = 1.0 - smoothstep(0.245, 0.445, length(fract(led) - 0.5));
    // 半径0.345の発光面は面積の約38%。ズームで明るさが変わらないよう補正。
    return mix(0.12 + 2.31 * dotMask, 1.0, smoothstep(0.16, 0.49, span));
  }
  // 画面の法線方向に張り出した庇と側枠の影。映像と着順の境界には枠がない。
  float panelSunlight(vec2 block) {
    float incidence = max(0.0, vPanelSun.z);
    vec2 ray = vPanelSun.xy / max(0.001, incidence);
    vec2 toFrame = (uModuleCount - block) * ${LED_MODULE_SIZE};
    if (ray.x < 0.0) toFrame.x = block.x * ${LED_MODULE_SIZE};
    vec2 shadow = vec2(abs(ray.x) * ${VISION_REVEAL_DEPTH}, ray.y * ${VISION_HOOD_DEPTH});
    vec2 width = vec2(0.024) + 0.55 * fwidth(block) * ${LED_MODULE_SIZE};
    vec2 sunlit = smoothstep(-width, width, toFrame - shadow);
    return sunlit.x * sunlit.y * incidence * (1.0 - smoothstep(0.08, 0.90, uCloudCover));
  }
  // スタンドの前縁とガラス面。防眩面では輪郭が広がり、雨で濡れると
  // 反射が絞られる。手前の幕板と奥の窓で視差を変える。
  vec3 galleryReflection(vec4 tile, float wet) {
    vec2 tilt = (tile.rb - 0.5) * 7.2;
    vec2 gallery = vLedView.xy + tilt;
    vec2 windows = gallery + 9.0 * vLedView.zw;
    float blur = mix(2.6, 1.55, wet);
    float fascia = 1.0 - smoothstep(0.0, blur, abs(gallery.y - 8.56));
    float lintel = 1.0 - smoothstep(0.0, blur, abs(windows.y - 18.04));
    float panes = smoothstep(17.9, 20.0, windows.y) * (1.0 - smoothstep(22.2, 24.0, windows.y));
    float aisle = 1.0 - smoothstep(0.0, 4.1, abs(mod(gallery.x - 3.0, 18.0) - 9.0));
    float seats = smoothstep(1.0, 3.2, gallery.y) * (1.0 - smoothstep(14.0, 17.0, gallery.y));
    float glass = 0.65 + 0.18 * cos(0.79 * windows.x) + 0.17 * sin(0.158 * windows.x);
    vec3 sky = mix(uSkyHorizon, uSkyTop, 0.32);
    vec3 reflection = uSkyHorizon * (0.003 + seats * (0.005 + aisle * 0.009));
    // The rough cover also sees the sky past the grandstand roof when
    // the centre ray points down at the track. The distribution tightens
    // on a wet panel. Keep it continuous across the two display sources.
    float spread = mix(0.29, 0.17, wet);
    float elevation = vLedView.w + tilt.y * 0.009;
    float skyView = smoothstep(0.042 - spread, 0.042 + spread, elevation);
    float grazing = min(1.0, 4.1 * dot(vLedView.zw, vLedView.zw));
    reflection += sky * skyView * (0.056 + 0.048 * grazing);
    reflection += sky * (0.043 * panes * glass + 0.042 * smoothstep(26.0, 32.0, gallery.y));
    reflection += vec3(0.83, 0.94, 1.0) * (0.010 * fascia + 0.014 * lintel);
    return reflection * (1.0 + 0.64 * wet);
  }
  // 高い中継カメラからは下段にダート、中段に芝と白いラチが映る。
  // 防眩面のぼけを反射距離に比例させる。着順の横罫線とは独立に、
  // 設置角度の小さなずれによってパネルごとに位置が変わる。
  vec3 courseReflection(vec4 tile, float wet) {
    float field = 1.0 - smoothstep(-1.5, 3.5, vLedView.y);
    float tilt = (tile.b - 0.5) * 7.2;
    vec4 h = vRailHeight + tilt * vec4(1.0, 0.72, 0.63, 0.38);
    vec4 spread = vec4(1.56, 1.24, 1.06, 0.83) * (1.0 - 0.42 * wet) + fwidth(vRailHeight);
    vec4 below = 1.0 - smoothstep(-spread, spread, h);
    float turf = max(0.0, below.x - below.y);
    float sand = max(0.0, below.z - below.w);
    vec4 bars = 1.0 - smoothstep(vec4(0.0), spread, abs(h - 1.04));
    // 光沢のある白いラチは短い反射の筋を残し、砂は芝より暖色を帯びる。
    float rail = dot(bars, vec4(0.74, 1.0, 0.92, 0.63));
    vec3 ground = mix(vec3(0.003, 0.004, 0.002), vec3(0.004, 0.009, 0.005), turf);
    ground = mix(ground, vec3(0.018, 0.016, 0.012), sand);
    vec3 glint = vec3(0.013, 0.015, 0.016) * rail * (1.0 + 0.56 * wet);
    return (ground + glint) * field * (1.0 - 0.53 * uCloudCover);
  }
  vec3 panelLight(vec2 block, vec4 tile) {
    float wet = uWetness * uWetness;
    float light = 0.91 + 5.8 * (tile.r - 0.5);
    vec3 matte = vec3(0.011, 0.013, 0.016) * light * (1.0 - 0.34 * wet);
    matte += courseReflection(tile, wet) + galleryReflection(tile, wet);
    // 奥まった画面の四隅では側板と庇の双方に遮られ、外光が届きにくい。
    vec2 gap = min(block, uModuleCount - block) * ${LED_MODULE_SIZE};
    vec2 shade = smoothstep(vec2(0.0), vec2(${VISION_REVEAL_DEPTH}, ${VISION_HOOD_DEPTH}), gap);
    vec3 direct = vec3(0.043, 0.041, 0.039) * panelSunlight(block) * (1.0 - 0.58 * wet);
    return matte * (0.31 + 0.69 * shade.x * shade.y) + direct;
  }
  // 遮光板の幅は行間の約2割。投影された画素の上下端で積分値を引き、
  // ズーム中も線幅を保つ。遠景では平均値に収束させる。
  float lipIntegral(float y) {
    return floor(y) * 0.20 + min(fract(y), 0.20);
  }
  float louvreMask(float row) {
    float h = max(0.001, fwidth(row));
    float top = row + 0.1 + 0.5 * h;
    float coverage = (lipIntegral(top) - lipIntegral(top - h)) / h;
    return 1.0 - (coverage - 0.20) * 0.24 * (1.0 - smoothstep(0.36, 0.78, h));
  }
  // 発光面は映像と着順で共通。黒い遮光部は外光を反射し、点灯部からの
  // レンズ内の散乱光はその上に重なる。継ぎ目で散乱光まで切らない。
  vec3 applyLedModules(vec3 color, vec3 surround, vec2 screenUv) {
    vec2 block = screenUv * uModuleCount;
    vec4 module = texture2D(uLedModules, block / uModulesPerTile);
    float fine = 1.0 - smoothstep(0.06, 0.16, length(fwidth(block)));
    // 8灯ごとに横の遮光板。線の密度が上がったら平均に戻す。
    vec2 led = block * ${LEDS_PER_MODULE.toFixed(1)};
    // パネルの継ぎ目では発光部のほか、外光を反射する面も奥まる。
    float seam = 1.0 - module.g * 0.41 * fine;
    seam *= louvreMask(led.y / 8.0);
    float shift = (module.b - 0.5) * 0.22;
    vec3 emit = color * vec3(1.0 - shift, 1.0, 1.0 + shift);
    emit *= (0.70 + 0.60 * module.r) * module.a * ledAperture(led);
    // 斜めからは発光部が奥のマスクに隠れ、カバーの反射が相対的に強くなる。
    float facing = smoothstep(0.2, 0.97, inversesqrt(1.0 + dot(vLedView.zw, vLedView.zw)));
    vec3 housing = panelLight(block, module) * (1.6 - 0.6 * facing);
    // 正面に比べて斜めからはルーバーと開口の重なりが大きい。
    // 手前から奥へ輝度を連続的に落とし、外光の反射は減衰させない。
    float aperture = dot(abs(vLedView.zw), vec2(0.18, 0.31));
    float gain = (0.58 + 0.55 * facing) * max(0.86, 1.047 - aperture);
    // Preserve the dark mask and the colour of the source. Moving a
    // fraction of the light into the surround keeps flat fields uniform.
    float scatter = 0.15 + 0.041 * uWetness;
    vec3 light = gain * (emit * seam * (1.0 - scatter) + scatter * surround);
    // A soft shoulder on the camera response preserves the difference
    // between a sunlit white rail, a yellow number and a white glyph.
    float peak = max(light.r, max(light.g, light.b));
    float excess = max(0.0, peak - 0.78);
    light *= (0.78 + excess / (1.0 + 2.1 * excess)) / max(0.78, peak);
    return housing * seam * 0.68 + light;
  }
`;

const LED_FRAGMENT = /* glsl */ `
  {
    // 文字の縁のにじみは隣の灯まで。広い光暈は明るい灯が集まる所だけに残す。
    // 縮小時は 1 画素に入る灯の数が増えるため、細い分数の隙間まで埋めないようにする。
    vec3 nearLight = texture2D(map, vMapUv, 0.84).rgb * diffuse;
    vec3 farLight = texture2D(map, vMapUv, 2.35).rgb * diffuse;
    float energy = dot(farLight, vec3(0.2126, 0.7152, 0.0722));
    vec3 glow = mix(nearLight, farLight, 0.24 * smoothstep(0.06, 0.48, energy));
    // The video may not yet be available. Keep unlit glass across that
    // part of the screen instead of stretching the first column into it.
    float activePanel = step(0.0, vMapUv.x);
    vec3 surround = mix(diffuseColor.rgb, glow, 0.54 + 0.20 * uWetness);
    diffuseColor.rgb = applyLedModules(diffuseColor.rgb * activePanel, surround * activePanel, vScreenUv);
  }
`;

export interface LedModules {
  daylight: Pick<CourseUniforms, "uCloudCover" | "uSkyHorizon" | "uSkyTop" | "uWetness" | "uSunDir">;
  texture: THREE.Texture;
  /** 画面に並ぶモジュールの数（横, 縦） */
  count: THREE.Vector2;
  /** テクスチャ 1 枚に並ぶモジュールの数 */
  perTile: number;
}

/** LED モジュールのユニフォーム（画面と中継映像の枠で共有する） */
export const ledModuleUniforms = (modules: LedModules) => ({
  uRailZ: { value: railZ },
  uSunDir: modules.daylight.uSunDir,
  uSkyTop: modules.daylight.uSkyTop,
  uSkyHorizon: modules.daylight.uSkyHorizon,
  uCloudCover: modules.daylight.uCloudCover,
  uWetness: modules.daylight.uWetness,
  uLedModules: { value: modules.texture },
  uModuleCount: { value: modules.count },
  uModulesPerTile: { value: modules.perTile },
});

/** ターフビジョンの画面（Canvas の映像を LED の粒で表示する） */
export const createLedScreenMaterial = (map: THREE.Texture, modules: LedModules) => {
  const material = new THREE.MeshBasicMaterial({ map, toneMapped: false });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, ledModuleUniforms(modules));
    // The panel map covers only the right-hand area. Keep physical LEDs
    // and their reflections in full-screen coordinates across the join.
    const screenUv = "varying vec2 vScreenUv;\n";
    shader.vertexShader =
      screenUv +
      LED_VERTEX_GLSL +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nledView(); vScreenUv = uv;");
    shader.fragmentShader =
      screenUv +
      LED_MODULE_GLSL +
      shader.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n" + LED_FRAGMENT);
  };
  return material;
};
