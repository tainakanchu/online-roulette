import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { TrackSurface } from "../../../utils/raceCourse";
import {
  COURSE_SECTIONS,
  DIRT_CHUTE,
  DIRT_1200_TURF_END,
  DIRT_HALF_WIDTH,
  FINISH_S,
  NAKAYAMA_INNER,
  TURF_HALF_WIDTH,
  dirtEntryAt,
  nearestCoursePoint,
  tracksideOffset,
  type CoursePath,
} from "../../../utils/trackPath";
import { createDirtMaterial } from "./dirt";
import { drawAsGround, SKY_ORDER } from "./drawOrder";
import { WetMirror } from "./wetMirror";
import { createTurfMaterial, GrassField } from "./grass";
import { createTurfWear } from "./courseRelief";
import { createTrackRibbon, markSandVerge, TURF_STRIPE_PERIOD, vergeDrop, vergeSlope } from "./trackRibbon";
import type { GroundContact } from "./groundContact";
import { loadGroundDetail } from "./groundTextures";
import { createFarGroundMaterial } from "./landscape";
import { loadModel } from "./models";
import { createNeighborhood } from "./neighborhood";
import { createNakayamaTextures } from "./nakayamaTextures";
import { createNakayamaFacilities } from "./nakayamaFacilities";
import { PADDOCK_AREA, VISION_BASES } from "./nakayamaLayout";
import { createConcreteMaterial } from "./props";
import { createModelRails, RAIL_POST_COLOR, RAIL_POST_DEPTH, releaseRailDetail } from "./rails";
import { createRaceRails, railChuteFor, type RailSegment } from "../../../utils/courseRails";
import { createRustyMetalMaterial } from "./rust";
import { createGrandstand } from "./grandstand";
import { receiveStandShadow } from "./standCanopy";
import type { TicketThrow } from "./ticketShower";
import { createBoundaryTrees } from "./trees";
import { TurfVision } from "./turfVision";
import type { ShaderWarmup } from "./shaderWarmup";
import type { StepQueue } from "./stepQueue";
import { cullByFootprint, cullStretches, sortIntoTiles } from "./viewCulling";
import { VISION_WIDTH, VISION_HEIGHT, VISION_CENTER_Y } from "./visionDimensions";
import { createVisionStructure } from "./visionStructure";
import { createWaterMaterial } from "./water";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import {
  CLEAR_SKY,
  CLOUD_GLSL,
  COURSE_UNIFORMS_GLSL,
  createCourseUniforms,
  updateCloudDrift,
  type CourseUniforms,
  OVERCAST_SKY,
  overcastAmount,
  SKY_GLSL,
} from "./surfaceCommon";
import { computeVertexNormals } from "./vertexNormals";
import { volumesReady } from "./volumeStore";

// 競馬場の静的な背景（空・芝/ダートのコース・ラチ・スタンド・観客・木々・ターフビジョン）

/** ゴール線の x 座標（スタートは距離に応じて手前に伸びる） */
export const FINISH_X = FINISH_S;
export const TRACK_HALF_WIDTH = TURF_HALF_WIDTH;
/**
 * 1m あたりのワールド単位。馬のモデルは等身大（1 馬身 ≒ 2.4）なので、コースも実寸にする。
 * こうすると、実際の走破タイムで再生したときに馬が実際と同じ速さ（約 16m/s）で走って見える
 */
export const WORLD_PER_METER = 1;
/**
 * 周回コースの形（中山・芝内回り、右回り）。レースの処理はコース上の位置（s, 横位置）で行い、描く直前にワールドへ写す。
 * ホームストレッチ（4 コーナーの出口から 1 コーナーの入口まで）の上では、s とワールドの x は同じ値になる
 */
export const TRACK = NAKAYAMA_INNER;
/** 周回コース 1 周の s の範囲（4 コーナーの出口から次の 4 コーナーの出口まで） */
export const COURSE_START = TRACK.straightStart;
export const COURSE_END = TRACK.straightStart + TRACK.circumference;

const railLayouts = new Map<CoursePath | undefined, Required<import("./rails").RailLayout>>();
const trackScratch = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
const trackUp = new THREE.Vector3(0, 1, 0);
const trackQuat = new THREE.Quaternion();
const trackPos = new THREE.Vector3();
const trackScale = new THREE.Vector3(1, 1, 1);

/**
 * コース上の位置に置くための行列。+x を向いたモデルを走る向きへ回す
 * @param turn 走る向きからさらに回す角度（内馬場側を向けるなら Math.PI など）
 */
export const trackMatrix = (
  s: number,
  lateral: number,
  y = 0,
  turn = 0,
  scale = 1,
  out = new THREE.Matrix4(),
  path: CoursePath = TRACK
): THREE.Matrix4 => {
  const p = path.pointAt(s, lateral, trackScratch);
  trackQuat.setFromAxisAngle(trackUp, Math.atan2(-p.dirZ, p.dirX) + turn);
  trackPos.set(p.x, p.y + y, p.z);
  trackScale.setScalar(scale);
  return out.compose(trackPos, trackQuat, trackScale);
};

/** 物をコース上の位置に置く（位置と向き） */
export const placeOnTrack = (
  object: THREE.Object3D,
  s: number,
  lateral: number,
  turn = 0,
  path: CoursePath = TRACK
) => {
  const p = path.pointAt(s, lateral, trackScratch);
  object.position.set(p.x, p.y + object.position.y, p.z);
  object.rotation.set(0, Math.atan2(-p.dirZ, p.dirX) + turn, 0);
};

const GROUND_SIZE = 1560;
const GROUND_DIVISIONS = 240;
const GROUND_MIN = 150 - GROUND_SIZE / 2;
const GROUND_STEP = GROUND_SIZE / GROUND_DIVISIONS;
let groundElevations: Float32Array | undefined;

/** Heights of the terrain's vertices. Surveyed for the first scene, not while its chunk is being evaluated. */
const getGroundElevations = () => (groundElevations ??= surveyGround());

function surveyGround() {
  const elevations = new Float32Array((GROUND_DIVISIONS + 1) ** 2);
  for (let row = 0; row <= GROUND_DIVISIONS; row++) {
    for (let col = 0; col <= GROUND_DIVISIONS; col++) {
      const x = GROUND_MIN + col * GROUND_STEP,
        z = GROUND_MIN + row * GROUND_STEP;
      if (x < -260 || x > 580 || z < -70 || z > 560) continue;
      const closest = nearestCoursePoint(x, z);
      const falloff = 1 - THREE.MathUtils.smoothstep(closest.distance, 18, 44);
      elevations[row * (GROUND_DIVISIONS + 1) + col] = (closest.y - 0.19) * falloff - 0.03;
    }
  }

  // At every road vertex the terrain below it must stay below the lowest
  // overlapping ribbon, including both banks of the junctions. Bound all six
  // triangles around each grid vertex before interpolating the terrain.
  for (const section of COURSE_SECTIONS) {
    const radius = section.halfWidth + GROUND_STEP * 1.42;
    for (let distance = section.start; distance <= section.end + 2; distance += 2) {
      const p = section.path.pointAt(Math.min(distance, section.end), 0, trackScratch);
      const minCol = Math.max(0, Math.floor((p.x - radius - GROUND_MIN) / GROUND_STEP));
      const maxCol = Math.min(GROUND_DIVISIONS, Math.ceil((p.x + radius - GROUND_MIN) / GROUND_STEP));
      const minRow = Math.max(0, Math.floor((p.z - radius - GROUND_MIN) / GROUND_STEP));
      const maxRow = Math.min(GROUND_DIVISIONS, Math.ceil((p.z + radius - GROUND_MIN) / GROUND_STEP));
      for (let row = minRow; row <= maxRow; row++) {
        for (let col = minCol; col <= maxCol; col++) {
          const x = GROUND_MIN + col * GROUND_STEP,
            z = GROUND_MIN + row * GROUND_STEP;
          if ((p.x - x) ** 2 + (p.z - z) ** 2 > radius ** 2) continue;
          const i = row * (GROUND_DIVISIONS + 1) + col;
          elevations[i] = Math.min(elevations[i], p.y - 0.1);
        }
      }
    }
  }
  return elevations;
}

function terrainHeightAt(x: number, z: number) {
  const gx = (x - GROUND_MIN) / GROUND_STEP,
    gz = (z - GROUND_MIN) / GROUND_STEP;
  const col = Math.floor(gx),
    row = Math.floor(gz);
  if (col < 0 || row < 0 || col >= GROUND_DIVISIONS || row >= GROUND_DIVISIONS) return 0;
  const i = row * (GROUND_DIVISIONS + 1) + col;
  const elevations = getGroundElevations();
  const a = elevations[i],
    b = elevations[i + GROUND_DIVISIONS + 1];
  const c = elevations[i + GROUND_DIVISIONS + 2],
    d = elevations[i + 1];
  const u = gx - col,
    v = gz - row;
  return u + v <= 1 ? a + (d - a) * u + (b - a) * v : c + (b - c) * (1 - u) + (d - c) * (1 - v);
}

/** Sample the actual terrain beneath the course-side structures. */
export function sceneryGroundY(x: number, z: number, skip?: TrackSurface) {
  const ground = terrainHeightAt(x, z);
  const near = nearestCoursePoint(x, z, skip);
  if (near.clearance > 3) return ground;
  const slope = vergeSlope(near.section, near.lateral, near.clearance);
  return Math.max(ground, THREE.MathUtils.lerp(near.y - vergeDrop(near.section), ground - 0.015, slope));
}

export function placeTrackside(
  object: THREE.Object3D,
  path: CoursePath,
  s: number,
  preferred: number,
  turn: number,
  radius: number,
  skip?: "dirt"
) {
  const lateral = tracksideOffset(path, s, preferred, radius, skip);
  const y = object.position.y;
  placeOnTrack(object, s, lateral, turn, path);
  object.position.y = y + sceneryGroundY(object.position.x, object.position.z, skip);
}

/** スタンドが建つ x の範囲（スタンド側 = -Z） */
export { STANDS } from "./standCanopy";
/** 内馬場の池（楕円。中心と x・z の半径） */
export const POND = { x: FINISH_X * 0.45, z: TRACK_HALF_WIDTH + 77, radiusX: 55, radiusZ: 16 };
/** ターフビジョンの構造物の原点（画面の中心の真下の地面） */
export const VISION_BASE = VISION_BASES[0];
export { PADDOCK_AREA };

export interface Environment {
  wetMirror: WetMirror;
  group: THREE.Group;
  /** パドックからも見える地面・木立・街並みを 1 歩ずつ組む。最初の画までに済ませる */
  buildSurroundings(): Iterable<void>;
  /** コースにしか映らないものを取り寄せて backstage に組ませる。それが終わるまで、コースは映せない */
  loadCourse(): void;
  setPaddockView(active: boolean): void;
  setSkyMap(map: THREE.Texture): void;
  /** 決勝の瞬間に馬券を投げる観客（スタンドを組んでから） */
  readonly ticketThrowers: TicketThrow[];
  /** 1 着の入線からの秒数。スタンドの観客が沸く */
  setFinishSeconds(seconds: number): void;
  /**
   * @param excitement 観客の盛り上がり 0..1（揺れは頂点シェーダーで計算するので CPU 負荷はほぼない）
   * @param grassCenterX 芝の葉を生やす範囲の中心（コース上の位置 s）
   */
  update: (time: number, excitement: number, grassCenterX: number, path?: CoursePath) => void;
  /**
   * レースをするコースを切り替える。もう一方は外側の帯として残す
   * @param wetness 馬場の水分 0（良）..1（不良）
   */
  setCourse: (surface: TrackSurface, wetness: number) => void;
  /** 距離に合わせて開ける柵を選ぶ。組み直すのは、次にコースを映すとき */
  setRailCourse: (surface: TrackSurface, meters: number) => void;
  vision: TurfVision;
  /** 空・地面・植栽で共有する時刻・風・馬場の水分（コースの備品のマテリアルも使う） */
  uniforms: CourseUniforms;
  dispose: () => void;
}

const SKY_RADIUS = 1400;

const SKY_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
    // 空は最後に描くので、ドームより遠い地面の角を塗りつぶさないよう遠平面に置く。
    // ドームが描画距離に収まらないカメラ（ターフビジョンの中継と決勝写真）では、遠平面で切れる所を変えない。
    float range = projectionMatrix[3][2] / (projectionMatrix[2][2] + 1.0);
    if (range > ${(2 * SKY_RADIUS).toFixed(1)}) gl_Position.z = gl_Position.w;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  ${COURSE_UNIFORMS_GLSL}
  ${NOISE3D_GLSL}
  ${SKY_GLSL}
  ${CLOUD_GLSL}
  uniform sampler2D uSkyMap;
  uniform bool uSkyLoaded;
  varying vec3 vWorld;

  // 反射にも使う1024×512のHDRは、望遠で見ると1画素が雲の輪郭に出る。
  // 球面上で大小の雲の縁を崩し、青空と太陽の位置・明るさは保つ。
  vec3 daylightClouds(vec3 dir) {
    float altitude = smoothstep(0.0, 0.18, dir.y);
    float strength = smoothstep(0.0, 0.065, dir.y) * (1.0 - smoothstep(0.89, 0.98, dot(dir, uSunDir)));
    vec3 p = dir * 15.0;
    vec3 bank = noise3(p).rgb - 0.5;
    vec3 tuft = noise3(p * 2.37 + bank * 0.085).rgb - 0.5;
    vec3 ray = normalize(dir + strength * (bank.rbg * vec3(0.009, 0.009, 0.002) + tuft.brg * 0.0025));
    vec2 uv = vec2(atan(ray.z, ray.x) / 6.2831853 + 0.5, asin(clamp(ray.y, -1., 1.)) / 3.14159265 + 0.5);
    vec3 light = texture2D(uSkyMap, uv).rgb;
    // 地平線に近いほど霞で青空も白くなる。雲と空の境界だけに細かな起伏を加える。
    float neutral = light.r / max(0.001, light.b);
    float mass = smoothstep(0.76, 0.98, neutral + altitude * 0.24);
    float rim = 4.0 * mass * (1.0 - mass);
    float billow = -0.24 * bank.b + 0.13 * bank.g - 0.10 * tuft.b + 0.055 * tuft.g;
    return light * (1.0 + strength * (0.78 * rim + 0.33 * mass) * billow);
  }

  void main() {
    vec3 dir = normalize(vWorld - cameraPosition);
    vec3 col = skyColor(dir);
    float daylight = uSkyLoaded ? 1.0 - smoothstep(0.1, 0.94, uWetness) : 0.0;
    // 雲: 視線を上空の水平な面に投影した座標で 3D ノイズを引き、風下へゆっくり流す。
    // 地平線に近いほど遠くの雲が詰まって見えるので、投影の分母に少し足して詰まりすぎないようにする
    if (dir.y > 0.0 && daylight < 1.0) {
      vec2 plane = cloudPlane(cameraPosition, dir);
      float n = cloudMass(plane) * 0.65 + noise3(vec3(plane * 0.6, 0.37 + uTime * 0.003)).g * 0.35;
      // 雲の量が多いほど、しきい値を下げて空を覆う面積を広げる
      float threshold = mix(0.66, 0.26, uCloudCover);
      float cover = smoothstep(threshold, threshold + 0.14, n) * smoothstep(0.0, 0.1, dir.y);
      // 太陽側に雲が重なるほど灰色の底が暗くなる。縁には光が透ける。
      float shade = smoothstep(threshold - 0.09, threshold + 0.18, cloudMass(plane + 0.22 * uSunDir.xz));
      float depth = smoothstep(threshold, threshold + 0.32, n);
      vec3 cloud = mix(vec3(1.0), vec3(0.58, 0.61, 0.66), 0.56 * depth + 0.44 * shade);
      cloud *= 1.0 - 0.38 * uCloudCover;
      float sunSide = pow(max(dot(dir, normalize(uSunDir)), 0.0), 6.0);
      cloud += uSkySun * sunSide * 0.5 * (1.0 - uCloudCover);
      col = mix(col, cloud, cover * 0.95);
    }
    if (daylight > 0.0 && dir.y > -0.12) {
      col = mix(col, daylightClouds(dir), daylight * smoothstep(-0.12, -0.015, dir.y));
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface EnvironmentOptions {
  /** カメラの近くに生やす芝の葉の本数 */
  grassBlades: number;
  contact: GroundContact;
  /** 小画面では外周とパドックの植栽を間引く。 */
  detailedTrees: boolean;
  /** コースを組む列。パドックを映している間は、中継の合間に 1 歩ずつ進む */
  backstage: Pick<StepQueue, "add">;
  shaders: Pick<ShaderWarmup, "add" | "ask">;
}

/** 地面・街並み・コースが共有する入れ物と空。どれを組む前でも映せる */
const createStage = (sunDirection: THREE.Vector3) => {
  const group = new THREE.Group();
  const courseOnly = new THREE.Group();
  group.add(courseOnly);
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    opts: { cast?: boolean; receive?: boolean } = {}
  ) => {
    track(geometry);
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = opts.cast ?? false;
    m.receiveShadow = opts.receive ?? false;
    courseOnly.add(m);
    return m;
  };

  // 空・芝・ダートで共有する（濡れた馬場には空と同じ色が映る）
  const courseUniforms = createCourseUniforms(sunDirection);

  // ----- 空 -----
  const skyMat = track(
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { ...courseUniforms, ...noise3DUniform(), uSkyMap: { value: null }, uSkyLoaded: { value: false } },
    })
  );
  const sky = add(new THREE.SphereGeometry(SKY_RADIUS, 32, 16), skyMat);
  sky.renderOrder = SKY_ORDER;
  // コースが広いので、空はカメラの近く（芝の葉と同じ中心）について回らせる（update で動かす）
  group.add(sky);
  sky.position.set(FINISH_X, 0, 0);

  // The 150 × 90 m concrete slab in paddock.py replaces the grass at the same elevation.
  const paddockFloor = { value: new THREE.Vector4(PADDOCK_AREA.x, PADDOCK_AREA.z, 0, 45) };
  /** 選んであるコースと、届いた柵のモデル。組む前に変わっても、組むときのもので組める */
  const choice = {
    surface: "turf" as TrackSurface,
    chute: railChuteFor("turf", 1600),
    railModel: undefined as GLTF | undefined,
  };
  return { group, courseOnly, disposables, track, add, courseUniforms, skyMat, sky, paddockFloor, choice };
};
type Stage = ReturnType<typeof createStage>;

/** パドックからも見える地面・木立・街並み */
function* buildSurroundings(
  { group, courseOnly, track, add, courseUniforms, paddockFloor }: Stage,
  options: EnvironmentOptions
) {
  // ----- 地面と芝コース -----
  // 周回コースの外まで、遠くの地面が続くようにする（1 リピート 40 単位）
  const turfDetail = track(loadGroundDetail("turf"));
  const terrain = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE, GROUND_DIVISIONS, GROUND_DIVISIONS);
  terrain.rotateX(-Math.PI / 2);
  terrain.translate(150, 0, 150);
  const groundVertices = terrain.attributes.position;
  markSandVerge(terrain, false);
  getGroundElevations().forEach((y, i) => groundVertices.setY(i, y));
  computeVertexNormals(terrain);
  yield;
  // Match the verge to the terrain it meets, including under wet conditions.
  const verge = track(createFarGroundMaterial(turfDetail, paddockFloor, courseUniforms, VISION_BASE));
  const outskirts = add(terrain, verge, { receive: true });
  drawAsGround(outskirts);
  // 1.5km 四方の地面のうち、望遠の画に入るのは一部だけ。195m 四方に分けて、映る所だけを描く
  const tiles = sortIntoTiles(terrain, 30);
  cullStretches(outskirts, () => tiles);
  group.add(outskirts);
  yield;
  const trees = track(createBoundaryTrees(PADDOCK_AREA, courseUniforms, options.detailedTrees, sceneryGroundY));
  group.add(trees.perimeter, trees.grove);
  courseOnly.add(trees.race);
  const textures = track(createNakayamaTextures());
  const neighborhood = track(createNeighborhood(textures));
  yield;
  const facilities = track(createNakayamaFacilities(textures));
  group.add(neighborhood.group, facilities.group);
  receiveStandShadow(group, courseUniforms);
  return { turfDetail, verge };
}

/** コースにしか映らないもの。馬場・柵・スタンドと観客・池・ターフビジョンの構造物 */
function* buildCourse(
  { courseOnly, track, add, courseUniforms, skyMat, sky, choice }: Stage,
  { turfDetail, verge }: Surroundings,
  vision: TurfVision,
  wetMirror: WetMirror,
  options: EnvironmentOptions
) {
  const dirtDetail = track(loadGroundDetail("sand"));
  const wear = track(createTurfWear());
  const turfMat = track(createTurfMaterial(turfDetail, courseUniforms, TURF_STRIPE_PERIOD, wear));
  yield;
  const dirtMat = track(
    yield* createDirtMaterial(courseUniforms, { detail: dirtDetail, trackHalfWidth: DIRT_HALF_WIDTH, wetMirror })
  );
  yield;
  const ribbons = COURSE_SECTIONS.flatMap(section => {
    const shoulder = createTrackRibbon(section, true, terrainHeightAt);
    const course = createTrackRibbon(section, false, terrainHeightAt);
    const strips = [
      add(shoulder.geometry, verge, { receive: true }),
      add(course.geometry, section.surface === "turf" ? turfMat : dirtMat, { receive: true }),
    ];
    for (const strip of strips) {
      drawAsGround(strip);
      // The strips are surveyed once, in a race on either surface. From one to
      // the other setDirtStart moves the turf loops by up to 1.02 m.
      cullByFootprint(strip, 1.1);
    }
    if (section.surface === "dirt") strips[1].onBeforeRender = renderer => wetMirror.upload(renderer);
    return [shoulder, course];
  });
  yield;
  const bladeHeight = { value: 0.068 };
  const grass = track(
    new GrassField(courseUniforms, {
      count: options.grassBlades,
      wear,
      contact: options.contact,
      // 注視点の前後 56 まで葉を生やす（望遠のカットでも遠くの芝まで葉が立って見える）
      period: 112,
      stripePeriod: TURF_STRIPE_PERIOD,
      bladeHeight,
      bladeWidth: 0.01,
      color: "#68763d",
    })
  );
  courseOnly.add(grass.mesh);
  receiveStandShadow(courseOnly, courseUniforms);
  yield;

  const setSurface = () => {
    const { surface } = choice;
    activeRails?.setTurf(surface === "turf");
    grass.mesh.visible = surface === "turf";
    grass.setZone(0, surface === "turf" ? TRACK_HALF_WIDTH : DIRT_HALF_WIDTH);
    // The only grass rendered for dirt is the short start strip. Keep its
    // tallest leaves below half the hoof wall, even at the gate camera angle.
    bladeHeight.value = surface === "turf" ? 0.068 : 0.028;
  };

  // ----- ラチ（白い柵） -----
  // 白い塗装がうっすら錆びた鉄柵
  const railMat = track(
    createRustyMetalMaterial({ paint: "#ffffff", rust: 0.22, scale: 1, roughness: 0.35, metalness: 0.08 })
  );
  // Blender で作った柵（rails.glb）を読み込めるまでの仮の柵
  const postGeo = track(new THREE.CylinderGeometry(0.06, 0.06, 1 + RAIL_POST_DEPTH, 6));
  const forward = new THREE.Vector3();
  const across = new THREE.Vector3();
  const localUp = new THREE.Vector3();
  const railMatrix = ({ a, b, inner }: RailSegment) => {
    forward.set(b.x - a.x, b.y - a.y, b.z - a.z);
    across.crossVectors(forward, trackUp).normalize();
    const tubeHeight = inner ? 1.037 : 1.045;
    localUp.set(0, 1 + (a.y - a.ground) / tubeHeight, 0);
    return new THREE.Matrix4().makeBasis(forward.divideScalar(3), localUp, across).setPosition(a.x, a.ground, a.z);
  };
  const layoutFor = (chute?: CoursePath) => {
    const cached = railLayouts.get(chute);
    if (cached) return cached;
    const turf: RailSegment[] = [],
      dirt: RailSegment[] = [];
    const rails = createRaceRails(chute, turf, dirt);
    const layout = {
      inner: rails.filter(rail => rail.inner).map(railMatrix),
      outer: rails.filter(rail => !rail.inner).map(railMatrix),
      turf: turf.map(railMatrix),
      dirt: dirt.map(railMatrix),
    };
    railLayouts.set(chute, layout);
    return layout;
  };

  const postMat = track(new THREE.MeshStandardMaterial({ color: RAIL_POST_COLOR, roughness: 0.55 }));
  const barGeo = track(new THREE.BoxGeometry(3, 0.12, 0.12));
  const temporaryRails = (railLayout: ReturnType<typeof layoutFor>) => {
    const group = new THREE.Group();
    const fixed = railLayout.inner.length + railLayout.outer.length;
    const railCount = fixed + Math.max(railLayout.turf.length, railLayout.dirt.length);
    const posts = new THREE.InstancedMesh(postGeo, postMat, railCount);
    const railBars = new THREE.InstancedMesh(barGeo, railMat, railCount);
    posts.castShadow = true;
    railBars.castShadow = true;
    const m4 = new THREE.Matrix4();
    const postOffset = new THREE.Matrix4().makeTranslation(0, (1 - RAIL_POST_DEPTH) * 0.5, 0);
    const barOffset = new THREE.Matrix4().makeTranslation(1.5, 1, 0);
    const setModule = (matrix: THREE.Matrix4, i: number) => {
      posts.setMatrixAt(i, m4.multiplyMatrices(matrix, postOffset));
      railBars.setMatrixAt(i, m4.multiplyMatrices(matrix, barOffset));
    };
    [...railLayout.inner, ...railLayout.outer].forEach(setModule);
    // A surface can change before the glTF has arrived.
    const setTurf = (active: boolean) => {
      const removable = active ? railLayout.turf : railLayout.dirt;
      removable.forEach((matrix, i) => setModule(matrix, fixed + i));
      for (const batch of [posts, railBars]) {
        batch.count = fixed + removable.length;
        batch.instanceMatrix.needsUpdate = true;
        batch.boundingSphere = null;
      }
    };
    group.add(posts, railBars);
    return {
      group,
      setTurf,
      dispose() {
        posts.dispose();
        railBars.dispose();
      },
    };
  };

  let activeRails: ReturnType<typeof createModelRails> | undefined;
  let builtRails: Pick<typeof choice, "chute" | "railModel"> | undefined;
  // 組み直しには 0.1 秒ほどかかる。パドックを映している間は柵が見えないので、
  // 距離を選び直しても中継を止めず、次にコースを映すときに 1 回だけ組む。
  // モデルが届いたときの 1 回は、出走を待たせないよう、中継の合間に組んでおく。
  function layRails() {
    const { chute, surface } = choice;
    if (builtRails && builtRails.chute === chute && builtRails.railModel === choice.railModel) return;
    const layout = layoutFor(chute);
    let next: NonNullable<typeof activeRails>;
    try {
      next = choice.railModel
        ? createModelRails(choice.railModel, courseUniforms, layout, sceneryGroundY, grass.atlas)
        : temporaryRails(layout);
    } catch (error) {
      console.warn("Failed to build rail models", error);
      choice.railModel = undefined;
      next = temporaryRails(layout);
    }
    next.setTurf(surface === "turf");
    receiveStandShadow(next.group, courseUniforms);
    courseOnly.add(next.group);
    if (activeRails) {
      options.shaders.ask(next.group);
      courseOnly.remove(activeRails.group);
      activeRails.dispose();
    } else options.shaders.add(next.group);
    builtRails = { chute, railModel: choice.railModel };
    activeRails = next;
  }
  track({ dispose: () => activeRails?.dispose() });
  track({ dispose: releaseRailDetail });
  // 並びを求めるのにも時間がかかるので、柵を組むのとは別の歩で済ませておく
  layoutFor(choice.chute);
  yield;

  // ----- スタンド -----
  const grandstand = yield* createGrandstand(FINISH_X, courseUniforms, sceneryGroundY, track);
  courseOnly.add(grandstand.group);
  for (const part of grandstand.group.children) {
    // 建物だけ。観客は自分で映る人を選ぶ。
    if (part instanceof THREE.Mesh && !(part instanceof THREE.InstancedMesh)) cullByFootprint(part);
  }
  const { crowdUniforms } = grandstand;
  const concrete = track(createConcreteMaterial(courseUniforms, { color: "#c9c4bb" }));
  yield;

  // 内馬場の池。空と同じ光源を使い、水面にさざ波と岸の影を映す。
  const water = track(createWaterMaterial(courseUniforms, { deep: "#0f3b52", shallow: "#2e6b5c", shore: "#4a3b2a" }));
  // 空の写真は、池を組む前にも後にも届く。空と同じ入れ物から引けば、どちらでも映る
  water.uniforms.uSkyMap = skyMat.uniforms.uSkyMap;
  water.uniforms.uSkyLoaded = skyMat.uniforms.uSkyLoaded;
  const pond = add(new THREE.CircleGeometry(1, 128), water);
  pond.rotation.x = -Math.PI / 2;
  pond.scale.set(POND.radiusX, POND.radiusZ, 1);
  pond.position.set(POND.x, 0.02, POND.z);

  // ----- ターフビジョン（表示の中身は turfVision.ts。走路側の -Z を向ける） -----
  VISION_BASES.forEach(({ x, z }, index) => {
    const panel = index === 0 ? vision.group : vision.createRepeater();
    panel.position.set(x, VISION_CENTER_Y, z);
    panel.rotation.y = Math.PI;
    courseOnly.add(panel);
  });
  options.shaders.add(courseOnly);
  // Blender で作った構造物（turf-vision.glb）を読み込めるまでの簡易な枠と脚
  const simpleVisionStructure = new THREE.Group();
  const frameMat = track(
    createRustyMetalMaterial({ paint: "#1b1b1f", rust: 0.12, scale: 1.2, roughness: 0.4, metalness: 0.5 })
  );
  const frameGeometry = track(new THREE.BoxGeometry(VISION_WIDTH + 1.1, VISION_HEIGHT + 1.1, 1));
  const legGeometry = track(new THREE.BoxGeometry(1.2, 2.5, 1.2));
  for (const { x, z } of VISION_BASES) {
    const frame = new THREE.Mesh(frameGeometry, frameMat);
    frame.position.set(x, VISION_CENTER_Y, z + 0.6);
    simpleVisionStructure.add(frame);
    for (const dx of [-12, 12]) {
      const leg = new THREE.Mesh(legGeometry, concrete);
      leg.position.set(x + dx, 1.25, z + 0.6);
      simpleVisionStructure.add(leg);
    }
  }
  simpleVisionStructure.traverse(object => {
    object.castShadow = true;
  });
  courseOnly.add(simpleVisionStructure);
  receiveStandShadow(simpleVisionStructure, courseUniforms);
  const raiseVisionStructure = (gltf: GLTF) => {
    const structure = track(createVisionStructure(gltf, courseUniforms));
    receiveStandShadow(structure.group, courseUniforms);
    courseOnly.remove(simpleVisionStructure);
    VISION_BASES.forEach(({ x, z }, index) => {
      const frame = index === 0 ? structure.group : structure.group.clone();
      // Geometry and materials are shared. A cloned instanced mesh
      // allocates its own instance buffers for the service deck.
      if (index !== 0)
        frame.traverse(node => {
          if (node instanceof THREE.InstancedMesh) track(node);
        });
      frame.position.set(x, 0, z);
      frame.rotation.y = Math.PI;
      courseOnly.add(frame);
      options.shaders.add(frame);
    });
  };

  const skyPoint = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  let usingDirtStart = false;
  let usingSandOval = false;
  const update = (time: number, excitement: number, grassCenterX: number, path: CoursePath) => {
    crowdUniforms.uTime.value = time;
    crowdUniforms.uAmp.value = 0.012 + excitement * 0.1;
    if (!courseOnly.visible) return;
    layRails();
    const { surface } = choice;
    const dirtStart = surface === "dirt" && path === DIRT_CHUTE;
    if (usingDirtStart !== dirtStart || usingSandOval !== (surface === "dirt")) {
      usingDirtStart = dirtStart;
      usingSandOval = surface === "dirt";
      for (const ribbon of ribbons) ribbon.setDirtStart(dirtStart, usingSandOval);
    }
    const turfEnd = dirtStart ? DIRT_1200_TURF_END : Infinity;
    grass.mesh.visible = surface === "turf" || (dirtStart && grassCenterX - 56 < dirtEntryAt(-DIRT_HALF_WIDTH));
    if (grass.mesh.visible) grass.setCenter(grassCenterX, path, turfEnd);
    path.pointAt(grassCenterX, 0, skyPoint);
    crowdUniforms.uField.value.set(skyPoint.x, skyPoint.z);
    grandstand.update();
    sky.position.set(skyPoint.x, 0, skyPoint.z);
  };

  setSurface();
  return {
    update,
    setSurface,
    layRails,
    raiseVisionStructure,
    /** 映す直前に呼ぶ。glb がまだ届いていなければ、仮の柵と枠で映す */
    show() {
      layRails();
      if (simpleVisionStructure.parent) options.shaders.add(simpleVisionStructure);
    },
    ticketThrowers: grandstand.throwers,
    finishSeconds: crowdUniforms.uFinishSeconds,
  };
}

type Built<T> = T extends (...args: never[]) => Generator<unknown, infer Parts> ? Parts : never;
type Surroundings = Built<typeof buildSurroundings>;
type Course = Built<typeof buildCourse>;

export const createEnvironment = (sunDirection: THREE.Vector3, options: EnvironmentOptions): Environment => {
  const stage = createStage(sunDirection);
  const { group, courseOnly, disposables, track, courseUniforms, skyMat, sky, paddockFloor, choice } = stage;
  const wetMirror = track(new WetMirror());
  const vision = track(new TurfVision(courseUniforms));
  let surroundings: Surroundings | undefined;
  let course: Course | undefined;
  let disposed = false;

  const setCourse = (surface: TrackSurface, wetness: number) => {
    choice.surface = surface;
    course?.setSurface();
    courseUniforms.uWetness.value = wetness;
    // 天気は馬場状態に合わせる（良は青空にちぎれ雲、渋るほど雲が増え、不良は一面の曇り空）
    const overcast = overcastAmount(wetness);
    courseUniforms.uSkyTop.value.set(CLEAR_SKY.top).lerp(new THREE.Color(OVERCAST_SKY.top), overcast);
    courseUniforms.uSkyHorizon.value.set(CLEAR_SKY.horizon).lerp(new THREE.Color(OVERCAST_SKY.horizon), overcast);
    courseUniforms.uCloudCover.value = THREE.MathUtils.lerp(CLEAR_SKY.cloudCover, OVERCAST_SKY.cloudCover, overcast);
  };
  setCourse("turf", 0);

  /** 届いたモデルに差し替える。コースを映していればすぐに、隠れていれば中継の合間に */
  const replace = (name: string, build: (built: Course) => void) => {
    if (course && courseOnly.visible) build(course);
    else options.backstage.add(name, () => course && build(course));
  };

  return {
    group,
    wetMirror,
    *buildSurroundings() {
      surroundings = yield* buildSurroundings(stage, options);
    },
    loadCourse() {
      options.backstage.add("racecourse", function* () {
        course = yield* buildCourse(stage, surroundings!, vision, wetMirror, options);
      });
      // 内ラチは内馬場側（+Z。1 番の馬が走る側）、外ラチはスタンド側（-Z）
      Promise.all([loadModel("rails.glb"), volumesReady(["rail"])])
        .then(([gltf]) => {
          if (disposed) return;
          choice.railModel = gltf;
          replace("rails", built => built.layRails());
        })
        .catch(error => console.warn("Failed to load rail models", error));
      loadModel("turf-vision.glb")
        .then(gltf => {
          if (!disposed) replace("turf vision", built => built.raiseVisionStructure(gltf));
        })
        .catch(error => console.warn("Failed to load turf vision model", error));
    },
    setSkyMap(map) {
      skyMat.uniforms.uSkyMap.value = map;
      skyMat.uniforms.uSkyLoaded.value = true;
    },
    setPaddockView(active) {
      paddockFloor.value.z = active ? 75 : 0;
      courseOnly.visible = !active;
      if (active) sky.position.set(PADDOCK_AREA.x, 0, PADDOCK_AREA.z);
      else course?.show();
    },
    get ticketThrowers() {
      return course?.ticketThrowers ?? [];
    },
    setFinishSeconds(seconds) {
      if (course) course.finishSeconds.value = seconds;
    },
    update(time, excitement, grassCenterX, path = TRACK) {
      courseUniforms.uTime.value = time;
      updateCloudDrift(courseUniforms);
      if (!courseOnly.visible) sky.position.set(PADDOCK_AREA.x, 0, PADDOCK_AREA.z);
      course?.update(time, excitement, grassCenterX, path);
    },
    setCourse,
    setRailCourse(surface, meters) {
      choice.chute = railChuteFor(surface, meters);
    },
    vision,
    uniforms: courseUniforms,
    dispose: () => {
      disposed = true;
      disposables.forEach(d => d.dispose());
    },
  };
};
