import * as THREE from "three";
import {
  COURSE_SECTIONS,
  DIRT_HALF_WIDTH,
  NAKAYAMA_DIRT,
  NAKAYAMA_INNER,
  NAKAYAMA_OUTER,
  nearestCoursePoint,
  tracksideOffset,
  type CoursePath,
} from "../../../utils/trackPath";
import { patrolTowerShade } from "./sceneryShade";
import {
  TRACK,
  COURSE_END,
  COURSE_START,
  FINISH_X,
  POND,
  STANDS,
  TRACK_HALF_WIDTH,
  sceneryGroundY,
  trackMatrix,
  VISION_BASE,
} from "./environment";
import { createExtrasTextures } from "./extrasTextures";
import { ambulanceContacts, courseAmbulance, seatAmbulance } from "./courseAmbulance";
import type { ClothFlags } from "./clothFlag";
import { createFlagDepthMaterial, createFlagMaterial, createFlagUniforms, type FlagUniforms } from "./flag";
import { createFlowerBed, createLeafTips } from "./paddockFlowers";
import { centroidColors } from "./centroidColors";
import { hedgeBatches, seatHedge, seatPlanting, shadePlanter, softenCanopy } from "./coursePlanting";
import {
  planterFringe,
  planterJoints,
  planterOffset,
  planterShade,
  trimVisionHedge,
  visionPlanting,
} from "./visionBeds";
import { hedgeShade, jumpShade, staggerHedgeJoints } from "./hedgeProfile";
import { createInfield } from "./infield";
import { dirtHedgeOffset, dirtHedgeStations, PATROL_TOWER_X, serviceSpurs } from "./infieldLayout";
import { createGateCrew } from "./gateCrew";
import { gateStaffLayout } from "./gateStaffLayout";
import { cullStaticBatch } from "./staticBatch";
import { horseTransport, seatHorseTransport, transportContacts } from "./horseTransport";
import { fitMaintenanceVehicle, maintenanceContacts, tankerGlass } from "./maintenanceVehicle";
import { loadModel, takeNode, type ModelNode, type ModelPart } from "./models";
import { createConcreteMaterial } from "./props";
import { createRustyMetalMaterial } from "./rust";
import { BUMP_GLSL, COURSE_UNIFORMS_GLSL, SKY_GLSL, type CourseUniforms } from "./surfaceCommon";
import { cullByFootprint, cullRow, cullStretches } from "./viewCulling";

// コース全般の備品・車両・植栽・係員（JRA の競馬場で見かけるもの）。
// Blender で作った course-extras.glb のノードを、シーン側のマテリアルに差し替えて置く。
// 同じノードを何か所にも置くので、マテリアルごとに InstancedMesh にまとめる（置く数が増えても描画の呼び出しは増えない）。
// glb のノードは +X が前（車両の進行方向・人の向き）、原点は接地面の中心。
//
// 置き場所（走路は x 方向。+Z が内馬場、-Z がスタンド側）
// - 発走地点で変わるもの: ゲート車・係員・カンパイ係員・救急車
//   救急車はコースの内側で待機する（東京競馬場では 4 台。落馬の起きやすい所に寄せ、発走地点によって配置を変える）
// - 変わらないもの: 馬運車・ハロー車・散水車・写真判定カメラの塔・障害コースの生垣と竹柵・外周の生垣・植え込み・花壇・地下馬道

const NODE_NAMES = [
  "GateTractor",
  "Ambulance",
  "AmbulanceBeacon",
  "HorseAmbulance",
  "HarrowTractor",
  "WaterTruck",
  "StaffPerson",
  "FlagPerson",
  "FlagPersonCloth",
  "SteepleHedge",
  "SteepleFence",
  "HedgeSegment",
  "ShrubCluster",
  "FlowerBed",
  "TunnelEntrance",
  "PhotoFinishTower",
] as const;
type ExtraNode = (typeof NODE_NAMES)[number];

/** ノードの +X（前）をどちらへ向けるか（Y 軸まわりの回転） */
const FACE = {
  /** ゴールの方（+X） */
  finish: 0,
  /** スタートの方（-X） */
  start: Math.PI,
  /** 内馬場の方（+Z） */
  infield: -Math.PI / 2,
  /** スタンドの方（-Z） */
  stands: Math.PI / 2,
};

/** 内馬場の帯。走路の内側から順に、救急車などが待機する通路・障害コース・外周の生垣 */
const INFIELD = {
  serviceZ: TRACK_HALF_WIDTH + 47,
  steepleZ: TRACK_HALF_WIDTH + 54,
  hedgeZ: TRACK_HALF_WIDTH + 64,
};
const HEDGE_HALF_TURN = new THREE.Matrix4().makeScale(-1, 1, -1);
const screenEnd = 1732;

// Past the merge, the two surveys follow the same bend with different
// lap distances. The taller outer screen already serves both courses
// here, including its access gaps. Resume the low hedge on the run-in.
const lapDifference = NAKAYAMA_OUTER.circumference - NAKAYAMA_INNER.circumference;
const mergeStation = COURSE_SECTIONS.find(section => section.path === NAKAYAMA_OUTER)!.end - lapDifference;
export function needsInnerHedge(station: number) {
  return station < mergeStation || station >= screenEnd - lapDifference;
}

// Park just beyond the steep section, on the level shoulder by the hedge.
// The rear loading ramp points away from the dirt course.
export const horseboxParking = {
  node: "HorseAmbulance",
  x: serviceSpurs[0] - 0.78,
  z: INFIELD.hedgeZ + 1.5,
  angle: FACE.stands,
} as const;

// 入線後に勝ち馬を追う内馬場のカメラより奥に停める。幅6.6mのハローを
// 管理道路へ張り出させず、手前の生け垣と奥の横断路の間で縦列に並べる。
export const maintenanceParking = [
  { node: "HarrowTractor", x: serviceSpurs[1] + 7, z: INFIELD.hedgeZ + 12, angle: FACE.stands },
  { node: "WaterTruck", x: serviceSpurs[1] + 7, z: INFIELD.hedgeZ + 25, angle: FACE.stands },
] as const;

/** 芝1,200mでは内馬場から発馬機の奥まで見えるので、
 * ゲート車は外ラチに沿って誘導員の後方で待機させる。 */
export function gateTractorParking(start: number, path: CoursePath) {
  const outerSprint = path === NAKAYAMA_OUTER && start === FINISH_X - 1200;
  return {
    node: "GateTractor",
    x: start - (outerSprint ? 58 : 9),
    z: -(TRACK_HALF_WIDTH + 4),
    angle: outerSprint ? FACE.finish : FACE.infield,
  } as const;
}

export interface CourseExtraModels {
  nodes: Map<ExtraNode, ModelNode>;
  /** 救急車のローカル座標で、回転灯を載せる位置 */
  beaconAttachment: THREE.Vector3;
  /** カンパイ係員のローカル座標で、白旗の布を付ける位置 */
  clothAttachment: THREE.Vector3;
}

const toVector = (value: unknown, fallback: THREE.Vector3) =>
  Array.isArray(value) && value.length === 3
    ? new THREE.Vector3(Number(value[0]), Number(value[1]), Number(value[2]))
    : fallback;

/** course-extras.glb を読み込む。ノードが欠けていたら失敗にする（備品なしのまま走らせる） */
export const loadCourseExtraModels = async (): Promise<CourseExtraModels> => {
  const gltf = await loadModel("course-extras.glb");
  const nodes = new Map<ExtraNode, ModelNode>();
  for (const name of NODE_NAMES) {
    // Both procedural vehicles already have canvas-oriented livery UVs.
    if (name === "HorseAmbulance" || name === "Ambulance") {
      nodes.set(name, name === "Ambulance" ? courseAmbulance() : horseTransport());
      continue;
    }
    const node = takeNode(gltf, name);
    if (!node || node.parts.length === 0) throw new Error(`course-extras.glb: ${name} not found`);
    if (name === "HarrowTractor" || name === "WaterTruck") fitMaintenanceVehicle(name, node);
    for (const part of node.parts) {
      if (part.materialName === "Foliage" && (name === "HedgeSegment" || name === "SteepleHedge")) {
        const flat = part.geometry;
        part.geometry = softenCanopy(flat);
        flat.dispose();
      }
      if (name === "FlowerBed" && part.materialName === "Concrete") shadePlanter(part.geometry);
      // 側面の塗装の面は、glTF の UV（画像の上が v = 0）を Canvas のテクスチャ（下が v = 0）に合わせて縦に反転しておく
      const uv = part.geometry.getAttribute("uv") as THREE.BufferAttribute | undefined;
      const isLivery = part.materialName.startsWith("Livery");
      if (!isLivery || !uv) continue;
      for (let i = 0; i < uv.count; i += 1) uv.setY(i, 1 - uv.getY(i));
    }
    nodes.set(name, node);
  }
  const extras = (name: string): Record<string, unknown> => gltf.scene.getObjectByName(name)?.userData ?? {};
  return {
    nodes,
    beaconAttachment: toVector(extras("Ambulance").beacon_attachment, new THREE.Vector3(1.5, 3.26, 0)),
    clothAttachment: toVector(extras("FlagPerson").cloth_attachment, new THREE.Vector3(0.15, 3.65, 0.7)),
  };
};

/** 種から決まる乱数（mulberry32）。植え込みの散らし方を毎回同じにする */
const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Placement {
  node: ExtraNode;
  path?: CoursePath;
  x: number;
  z: number;
  /** 地面からの高さ（回転灯を屋根に載せるときなど） */
  y?: number;
  angle?: number;
  scale?: number;
  heightScale?: number;
  parent?: { at: Placement; offset: THREE.Vector3 };
}

// ----- 3D テクスチャで細部を描くマテリアル（extrasTextures.ts） -----

const DETAIL_VERTEX = /* glsl */ `
  #include <begin_vertex>
  #ifdef USE_INSTANCING
    mat4 extraModel = modelMatrix * instanceMatrix;
  #else
    mat4 extraModel = modelMatrix;
  #endif
  vExtraWorld = (extraModel * vec4(transformed, 1.0)).xyz;
  vExtraHeight = transformed.y;
  #ifdef USE_COLOR
    // The shared geometry repeats every six metres. Carry the same
    // exposure through a joint in either direction, including the skirt.
    vec2 site = mix(hedgeSites.xy, hedgeSites.zw, 0.5 + position.x / 6.0);
    float tip = smoothstep(0.04, 1.52, position.y);
    vTallHedge = step(1.5, extraModel[1].y);
    vOpenEnd = min(3.0 + position.x + 3.0 * (1.0 - hedgeEnds.x),
                   3.0 - position.x + 3.0 * (1.0 - hedgeEnds.y));
    // The sheared lip dips gently between plants. Work in world space
    // across each seam, keeping the clippings embedded in the crest.
    float dip = sin(dot(vExtraWorld.xz, vec2(1.84, 1.13))) *
        sin(dot(vExtraWorld.xz, vec2(-1.53, 2.12)));
    float shoulder = smoothstep(1.20, 1.54, position.y) * vTallHedge;
    float trim = shoulder * (0.038 * dip - 0.042 * (1.0 - smoothstep(0.0, 0.48, vOpenEnd)));
    transformed.y += trim;
    vExtraWorld.y += extraModel[1].y * trim;
    vec3 newLeaf = mix(vec3(0.74, 0.89, 1.06), vec3(1.13, 1.04, 0.89), site.y);
    vColor.rgb *= mix(vec3(0.64, 0.70, 0.75), newLeaf, tip)
      * mix(0.76, 1.17, site.x);
  #endif
  // The boundary hedges are taller than their original planting modules.
  mat3 basis = mat3(extraModel);
  vec3 scale2 = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
  vExtraNormal = normalize(basis * (objectNormal / scale2));
`;

/**
 * 生垣・低木の葉（foliage: R 葉の塊の明暗 G 新芽 B 茂みの奥行き A 枯れ葉）。
 * 株、枝、小枝、葉の大きさで引き分け、遠目のまとまりと近くの葉の粒を重ねる
 */
const FOLIAGE = {
  color: /* glsl */ `
    // Sample across the rows so that a straight hedge never follows one
    // repeating slice of the noise volume. The larger branches guide the
    // orientation of each smaller shoot, in world space across module joins.
    vec3 row = vExtraWorld;
    row.xz = mat2(0.87, 0.49, -0.49, 0.87) * row.xz;
    #ifdef USE_COLOR
      // A stamp in this 64³ volume is ~5 voxels wide. Use the full
      // detail for side shoots (12 cm) and leaves (4–6 cm) only.
      // Average clusters before shading the branches and the crown.
      vec4 canopy = textureLod(uDetail, row / vec3(29.3, 18.4, 28.1), 2.45);
      vec4 branch = textureLod(uDetail, row / vec3(6.71, 3.22, 6.71) + 0.18, 2.18);
      vec4 leafBroad = texture(uDetail, vExtraWorld / vec3(1.62, 1.08, 1.62) + 0.037 * canopy.brg);
      vec4 leafFine = texture(uDetail, row / vec3(0.73, 0.49, 0.73) + 0.042 * branch.rgb);
    #else
      vec4 canopy = texture(uDetail, row / vec3(47.3, 28.4, 41.0));
      vec4 branch = texture(uDetail, row / 13.9 + 0.18);
      vec4 leafBroad = texture(uDetail, vExtraWorld / vec3(4.6, 2.45, 4.6) + 0.048 * canopy.brg);
      vec4 leafFine = texture(uDetail, row / vec3(1.24, 0.77, 1.24) + 0.060 * branch.rgb);
    #endif
    float leafClump = mix(leafBroad.r, leafFine.r, 0.55);
    float leafDepth = mix(leafBroad.b, leafFine.b, 0.65);
    float crown = smoothstep(0.04, 1.65, vExtraHeight);
    // Reuse the opaque centre of the last atlas tile on every face. Mirrored
    // repeats keep the edges continuous as the projection turns around a shrub.
    // Cross the primary projection with a second oblique layer. Vary the
    // blend instead of warping the leaves into streaks at telephoto range.
    vec3 f = vExtraWorld * vec3(1.18, 1.72, 1.18) + 0.10 * branch.rgb + 0.29 * canopy.brg;
    mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
    vec2 sideX = abs(fract(turn * f.zy) * 2.0 - 1.0);
    vec2 top = abs(fract(turn * f.xz) * 2.0 - 1.0);
    vec2 sideZ = abs(fract(turn * f.xy) * 2.0 - 1.0);
    vec3 blend = vExtraNormal * vExtraNormal;
    blend /= max(dot(blend, vec3(1.0)), 0.001);
    vec2 offset = vec2(0.806, 0.179), span = vec2(0.137, 0.157);
    vec3 foliage = texture2D(map, offset + sideX * span).rgb * blend.x
      + texture2D(map, offset + top * span).rgb * blend.y
      + texture2D(map, offset + sideZ * span).rgb * blend.z;
    const vec3 fanU = vec3(1.03, -0.43, 0.89), fanV = vec3(0.46, 1.21, -0.64);
    vec2 oblique = vec2(dot(f, fanU), dot(f, fanV));
    vec2 flush = abs(fract(oblique) * 2.0 - 1.0);
    vec3 shoots = texture2D(map, offset + flush * span).rgb;
    float visibility = smoothstep(0.26, 0.76, 0.59 * leafBroad.g + 0.41 * branch.r);
    #ifdef USE_COLOR
      // The bevel can be parallel to the secondary projection. Return
      // to the three main planes before it stretches leaves into stripes.
      vec3 facing = cross(dFdx(f), dFdy(f));
      float alignment = abs(dot(facing, normalize(cross(fanU, fanV)))) / max(length(facing), 1e-10);
      visibility *= smoothstep(0.13, 0.56, alignment);
    #endif
    foliage = mix(foliage, shoots, visibility);
    // At distance the unresolved blades blend towards the dark green
    // interior, avoiding a repeating diagonal stripe during a pan.
    float leafSize = length(fwidth(vExtraWorld));
    float fine = 1.0 - smoothstep(0.008, 0.11, leafSize);
    vec3 leafColor = mix(vec3(0.039, 0.077, 0.027), min(foliage, vec3(0.25)), 0.12 + 0.72 * fine);
    // Separate the shaded wood, mature leaves and new flush. Hue follows
    // the coarse canopy, while the light changes within each spray.
    float warmth = smoothstep(0.18, 0.69, 0.64 * canopy.g + 0.36 * branch.g);
    float openSky = smoothstep(0.03, 0.76, vExtraNormal.y);
    float exposed = smoothstep(0.26, 0.74, 0.55 * branch.r + 0.45 * leafClump);
    float young = smoothstep(0.26, 0.78, 0.37 * leafFine.g + 0.63 * leafBroad.g) * exposed;
    #ifdef USE_COLOR
      // On a sheared hedge the pale, sun-facing shoots are confined to
      // shallow ledges. Keep yellow highlights out of the shaded recesses.
      warmth = 0.16 + 0.48 * warmth;
      young *= 0.22 + 0.45 * openSky;
    #endif
    leafColor *= mix(vec3(0.55, 0.77, 0.98), vec3(1.19, 0.98, 0.65), warmth);
    leafColor *= 0.56 + 0.57 * exposed + 0.33 * smoothstep(0.04, 0.34, leafDepth);
    leafColor *= mix(vec3(0.46, 0.45, 0.53), vec3(0.76, 0.81, 0.85), crown);
    leafColor += vec3(0.057, 0.055, 0.011) * young * (0.36 + 0.64 * crown);
    leafColor = mix(leafColor, vec3(0.20, 0.134, 0.045), leafFine.a * 0.19);
    // Continue broad shelves of dark foliage and sunlit growth across
    // neighbouring sections. Keep the woody interior cool in the hollows.
    float swell = smoothstep(0.29, 0.69, 0.39 * canopy.r + 0.46 * branch.r + 0.15 * leafBroad.b);
    #ifdef USE_COLOR
      swell = 0.28 + 0.43 * swell;
    #endif
    float foot = smoothstep(0.01, 0.66, vExtraHeight + 0.36 * (leafBroad.r - 0.5) + 0.25 * (swell - 0.5));
    leafColor *= mix(vec3(0.42, 0.32, 0.29), vec3(1.0), foot);
    leafColor *= mix(vec3(0.55, 0.68, 0.81), vec3(1.53, 1.30, 1.05), swell);
    #ifdef USE_COLOR
      // The outer fans catch some skylight even when the old wood
      // underneath is in shade. Keep that light separate from the
      // broad colour of the crown so it doesn't repeat down the row.
      float fan = smoothstep(0.21, 0.69, 0.34 * leafBroad.r + 0.44 * leafFine.r + 0.22 * branch.g);
      float light = max(0.0, dot(vExtraNormal, uSunDir));
      vec3 bud = mix(vec3(0.013, 0.029, 0.015), vec3(0.031, 0.046, 0.011), warmth);
      leafColor += bud * fan * foot * (0.39 + 0.21 * light + 0.27 * young);
      // On the clipped face the second row of leaves shades the gaps
      // in the first. At telephoto scale these rows read as a continuous
      // deep green band. Let the exposed top retain its pale shoots.
      float layered = smoothstep(0.005, 0.034, leafSize);
      vec3 interior = mix(vec3(0.014, 0.034, 0.016), vec3(0.036, 0.067, 0.029),
        0.19 * swell + 0.31 * crown + 0.50 * openSky);
      float overlap = (0.24 + 0.23 * layered) * (1.0 - 0.31 * openSky);
      leafColor = mix(leafColor, interior * (0.39 + 0.61 * foot), overlap);
      // Keep recessed branches distinct even after the finest leaves merge.
      float undercut = smoothstep(0.22, 0.61, 0.26 * branch.r + 0.74 * canopy.r);
      leafColor *= 0.63 + 0.56 * undercut + 0.16 * fan - 0.13 * openSky;
      // Along the outside rail, successive cuts leave a stepped face.
      // Sunlight reaches the new tips even on the side away from the
      // sun, while the lower tiers fall back into the woody interior.
      float browse = 0.43 * branch.b + 0.34 * leafBroad.r + 0.23 * leafFine.r;
      float shelf = smoothstep(0.19, 0.69, browse + 0.36 * (swell - 0.5));
      float reach = smoothstep(0.72, 1.56, vExtraHeight + 0.32 * (shelf - 0.5));
      vec3 fresh = vec3(0.009, 0.013, 0.005) * (0.28 + 0.72 * fan) * reach;
      // The backlit shoots transmit a little green through the upper
      // tiers. The thick base remains dark on the shaded side.
      float thin = (1.0 - smoothstep(0.03, 0.41, light)) * foot * (0.19 + 0.81 * reach);
      fresh += vec3(0.022, 0.039, 0.008) * thin * (0.34 + 0.66 * shelf) * (0.23 + 0.77 * fan);
      leafColor += vTallHedge * (fresh + leafColor * (0.50 * shelf - 0.29));
      // Open the last few centimetres between sprays rather than
      // cutting a solid horizon across the branches beyond the hedge.
      float crest = smoothstep(1.46, 1.61, vExtraHeight) * vTallHedge;
      float thickness = smoothstep(0.09, 0.46, browse + 0.09 * exposed);
      // The ends beside a gate are clipped on three sides. Smaller
      // exposed stems catch light and taper around the corner.
      float outside = 1.0 - smoothstep(0.01, 0.46, vOpenEnd);
      leafColor += outside * vec3(0.011, 0.017, 0.005) * foot * fan;
      float fringe = max(crest, outside) * (1.0 - smoothstep(0.051, 0.17, leafSize));
      diffuseColor.a *= 1.0 - fringe * (1.0 - thickness);
      diffuseColor.a *= 1.0 - outside * smoothstep(1.30, 1.64, vExtraHeight);
    #endif
    leafColor *= (0.86 + 0.30 * openSky) * (1.0 - 0.21 * uWetness);
    // Preserve the vertex shading baked into the clipped hedge.
    diffuseColor.rgb *= leafColor;
    float detailHeight = leafDepth * 0.010 + foliage.g * 0.007 + leafBroad.r * 0.012;
    #ifdef USE_COLOR
      detailHeight *= 0.94 - 0.49 * layered;
    #endif
    float detailPeriod = 1.1;
  `,
  roughness: /* glsl */ `
    // Isolated wet tips catch the sky. A whole glossy face reads as plastic.
    float gloss = (0.6 * exposed + 0.4 * young) * (0.28 + 0.72 * fine);
    roughnessFactor = mix(0.93, 0.76, uWetness) - (0.17 + 0.17 * uWetness) * gloss;
  `,
};

/** スロープの路面（pavement: R 骨材の粒 G 汚れ B ひび割れ A 高さ） */
const PAVEMENT = {
  color: /* glsl */ `
    vec4 paveBroad = texture(uDetail, vExtraWorld / 4.0);
    vec4 paveFine = texture(uDetail, vExtraWorld / 1.1 + 0.21);
    vec3 paveColor = diffuseColor.rgb * (0.8 + 0.4 * paveFine.r);
    paveColor *= 1.0 - 0.3 * smoothstep(0.45, 0.85, paveBroad.g);
    paveColor = mix(paveColor, paveColor * 0.4, smoothstep(0.3, 0.7, paveBroad.b));
    paveColor *= 1.0 - 0.35 * uWetness;
    diffuseColor.rgb = paveColor;
    float detailHeight = mix(paveBroad.a, paveFine.a, 0.6) * 0.012;
    float detailPeriod = 1.1;
  `,
  roughness: /* glsl */ `
    roughnessFactor = mix(roughnessFactor, 0.3, uWetness * 0.8);
  `,
};

/** 竹（テクスチャは使わず、0.3 ごとの節と、竹 1 本ごとの日焼けのむらを座標から作る） */
const BAMBOO = {
  color: /* glsl */ `
    float bambooSeed = fract(sin(dot(floor(vExtraWorld.xz * 8.0), vec2(12.9898, 78.233))) * 43758.5453);
    float bambooNode = smoothstep(0.9, 0.97, fract(vExtraWorld.y / 0.3 + bambooSeed));
    diffuseColor.rgb *= (0.8 + 0.35 * bambooSeed) * (1.0 - 0.35 * bambooNode);
    float detailHeight = -bambooNode * 0.01;
    float detailPeriod = 0.3;
  `,
  roughness: "",
};

const NORMAL_FROM_DETAIL = /* glsl */ `
  {
    // 凹凸の模様が 1 画素より細かくなる遠くでは平らに寄せて、ちらつかせない
    float detailFine = 1.0 - clamp(length(fwidth(vExtraWorld / detailPeriod)) * 3.0, 0.0, 1.0);
    vec3 detailNormal = bumpNormal(vExtraWorld, normalize(vExtraNormal) * faceDirection, detailHeight * detailFine);
    normal = normalize((viewMatrix * vec4(detailNormal, 0.0)).xyz);
  }
`;

const createDetailMaterial = (
  uniforms: CourseUniforms,
  detail: THREE.Data3DTexture | null,
  chunks: { color: string; roughness: string },
  parameters: THREE.MeshStandardMaterialParameters
) => {
  const material = new THREE.MeshStandardMaterial(parameters);
  // onBeforeCompile closes over three distinct surface shaders.
  material.customProgramCacheKey = () =>
    chunks === FOLIAGE ? "course-foliage" : chunks === BAMBOO ? "course-bamboo" : "course-pavement";
  material.onBeforeCompile = shader => {
    if (material.vertexColors) centroidColors(shader);
    Object.assign(shader.uniforms, uniforms, { uDetail: { value: detail } });
    const varyings =
      "varying vec3 vExtraWorld;\nvarying vec3 vExtraNormal;\nvarying float vExtraHeight;\n" +
      "#ifdef USE_COLOR\nvarying float vTallHedge; varying float vOpenEnd;\n#endif\n";
    shader.vertexShader =
      "#ifdef USE_COLOR\nattribute vec4 hedgeSites; attribute vec2 hedgeEnds;\n#endif\n" +
      varyings +
      shader.vertexShader.replace("#include <begin_vertex>", DETAIL_VERTEX);
    shader.fragmentShader =
      varyings +
      "uniform sampler3D uDetail;\n" +
      COURSE_UNIFORMS_GLSL +
      BUMP_GLSL +
      shader.fragmentShader
        .replace("#include <map_fragment>", chunks === FOLIAGE ? "" : "#include <map_fragment>")
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + chunks.color)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + chunks.roughness)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + NORMAL_FROM_DETAIL);
    if (material.vertexColors) {
      // Finish the derivative-based normal before trimming the outline.
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        if (diffuseColor.a < 0.23) discard;
        #include <opaque_fragment>`
      );
    }
  };
  return material;
};

/** 生垣・低木の葉の材質。花壇と同じアトラスを参照する */
export const createFoliageMaterial = (uniforms: CourseUniforms, foliage: THREE.Data3DTexture, map: THREE.Texture) =>
  createDetailMaterial(uniforms, foliage, FOLIAGE, { map, roughness: 0.9 });

/** Keep the painted panels, decals and glass in the same light as the sky. */
function reflectVehicleSky(material: THREE.Material, uniforms: CourseUniforms, glass: number) {
  const base = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + "-vehicle";
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    Object.assign(shader.uniforms, uniforms, { uGlass: { value: glass } });
    shader.vertexShader =
      "varying float vPanelHeight;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vPanelHeight = position.y;");
    shader.fragmentShader =
      "varying float vPanelHeight;\nuniform float uGlass;\n" +
      COURSE_UNIFORMS_GLSL +
      SKY_GLSL +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        /* glsl */ `
        vec3 view = normalize(vViewPosition);
        vec3 reflected = inverseTransformDirection(reflect(-view, normal), viewMatrix);
        float rim = pow(1.0 - clamp(dot(view, normal), 0.0, 1.0), 4.0);
        vec3 landscape = mix(vec3(0.068, 0.086, 0.048), skyColor(reflected), smoothstep(-0.16, 0.13, reflected.y));
        float upper = smoothstep(1.7, 3.8, vPanelHeight);
        float gloss = mix(0.036, 0.12 + upper * 0.26, uGlass) + rim * 0.33;
        outgoingLight *= 0.57 + 0.43 * smoothstep(0.22, 2.55, vPanelHeight);
        outgoingLight += landscape * gloss * (1.0 - roughnessFactor);
        #include <opaque_fragment>
      `
      );
  };
}

/** Keep vehicles and plantings grounded beyond the sun's shadow map.
 * Bake the patches into one mesh per layout, following the terrain. */
function createCourseShadows() {
  const positions: number[] = [],
    patches: number[] = [],
    indices: number[] = [];
  const vertex = new THREE.Vector3();
  function patch(
    matrix: THREE.Matrix4,
    center: THREE.Vector3,
    length: number,
    width: number,
    strength: number,
    steps: number
  ) {
    const base = positions.length / 3;
    for (let j = 0; j <= steps; j++) {
      for (let i = 0; i <= steps; i++) {
        const u = (2 * i) / steps - 1,
          v = (2 * j) / steps - 1;
        vertex.set(center.x + (u * length) / 2, 0, center.z + (v * width) / 2).applyMatrix4(matrix);
        positions.push(vertex.x, sceneryGroundY(vertex.x, vertex.z) + 0.012, vertex.z);
        patches.push(u, v, strength);
        if (i === steps || j === steps) continue;
        const a = base + j * (steps + 1) + i,
          b = a + steps + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  // Adjacent skirts share diffuse skylight occlusion. A taller boundary
  // screens a wider strip of grass from the sky. Keep the three offset
  // lobes cast by the upper branches independent of this contact shadow.
  const hedgePatch: typeof patch = (matrix, center, length, width, strength, steps) => {
    const skirt = center.lengthSq() === 0 ? 1.15 * matrix.elements[5] : 0;
    patch(matrix, center, length, width + skirt, strength, steps);
  };
  return {
    patrolTowers(sun: THREE.Vector3) {
      for (const x of PATROL_TOWER_X) {
        const offset = tracksideOffset(NAKAYAMA_DIRT, x, DIRT_HALF_WIDTH + 9, 4.5);
        const tower = trackMatrix(x, offset, 0, Math.PI, 1, new THREE.Matrix4(), NAKAYAMA_DIRT);
        patrolTowerShade(tower, sun, patch);
      }
    },
    plantings(transforms: THREE.Matrix4[], node: ExtraNode, sun: THREE.Vector3) {
      const center = new THREE.Vector3();
      for (const matrix of transforms) {
        if (node === "SteepleHedge" || node === "SteepleFence") {
          jumpShade(matrix, sun, node === "SteepleFence", patch);
        } else if (node === "HedgeSegment") hedgeShade(matrix, sun, hedgePatch);
        else if (node === "FlowerBed") planterShade(matrix, sun, sceneryGroundY, positions, patches, indices);
        else patch(matrix, center, 5.8, 4.7, 0.65, 3);
      }
    },
    vehicles(tires: THREE.BufferGeometry, transforms: THREE.Matrix4[], name: ExtraNode, sun: THREE.Vector3) {
      const bounds = tires.boundingBox!;
      const size = bounds.getSize(new THREE.Vector3()),
        center = bounds.getCenter(new THREE.Vector3());
      if (name === "HorseAmbulance") {
        // The long loading box shades the pavement well beyond the axle
        // centres. Follow the crest with cells shorter than 60 cm to
        // keep the middle of the shadow from clipping through the road.
        const cast = new THREE.Vector3(-sun.x, 0, -sun.z).divideScalar(Math.max(0.15, sun.y));
        const shifted = new THREE.Matrix4();
        for (const matrix of transforms) {
          for (const x of [-1.82, 1.72]) {
            const axle = new THREE.Vector3(x, 0, 0);
            patch(matrix, axle, 6.23, 3.62, 0.65, 11);
            // The roof over the stalls sits higher than the cab.
            const reach = x < 0 ? 2.2 : 1.65;
            shifted.copy(matrix);
            shifted.elements[12] += cast.x * reach;
            shifted.elements[14] += cast.z * reach;
            patch(shifted, axle, 6.4, 4.78, 0.23, 11);
          }
          for (const wheel of transportContacts) {
            patch(matrix, wheel, 1.52, 1.29, 0.56, 2);
            patch(matrix, wheel, 0.62, 0.54, 0.81, 1);
          }
        }
        return;
      }
      if (name === "Ambulance") {
        // Place the contact directly under the compressed tread. Taking the
        // first vertex of a flattened tire shifts the shadow off the axle.
        for (const matrix of transforms) {
          patch(matrix, center, 7.92, 3.67, 0.56, 4);
          for (const wheel of ambulanceContacts) {
            patch(matrix, wheel, 1.17, 0.87, 0.46, 1);
            patch(matrix, wheel, 0.53, 0.49, 0.74, 1);
          }
        }
        return;
      }
      if (name === "HarrowTractor" || name === "WaterTruck") {
        const wheels = maintenanceContacts(name);
        for (const matrix of transforms) {
          patch(matrix, center, size.x + 3, size.z + 1.7, 0.62, 5);
          if (name === "HarrowTractor") {
            patch(matrix, new THREE.Vector3(-3.3, 0, 0), 4.5, 8.9, 0.45, 5);
            patch(matrix, new THREE.Vector3(-4.47, 0, 0), 0.94, 8.1, 0.58, 3);
            for (const z of [-3.1, 3.1]) patch(matrix, new THREE.Vector3(-3.7, 0, z), 0.69, 0.59, 0.71, 1);
          }
          for (const wheel of wheels) {
            patch(matrix, wheel, 1.7, 1.5, 0.64, 2);
            patch(matrix, wheel, 0.79, 0.65, 0.83, 1);
          }
        }
        return;
      }
      // The lowest tire vertices identify the tread contacts, including tandem axles.
      const wheels: THREE.Vector3[] = [];
      const vertices = tires.getAttribute("position");
      for (let i = 0; i < vertices.count; i++) {
        vertex.fromBufferAttribute(vertices, i);
        if (vertex.y > bounds.min.y + 0.04) continue;
        if (!wheels.some(wheel => wheel.distanceToSquared(vertex) < 0.45)) wheels.push(vertex.clone());
      }
      for (const matrix of transforms) {
        patch(matrix, center, size.x + 3.1, size.z + 1.8, 0.47, 4);
        for (const wheel of wheels) patch(matrix, wheel, 1.48, 1.18, 0.54, 1);
      }
    },
    build() {
      if (!positions.length) return null;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("patchData", new THREE.Float32BufferAttribute(patches, 3));
      geometry.setIndex(indices);
      const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetUnits: -2,
        vertexShader: `
          attribute vec3 patchData;
          varying vec3 vPatch;
          void main() {
            vPatch = patchData;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec3 vPatch;
          void main() {
            vec2 p = vPatch.xy * vPatch.xy;
            float alpha = vPatch.z * (1.0 - smoothstep(0.0, 0.97, dot(p, p)));
            gl_FragColor = vec4(0.004, 0.006, 0.009, alpha);
          }`,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = -1;
      return mesh;
    },
  };
}

/**
 * コース全般の備品を組み立てる。ジオメトリとマテリアルは使い回し、発走地点が変わったら距離で動くものだけを置き直す
 */
export class CourseExtras {
  readonly group = new THREE.Group();
  private readonly layoutGroup = new THREE.Group();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly finishMaterials = new Set<THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private layoutDisposables: Array<{ dispose: () => void }> = [];
  private readonly textures = createExtrasTextures();
  private readonly radii = new Map<ExtraNode, number>();
  private readonly flagUniforms: FlagUniforms;
  private readonly flagDepth: THREE.Material;
  /** 物理エンジンで布を動かす旗。物理エンジンを読み込むまでは null で、旗は頂点シェーダーでなびかせる */
  private clothFlags: ClothFlags | null = null;

  /** 生垣の葉の 3D テクスチャ（パドックの植え込みでも同じものを使う） */
  get foliage() {
    return this.textures.foliage;
  }

  private readonly crew = createGateCrew();
  private gateAttendants?: ReturnType<typeof this.crew.attendants>;
  private readonly flowers = [
    [4, 1, 4, 0, 1, 6, 4],
    [2, 0, 6, 3, 0, 2, 3],
  ].map((palette, i) => createFlowerBed([...visionPlanting(palette), ...planterFringe(i)]));

  constructor(
    private readonly models: CourseExtraModels,
    private readonly uniforms: CourseUniforms,
    sunDirection: THREE.Vector3
  ) {
    this.disposables.push(this.textures, this.crew, ...this.flowers);
    this.flagUniforms = createFlagUniforms(sunDirection);
    this.flagDepth = this.track(createFlagDepthMaterial(this.flagUniforms));
    for (const [name, node] of models.nodes) {
      const bounds = new THREE.Box3();
      for (const { geometry } of node.parts) {
        geometry.computeBoundingBox();
        if (geometry.boundingBox) bounds.union(geometry.boundingBox);
      }
      this.radii.set(name, Math.hypot(Math.max(-bounds.min.x, bounds.max.x), Math.max(-bounds.min.z, bounds.max.z)));
    }
    const fixedGroup = new THREE.Group();
    this.disposables.push(...this.addInstances(this.fixedPlacements(), fixedGroup));
    const infield = this.track(createInfield(sceneryGroundY, uniforms, this.flowers[0].material.map));
    this.group.add(infield.group, fixedGroup, this.layoutGroup);
  }

  /** 物理エンジンの旗に切り替える（次に置き直す旗から物理で動かす） */
  setClothFlags(flags: ClothFlags | null) {
    this.clothFlags = flags;
  }

  /** Draw even the parts of the finish scenery outside the warm-up camera's frustum. */
  drawWithFinishScenery(draw: () => void) {
    const culled: THREE.InstancedMesh[] = [];
    this.group.traverse(object => {
      if (object instanceof THREE.InstancedMesh && object.frustumCulled && this.finishMaterials.has(object.material)) {
        culled.push(object);
        object.frustumCulled = false;
      }
    });
    try {
      draw();
    } finally {
      for (const mesh of culled) mesh.frustumCulled = true;
    }
  }

  /** 白旗をなびかせ、発走からの秒数に合わせて係員の視線を動かす */
  update(time: number, elapsed: number) {
    this.flagUniforms.uFlagTime.value = time;
    if (this.gateAttendants?.parent?.visible) this.gateAttendants.watchStart(time, elapsed);
  }

  /** ゲート裏で馬を誘導する係員。周回時に残らないよう発馬機と一緒に片付ける。 */
  placeGateCrew(gate: THREE.Group, lanes: number[], laneWidth: number, halfWidth: number) {
    this.gateAttendants?.removeFromParent();
    this.gateAttendants?.dispose();
    this.gateAttendants = undefined;
    if (!lanes.length) return;
    const staff = gateStaffLayout(lanes, laneWidth, halfWidth);
    this.gateAttendants = this.crew.attendants(staff);
    gate.add(this.gateAttendants);
  }

  /** 発走地点に合わせて、ゲート車・係員・カンパイ係員・救急車を置き直す */
  layout(startX: number, path: CoursePath = TRACK) {
    this.layoutDisposables.forEach(d => d.dispose());
    this.layoutDisposables = [];
    this.layoutGroup.clear();

    const placements: Placement[] = [];
    const outside = TRACK_HALF_WIDTH;
    // ゲート車は外ラチのすぐ外で、ゲートの方を向いて待つ。
    // 多頭数だとゲートが走路の幅いっぱいになり、つないだままでは外ラチにかかるので、切り離して待機させる
    placements.push(gateTractorParking(startX, path));
    // ゲートの両脇の係員（発馬機の係員はゲートの後ろで馬を誘導し、発走の直前に離れる）
    placements.push(
      { node: "StaffPerson", x: startX + 1.6, z: -(outside + 1.9), angle: FACE.infield },
      { node: "StaffPerson", x: startX - 1.4, z: -(outside + 2.3), angle: FACE.infield + 0.35 },
      { node: "StaffPerson", x: startX - 6.6, z: -(outside + 5.2), angle: 0.5 },
      { node: "StaffPerson", x: startX - 2.6, z: outside + 2.1, angle: FACE.stands },
      { node: "StaffPerson", x: startX + 0.9, z: outside + 2.5, angle: FACE.stands - 0.3 }
    );
    // カンパイ係員はゲートの 200m 先で、走路の方を向いて白旗を持って立つ（やり直しのときに旗を振る）
    const flagPerson: Placement = {
      node: "FlagPerson",
      x: startX + 200,
      z: -(outside + 1.8),
      angle: FACE.infield,
      scale: 0.67,
    };
    placements.push(flagPerson);

    for (const x of this.ambulanceXs(startX)) {
      const ambulance: Placement = { node: "Ambulance", x, z: INFIELD.serviceZ, angle: FACE.finish, scale: 0.78 };
      placements.push(ambulance, this.attach(ambulance, "AmbulanceBeacon", this.models.beaconAttachment));
      // 救急隊員が走路の方を向いて見守る
      placements.push({ node: "StaffPerson", x: x - 4.6, z: INFIELD.serviceZ - 1.6, angle: FACE.stands });
    }

    for (const item of placements) {
      if (item.parent) continue;
      const radius = this.radii.get(item.node) ?? 0;
      item.z = tracksideOffset(path, item.x, item.z, radius);
      let point = path.pointAt(item.x, item.z);
      while (this.overPond(point.x, point.z, radius)) {
        item.z = tracksideOffset(path, item.x, item.z + Math.sign(item.z || 1) * 5, radius);
        point = path.pointAt(item.x, item.z);
      }
    }
    this.layoutDisposables.push(...this.addInstances(placements, this.layoutGroup, path));
    this.addFlagCloth(flagPerson, path);
  }

  /**
   * 救急車の待機場所。スタート直後・道中・直線の入り口・ゴールの先の 4 か所を候補にし、
   * 短い距離で候補どうしが近すぎるときは減らす。ほかの備品と重なる所は少しずらす
   */
  private ambulanceXs(startX: number) {
    const stretchEntrance = FINISH_X - 85;
    const candidates = [startX + 18, (startX + stretchEntrance) / 2, stretchEntrance, FINISH_X + 25];
    const avoid = [...PATROL_TOWER_X, serviceSpurs[0], FINISH_X];
    const kept: number[] = [];
    for (const candidate of candidates) {
      let x = candidate;
      for (let i = 0; i < 4; i += 1) {
        const blocked = avoid.some(a => Math.abs(a - x) < 9);
        if (!blocked) break;
        x += 10;
      }
      const tooClose = kept.some(k => Math.abs(k - x) < 30);
      if (!tooClose) kept.push(x);
    }
    return kept;
  }

  /** 発走地点によらず同じ所に置くもの */
  private fixedPlacements() {
    const placements: Placement[] = [];
    const inside = TRACK_HALF_WIDTH;
    // 馬運車・ハロー車・散水車は内馬場の直線側で待機（ハロー車と散水車はレースの合間に馬場を整える）
    placements.push(horseboxParking, ...maintenanceParking);
    // 写真判定のカメラはゴール線の延長上から、ゴール線に沿って走路を写す
    placements.push({ node: "PhotoFinishTower", x: FINISH_X, z: INFIELD.serviceZ + 0.5, angle: FACE.stands });
    // 地下馬道はスタンドの先。地下から坂を上がった馬が、ゴール側へ向かって走路に出る
    placements.push({ node: "TunnelEntrance", x: FINISH_X + 95, z: -(inside + 9), angle: FACE.start });

    // 障害コースの生垣と竹柵（障害レースの日以外もコースに置いてある）
    for (const x of [FINISH_X - 20, FINISH_X - 240, FINISH_X - 440]) {
      placements.push({ node: "SteepleHedge", x, z: INFIELD.steepleZ });
    }
    for (const x of [FINISH_X - 75, FINISH_X - 340, FINISH_X - 560]) {
      placements.push({ node: "SteepleFence", x, z: INFIELD.steepleZ });
    }

    // 外周の生垣。内馬場は障害コースの奥（池の前は空ける）、スタンド側は外の帯の外（スタンドの前と地下馬道は空ける）
    const standSideZ = -(inside + 7.5);
    const runs = [
      { z: INFIELD.hedgeZ, from: COURSE_START + 20, to: COURSE_END - 10 },
      { z: standSideZ, from: COURSE_START + 20, to: STANDS.start - 25 },
      { z: standSideZ, from: FINISH_X + 110, to: COURSE_END - 10 },
    ];
    const segment = 6;
    for (const run of runs) {
      for (let x = run.from + segment / 2; x + segment / 2 <= run.to; x += segment) {
        if (run.z === INFIELD.hedgeZ && serviceSpurs.some(road => Math.abs(x - road) < 4 + segment / 2)) continue;
        if (run.z === standSideZ && !needsInnerHedge(x)) continue;
        placements.push({ node: "HedgeSegment", x, z: run.z });
      }
    }

    // The outer loop branches away from the inner one. Follow its own
    // arc length so clipped hedges meet even on the outside of a bend.
    const verge = -23.7;
    for (let s = 632; s < screenEnd;) {
      const a = NAKAYAMA_OUTER.pointAt(s, verge);
      const b = NAKAYAMA_OUTER.pointAt(s + 1, verge);
      if (s % 158 > 9) {
        placements.push({ node: "HedgeSegment", path: NAKAYAMA_OUTER, x: s, z: verge, heightScale: 2.1 });
      }
      s += 5.88 / Math.max(0.65, Math.hypot(b.x - a.x, b.z - a.z));
    }

    for (const x of dirtHedgeStations) {
      placements.push({ node: "HedgeSegment", path: NAKAYAMA_DIRT, x, z: dirtHedgeOffset, heightScale: 0.54 });
    }

    // 植え込み: 池のほとり、ターフビジョンの両脇、ゴールの先の内馬場、地下馬道の両脇
    const random = seededRandom(17);
    const shrub = (x: number, z: number, size = 1) => {
      const angle = random() * Math.PI * 2,
        scale = (0.8 + random() * 0.5) * size;
      // Keep the curved base buried by the same fraction on squat and
      // upright plants. Use the existing heading so the layout seed holds.
      const heightScale = 0.87 + 0.18 * Math.sin(angle + x);
      placements.push({ node: "ShrubCluster", x, z, angle, scale, heightScale, y: -0.35 * scale * heightScale });
    };
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2 + 0.35 + (random() - 0.5) * 0.3;
      const r = 1.18 + random() * 0.1;
      shrub(POND.x + Math.cos(a) * POND.radiusX * r, POND.z + Math.sin(a) * POND.radiusZ * r);
    }
    // Thickets on the pond bank have smaller, low lateral shoots.
    // Keep the principal crowns fixed as the number of shoots changes.
    const saplings = seededRandom(481);
    for (const tree of placements.filter(p => p.node === "ShrubCluster")) {
      const side = 2 * Math.PI * saplings();
      for (let j = 0; j < 3; j++) {
        const angle = side + 2 * j + saplings() * 0.54;
        const r = 1.34 + 0.69 * saplings();
        shrub(tree.x + Math.cos(angle) * r, tree.z + Math.sin(angle) * r, 0.34 + 0.4 * saplings());
      }
    }
    shrub(VISION_BASE.x - 24, VISION_BASE.z - 1);
    shrub(VISION_BASE.x + 24, VISION_BASE.z - 1);
    shrub(FINISH_X + 10, inside + 14);
    shrub(FINISH_X + 22, inside + 15.5);
    shrub(FINISH_X + 86, -(inside + 14.5));
    shrub(FINISH_X + 104, -(inside + 14.5));
    // 花壇はターフビジョンの前、生垣の手前
    for (const dx of [-planterOffset.side, planterOffset.side]) {
      placements.push({ node: "FlowerBed", x: VISION_BASE.x + dx, z: VISION_BASE.z - planterOffset.front });
    }
    return placements;
  }

  /** 親のノードのローカル座標 offset に、子のノードを載せる（救急車の屋根の回転灯など） */
  private attach(parent: Placement, node: ExtraNode, offset: THREE.Vector3): Placement {
    return { node, x: parent.x, z: parent.z, parent: { at: parent, offset } };
  }

  private overPond(x: number, z: number, radius: number) {
    const dx = Math.max(0, Math.abs(x - POND.x) - radius) / POND.radiusX;
    const dz = Math.max(0, Math.abs(z - POND.z) - radius) / POND.radiusZ;
    return dx * dx + dz * dz <= 1;
  }

  /** 置き場所はコース上の位置（x = s、z = 横位置）。周回コースの形に沿って、位置と向きをワールドへ写す */
  private placementMatrix(placement: Placement, path: CoursePath): THREE.Matrix4 {
    if (placement.parent) {
      const { at, offset } = placement.parent;
      const relative = new THREE.Matrix4().makeTranslation(offset.x, offset.y, offset.z);
      return this.placementMatrix(at, path).multiply(relative);
    }
    const matrix = trackMatrix(
      placement.x,
      placement.z,
      placement.y ?? 0,
      placement.angle ?? 0,
      placement.scale ?? 1,
      new THREE.Matrix4(),
      placement.path ?? path
    );
    if (placement.heightScale) matrix.elements[5] *= placement.heightScale;
    if (placement.node === "HedgeSegment") {
      // Alternate the two hand-modelled faces without changing the grade
      // or opening a gap between the matching end profiles.
      if (Math.sin(placement.x * 2.37) > 0) matrix.multiply(HEDGE_HALF_TURN);
      return matrix;
    }
    matrix.elements[13] = sceneryGroundY(matrix.elements[12], matrix.elements[14]) + (placement.y ?? 0);
    if (placement.node === "FlowerBed") {
      seatPlanting(matrix, 4, 1.5, sceneryGroundY);
      matrix.elements[13] -= 0.05; // Bury the footing below the clipped grass.
    }
    if (placement.node === "ShrubCluster") seatPlanting(matrix, 1.9, 1.45, sceneryGroundY);
    if (placement.node === "SteepleHedge" || placement.node === "SteepleFence")
      seatPlanting(matrix, 1, 3, sceneryGroundY);
    if (placement.node === "HorseAmbulance") seatHorseTransport(matrix, sceneryGroundY);
    if (placement.node === "Ambulance") seatAmbulance(matrix, sceneryGroundY);
    return matrix;
  }

  /** ノードごとにまとめて、マテリアルごとの InstancedMesh にする（旗の布は個別に作るので除く） */
  private addInstances(placements: Placement[], target: THREE.Group, path: CoursePath = TRACK) {
    const byNode = new Map<ExtraNode, THREE.Matrix4[]>();
    for (const placement of placements) {
      const list = byNode.get(placement.node) ?? [];
      const matrix = this.placementMatrix(placement, path);
      if (!placement.parent) {
        const x = matrix.elements[12],
          z = matrix.elements[14];
        const radius = (this.radii.get(placement.node) ?? 0) * (placement.scale ?? 1);
        if (nearestCoursePoint(x, z).clearance < radius || this.overPond(x, z, radius)) continue;
      }
      list.push(matrix);
      byNode.set(placement.node, list);
    }
    const created: Array<{ dispose(): void }> = [];
    const contact = createCourseShadows();
    if (target !== this.layoutGroup) contact.patrolTowers(this.uniforms.uSunDir.value);
    for (const [name, matrices] of byNode) {
      const node = this.models.nodes.get(name);
      if (!node) continue;
      if (name === "HedgeSegment") {
        staggerHedgeJoints(matrices);
        for (const matrix of matrices) {
          seatHedge(matrix, sceneryGroundY);
          trimVisionHedge(matrix, VISION_BASE);
        }
      }
      if (
        name === "ShrubCluster" ||
        name === "HedgeSegment" ||
        name === "SteepleHedge" ||
        name === "SteepleFence" ||
        name === "FlowerBed"
      ) {
        contact.plantings(matrices, name, this.uniforms.uSunDir.value);
      }
      const isCrew = name === "StaffPerson" || name === "FlagPerson";
      if (isCrew) {
        const mesh = this.crew.batch(matrices);
        cullByFootprint(mesh, 0.5); // They turn to the lens.
        target.add(mesh);
        created.push(mesh);
      }
      if (name === "FlowerBed") {
        matrices.forEach((matrix, index) => {
          const bed = this.flowers[index % this.flowers.length];
          const flowers = new THREE.Mesh(bed.geometry, bed.material);
          flowers.name = "Infield flowers";
          flowers.matrixAutoUpdate = false;
          flowers.matrix.copy(matrix);
          // 掲示板に寄ったとき、逆光側の縁石と芝に葉のシルエットを残す。
          flowers.castShadow = flowers.receiveShadow = true;
          cullByFootprint(flowers);
          target.add(flowers);
        });
      }
      for (const part of node.parts) {
        if (isCrew && part.materialName !== "Wood") continue;
        if (part.materialName === "Tire") contact.vehicles(part.geometry, matrices, name, this.uniforms.uSunDir.value);
        if (name === "FlowerBed" && (part.materialName === "Flower" || part.materialName === "Foliage")) continue;
        if (part.materialName === "Foliage" && (name === "HedgeSegment" || name === "SteepleHedge")) {
          const batches = hedgeBatches(
            part.geometry,
            matrices,
            this.material(name, part),
            this.flowers[0].material,
            name === "SteepleHedge",
            seededRandom(731)
          );
          for (const batch of batches) {
            if (batch.castShadow) cullStaticBatch(batch, 0.8);
            else cullRow(batch, 0.8);
            target.add(batch);
            created.push(batch);
            if (batch.geometry !== part.geometry) created.push(batch.geometry);
          }
          continue;
        }
        if (part.materialName === "Foliage" && name === "ShrubCluster") {
          const tips = this.track(createLeafTips(part.geometry, true, seededRandom(937)));
          const leaves = new THREE.InstancedMesh(tips.geometry, tips.material, matrices.length);
          matrices.forEach((matrix, i) => leaves.setMatrixAt(i, matrix));
          leaves.receiveShadow = true;
          cullRow(leaves, 0.8);
          target.add(leaves);
          created.push(leaves);
        }
        const mesh = new THREE.InstancedMesh(part.geometry, this.material(name, part), matrices.length);
        // The finish pan first reveals the tower foot just before the
        // line. Its concrete shader is shared with the tunnel entrance,
        // but not with the vertex-coloured planters or the scoreboard.
        if (name === "PhotoFinishTower") this.finishMaterials.add(mesh.material);
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.computeBoundingSphere();
        // 地面の下の地下馬道と、車の窓は遮光しない。
        mesh.castShadow = name !== "TunnelEntrance" && part.materialName !== "CabGlass";
        mesh.receiveShadow = true;
        if (name === "ShrubCluster") cullStaticBatch(mesh, 0.8);
        else cullByFootprint(mesh);
        target.add(mesh);
        created.push(mesh);
      }
    }
    const shadows = contact.build();
    if (shadows) {
      target.add(shadows);
      created.push(shadows.geometry, shadows.material);
      cullStretches(shadows);
    }
    return created;
  }

  /** カンパイ係員の白旗。布は旗のシェーダー（flag.ts）でなびかせる */
  private addFlagCloth(person: Placement, path: CoursePath) {
    const node = this.models.nodes.get("FlagPersonCloth");
    if (!node) return;
    const at = this.attach(person, "FlagPersonCloth", this.models.clothAttachment);
    if (this.clothFlags) {
      // 布は物理で動かす。竿の上端の位置だけを置いておく
      const anchor = new THREE.Object3D();
      anchor.applyMatrix4(this.placementMatrix(at, path));
      this.layoutGroup.add(anchor);
      this.layoutDisposables.push(this.clothFlags.create(anchor, this.simulatedFlagMaterial()));
      return;
    }
    for (const part of node.parts) {
      const cloth = new THREE.Mesh(part.geometry, this.material("FlagPersonCloth", part));
      cloth.customDepthMaterial = this.flagDepth;
      cloth.applyMatrix4(this.placementMatrix(at, path));
      this.layoutGroup.add(cloth);
    }
  }

  private marshalFlag(simulated: boolean) {
    const cloth = createFlagMaterial(this.flagUniforms, { color: "#d9d9d2", simulated });
    const compile = cloth.onBeforeCompile;
    const key = cloth.customProgramCacheKey();
    cloth.customProgramCacheKey = () => key + "-marshal";
    cloth.onBeforeCompile = (shader, renderer) => {
      compile.call(cloth, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
        #include <color_fragment>
        float border = min(min(vFlagUv.x, 1.0 - vFlagUv.x), min(vFlagUv.y, 1.0 - vFlagUv.y));
        float seam = 1.0 - smoothstep(0.015, 0.051, border);
        float folds = sin(13.7 * vFlagUv.y + 2.5 * sin(3.2 * vFlagUv.x));
        diffuseColor.rgb *= (0.82 + 0.15 * folds) * (1.0 - 0.31 * seam);
      `
      );
    };
    return cloth;
  }

  private simulatedFlagMaterial() {
    const cached = this.materials.get("FlagClothSimulated");
    if (cached) return cached;
    const material = this.track(this.marshalFlag(true));
    this.materials.set("FlagClothSimulated", material);
    return material;
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  /** Blender 側のマテリアル名 → シーンのマテリアル。車両の塗装はほとんど錆びていない */
  private material(node: ExtraNode, part: ModelPart): THREE.Material {
    const name = part.materialName;
    // 側面の塗装は車両ごとに絵が違う
    const vehicle = this.models.nodes.get(node)?.parts.some(p => p.materialName === "Tire");
    const isHorseAmbulance = node === "HorseAmbulance";
    const ambulanceGlass = node === "Ambulance" && name === "Glass";
    const coach = isHorseAmbulance || node === "Ambulance";
    const waterGlass = node === "WaterTruck" && name === "Glass";
    const specific =
      name.startsWith("Livery") ||
      coach ||
      waterGlass ||
      node === "HedgeSegment" ||
      (node === "FlowerBed" && name === "Concrete");
    const key = specific ? `${node}:${name}` : vehicle ? `vehicle:${name}` : name;
    const cached = this.materials.get(key);
    if (cached) return cached;
    let material: THREE.Material;
    switch (name) {
      case "PaintWhite":
        material = createRustyMetalMaterial({
          paint: "#f1f2ef",
          rust: 0.04,
          scale: 1.6,
          roughness: 0.32,
          metalness: 0.12,
        });
        break;
      case "PaintRed":
        material = createRustyMetalMaterial({
          paint: "#c62828",
          rust: 0.04,
          scale: 1.6,
          roughness: 0.32,
          metalness: 0.12,
        });
        break;
      case "PaintGreen":
        material = createRustyMetalMaterial({
          paint: "#1f6b2e",
          rust: 0.06,
          scale: 1.6,
          roughness: 0.35,
          metalness: 0.12,
        });
        break;
      case "PaintYellow":
        material = createRustyMetalMaterial({
          paint: "#e2a019",
          rust: 0.08,
          scale: 1.6,
          roughness: 0.38,
          metalness: 0.12,
        });
        break;
      case "SteelGrey":
        material = createRustyMetalMaterial({
          paint: "#9ea3a8",
          rust: 0.2,
          scale: 1.2,
          roughness: 0.5,
          metalness: 0.4,
        });
        break;
      case "Glass":
        material = waterGlass
          ? tankerGlass()
          : new THREE.MeshStandardMaterial({
              color: ambulanceGlass ? "#ffffff" : vehicle ? "#293d48" : "#3e5266",
              map: ambulanceGlass ? this.textures.ambulanceLivery : null,
              roughness: 0.12,
              metalness: 0.1,
            });
        break;
      case "Coachwork":
        material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.39, metalness: 0.09 });
        break;
      case "Brightwork":
        material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.34 });
        break;
      case "CabGlass":
        material = new THREE.MeshStandardMaterial({
          color: "#1c3137",
          roughness: 0.14,
          metalness: 0.12,
          transparent: true,
          opacity: 0.63,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        break;
      case "Tire":
        material = new THREE.MeshStandardMaterial({
          color: coach ? "#ffffff" : "#1c1c1e",
          vertexColors: coach,
          roughness: 0.92,
        });
        break;
      case "Dark":
        material = new THREE.MeshStandardMaterial({ color: "#26282c", roughness: 0.55, metalness: 0.3 });
        break;
      case "Concrete":
        material = createConcreteMaterial(this.uniforms, { color: "#b9b4ab" });
        if (node === "FlowerBed") {
          material.vertexColors = true;
          planterJoints(material);
        }
        break;
      case "Asphalt":
        material = createDetailMaterial(this.uniforms, this.textures.pavement, PAVEMENT, {
          color: "#45464a",
          roughness: 0.85,
        });
        break;
      case "Foliage":
        material = createFoliageMaterial(this.uniforms, this.textures.foliage, this.flowers[0].material.map!);
        material.vertexColors = node === "HedgeSegment";
        material.alphaToCoverage = material.vertexColors;
        break;
      case "Bamboo":
        material = createDetailMaterial(this.uniforms, null, BAMBOO, { color: "#b7a160", roughness: 0.6 });
        break;
      case "Wood":
        material = new THREE.MeshStandardMaterial({ color: "#6e4c2e", roughness: 0.85 });
        break;
      case "Flower":
        // 花ごとの色は頂点カラー（Blender 側で付けた COLOR_0）
        material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
        break;
      case "Soil":
        material = new THREE.MeshStandardMaterial({ color: "#4a3424", roughness: 1 });
        break;
      case "Lamp":
        // 待機中の救急車は回転灯を消している。赤いレンズがほんのり見える程度
        material = new THREE.MeshStandardMaterial({ color: "#ff3b2f", emissive: "#ff2014", emissiveIntensity: 0.35 });
        break;
      case "FlagCloth":
        material = this.marshalFlag(false);
        break;
      case "Livery":
      case "LiveryFrontU0":
        // -Z 側の側面（前が u = 0）
        material = new THREE.MeshStandardMaterial({
          map: isHorseAmbulance ? this.textures.horseAmbulanceLivery : this.textures.ambulanceLivery,
          roughness: 0.32,
          metalness: 0.1,
        });
        break;
      case "LiveryFrontU1":
        // +Z 側の側面（前が u = 1）。マークと文字の並びを左右反転させた絵（文字は読める向き）
        material = new THREE.MeshStandardMaterial({
          map: isHorseAmbulance
            ? this.textures.horseAmbulanceLiveryFrontRight
            : this.textures.ambulanceLiveryFrontRight,
          roughness: 0.32,
          metalness: 0.1,
        });
        break;
      default:
        // 人の肌・上着・ズボン・帽子は Blender 側の色をそのまま使う
        material = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.75 });
    }
    if (vehicle && material instanceof THREE.MeshStandardMaterial) {
      if (isHorseAmbulance && name.startsWith("Livery")) material.color.set("#dde0db");
      // Leave the seat silhouette visible through the tinted windows.
      const glass = ambulanceGlass || waterGlass ? 0.39 : name === "Glass" || name === "CabGlass" ? 1 : 0;
      reflectVehicleSky(material, this.uniforms, glass);
      this.finishMaterials.add(material);
    }
    this.materials.set(key, this.track(material));
    return material;
  }

  dispose() {
    this.gateAttendants?.dispose();
    this.layoutDisposables.forEach(d => d.dispose());
    this.disposables.forEach(d => d.dispose());
    for (const node of this.models.nodes.values()) {
      node.parts.forEach(part => part.geometry.dispose());
    }
  }
}
