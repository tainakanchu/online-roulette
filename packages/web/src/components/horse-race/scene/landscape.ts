import * as THREE from "three";
import { infieldMap, mapArea, racePlantings } from "./infieldLayout";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { SAND_VERGE_GLSL } from "./sandVerge";
import { SURFACE_GLSL, type CourseUniforms } from "./surfaceCommon";
import { TURF_STRIPE_PERIOD } from "./trackRibbon";
import { TURF_COVER_GLSL } from "./turfCover";
import { surfaceShadow } from "./surfaceShadow";
import { VISION_APRON_GLSL } from "./visionBeds";

// 遠景のシェーダー（丘・コースの外側の地面）。
// 共有の 3D テクスチャ（noise3）をワールド座標で大きく引いて、森と草地の塊・畑のような濃淡を作る。

const WORLD_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vLandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const HILL_COLOR = /* glsl */ `
  {
    vec3 p = vLandWorld;
    // 山肌の 3D テクスチャ（mountainTextures.ts）を 2 つの大きさで引く。
    //   R: 樹冠の凹凸  G: 植生（0 草地・畑 / 0.5 広葉樹 / 1 針葉樹）  B: 尾根と谷筋  A: 岩・裸地・林道
    vec4 fine = texture(uMountainDetail, p / 60.0);
    vec4 broad = texture(uMountainDetail, p / 240.0 + 0.37);
    // 植生は大きな分布を主にし、高い所ほど針葉樹に寄せる
    float vegetation = clamp(mix(broad.g, fine.g, 0.3) + smoothstep(25.0, 70.0, p.y) * 0.3, 0.0, 1.0);
    vec3 meadow = vec3(0.17, 0.27, 0.09) * (0.85 + 0.3 * fine.r);
    vec3 broadleaf = vec3(0.05, 0.13, 0.04);
    vec3 conifer = vec3(0.02, 0.06, 0.03);
    vec3 color = vegetation < 0.5
      ? mix(meadow, broadleaf, smoothstep(0.25, 0.5, vegetation))
      : mix(broadleaf, conifer, smoothstep(0.55, 0.85, vegetation));
    // 森では樹冠の丸い凹凸が明暗になる（草地は平ら）
    float forest = smoothstep(0.3, 0.5, vegetation);
    color *= mix(1.0, 0.55 + 0.9 * fine.r, forest);
    // 谷筋は暗く、尾根は明るい
    color *= 0.72 + 0.4 * mix(broad.b, fine.b, 0.5);
    // 岩場・伐採地・林道
    color = mix(color, vec3(0.26, 0.24, 0.2), smoothstep(0.7, 0.95, fine.a) * 0.6);
    diffuseColor.rgb = color;
  }
`;

/** 遠くの丘（なめらかな球をつぶした形）。山肌は 3D テクスチャ（createMountainDetail）で描く */
export const createHillMaterial = (detail: THREE.Data3DTexture) => {
  const material = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), { uMountainDetail: { value: detail } });
    shader.vertexShader =
      "varying vec3 vLandWorld;\n" + shader.vertexShader.replace("#include <begin_vertex>", WORLD_VERTEX);
    shader.fragmentShader =
      "varying vec3 vLandWorld;\nuniform sampler3D uMountainDetail;\n" +
      NOISE3D_GLSL +
      shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n" + HILL_COLOR);
  };
  return material;
};

const GROUND_COLOR = /* glsl */ `
  float grassHeight = 0.0;
  float grassMask = 0.0;
  float lawnSky = 1.0;
  float laneFilm = 0.0;
  {
    vec3 p = vLandWorld;
    if (all(lessThan(abs(p.xz - uPaddockFloor.xy), uPaddockFloor.zw))) discard;
    if (uPaddockFloor.z == 0.0) {
      TurfCover field = cutTurf(map, p.xz);
      vec2 cover = field.patchiness;
      vec2 patchiness = field.growth;
      // Carry the larger crowns through the cut along the rail. The
      // fine colour streaks are leaves, not deep grooves in the soil.
      grassHeight = 0.33 * field.height + 0.006 * field.crown + 0.004 * field.rootDensity;
      vec2 plan = texture2D(uGroundPlan, (p.xz - uPlanArea.xy) / uPlanArea.zw).rg;
      // Nearby boughs block the wet lawn's view of the sky. In a
      // low tracking shot a uniform reflection washes out their contact
      // even when the diffuse grass is in shade. Use the same footprint
      // and let open, closely cut patches return more of the sky.
      float openCut = 0.62 * (1.0 - field.rootDensity) + 0.38 * patchiness.g;
      lawnSky = (0.54 + 0.78 * openCut) * (1.0 - 0.95 * plan.g);
      float d = (1.0 - plan.r) * 4.0;
      // A narrow rolled service track, its pale aggregate rubbed dark by
      // tyres, with a drainage channel and a concrete sill on either side.
      float aa = min(0.43, 0.04 + 0.42 * fwidth(d));
      // Overlapping tyre marks wander and fade as the loose top layer
      // dries. Reuse the turf's metre-scale and broader ground variation
      // so the wet patches extend past the kerb into the verge.
      float worn = smoothstep(0.32, 0.68, 0.70 * patchiness.r + 0.30 * cover.g);
      float track = d - 0.79 + 0.38 * (patchiness.g - 0.5) + 0.09 * (cover.r - 0.5);
      float wheel = (0.16 + 0.84 * worn)
        * (1.0 - smoothstep(0.04, 0.25 + 0.20 * worn + aa, abs(track)));
      float gutter = 1.0 - smoothstep(0.04, 0.14 + aa, abs(d - 1.93));
      float edging = smoothstep(1.97 - aa, 2.08 + aa, d);
      // Water collects in the gutter where the taller margin has not
      // been rolled down. Follow the same patches out onto the grass.
      float damp = smoothstep(0.28, 0.71, 0.44 * cover.g + 0.32 * patchiness.g + 0.24 * field.rootDensity);
      float tufts = 0.49 * field.rootDensity + 0.31 * cover.r + 0.20 * field.crown;
      vec3 sill = mix(vec3(0.44,0.43,0.38), vec3(0.23,0.24,0.21), damp);
      vec3 road = mix(vec3(0.224,0.21,0.184), sill, edging);
      road *= (0.74 + 0.4 * cover.r + 0.15 * patchiness.r - 0.14 * wheel - 0.40 * gutter) * (1.0 - 0.3*uWetness);
      float verge = smoothstep(2.18 - aa, 2.37 + aa, d + 0.22 * (tufts - 0.5));
      grassMask = verge;
      diffuseColor.rgb = wetTurf(field.color, uWetness);
      float grain = field.height * 66.0 - 0.46;
      // Fines wash out of the wheel paths and collect on the shoulder.
      float silt = smoothstep(1.05, 1.87, d + 0.58 * (cover.r - 0.5) + 0.23 * grain)
        * (1.0 - edging) * smoothstep(0.26, 0.72, patchiness.g + 0.30 * grain);
      road = mix(road, vec3(0.30, 0.243, 0.17) * (1.0 - 0.56 * uWetness), 0.58 * silt);
      road *= 0.95 + 0.12 * patchiness.g - uWetness * (0.08 * worn + (0.11 + 0.29 * damp) * gutter);
      road *= max(0.54, 0.91 + 0.41 * grain - 0.1 * wheel + 0.09 * cover.g);
      road *= 0.82 + 0.18 * smoothstep(0.04, 0.33 + aa, abs(d - 2.26));
      // Water stays in tyre depressions and against the kerb. The
      // raised centre drains first. Keep reflections off the verge
      // and attenuate them beneath the board, hedges and vehicles.
      float pool = smoothstep(0.46, 0.78, 0.60 * damp + 0.40 * patchiness.r - 0.24 * grain);
      float rut = wheel * (0.29 + 0.48 * damp);
      float channel = gutter * (0.41 + 0.53 * damp);
      laneFilm = smoothstep(0.24, 1.0, uWetness) * (1.0 - verge) * (1.0 - 0.92 * plan.g)
        * min(1.0, 0.09 + max(rut, channel) + 0.43 * pool * (1.0 - edging));
      // Grass continues under the tubes. Contact near each socket
      // darkens the mown margin. The rest recovers unevenly between
      // posts, leaving isolated traces of exposed soil.
      float margin = max(-vMapUv.y, vMapUv.y - 1.0);
      float postOffset = 0.15 + 0.45 * step(1.0, vMapUv.y);
      float station = abs(fract(vMapUv.x + 0.5) - 0.5) * 3.0;
      float socket = length(vec2(station, margin - postOffset));
      float footprint = fwidth(margin);
      float soft = min(0.38, 0.034 + 0.74 * footprint);
      float shade = 1.0 - smoothstep(0.04, 0.25 + soft, socket);
      float wear = 1.0 - smoothstep(0.04, 0.43 + soft, abs(margin - postOffset + 0.16 * (cover.r - 0.5)));
      float dry = smoothstep(0.42, 0.83, 0.51 * cover.g + 0.32 * patchiness.r + 0.17 * cover.r + 0.27 * grain);
      float straw = smoothstep(0.0, 0.11, margin) * (wear * (0.06 + 0.47 * dry) + 0.33 * shade);
      vec3 vergeColor = vec3(0.194, 0.155, 0.063) * (1.0 + 0.72 * grain) * (1.0 - 0.40 * uWetness);
      // The first few centimetres of the lower shoulder are visible
      // beneath the raised sand from a low camera on the other side.
      if (vSandVerge > 0.5 && margin < grassReach) {
        float deposit = sandVergeColor(diffuseColor.rgb, cover, max(0.0, margin), footprint);
        grassMask *= 1.0 - 0.88 * deposit;
      }
      diffuseColor.rgb = mix(diffuseColor.rgb, vergeColor, straw) * (1.0 - 0.33 * shade);
      // The mower leaves a ragged shoulder beside the kerb. Worn places
      // expose the loam, denser growth hides the concrete and the wet sky.
      // Fade before d saturates at the edge of the ground-plan texture.
      float shoulder = 1.0 - smoothstep(2.20, 3.02 + 0.81 * cover.r, d + 0.22 * (tufts - 0.5));
      float bare = shoulder * (1.0 - smoothstep(0.22, 0.62, tufts - 0.29 * field.dry));
      diffuseColor.rgb = mix(diffuseColor.rgb, vergeColor, 0.77 * bare);
      diffuseColor.rgb *= 1.0 - shoulder * (0.14 + 0.33 * damp + 0.06 * uWetness);
      lawnSky *= 1.0 - shoulder * (0.35 + 0.38 * damp);
      diffuseColor.rgb = mix(road, diffuseColor.rgb, verge) * (1.0 - 0.78 * plan.g);
      ${VISION_APRON_GLSL}
    } else {
      // Keep the unmown paddock lawn independent of the race course.
      vec2 patchiness = noise3(vec3(p.xz * 0.018, 0.37)).rg;
      vec2 cover = noise3(vec3(p.xz * 0.083, 0.50)).rg;
      float patchy = dot(patchiness, vec2(0.43, 0.19)) + dot(cover, vec2(0.21, 0.17));
      float dry = smoothstep(0.47, 0.72, 0.57 * patchiness.r + 0.43 * cover.r);
      vec3 turf = texture2D(map, p.xz / 1.54).rgb;
      vec3 second = texture2D(map, mat2(0.55, 0.835, -0.835, 0.55) * p.xz / 2.9).rgb;
      diffuseColor.rgb = mix(turf, second, 0.29) * vec3(0.57, 0.79, 0.81) * (0.48 + 0.96 * patchy);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(1.51, 0.95, 0.84), dry);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.65, 0.70, 0.60), uWetness);
    }
  }
`;

/** コースの外側の地面。芝のタイルテクスチャの繰り返しを大きなムラで隠す */
export const createFarGroundMaterial = (
  map: THREE.Texture,
  paddockFloor: THREE.IUniform<THREE.Vector4>,
  uniforms: CourseUniforms,
  board: { x: number; z: number }
) => {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.95 });
  const { x, z, width, height, scale } = mapArea;
  const plan = new THREE.DataTexture(
    infieldMap(racePlantings(), uniforms.uSunDir.value),
    width,
    height,
    THREE.RGFormat
  );
  plan.minFilter = plan.magFilter = THREE.LinearFilter;
  plan.needsUpdate = true;
  material.addEventListener("dispose", () => plan.dispose());
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), uniforms, {
      uPaddockFloor: paddockFloor,
      uGroundPlan: { value: plan },
      uVisionBase: { value: new THREE.Vector2(board.x, board.z) },
      uStripePeriod: { value: TURF_STRIPE_PERIOD },
      uPlanArea: { value: new THREE.Vector4(x, z, width / scale, height / scale) },
    });
    const groundVaryings = "varying vec3 vLandWorld;\nvarying float vSandVerge;\n";
    shader.vertexShader =
      "attribute float sandVerge;\n" +
      groundVaryings +
      shader.vertexShader.replace("#include <begin_vertex>", WORLD_VERTEX + "vSandVerge = sandVerge;\n");
    shader.fragmentShader =
      groundVaryings +
      "uniform vec4 uPaddockFloor;\nuniform sampler2D uGroundPlan;\nuniform vec4 uPlanArea;\nuniform vec2 uVisionBase;\n" +
      NOISE3D_GLSL +
      SURFACE_GLSL +
      SAND_VERGE_GLSL +
      TURF_COVER_GLSL +
      surfaceShadow(shader.fragmentShader)
        .replace("#include <map_fragment>", GROUND_COLOR)
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor - 0.57 * laneFilm, mix(0.84, 0.54 + 0.20 * (1.0 - lawnSky), uWetness), grassMask);`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          vec3 grassNormal = vec3(0.0, 1.0, 0.0);
          if (uPaddockFloor.z == 0.0) {
            vec3 up = normalize(cross(dFdx(vLandWorld), dFdy(vLandWorld)));
            // Use the interpolated grade through the rounded shoulder.
            // A face normal makes the break below the rail a second stripe.
            if (vSandVerge > 0.5 && vMapUv.y > 1.0) {
              up = normalize(mix(normal * mat3(viewMatrix), vec3(0.0, 1.0, 0.0), smoothstep(2.65, 4.0, vMapUv.y)));
            }
            float detail = 1.0 - smoothstep(0.085, 0.30, length(fwidth(vLandWorld.xz)));
            grassNormal = normalize(mix(up, bumpNormal(vLandWorld, up, grassHeight), detail * 0.66));
            normal = normalize(mix(normal, mat3(viewMatrix) * grassNormal, grassMask));
          }`
        )
        .replace(
          "#include <opaque_fragment>",
          `
          outgoingLight = mix(outgoingLight,
            canopyLight(outgoingLight, totalSpecular, reflectedLight.indirectDiffuse, vLandWorld, 0.0), grassMask);
          if (uWetness > 0.0 && grassMask + laneFilm > 0.0) {
            vec3 wetUp = normalize(mix(grassNormal, vec3(0.0, 1.0, 0.0), 0.87 * laneFilm));
            float gloss = uWetness * 0.13 * grassMask * lawnSky + 0.32 * laneFilm;
            outgoingLight = wetReflection(outgoingLight, vLandWorld, wetUp, gloss);
          }
          #include <opaque_fragment>`
        );
  };
  return material;
};
