import * as THREE from "three";
import type { TrackSurface } from "../../../utils/raceCourse";
import {
  COURSE_SECTIONS, DIRT_CHUTE, DIRT_1200_TURF_END, DIRT_HALF_WIDTH, FINISH_S, NAKAYAMA_INNER, TURF_HALF_WIDTH, nearestCoursePoint, tracksideOffset,
  type CoursePath, type CourseSection,
} from "../../../utils/trackPath";
import { createDirtMaterial } from "./dirt";
import { createTurfMaterial, GrassField } from "./grass";
import { loadGroundDetail } from "./groundTextures";
import { createFarGroundMaterial } from "./landscape";
import { loadModel } from "./models";
import { createNakayamaTextures } from "./nakayamaTextures";
import { createNeighborhood } from "./neighborhood";
import { createConcreteMaterial } from "./props";
import { createRailDetail } from "./railTextures";
import { createModelRails, type RailLayout } from "./rails";
import { createRaceRails, railChuteFor } from "../../../utils/courseRails";
import { createRustyMetalMaterial } from "./rust";
import { createGrandstand } from "./grandstand";
import type { TicketThrow } from "./ticketShower";
import { createBoundaryTrees } from "./trees";
import { TurfVision } from "./turfVision";
import { createVisionStructure } from "./visionStructure";
import { PADDOCK, STANDS, VISION_BASES } from "./nakayamaLayout";
import { createNakayamaFacilities } from "./nakayamaFacilities";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import {
  CLEAR_SKY,
  COURSE_UNIFORMS_GLSL,
  createCourseUniforms,
  type CourseUniforms,
  OVERCAST_SKY,
  overcastAmount,
  SKY_GLSL,
} from "./surfaceCommon";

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

const railLayouts = new Map<CoursePath | undefined, RailLayout>();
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
  path: CoursePath = TRACK,
): THREE.Matrix4 => {
  const p = path.pointAt(s, lateral, trackScratch);
  trackQuat.setFromAxisAngle(trackUp, Math.atan2(-p.dirZ, p.dirX) + turn);
  trackPos.set(p.x, p.y + y, p.z);
  trackScale.setScalar(scale);
  return out.compose(trackPos, trackQuat, trackScale);
};

/** 物をコース上の位置に置く（位置と向き） */
export const placeOnTrack = (object: THREE.Object3D, s: number, lateral: number, turn = 0, path: CoursePath = TRACK) => {
  const p = path.pointAt(s, lateral, trackScratch);
  object.position.set(p.x, p.y + object.position.y, p.z);
  object.rotation.set(0, Math.atan2(-p.dirZ, p.dirX) + turn, 0);
};

const GROUND_SIZE = 1560;
const GROUND_DIVISIONS = 240;
const GROUND_MIN = 150 - GROUND_SIZE / 2;
const GROUND_STEP = GROUND_SIZE / GROUND_DIVISIONS;
const groundElevations = new Float32Array((GROUND_DIVISIONS + 1) ** 2).fill(-0.03);
for (let row = 0; row <= GROUND_DIVISIONS; row++) {
  for (let col = 0; col <= GROUND_DIVISIONS; col++) {
    const x = GROUND_MIN + col * GROUND_STEP, z = GROUND_MIN + row * GROUND_STEP;
    if (x < -260 || x > 580 || z < -70 || z > 560) continue;
    const closest = nearestCoursePoint(x, z);
    const falloff = 1 - THREE.MathUtils.smoothstep(closest.distance, 18, 44);
    groundElevations[row * (GROUND_DIVISIONS + 1) + col] = (closest.y - 0.19) * falloff - 0.03;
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
        const x = GROUND_MIN + col * GROUND_STEP, z = GROUND_MIN + row * GROUND_STEP;
        if ((p.x - x) ** 2 + (p.z - z) ** 2 > radius ** 2) continue;
        const i = row * (GROUND_DIVISIONS + 1) + col;
        groundElevations[i] = Math.min(groundElevations[i], p.y - 0.10);
      }
    }
  }
}

function terrainHeightAt(x: number, z: number) {
  const gx = (x - GROUND_MIN) / GROUND_STEP, gz = (z - GROUND_MIN) / GROUND_STEP;
  const col = Math.floor(gx), row = Math.floor(gz);
  if (col < 0 || row < 0 || col >= GROUND_DIVISIONS || row >= GROUND_DIVISIONS) return 0;
  const i = row * (GROUND_DIVISIONS + 1) + col;
  const a = groundElevations[i], b = groundElevations[i + GROUND_DIVISIONS + 1];
  const c = groundElevations[i + GROUND_DIVISIONS + 2], d = groundElevations[i + 1];
  const u = gx - col, v = gz - row;
  return u + v <= 1 ? a + (d-a)*u + (b-a)*v : c + (b-c)*(1-u) + (d-c)*(1-v);
}

/** Sample the actual terrain beneath the course-side structures. */
export function sceneryGroundY(x: number, z: number) {
  const ground = terrainHeightAt(x, z);
  const near = nearestCoursePoint(x, z);
  if (near.clearance > 3) return ground;
  return Math.max(ground, THREE.MathUtils.lerp(near.y - 0.045, ground - 0.015, Math.max(0, near.clearance) / 3));
}

export function placeTrackside(object: THREE.Object3D, path: CoursePath, s: number, preferred: number, turn: number, radius: number) {
  const lateral = tracksideOffset(path, s, preferred, radius);
  const y = object.position.y;
  placeOnTrack(object, s, lateral, turn, path);
  object.position.y = y + sceneryGroundY(object.position.x, object.position.z);
}

/**
 * コースに沿った帯（走路・外の帯）の形。横位置 from..to の帯を 1 周分つくり、頂点をコースの形に曲げる。
 * テクスチャの u は 1 周の長さに沿う（芝の刈り込みの縞が走る向きに並ぶ）
 */
const createTrackRibbon = (section: CourseSection, verge: boolean) => {
  const {start, end, path, halfWidth} = section;
  const length = end - start;
  const width = halfWidth + (verge ? 3 : 0);
  const geometry = new THREE.PlaneGeometry(length, width * 2, Math.ceil(length / 2), verge ? 4 : 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(start + length / 2, 0, 0);
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const racing = new THREE.Float32BufferAttribute(positions.count * 4, 4);
  for (let i = 0; i < positions.count; i++) {
    const s = positions.getX(i);
    let lateral = positions.getZ(i);
    if (verge && Math.abs(lateral) > 0 && Math.abs(lateral) < width - 1) lateral = Math.sign(lateral) * halfWidth;
    const p = path.pointAt(s, lateral, trackScratch);
    const edge = verge && Math.abs(lateral) > halfWidth;
    positions.setXYZ(i, p.x, edge ? terrainHeightAt(p.x, p.z) - 0.015 : p.y - (verge ? 0.045 : 0), p.z);
    uv.setX(i, (s - COURSE_START) / TURF_STRIPE_PERIOD);
    racing.setXYZW(i, s, lateral, p.dirX, p.dirZ);
  }
  geometry.setAttribute("raceCoord", racing);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
};
export { STANDS };
export const VISION_BASE = VISION_BASES[0];
/** 芝の刈り込みの縞 1 周期（明暗 1 組）の長さ */
const TURF_STRIPE_PERIOD = 16;

export interface Environment {
  group: THREE.Group;
  setPaddockView(active: boolean, loaded: boolean): void;
  setSkyMap(map: THREE.Texture): void;
  ticketThrowers: TicketThrow[];
  crowdFinishSeconds: { value: number };
  /**
   * @param excitement 観客の盛り上がり 0..1（揺れは頂点シェーダーで計算するので CPU 負荷はほぼない）
   * @param grassCenterX 芝の葉を生やす範囲の中心（コース上の位置 s）
   */
  update: (time: number, excitement: number, grassCenterX: number, path?: CoursePath, windTime?: number) => void;
  /**
   * レースをするコースを切り替える。もう一方は外側の帯として残す
   * @param wetness 馬場の水分 0（良）..1（不良）
   */
  setRailCourse: (surface: TrackSurface, meters: number) => void;
  setCourse: (surface: TrackSurface, wetness: number) => void;
  vision: TurfVision;
  /** 空・地面・植栽で共有する時刻・風・馬場の水分（コースの備品のマテリアルも使う） */
  uniforms: CourseUniforms;
  dispose: () => void;
}

const SKY_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  ${COURSE_UNIFORMS_GLSL}
  ${NOISE3D_GLSL}
  ${SKY_GLSL}
  uniform sampler2D uSkyMap;
  uniform bool uSkyLoaded;
  varying vec3 vWorld;
  void main() {
    vec3 dir = normalize(vWorld - cameraPosition);
    vec3 col = skyColor(dir);
    // 雲: 視線を上空の水平な面に投影した座標で 3D ノイズを引き、風下へゆっくり流す。
    // 地平線に近いほど遠くの雲が詰まって見えるので、投影の分母に少し足して詰まりすぎないようにする
    if (dir.y > 0.0) {
      vec2 plane = dir.xz / (dir.y + 0.12);
      vec2 drift = uWindDir * uTime * 0.01;
      float n = noise3(vec3((plane + drift) * 0.18, uTime * 0.002)).r * 0.65
        + noise3(vec3((plane + drift) * 0.6, 0.37 + uTime * 0.003)).g * 0.35;
      // 雲の量が多いほど、しきい値を下げて空を覆う面積を広げる
      float threshold = mix(0.66, 0.26, uCloudCover);
      float cover = smoothstep(threshold, threshold + 0.14, n) * smoothstep(0.0, 0.1, dir.y);
      // 雲の明るさ: 厚いところの底は灰色、太陽側の縁は明るく光る。曇天ほど全体に暗い灰色
      vec3 cloud = mix(vec3(0.58, 0.61, 0.66), vec3(1.0), smoothstep(threshold, threshold + 0.35, n));
      cloud *= 1.0 - 0.38 * uCloudCover;
      float sunSide = pow(max(dot(dir, normalize(uSunDir)), 0.0), 6.0);
      cloud += uSkySun * sunSide * 0.5 * (1.0 - uCloudCover);
      col = mix(col, cloud, cover * 0.95);
    }
    if (uSkyLoaded && dir.y > -0.12) {
      vec2 uv = vec2(atan(dir.z, dir.x) / 6.2831853 + 0.5, asin(clamp(dir.y, -1., 1.)) / 3.14159265 + 0.5);
      vec3 daytime = texture2D(uSkyMap, uv).rgb;
      col = mix(col, daytime, (1.0 - smoothstep(0.1, 0.94, uWetness)) * smoothstep(-0.12, -0.015, dir.y));
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface EnvironmentOptions {
  /** カメラの近くに生やす芝の葉の本数 */
  grassBlades: number;
  /** 小画面では外周とパドックの植栽を間引く。 */
  detailedTrees: boolean;
}

export const createEnvironment = (sunDirection: THREE.Vector3, options: EnvironmentOptions): Environment => {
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
  const sky = add(new THREE.SphereGeometry(1400, 32, 16), skyMat);
  // コースが広いので、空はカメラの近く（芝の葉と同じ中心）について回らせる（update で動かす）
  group.add(sky);
  sky.position.set(FINISH_X, 0, 0);

  // ----- 地面と芝コース -----
  // 周回コースの外まで、遠くの地面が続くようにする（1 リピート 40 単位）
  const turfDetail = track(loadGroundDetail("turf"));
  const terrain = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE, GROUND_DIVISIONS, GROUND_DIVISIONS);
  terrain.rotateX(-Math.PI / 2);
  terrain.translate(150, 0, 150);
  const groundVertices = terrain.attributes.position;
  groundElevations.forEach((y, i) => groundVertices.setY(i, y));
  terrain.computeVertexNormals();
  // The 150 × 90 m concrete slab in paddock.py replaces the grass at the same elevation.
  const paddockFloor = { value: new THREE.Vector4(PADDOCK.x, PADDOCK.z, 0, 45 * PADDOCK.scale) };
  group.add(add(terrain, track(createFarGroundMaterial(turfDetail, paddockFloor)), { receive: true }));
  const dirtDetail = track(loadGroundDetail("sand"));
  const turfMat = track(createTurfMaterial(turfDetail, courseUniforms));
  const dirtMat = track(createDirtMaterial(courseUniforms, { detail: dirtDetail, trackHalfWidth: DIRT_HALF_WIDTH }));
  const verge = track(createTurfMaterial(turfDetail, courseUniforms, true));
  for (const section of COURSE_SECTIONS) {
    add(createTrackRibbon(section, true), verge, { receive: true });
    add(createTrackRibbon(section, false), section.surface === "turf" ? turfMat : dirtMat, { receive: true });
  }
  const grass = track(
    new GrassField(courseUniforms, {
      count: options.grassBlades,
      // 注視点の前後 56 まで葉を生やす（望遠のカットでも遠くの芝まで葉が立って見える）
      period: 112,
      stripePeriod: TURF_STRIPE_PERIOD,
      finishX: FINISH_X,
      trackHalfWidth: TRACK_HALF_WIDTH,
      bladeHeight: 0.068,
      bladeWidth: 0.010,
      color: "#68763d",
    })
  );
  courseOnly.add(grass.mesh);

  let raceSurface: TrackSurface = "turf";
  const setCourse = (surface: TrackSurface, wetness: number) => {
    raceSurface = surface;
    grass.mesh.visible = surface === "turf";
    grass.setZone(0, surface === "turf" ? TRACK_HALF_WIDTH : DIRT_HALF_WIDTH);
    courseUniforms.uWetness.value = wetness;
    // 天気は馬場状態に合わせる（良は青空にちぎれ雲、渋るほど雲が増え、不良は一面の曇り空）
    const overcast = overcastAmount(wetness);
    courseUniforms.uSkyTop.value.set(CLEAR_SKY.top).lerp(new THREE.Color(OVERCAST_SKY.top), overcast);
    courseUniforms.uSkyHorizon.value.set(CLEAR_SKY.horizon).lerp(new THREE.Color(OVERCAST_SKY.horizon), overcast);
    courseUniforms.uCloudCover.value = THREE.MathUtils.lerp(CLEAR_SKY.cloudCover, OVERCAST_SKY.cloudCover, overcast);
  };
  setCourse("turf", 0);

  // ----- ラチ（白い柵） -----
  // 白い塗装がうっすら錆びた鉄柵
  const railMat = track(
    createRustyMetalMaterial({ paint: "#ffffff", rust: 0.22, scale: 1, roughness: 0.35, metalness: 0.08 })
  );
  // Blender で作った柵（rails.glb）を読み込めるまでの仮の柵
  const postGeo = track(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6));
  const barGeo = track(new THREE.BoxGeometry(3, 0.12, 0.12));
  function temporaryRails(railLayout: RailLayout) {
    const proceduralRails = new THREE.Group();
    const railCount = railLayout.inner.length + railLayout.outer.length;
    const posts = new THREE.InstancedMesh(postGeo, railMat, railCount);
    const railBars = new THREE.InstancedMesh(barGeo, railMat, railCount);
    posts.castShadow = true;
    railBars.castShadow = true;
    posts.receiveShadow = true;
    railBars.receiveShadow = true;
    const m4 = new THREE.Matrix4();
    const postOffset = new THREE.Matrix4().makeTranslation(0, 0.5, 0);
    const barOffset = new THREE.Matrix4().makeTranslation(1.5, 1, 0);
    [...railLayout.inner,...railLayout.outer].forEach((matrix, i) => {
      posts.setMatrixAt(i, m4.multiplyMatrices(matrix, postOffset));
      railBars.setMatrixAt(i, m4.multiplyMatrices(matrix, barOffset));
    });
    proceduralRails.add(posts, railBars);
    return { group: proceduralRails, dispose() { posts.dispose(); railBars.dispose(); } };
  }

  function layoutFor(chute?: CoursePath): RailLayout {
    const cached = railLayouts.get(chute);
    if (cached) return cached;
    const railLayout: RailLayout = { inner: [], outer: [] };
    const forward = new THREE.Vector3();
    const across = new THREE.Vector3();
    const localUp = new THREE.Vector3();
    const courseRails = createRaceRails(chute);
    for (const {a, b, inner} of courseRails) {
      forward.set(b.x - a.x, b.y - a.y, b.z - a.z);
      across.crossVectors(forward, trackUp).normalize();
      const tubeHeight = inner ? 1.037 : 1.045;
      localUp.set(0, 1 + (a.y - a.ground) / tubeHeight, 0);
      const matrix = new THREE.Matrix4().makeBasis(forward.divideScalar(3), localUp, across);
      railLayout[inner ? "inner" : "outer"].push(matrix.setPosition(a.x, a.ground, a.z));
    }
    railLayouts.set(chute, railLayout);
    return railLayout;
  }

  let activeRails: ReturnType<typeof createModelRails> | undefined;
  let currentChute: CoursePath | undefined;
  let railModel: Awaited<ReturnType<typeof loadModel>> | undefined;
  let railDetail: ReturnType<typeof createRailDetail> | undefined;
  const replaceRails = (layout: RailLayout) => {
    const next = railModel && railDetail
      ? createModelRails(railModel, courseUniforms, layout, railDetail.texture)
      : temporaryRails(layout);
    if (activeRails) {
      courseOnly.remove(activeRails.group);
      activeRails.dispose();
    }
    activeRails = next;
    courseOnly.add(next.group);
  };
  const setRailCourse = (surface: TrackSurface, meters: number) => {
    const chute = railChuteFor(surface, meters);
    const unchanged = activeRails && currentChute === chute;
    if (unchanged) return;
    currentChute = chute;
    replaceRails(layoutFor(chute));
  };
  setRailCourse("turf", 1600);
  disposables.push({ dispose: () => activeRails?.dispose() });

  // ----- スタンド -----
  const grandstand = track(createGrandstand(STANDS.start, STANDS.end, STANDS.front, FINISH_X, courseUniforms));
  group.add(grandstand.group);
  const textures = track(createNakayamaTextures());
  const facilities = track(createNakayamaFacilities(textures));
  group.add(facilities.group);
  const { crowdUniforms } = grandstand;
  const concrete = track(createConcreteMaterial(courseUniforms, { color: "#c9c4bb" }));
  const trees = track(createBoundaryTrees(courseUniforms, options.detailedTrees));
  courseOnly.add(trees.perimeter);
  group.add(trees.grove);
  let disposed = false;
  // 内ラチは内馬場側（+Z。1 番の馬が走る側）、外ラチはスタンド側（-Z）
  loadModel("rails.glb")
    .then((gltf) => {
      if (disposed) return;
      railModel = gltf;
      railDetail = track(createRailDetail());
      replaceRails(layoutFor(currentChute));
    })
    .catch((error) => {
      railModel = undefined;
      console.warn("Failed to load rail models", error);
    });
  loadModel("turf-vision.glb")
    .then((gltf) => {
      if (disposed) return;
      const structure = createVisionStructure(gltf, courseUniforms);
      for (const [i, frame] of frames.entries()) {
        frame.clear();
        frame.add(i === 0 ? structure.group : structure.group.clone());
      }
      disposables.push(structure);
    })
    .catch((error) => console.warn("Failed to load turf vision model", error));
  const neighborhood = track(createNeighborhood(textures));
  group.add(neighborhood.group);

  // 2 面のビジョンは映像も筐体も共有し、読み込み前は簡易フレームを使う。
  const vision = track(new TurfVision());
  const frameMat = track(
    createRustyMetalMaterial({ paint: "#1b1b1f", rust: 0.12, scale: 1.2, roughness: 0.4, metalness: 0.5 })
  );
  const frameGeometry = track(new THREE.BoxGeometry(38, 16, 1));
  const legGeometry = track(new THREE.BoxGeometry(1.2, 6, 1.2));
  const frames = VISION_BASES.map(({ x, z }, i) => {
    const screen = i === 0 ? vision.group : vision.createRepeater();
    screen.position.set(x, 12, z);
    screen.rotation.y = Math.PI;
    const frame = new THREE.Group();
    frame.position.set(x, 0, z);
    frame.rotation.y = Math.PI;
    const panel = new THREE.Mesh(frameGeometry, frameMat);
    panel.position.set(0, 12, -0.6);
    panel.castShadow = true;
    frame.add(panel);
    for (const dx of [-12, 12]) {
      const leg = new THREE.Mesh(legGeometry, concrete);
      leg.position.set(dx, 3, -0.6);
      leg.castShadow = true;
      frame.add(leg);
    }
    courseOnly.add(screen, frame);
    return frame;
  });

  const skyPoint = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  const update = (time: number, excitement: number, grassCenterX: number, path: CoursePath = TRACK, windTime = time) => {
    crowdUniforms.uTime.value = time;
    crowdUniforms.uAmp.value = 0.012 + excitement * 0.1;
    courseUniforms.uTime.value = windTime;
    if (!courseOnly.visible) {
      sky.position.set(PADDOCK.x, 0, PADDOCK.z);
      return;
    }
    const turfEnd = raceSurface === "dirt" && path === DIRT_CHUTE ? DIRT_1200_TURF_END : Infinity;
    grass.mesh.visible = raceSurface === "turf" || (turfEnd !== Infinity && grassCenterX - 56 < turfEnd);
    if (grass.mesh.visible) grass.setCenter(grassCenterX, path, turfEnd);
    path.pointAt(grassCenterX, 0, skyPoint);
    sky.position.set(skyPoint.x, 0, skyPoint.z);
  };

  return {
    group,
    setSkyMap(map) {
      skyMat.uniforms.uSkyMap.value = map;
      skyMat.uniforms.uSkyLoaded.value = true;
    },
    setPaddockView(active, loaded) {
      paddockFloor.value.z = loaded ? 75 * PADDOCK.scale : 0;
      courseOnly.visible = !active;
      if (active) sky.position.set(PADDOCK.x, 0, PADDOCK.z);
    },
    ticketThrowers: grandstand.throwers,
    crowdFinishSeconds: crowdUniforms.uFinishSeconds,
    update,
    setCourse,
    setRailCourse,
    vision,
    uniforms: courseUniforms,
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
};
