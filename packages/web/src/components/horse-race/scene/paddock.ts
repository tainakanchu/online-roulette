import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  aheadDistance,
  canMerge,
  followSpeeds,
  formatWeightChange,
  lapLength,
  paddockGap,
  sOnUpperStraight,
  stadiumPoint,
  stepRing,
  type RingOptions,
  type StadiumShape,
} from "../../../utils/paddock";
import { createPaddockFlowers } from "./paddockFlowers";
import { createFoliageMaterial } from "./courseExtras";
import { loadGroundDetail } from "./groundTextures";
import { PADDOCK } from "./nakayamaLayout";
import type { HorseModel } from "./horseModel";
import { loadModel, takeNode, type ModelPart } from "./models";
import { createRustyMetalMaterial } from "./rust";
import { createRailShadow } from "./rails";
import { addDetail } from "./newsMaterials";
import { getNoise3D } from "./noise3d";
import { createHelmetShellDetail, createLeadRopeDetail, createPiqueKnitDetail, createSlacksTwillDetail } from "./paddockGroomTextures";
import { acquirePortraits } from "./horsePortraits";
import { raceHairMaterials } from "./hairMaterials";
import { handlerHairGeometry } from "./paddockHair";
import { Groom, createGroomMaterial } from "./paddockGroom";
import {
  createBuildingWallDetail,
  createCurbStoneDetail,
  createPaddockLawnDetail,
  createRoofPanelDetail,
  createSoilDetail,
  createSteelFrameDetail,
  createTerraceConcreteDetail,
} from "./paddockSetTextures";
import {
  createPaddockBoardBackground,
  createPaddockLawnTexture,
  createPaddockSignTexture,
  createPaddockTrackDetail,
} from "./paddockTextures";
import { createPaddockGallery, createPaddockViewers, type PaddockViewer } from "./paddockGallery";
import { createPaddockBuildingMaterials } from "./paddockBuildingMaterials";
import type { CourseUniforms } from "./surfaceCommon";

// パドック（下見所）。スタンドと県道の間に置き、レース前は出走馬が厩務員に引かれて左回りで周回する。
// JRA のパドックと同じく、引き手は馬の左（周回の内側）を歩き、馬番の順に 1 列で回る。
// 参加者が増えると、その馬が装鞍所からの入口を通って入ってきて列に加わり、減ると入口から出ていく。
// 厩務員の歩行位相は、各自が周回路を進んだ距離に合わせる。

/** パドックの中心（+Z がスタンド、−Z が県道とけやき公苑） */
export const PADDOCK_CENTER = new THREE.Vector3(PADDOCK.x, 0, PADDOCK.z);

export interface PaddockModels {
  set: GLTF;
  grooms: GLTF[];
}

export async function loadPaddockModels(): Promise<PaddockModels> {
  const [set, a, b] = await Promise.all([
    loadModel("paddock.glb"), loadModel("paddock-handler-a.glb"), loadModel("paddock-handler-b.glb"),
  ]);
  return { set, grooms: [a, b] };
}

/** 掲示板とテロップに出す 1 頭分の情報 */
export interface PaddockEntry {
  number: number;
  name: string;
  color: string;
  /** 馬体重（kg） */
  weight: number;
  /** 前走からの増減（kg） */
  change: number;
  odds: number;
  popularity: number;
}

export interface PaddockBoardLabels {
  odds: (odds: number) => string;
}

/** 引かれて歩く速さ（ワールド単位/秒。人の歩く速さ 1.5m/s ほど） */
const WALK_SPEED = 1.52;
/** 引き手が歩く所。馬の中心から左（周回の内側）へ、少し前（肩の横） */
const GROOM_SIDE = 0.87;
const GROOM_AHEAD = 0.75;
/** 入口の通路（周回路から装鞍所の門まで）の長さ */
const ENTRANCE_LENGTH = 27 * PADDOCK.scale;
/** 地下馬道の出口の通路（周回路の −X の端から外へ）の長さ */
const EXIT_LENGTH = 21 * PADDOCK.scale;
/** 出入りのときに向きを変える区間（通路の周回路寄りの端） */
const TURN_LENGTH = 4;
/** これより前の馬に近づかない（馬 1 頭の長さに、前を歩く引き手の分と少しのゆとり） */
const MIN_GAP = 5;
/** 入ってくる馬は、周回路の手前（手すりの切れ目の外）で、列に空きができるのを待つ */
const WAIT_LANE = 4.5;

type WalkerState = "entering" | "circling" | "leaving" | "stopped";

interface Walker {
  horse: HorseModel;
  groom: Groom;
  rope: THREE.Mesh;
  /** 周回路の上の位置（1 周ごとに増え続ける） */
  s: number;
  state: WalkerState;
  /** 入口の通路の上の位置（周回路側 0 〜 門 ENTRANCE_LENGTH） */
  lane: number;
  speed: number;
  onLeft: (() => void) | null;
}

export class Paddock {
  readonly group = new THREE.Group();
  /** 歩く馬以外（引き手・綱）。レース中は隠す */
  private readonly walkersGroup = new THREE.Group();
  private trackHeight = 0;
  private readonly shape: StadiumShape = { straightHalf: 27, radius: 18 };
  private readonly terraces = { start_offset: 6, steps: 4, step_depth: 2, step_rise: 0.45, east_stand_end: -0.36, opposite_steps: 0 };
  private entranceX = 22;
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly grooms: GLTF[];
  private readonly hairGeometry: THREE.BufferGeometry[];
  private readonly hairMaterials: THREE.Material[];
  private readonly groomMaterial: THREE.Material;
  private readonly building = createPaddockBuildingMaterials();
  private walkers: Walker[] = [];
  /** 先頭の馬の位置。列はここから間隔をあけて続く */
  private leadS = 10;
  private active = true;
  private readonly board: PaddockBoard;
  private readonly crowdUniforms = { uTime: { value: 0 }, uAmp: { value: 0.035 }, uFinishSeconds: { value: -100 } };
  private readonly local = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  constructor(
    models: PaddockModels,
    private readonly uniforms: CourseUniforms,
    private readonly foliage: THREE.Data3DTexture | null,
    private readonly windAt: (p: THREE.Vector3) => THREE.Vector3
  ) {
    this.group.position.copy(PADDOCK_CENTER);
    this.group.rotation.y = PADDOCK.yaw;
    this.disposables.push(...Object.values(this.building));
    this.readShape(models.set);
    this.board = this.track(new PaddockBoard(this.track(createPaddockBoardBackground())));
    this.buildSet(models.set);
    const planting = createPaddockFlowers(this.shape, this.entranceX, mulberry32(1956));
    planting.mesh.scale.set(PADDOCK.scale, 1, PADDOCK.scale);
    this.group.add(planting.mesh);
    this.disposables.push(planting);
    this.buildLawnLogo();
    this.shape.straightHalf *= PADDOCK.scale;
    this.shape.radius *= PADDOCK.scale;
    this.entranceX *= PADDOCK.scale;
    this.terraces.start_offset *= PADDOCK.scale;
    this.terraces.step_depth *= PADDOCK.scale;
    this.buildCrowd();
    this.grooms = models.grooms;
    const portraits = this.track(acquirePortraits());
    this.groomMaterial = this.track(createGroomMaterial(portraits.rider, {
      knit: this.texture("pique", createPiqueKnitDetail), twill: this.texture("twill", createSlacksTwillDetail),
      helmet: this.texture("helmet", createHelmetShellDetail), leather: portraits.leather,
    }));
    this.hairGeometry = this.grooms.map(asset => this.track(handlerHairGeometry(asset.scene.children[0].name === "PaddockGroomB")));
    this.hairMaterials = raceHairMaterials(THREE, portraits.mane, new THREE.Color("#382c26")).map(mat => this.track(mat));
    this.group.add(this.walkersGroup);
  }

  /** 周回路の形（直線の半分・半径） */
  get stadium(): StadiumShape {
    return this.shape;
  }

  /** 掲示板に出す出走馬の情報 */
  setEntries(entries: PaddockEntry[], labels: PaddockBoardLabels) {
    this.board.draw(entries, labels);
  }

  /**
   * 出走馬を合わせる。新しい馬は装鞍所からの入口を通って入ってきて列に加わり（animateEntry が false ならすぐ列に並ぶ）、
   * いなくなった馬は地下馬道の出口から出ていく（出ていき終えたら onLeft を呼ぶ）。replaced は、馬番や色が変わって作り直した馬（古い馬の位置を引き継ぐ）
   */
  sync(
    horses: HorseModel[],
    options: { animateEntry: boolean; replaced: Map<HorseModel, HorseModel>; onLeft: (horse: HorseModel) => void }
  ) {
    const current = new Set(horses);
    for (const walker of this.walkers) {
      if (current.has(walker.horse) || walker.state === "leaving") continue;
      const isReplaced = [...options.replaced.values()].includes(walker.horse);
      if (isReplaced) continue;
      walker.state = "leaving";
      walker.onLeft = () => options.onLeft(walker.horse);
    }
    const known = new Map(this.walkers.map((walker) => [walker.horse, walker]));
    // まとめて増えたときは、馬番の順に通路に 1 列に並んで入ってくる（重ならないよう間隔をあけて、門の外から）
    let queueEnd = Math.max(
      ENTRANCE_LENGTH - MIN_GAP,
      ...this.walkers.filter((walker) => walker.state === "entering").map((walker) => walker.lane)
    );
    const ordered = horses.map((horse, i) => ({ horse, i })).sort((a, b) => a.horse.spec.number - b.horse.spec.number);
    ordered.forEach(({ horse, i }) => {
      if (known.has(horse)) return;
      const old = options.replaced.get(horse);
      const previous = old ? known.get(old) : undefined;
      if (previous) {
        // 同じ馬（名前が同じ）を作り直しただけ。位置と歩き方を引き継ぎ、古い馬の引き手と綱を使い回す
        previous.horse = horse;
        known.set(horse, previous);
        return;
      }
      const walker = this.createWalker(horse, i);
      if (options.animateEntry) {
        walker.state = "entering";
        queueEnd += MIN_GAP;
        walker.lane = queueEnd;
      } else {
        walker.s = this.leadS - this.order(horse, horses) * paddockGap(this.shape, horses.length);
      }
      this.walkers.push(walker);
      known.set(horse, walker);
    });
    // 作り直して使われなくなった古い馬の歩き手を消す（previous.horse を差し替え済み）
    this.walkers = this.walkers.filter((walker) => walker.state === "leaving" || current.has(walker.horse));
    if (this.active) this.placeAll(0);
  }

  /** 騎乗合図（止まーれー）。全馬その場で止まる */
  stopAll() {
    for (const walker of this.walkers) if (walker.state === "circling") walker.state = "stopped";
  }

  /**
   * パドックで周回させる / やめる。やめている間（レース中）は馬を動かさず、引き手と綱を隠す。
   * 再開したら、馬を列の位置に並べ直す（ゲートやゴールの先から戻す）
   */
  setActive(active: boolean) {
    this.active = active;
    this.walkersGroup.visible = active;
    if (!active) {
      for (const walker of this.walkers) walker.horse.root.visible = true;
      return;
    }
    const circling = this.walkers.filter((walker) => walker.state !== "leaving");
    const gap = paddockGap(this.shape, circling.length);
    const horses = circling.map((walker) => walker.horse);
    for (const walker of circling) {
      walker.state = "circling";
      walker.lane = 0;
      walker.s = this.leadS - this.order(walker.horse, horses) * gap;
    }
    this.placeAll(0);
  }

  get isActive() {
    return this.active;
  }

  /** 馬の今の位置（ワールド座標）と向き。カメラが追うのに使う */
  horsePose(horse: HorseModel, position: THREE.Vector3) {
    position.copy(horse.root.position);
    return horse.root.rotation.y;
  }

  /** 入ってきている途中の馬のうち、いちばん周回路に近い馬（いなければ null） */
  get enteringHorse(): HorseModel | null {
    const entering = this.walkers.filter((walker) => walker.state === "entering").sort((a, b) => a.lane - b.lane);
    return entering[0]?.horse ?? null;
  }

  /** 入口の門（ワールド座標） */
  entranceGate(out: THREE.Vector3) {
    return this.group.localToWorld(out.set(this.entranceX, 0, this.shape.radius + ENTRANCE_LENGTH));
  }

  update(dt: number, time: number) {
    this.crowdUniforms.uTime.value = time;
    if (!this.active) return;
    this.leadS += WALK_SPEED * dt;
    this.placeAll(dt);
  }

  dispose() {
    this.walkers.forEach(walker => walker.groom.dispose());
    this.group.traverse((object) => {
      const ownsGeometry = object instanceof THREE.Mesh && !(object instanceof THREE.SkinnedMesh);
      if (ownsGeometry) object.geometry.dispose();
    });
    this.materials.forEach((material) => material.dispose());
    this.disposables.forEach((item) => item.dispose());
  }

  // ----- 内部 -----

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  /** 馬番の順で何番目か（列の先頭が 0） */
  private order(horse: HorseModel, horses: HorseModel[]) {
    const sorted = [...horses].sort((a, b) => a.spec.number - b.spec.number);
    return Math.max(0, sorted.indexOf(horse));
  }

  /** glb の extras から周回路の形を読む（無ければ既定の形） */
  private readShape(gltf: GLTF) {
    const node = gltf.scene.getObjectByName("Paddock_Track");
    if (node) this.trackHeight = new THREE.Box3().setFromObject(node).max.y;
    const track = node?.userData?.track as { straight_half?: number; radius?: number } | undefined;
    if (typeof track?.straight_half === "number") this.shape.straightHalf = track.straight_half;
    if (typeof track?.radius === "number") this.shape.radius = track.radius;
    const terraces = node?.userData.terraces;
    if (terraces) Object.assign(this.terraces, terraces);
    const entrance = node?.userData?.entrance as { x?: number } | undefined;
    if (typeof entrance?.x === "number") this.entranceX = entrance.x;
  }

  private createWalker(horse: HorseModel, index: number): Walker {
    const variant = index % this.grooms.length;
    const groom = new Groom(this.grooms[variant], this.groomMaterial, index, this.hairGeometry[variant], this.hairMaterials, this.windAt);
    this.walkersGroup.add(groom.group);
    // 引き手綱（手から頭絡へ、少したるませる）
    const rope = new THREE.Mesh(createRopeGeometry(), this.ropeMaterial());
    rope.frustumCulled = false;
    rope.castShadow = true;
    this.walkersGroup.add(rope);
    return { horse, groom, rope, s: this.leadS, state: "circling", lane: 0, speed: WALK_SPEED, onLeft: null };
  }

  /** 引き手綱（ナイロンの撚りロープ）。撚りの筋は 3D テクスチャ */
  private ropeMaterial() {
    let material = this.materials.get("rope");
    if (!material) {
      material = addDetail(new THREE.MeshStandardMaterial({ color: "#26324a", roughness: 0.6 }), {
        texture: this.texture("rope", createLeadRopeDetail),
        period: 0.12,
        space: "world",
        color: `diffuseColor.rgb *= (0.75 + 0.45 * detail.r) * (0.95 + 0.1 * detail.g);`,
        bump: 0.0008,
      });
      this.materials.set("rope", material);
    }
    return material;
  }

  /**
   * 全員を歩かせて置く。
   * - 周回路の馬は、すぐ前の馬との間隔で速さを決めて歩く（追い越さない・重ならない。utils/paddock.ts の followSpeeds）
   * - 入ってくる馬は、入口の通路に 1 列に並んで前の馬との間隔をあけて進み、周回路の手前で列に空きができるのを待って加わる
   * - 出ていく馬は、周回路の −X の端（地下馬道の出口）まで回ってから出ていく（入ってくる馬とすれ違わない）
   */
  private placeAll(dt: number) {
    const lap = lapLength(this.shape);
    const entryS = sOnUpperStraight(this.shape, this.entranceX);
    const exitS = 3 * this.shape.straightHalf + 1.5 * Math.PI * this.shape.radius;
    const onRing = this.walkers.filter((walker) => walker.state !== "entering" && walker.lane === 0);
    const entering = this.walkers
      .filter((walker) => walker.state === "entering")
      .sort((a, b) => a.lane - b.lane);
    const ring: RingOptions = {
      lap,
      gap: paddockGap(this.shape, onRing.length + entering.length),
      minGap: MIN_GAP,
      walkSpeed: WALK_SPEED,
    };

    // ----- 周回路 -----
    const positions = onRing.map((walker) => walker.s);
    const speeds = followSpeeds(positions, ring).map((speed, i) => (onRing[i].state === "stopped" ? 0 : speed));
    const next = stepRing(positions, speeds, dt, ring);
    onRing.forEach((walker, i) => {
      const before = walker.s;
      walker.s = next[i];
      const moved = dt > 0 ? (walker.s - before) / dt : 0;
      walker.speed += (moved - walker.speed) * (1 - Math.exp(-dt * 6));
      // 出ていく馬は地下馬道の出口の所で周回路を外れる
      const isPassingExit = walker.state === "leaving" && aheadDistance(before, exitS, lap) <= walker.s - before;
      if (isPassingExit) walker.lane = 0.001;
      const point = stadiumPoint(this.shape, walker.s);
      this.local.set(point.x, 0, point.z);
      this.placeWalker(walker, point.heading, dt);
    });

    // ----- 入口の通路（周回路に近い馬から） -----
    let aheadLane = -Infinity;
    for (const walker of entering) {
      // 前の馬（周回路寄り）に MIN_GAP より近づかず、先頭の馬は周回路の手前で待つ
      const stopLane = Math.max(aheadLane + MIN_GAP, 0);
      const isFirst = aheadLane === -Infinity;
      const mayMerge =
        isFirst &&
        walker.lane <= WAIT_LANE + 1e-3 &&
        canMerge(
          onRing.map((w) => w.s),
          entryS,
          lap,
          MIN_GAP + WAIT_LANE * 1.3,
          MIN_GAP
        );
      const limit = isFirst && !mayMerge ? Math.max(stopLane, WAIT_LANE) : stopLane;
      const before = walker.lane;
      walker.lane = Math.max(limit, walker.lane - WALK_SPEED * dt);
      const moved = dt > 0 ? (before - walker.lane) / dt : 0;
      walker.speed += (moved - walker.speed) * (1 - Math.exp(-dt * 6));
      aheadLane = walker.lane;
      if (walker.lane <= 0) {
        // 周回路に出た。ここから列の最後尾として歩く
        walker.state = "circling";
        walker.lane = 0;
        walker.s = entryS;
      }
      // 列が長いときは門の外（装鞍所の方）から並んで来る
      const lane = walker.lane;
      this.local.set(this.entranceX, 0, this.shape.radius + lane);
      // 周回路に近づいたら、周回の向き（+X）へ曲がる
      const turn = 1 - THREE.MathUtils.clamp(lane / TURN_LENGTH, 0, 1);
      this.placeWalker(walker, THREE.MathUtils.lerp(Math.PI / 2, 0, turn), dt);
    }

    // ----- 地下馬道の出口の通路 -----
    const finished: Walker[] = [];
    for (const walker of this.walkers) {
      if (walker.state !== "leaving" || walker.lane === 0) continue;
      walker.lane += WALK_SPEED * dt;
      walker.speed += (WALK_SPEED - walker.speed) * (1 - Math.exp(-dt * 6));
      const lane = Math.min(walker.lane, EXIT_LENGTH);
      this.local.set(-this.shape.straightHalf - this.shape.radius - lane, 0, 0);
      // 周回路の端では +Z へ進んでいるので、外（−X）へ曲がる
      const turn = 1 - THREE.MathUtils.clamp(lane / TURN_LENGTH, 0, 1);
      this.placeWalker(walker, THREE.MathUtils.lerp(Math.PI, Math.PI * 1.5, turn), dt);
      if (walker.lane >= EXIT_LENGTH) finished.push(walker);
    }
    for (const walker of finished) {
      this.walkers = this.walkers.filter((w) => w !== walker);
      this.walkersGroup.remove(walker.groom.group, walker.rope);
      walker.groom.dispose();
      walker.rope.geometry.dispose();
      walker.onLeft?.();
    }
  }

  /** 馬・引き手・綱を置く。local は周回路の座標（パドックの中心が原点） */
  private placeWalker(walker: Walker, heading: number, dt: number) {
    const { horse, groom, rope } = walker;
    // 装鞍所側の待機列は門の手前まで隠す。全頭を地上に並べると県道を横切る。
    const behindGate = walker.state === "entering" && walker.lane > ENTRANCE_LENGTH + 1;
    horse.root.visible = groom.group.visible = rope.visible = !behindGate;
    this.group.localToWorld(horse.root.position.copy(this.local));
    horse.root.rotation.y = heading + PADDOCK.yaw;
    horse.update(dt, walker.speed);
    // 引き手は馬の左（進む向きの左 = 周回の内側）、肩の横
    const forwardX = Math.cos(heading);
    const forwardZ = -Math.sin(heading);
    const prevX = groom.group.position.x, prevZ = groom.group.position.z;
    groom.group.position.set(
      this.local.x + forwardX * GROOM_AHEAD + forwardZ * GROOM_SIDE,
      this.trackHeight,
      this.local.z + forwardZ * GROOM_AHEAD - forwardX * GROOM_SIDE
    );
    groom.group.rotation.y = heading;
    const distance = dt > 0 ? Math.hypot(groom.group.position.x - prevX, groom.group.position.z - prevZ) : 0;
    groom.walk(distance, dt);
    // 綱: 手から頭絡へ、真ん中を少したるませる
    const hand = this.walkersGroup.worldToLocal(groom.hand.getWorldPosition(this.v));
    const bridle = this.walkersGroup.worldToLocal(horse.bridlePosition(this.w));
    for (let i = 0; i < ROPE_POINTS; i += 1) {
      const t = i / (ROPE_POINTS - 1);
      ROPE_CENTERS[i].set(
        hand.x + (bridle.x - hand.x) * t,
        hand.y + (bridle.y - hand.y) * t - Math.sin(t * Math.PI) * 0.18,
        hand.z + (bridle.z - hand.z) * t
      );
    }
    updateRopeGeometry(rope.geometry, ROPE_CENTERS);
  }

  // ----- セット -----

  private buildSet(gltf: GLTF) {
    const railingShadow = this.track(createRailShadow("paddock"));
    const signs: Record<string, THREE.Texture> = {
      JockeyRoomSign: this.track(createPaddockSignTexture("jockeyRoom")),
      SaddlingGateSign: this.track(createPaddockSignTexture("saddlingGate")),
    };
    for (const child of [...gltf.scene.children]) {
      if (child.name === "Paddock_FlowerBed") continue;
      const node = takeNode(gltf, child.name);
      if (!node) continue;
      for (const part of node.parts) {
        let material: THREE.Material;
        if (child.name === "PaddockBoardScreen") {
          material = this.board.material;
        } else if (signs[child.name]) {
          material = new THREE.MeshStandardMaterial({ map: signs[child.name], roughness: 0.5 });
          this.materials.set(`sign:${child.name}`, material);
        } else {
          material = this.material(part);
        }
        // glb はパドックの中心が原点の座標で作ってあるので、ノードの原点の位置にそのまま置く
        const mesh = new THREE.Mesh(part.geometry, material);
        const isRailing = part.materialName === "RailWhite" || part.materialName === "RingRail";
        if (isRailing) railingShadow.apply(mesh);
        mesh.position.copy(node.origin);
        mesh.position.x *= PADDOCK.scale;
        mesh.position.z *= PADDOCK.scale;
        mesh.scale.set(PADDOCK.scale, 1, PADDOCK.scale);
        // 筐体と脚は GLB 内で他棟と材質別に結合されている。掲示板だけは縦横比を維持する。
        const screen = child.name === "PaddockBoardScreen";
        const hasBoardParts = ["BoardFrame", "RoofSteel", "Aluminium", "BuildingWall", "Concrete"].includes(part.materialName);
        if (screen) {
          mesh.scale.y = PADDOCK.scale;
          mesh.position.y *= PADDOCK.scale;
        } else if (hasBoardParts) {
          const positions = part.geometry.getAttribute("position");
          for (let i = 0; i < positions.count; i++) {
            const onBoard = positions.getX(i) > 54 && positions.getX(i) < 59 && positions.getZ(i) > -1;
            if (onBoard) positions.setY(i, positions.getY(i) * PADDOCK.scale);
          }
        }
        mesh.receiveShadow = true;
        mesh.castShadow = !["PaddockTrack", "PaddockLawn", "Concrete", "Soil", "Glass", "LightDiffuser"].includes(part.materialName);
        this.group.add(mesh);
      }
    }
  }

  /**
   * セットの材質。どれもアセットごとの 3D テクスチャ（paddockSetTextures.ts）で、色の揺らぎ・汚れ・粗さ・凹凸を足す。
   * 屋外の舗装と段々は、馬場が渋る（雨の）日は競馬場と同じく濡れて暗く艶が出る
   */
  private material(part: ModelPart): THREE.Material {
    const name = part.materialName;
    switch (name) {
      case "FacadeTile": return this.building.tile;
      case "Aluminium": return this.building.aluminium;
      case "Soffit": return this.building.soffit;
      case "Glass": return this.building.glass;
      case "LightDiffuser": return this.building.light;
    }
    let material = this.materials.get(name);
    if (material) return material;
    const color = part.color;
    const wet = { uniforms: { uWetness: this.uniforms.uWetness }, declarations: "uniform float uWetness;" };
    const standard = (params: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...params });
    switch (name) {
      case "PaddockTrack":
        material = addDetail(standard({ color: "#b29a83", roughness: 0.85 }), {
          texture: this.texture("track", createPaddockTrackDetail),
          period: 3,
          space: "world",
          color: `diffuseColor.rgb *= (0.75 + 0.5 * detail.r) * (0.92 + 0.16 * detail.g) * (1.0 - 0.25 * uWetness);`,
          roughness: `roughnessFactor = mix(clamp(detail.b + 0.15, 0.55, 1.0), 0.35, uWetness * 0.7);`,
          bump: 0.002,
          ...wet,
        });
        break;
      case "PaddockLawn":
        material = addDetail(standard({ color: "#677548", roughness: 0.9 }), {
          texture: this.texture("lawn", createPaddockLawnDetail),
          uniforms: {
            uTurfPhoto: { value: this.track(loadGroundDetail("turf")) },
            uPaddockRing: { value: new THREE.Vector4(PADDOCK_CENTER.x, PADDOCK_CENTER.z, this.shape.straightHalf * PADDOCK.scale, this.shape.radius * PADDOCK.scale) },
          },
          declarations: "uniform sampler2D uTurfPhoto; uniform vec4 uPaddockRing;",
          period: 1.2,
          space: "world",
          color: `vec3 clippings = texture2D(uTurfPhoto, vDetailPos.xz * 0.48).rgb;
            float turfGrain = dot(clippings, vec3(0.21, 0.72, 0.07));
            diffuseColor.rgb *= clamp(0.68 + turfGrain * 2.0, 0.71, 1.27);
            vec2 lawn = abs(vDetailPos.xz * 1.2 - uPaddockRing.xy);
            lawn.x = max(lawn.x - uPaddockRing.z, 0.0);
            float insideRing = step(dot(lawn, lawn), uPaddockRing.w * uPaddockRing.w);
            float mowing = smoothstep(-0.18, 0.18, sin(vDetailPos.x * 1.08 + vDetailPos.z * 0.3));
            diffuseColor.rgb *= (0.92 + 0.15 * detail.r) * mix(1.0, 0.83 + 0.16 * mowing, insideRing);`,
          roughness: `roughnessFactor = clamp(0.85 + (detail.b - 0.5) * 0.2, 0.6, 1.0);`,
          bump: 0.002,
        });
        break;
      case "Soil":
        material = addDetail(standard({ roughness: 0.95 }), {
          texture: this.texture("soil", createSoilDetail),
          period: 0.8,
          space: "world",
          color: `diffuseColor.rgb *= 0.75 + 0.5 * detail.r;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.36, 0.28), detail.g * 0.5);
            diffuseColor.rgb *= 1.0 - 0.25 * max(detail.b, uWetness);`,
          roughness: `roughnessFactor = clamp(0.95 - max(detail.b, uWetness) * 0.5, 0.35, 1.0);`,
          bump: 0.003,
          ...wet,
        });
        break;
      case "Hedge":
        material = this.foliage ? createFoliageMaterial(this.uniforms, this.foliage, "#61723e")
          : standard({ color: "#61723e", roughness: 0.94 });
        break;
      case "RingRail":
        material = createRustyMetalMaterial({ paint: "#3b6b60", rust: 0.06, scale: 1.4, roughness: 0.55, metalness: 0.17 });
        break;
      case "RailWhite":
        // 白い塗装の手すり。コースのラチと同じ錆びの材質（塗装が剥げた所から錆が浮き、雨で錆が下へ垂れる）
        material = createRustyMetalMaterial({ paint: "#f4f4f0", rust: 0.22, scale: 1.4, roughness: 0.4, metalness: 0.1 });
        break;
      case "ConcreteDark":
        material = addDetail(standard({ roughness: 0.9 }), {
          texture: this.texture("concrete", createTerraceConcreteDetail), period: 2.5, space: "world",
          color: "diffuseColor.rgb *= (0.86 + 0.28 * detail.r) * (1.0 - 0.12 * detail.g);",
          bump: 0.001,
        });
        break;
      case "Terrace":
      case "Concrete":
        // 観客の段々・通路・広場。雨だれの黒ずみと踏み跡、雨の日は濡れて暗く艶が出る
        material = addDetail(standard({ roughness: 0.9 }), {
          texture: this.texture("concrete", createTerraceConcreteDetail),
          period: 2.5,
          space: "world",
          // B は手すりの支柱や金具から流れて広がった錆のしみ。コンクリートに染みた錆は薄い茶色なので、控えめに混ぜる
          // （濃いオレンジで強く混ぜると、同じ形のしみが模様のように並んで見える）
          color: `diffuseColor.rgb *= (0.82 + 0.3 * detail.r) * (1.0 - 0.25 * detail.g);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.32, 0.22), smoothstep(0.08, 0.8, detail.b) * 0.45);
            diffuseColor.rgb *= 1.0 - 0.3 * uWetness;`,
          roughness: `roughnessFactor = mix(roughnessFactor, 0.3, uWetness * 0.7);`,
          bump: 0.002,
          ...wet,
        });
        break;
      case "Curb":
        material = addDetail(standard({ roughness: 0.7 }), {
          texture: this.texture("curb", createCurbStoneDetail),
          period: 0.6,
          space: "world",
          // B は上面の角に溜まる土の汚れと点錆
          color: `diffuseColor.rgb *= 0.75 + 0.5 * detail.r;
            diffuseColor.rgb += vec3(0.08) * detail.g;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.25, 0.16), detail.b * 0.45);`,
          roughness: `roughnessFactor = clamp(0.65 + detail.b * 0.25, 0.3, 0.95);`,
          bump: 0.0015,
        });
        break;
      case "BuildingWall":
        // 騎手控え室の外壁パネル。目地と、上から垂れた雨だれの筋
        material = addDetail(standard({ roughness: 0.75 }), {
          texture: this.texture("wall", createBuildingWallDetail),
          period: 2,
          space: "object",
          // 壁の面に沿って目地を引く。雨だれは周期をずらして重ね、壁一面に同じ跡が並ぶのを防ぐ。
          color: `vec3 p = vDetailPos * 2.0;
            vec3 n = normalize(cross(dFdx(p), dFdy(p)));
            float along = abs(n.x) > abs(n.z) ? p.z : p.x;
            vec2 grid = vec2(along / 1.5, p.y / 0.74);
            vec2 edge = 0.5 - abs(fract(grid) - 0.5);
            vec2 joint = clamp(0.5 + (vec2(0.004, 0.008) - edge) / max(fwidth(grid), vec2(0.0001)), 0.0, 1.0);
            float groove = max(joint.x, joint.y);
            vec4 finish = texture(uDetail, vec3(along * 0.33, p.y * 0.28, 0.37));
            float rain = finish.g * texture(uDetail, p * 0.097 + 0.41).g;
            diffuseColor.rgb *= (0.93 + 0.14 * detail.r) * (1.0 - 0.16 * rain - 0.39 * groove);
            detail.a = 0.45 + 0.08 * detail.r - 0.45 * groove;`,
          bump: 0.002,
        });
        break;
      case "Joinery":
        material = addDetail(standard({ roughness: 0.62 }), {
          texture: getNoise3D(), period: 1, space: "object",
          color: `float grain = texture(uDetail, vDetailPos * vec3(0.24, 4.5, 3.6)).r;
            diffuseColor.rgb *= 0.81 + 0.35 * grain;`,
        });
        break;
      case "BoardFrame":
      case "RoofSteel":
        // 掲示板の枠・柱・鉄骨。ボルトのまわりや下端に錆がにじむ
        material = addDetail(standard({ roughness: 0.5, metalness: 0.4 }), {
          texture: this.texture("steel", createSteelFrameDetail),
          period: 1.1,
          space: "world",
          // G は錆の量（0.5 で塗装の上ににじむ薄い錆、1 で塗装が剥げて浮いた錆）。
          // 垂れ筋（0.3〜0.6）は塗装に茶色い錆がにじむ程度、塊の芯（0.7〜1）は剥げて浮いた錆の色にする。
          // 錆色は茶色寄りにする（鮮やかなオレンジで塗りつぶすと、暗い塗装の上で斑点が浮いて見える）。
          // テクスチャは周期ごとに同じ形を繰り返すので、長い梁に同じ錆の形が等間隔で並んで見えないよう、
          // 鉛直軸のまわりに半端な角度（約 37.7°）回した座標で読み直す（梁に沿って進むとテクスチャの中を斜めに進み、同じ形に戻らない。
          // 鉛直は回さないので垂れ筋は下向きのまま）。さらに周期の合わない（0.29 倍の）大きな区域で錆の出る所を間引く
          color: `detail = texture(uDetail, vec3(dot(vDetailPos.xz, vec2(0.7907, 0.6122)), vDetailPos.y, dot(vDetailPos.xz, vec2(-0.6122, 0.7907))));
            float steelZone = smoothstep(0.42, 0.6, texture(uDetail, vDetailPos * 0.29 + vec3(0.41, 0.17, 0.73)).r);
            float steelStain = smoothstep(0.08, 0.5, detail.g) * mix(0.15, 0.45, steelZone);
            float steelRust = smoothstep(0.5, 0.9, detail.g) * 0.9 * steelZone;
            vec3 steelRustColor = mix(vec3(0.4, 0.22, 0.11), vec3(0.24, 0.13, 0.07), detail.a);
            diffuseColor.rgb *= 0.88 + 0.24 * detail.r;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.19, 0.12), steelStain);
            diffuseColor.rgb = mix(diffuseColor.rgb, steelRustColor, steelRust);`,
          roughness: `roughnessFactor = mix(0.4, max(detail.b, 0.75), smoothstep(0.3, 0.9, detail.g));`,
          bump: 0.0015,
        });
        break;
      case "Roof":
        // 折板屋根。谷に汚れと苔が溜まる
        material = addDetail(standard({ roughness: 0.55, metalness: 0.3 }), {
          texture: this.texture("roof", createRoofPanelDetail),
          period: 3,
          space: "world",
          // G は谷に溜まる錆の帯と、山の釘まわりの点錆・苔
          color: `diffuseColor.rgb *= 0.8 + 0.35 * detail.r;
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.4, 0.24, 0.12), vec3(0.28, 0.3, 0.2), detail.r), smoothstep(0.3, 0.85, detail.g) * 0.7);`,
          roughness: `roughnessFactor = clamp(roughnessFactor + (detail.b - 0.5) * 0.3, 0.25, 0.9);`,
          bump: 0.01,
        });
        break;
      case "Screen":
        material = this.board.material;
        break;
      default:
        material = standard({ roughness: 0.7 });
    }
    this.materials.set(name, material);
    return material;
  }

  private readonly detailTextures = new Map<string, THREE.Data3DTexture>();

  /** 3D テクスチャは最初に要ったときに 1 回だけ作り、同じ種類の材質で使い回す */
  private texture(key: string, create: () => THREE.Data3DTexture) {
    let texture = this.detailTextures.get(key);
    if (!texture) {
      texture = this.track(create());
      this.detailTextures.set(key, texture);
    }
    return texture;
  }

  /** 芝生の中央に、刈り込みの縞と競馬場のエンブレム */
  private buildLawnLogo() {
    const texture = this.track(createPaddockLawnTexture());
    texture.anisotropy = 8;
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      alphaTest: 0.30,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.materials.set("lawnLogo", material);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(32 * PADDOCK.scale, 8.33 * PADDOCK.scale), material);
    // 走路側（−Z）から見て文字が読めるよう、u を −X 向き、v = 1（文字の上）を奥（+Z）に向けて寝かせる
    plane.rotation.x = -Math.PI / 2;
    plane.rotation.z = Math.PI;
    plane.position.y = 0.06;
    plane.receiveShadow = true;
    this.group.add(plane);
  }

  private buildCrowd() {
    const random = mulberry32(2024);
    const { straightHalf: h, radius: r } = this.shape;
    const { start_offset, steps, step_depth, step_rise, east_stand_end, opposite_steps } = this.terraces;
    const front = r + start_offset;
    const gallery = createPaddockGallery(random, this.uniforms, this.building, h, front + steps * step_depth, steps * step_rise, east_stand_end);
    this.group.add(gallery.group);
    this.disposables.push(...gallery.materials);
    const spots: PaddockViewer[] = gallery.viewers;
    for (let row = 0; row < steps; row++) {
      const radius = front + (row + 0.5) * step_depth, y = step_rise * (row + 1);
      for (let x = -h; x < h; x += 0.68 + random() * 0.26) {
        const inAisle = Math.abs(x - Math.round(x / 18) * 18) < 0.82;
        if (inAisle || random() < 0.19) continue;
        spots.push([x, y, -radius + (random() - 0.5) * 0.38, Math.PI / 2]);
      }
      for (let d = 0; d < Math.PI * radius; d += 0.82 + random() * 0.22) {
        const a = d / radius, z = -Math.cos(a) * radius;
        if (Math.abs(z) < 5 || random() < 0.23) continue;
        spots.push([-h - Math.sin(a) * radius, y, z, Math.PI / 2 + a + (random() - 0.5) * 0.4]);
      }
      const lowDeck = row < opposite_steps;
      const arcLength = (lowDeck ? Math.PI : Math.PI / 2 + east_stand_end) * radius;
      for (let d = 0.5; d < arcLength - 0.35; d += 0.74 + random() * 0.24) {
        const a = d / radius;
        if (random() > 0.17) spots.push([h + Math.sin(a) * radius, y, -Math.cos(a) * radius, Math.PI / 2 - a]);
      }
      if (lowDeck) {
        for (let x = -h + 0.4; x < -15.5; x += 0.78 + random() * 0.25) {
          if (random() > 0.17) spots.push([x, y, radius, -Math.PI / 2]);
        }
      }
    }
    const spectators = createPaddockViewers(spots, random, this.crowdUniforms);
    this.group.add(spectators.mesh);
    this.disposables.push(spectators.material, spectators.mesh);
  }
}

/** 綱の点の数（綱に沿った分割）と、断面の角の数・太さ */
const ROPE_POINTS = 9;
const ROPE_SIDES = 5;
const ROPE_RADIUS = 0.022;
const ROPE_CENTERS = Array.from({ length: ROPE_POINTS }, () => new THREE.Vector3());
const ropeTangent = new THREE.Vector3();
const ropeNormal = new THREE.Vector3();
const ropeBinormal = new THREE.Vector3();
const ropeUp = new THREE.Vector3(0, 1, 0);
const ropeRim = Array.from({ length: ROPE_SIDES }, (_, i) => {
  const angle = i * Math.PI * 2 / ROPE_SIDES;
  return new THREE.Vector2(Math.cos(angle), Math.sin(angle));
});

/** 綱の管（中心の点ごとに、断面の角の数だけ頂点を並べる） */
const createRopeGeometry = () => {
  const geometry = new THREE.BufferGeometry();
  for (const attribute of ["position", "normal"]) {
    geometry.setAttribute(attribute, new THREE.BufferAttribute(new Float32Array(ROPE_POINTS * ROPE_SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage));
  }
  const index: number[] = [];
  for (let i = 0; i < ROPE_POINTS - 1; i += 1) {
    for (let j = 0; j < ROPE_SIDES; j += 1) {
      const a = i * ROPE_SIDES + j;
      const b = i * ROPE_SIDES + ((j + 1) % ROPE_SIDES);
      index.push(a, a + ROPE_SIDES, b, b, a + ROPE_SIDES, b + ROPE_SIDES);
    }
  }
  geometry.setIndex(index);
  return geometry;
};

/** 中心の点に沿って管の頂点を置き直す（毎フレーム。点が少ないので軽い） */
const updateRopeGeometry = (geometry: THREE.BufferGeometry, centers: THREE.Vector3[]) => {
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
  centers.forEach((center, i) => {
    const before = centers[Math.max(0, i - 1)];
    const after = centers[Math.min(centers.length - 1, i + 1)];
    ropeTangent.subVectors(after, before).normalize();
    ropeNormal.crossVectors(ropeTangent, ropeUp);
    if (ropeNormal.lengthSq() < 1e-6) ropeNormal.set(1, 0, 0);
    ropeNormal.normalize();
    ropeBinormal.crossVectors(ropeTangent, ropeNormal);
    for (let j = 0; j < ROPE_SIDES; j += 1) {
      const {x: c, y: s} = ropeRim[j];
      const nx = ropeNormal.x * c + ropeBinormal.x * s;
      const ny = ropeNormal.y * c + ropeBinormal.y * s;
      const nz = ropeNormal.z * c + ropeBinormal.z * s;
      const vertex = i * ROPE_SIDES + j;
      normals.setXYZ(vertex, nx, ny, nz);
      positions.setXYZ(vertex, center.x + nx * ROPE_RADIUS, center.y + ny * ROPE_RADIUS, center.z + nz * ROPE_RADIUS);
    }
  });
  positions.needsUpdate = true;
  normals.needsUpdate = true;
};

/** 決定的な乱数（観客の並びを毎回同じにする） */
const mulberry32 = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** パドックの電光掲示板（馬番・馬名・馬体重・増減・単勝） */
class PaddockBoard {
  readonly material: THREE.MeshBasicMaterial;
  private readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture;

  constructor(private readonly background: THREE.CanvasTexture) {
    this.canvas.width = 1920;
    this.canvas.height = 1080;
    this.ctx = this.canvas.getContext("2d");
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture });
    // LED の画面はまわりより明るい
    this.material.color.setScalar(1.25);
    this.draw([], { odds: (odds) => odds.toFixed(1) });
  }

  draw(entries: PaddockEntry[], labels: PaddockBoardLabels) {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height } = this.canvas;
    ctx.drawImage(this.background.image as CanvasImageSource, 0, 0, width, height);
    const top = height * 0.2;
    const rowHeight = Math.min(96, (height * 0.78) / Math.max(1, entries.length));
    const font = `"Hiragino Sans", "Noto Sans JP", system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    entries.forEach((entry, i) => {
      const y = top + (i + 0.5) * rowHeight;
      const size = Math.round(rowHeight * 0.62);
      // 馬番は枠の色の札
      ctx.fillStyle = entry.color;
      ctx.fillRect(width * 0.04, y - rowHeight * 0.4, rowHeight * 0.8, rowHeight * 0.8);
      const badge = new THREE.Color(entry.color);
      const isLight = 0.2126 * badge.r + 0.7152 * badge.g + 0.0722 * badge.b > 0.35;
      ctx.fillStyle = isLight ? "#111111" : "#ffffff";
      ctx.textAlign = "center";
      ctx.font = `bold ${size}px ${font}`;
      ctx.fillText(String(entry.number), width * 0.04 + rowHeight * 0.4, y + 2);
      ctx.textAlign = "left";
      ctx.fillStyle = "#ffffff";
      ctx.fillText(entry.name, width * 0.14, y + 2, width * 0.44);
      // 馬体重と増減は LED らしい橙、単勝は黄色。背景の列見出し（馬体重 58%・増減 74.5%・単勝 86.5%）にそろえる
      ctx.fillStyle = "#ffb74d";
      ctx.fillText(String(entry.weight), width * 0.58, y + 2);
      ctx.fillText(formatWeightChange(entry.change), width * 0.745, y + 2);
      ctx.fillStyle = "#fff176";
      ctx.fillText(labels.odds(entry.odds), width * 0.865, y + 2, width * 0.12);
    });
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
  }
}
