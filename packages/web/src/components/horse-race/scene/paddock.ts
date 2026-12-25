import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  formatWeightChange,
  lapLength,
  paddockGap,
  paddockPassages,
  stadiumPoint,
  stepPaddock,
  type PaddockMotion,
  type StadiumShape,
} from "../../../utils/paddock";
import { createPaddockFlowers } from "./paddockFlowers";
import { loadGroundDetail } from "./groundTextures";
import { PADDOCK_AREA } from "./environment";
import type { HorseModel } from "./horseModel";
import { loadModel, takeNode, type ModelPart } from "./models";
import { createRustyMetalMaterial } from "./rust";
import { addDetail } from "./newsMaterials";
import { createGroomGeometry, createGroomMaterial } from "./paddockGroom";
import { Groom } from "./paddockGait";
import { GroundContact } from "./groundContact";
import { createPaddockBoardBackground, createPaddockLawnTexture, createPaddockSignTexture } from "./paddockTextures";
import { createPaddockGallery, createPaddockViewers } from "./paddockGallery";
import type { CourseUniforms } from "./surfaceCommon";
import type { VolumeName } from "./volumes";
import { createVolumeTexture } from "./volumeTexture";
import { loadRacePhoto } from "./racePhotos";

// パドック（下見所）。内馬場のターフビジョンの裏に置き、レース前は出走馬が厩務員に引かれて左回りで周回する。
// JRA のパドックと同じく、引き手は馬の左（周回の内側）を歩き、馬番の順に 1 列で回る。
// 参加者が増えると、その馬が装鞍所からの入口を通って入ってきて列に加わり、減ると入口から出ていく。
// セット（paddock.glb）と厩務員（paddock-groom.glb）は Blender で作り、材質・歩かせ方・掲示板の中身はここで付ける。

/** パドックの中心（内馬場のターフビジョンの裏。−Z の方に走路とスタンドがある） */
export const PADDOCK_CENTER = new THREE.Vector3(PADDOCK_AREA.x, 0, PADDOCK_AREA.z);

export interface PaddockModels {
  set: GLTF;
  groom: GLTF;
}

export const loadPaddockModels = (): Promise<PaddockModels> =>
  Promise.all([loadModel("paddock.glb"), loadModel("paddock-groom.glb")]).then(([set, groom]) => ({ set, groom }));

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
const RING_HEIGHT = 0.02; // paddock.py の周回路と入退場路の舗装面
/** 引き手が歩く所。馬の中心から左（周回の内側）へ、少し前（肩の横） */
const GROOM_SIDE = 0.87;
const GROOM_AHEAD = 0.75;
/** 入口の通路（周回路から装鞍所の門まで）の長さ */
const ENTRANCE_LENGTH = 27;
/** 地下馬道の出口の通路（周回路の −X の端から外へ）の長さ */
const EXIT_LENGTH = 21;
/** これより前の馬に近づかない（馬 1 頭の長さに、前を歩く引き手の分と少しのゆとり） */
const MIN_GAP = 5;
/** 入ってくる馬は、周回路の手前（手すりの切れ目の外）で、列に空きができるのを待つ */
const WAIT_LANE = 4.5;

interface GroomParts {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
  female: boolean;
}

interface Walker extends PaddockMotion {
  horse: HorseModel;
  groom: Groom;
  rope: THREE.Mesh;
}

export class Paddock {
  readonly group = new THREE.Group();
  /** 歩く馬以外（引き手・綱）。レース中は隠す */
  private readonly walkersGroup = new THREE.Group();
  private readonly shoeContacts = new GroundContact();
  private readonly shape: StadiumShape = { straightHalf: 27, radius: 18 };
  private entranceX = 22;
  private readonly passages: ReturnType<typeof paddockPassages>;
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly grooms: GroomParts[] = [];
  private walkers: Walker[] = [];
  /** 先頭の馬の位置。列はここから間隔をあけて続く */
  private leadS = 10;
  private active = true;
  private readonly board: PaddockBoard;
  private pendingBoard: { entries: PaddockEntry[]; labels: PaddockBoardLabels } | null = null;
  private updateSpectators: ReturnType<typeof createPaddockViewers>["update"] = () => {};
  private readonly crowdUniforms = { uTime: { value: 0 }, uAmp: { value: 0.035 }, uFinishSeconds: { value: -100 } };
  private readonly local = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  constructor(
    models: PaddockModels,
    private readonly uniforms: CourseUniforms
  ) {
    this.group.position.copy(PADDOCK_CENTER);
    this.readShape(models.set);
    this.passages = paddockPassages(this.shape, this.entranceX);
    this.board = this.track(new PaddockBoard(this.track(createPaddockBoardBackground())));
  }

  /** セット・植え込み・観客・引き手を 1 歩ずつ組む。終わるまで映さない */
  *build(models: PaddockModels) {
    yield;
    this.buildSet(models.set);
    yield;
    const planting = createPaddockFlowers(this.shape, mulberry32(1956));
    this.group.add(planting.mesh);
    this.disposables.push(planting);
    this.buildLawnLogo();
    yield* this.buildCrowd();
    yield;
    this.readGrooms(models.groom);
    this.group.add(this.walkersGroup);
    this.walkersGroup.add(this.shoeContacts.mesh);
  }

  /** 周回路の形（直線の半分・半径） */
  get stadium(): StadiumShape {
    return this.shape;
  }

  /** 掲示板に出す出走馬の情報 */
  setEntries(entries: PaddockEntry[], labels: PaddockBoardLabels) {
    // レース中は次走の最新情報だけを保持し、パドックに戻るまで掲示板の描画を待つ。
    if (!this.active) {
      this.pendingBoard = { entries, labels };
      return;
    }
    this.board.draw(entries, labels);
  }

  /**
   * 出走馬を合わせる。新しい馬は、パドックに馬がいれば、装鞍所からの入口を通って入ってきて列に加わる。
   * 誰もいないときと映っていないときは、すぐ列に並べる（最初に開いたときに、全員がそろって入ってこない）。
   * いなくなった馬は地下馬道の出口から出ていく（出ていき終えたら onLeft を呼ぶ。パドックが映っていなければすぐ呼ぶ）。
   * replaced は、馬番や色が変わって作り直した馬（古い馬の位置を引き継ぐ）
   */
  sync(horses: HorseModel[], options: { replaced: Map<HorseModel, HorseModel>; onLeft: (horse: HorseModel) => void }) {
    // 出ていく途中の馬がいる所へ直接並べると、同じ位置に重なる
    const isOccupied = this.active && this.walkers.length > 0;
    const current = new Set(horses);
    const gate = this.passages.entryLength(ENTRANCE_LENGTH);
    for (const walker of this.walkers) {
      // 出走馬が変わると出走は取りやめになる。合図で止まっていた馬も、また歩き出す
      if (walker.state === "stopped") walker.state = "circling";
      if (current.has(walker.horse) || walker.onLeft) continue;
      const isReplaced = [...options.replaced.values()].includes(walker.horse);
      if (isReplaced) continue;
      walker.onLeft = () => options.onLeft(walker.horse);
      // まだ門をくぐっていなければ、入ってこない
      if (walker.state === "entering" && walker.lane >= gate) this.release(walker);
    }
    const known = new Map(this.walkers.map(walker => [walker.horse, walker]));
    // まとめて増えたときは、馬番の順に通路に 1 列に並んで入ってくる（重ならないよう間隔をあけて、門の外から）
    let queueEnd = Math.max(
      gate - MIN_GAP,
      ...this.walkers.filter(walker => walker.state === "entering").map(walker => walker.lane)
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
      if (isOccupied) {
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
    this.walkers = this.walkers.filter(walker => walker.onLeft || current.has(walker.horse));
    if (this.active) this.placeAll(0);
    else this.releaseLeaving();
  }

  /** 騎乗合図（止まーれー）。出走馬はその場で止まる。出ていく途中の馬は、止まらずに出ていく */
  stopAll() {
    for (const walker of this.walkers) if (walker.state === "circling" && !walker.onLeft) walker.state = "stopped";
  }

  /**
   * パドックで周回させる / やめる。やめている間（レース中）は馬を動かさず、引き手と綱を隠し、出ていく途中の馬は片付ける。
   * 再開したら、馬を列の位置に並べ直す（ゲートやゴールの先から戻す）
   */
  setActive(active: boolean) {
    this.active = active;
    // The paddock is a separate outside-the-stand set. It must never appear
    // as a building in the infield of the race broadcast.
    this.group.visible = active;
    if (!active) {
      this.releaseLeaving();
      return;
    }
    if (this.pendingBoard) {
      this.board.draw(this.pendingBoard.entries, this.pendingBoard.labels);
      this.pendingBoard = null;
    }
    const circling = this.walkers.filter(walker => !walker.onLeft);
    const gap = paddockGap(this.shape, circling.length);
    const horses = circling.map(walker => walker.horse);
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
    const entering = this.walkers
      .filter(w => !w.onLeft && (w.state === "entering" || w.state === "joining"))
      .sort((a, b) => a.lane - b.lane);
    return entering[0]?.horse ?? null;
  }

  /** 入口の門（ワールド座標） */
  entranceGate(out: THREE.Vector3) {
    return out.set(this.entranceX, 0, this.shape.radius + ENTRANCE_LENGTH).add(PADDOCK_CENTER);
  }

  update(dt: number, time: number) {
    this.crowdUniforms.uTime.value = time;
    if (!this.active) return;
    this.leadS += WALK_SPEED * dt;
    this.placeAll(dt);
    this.updateSpectators(dt, this.walkers, PADDOCK_CENTER);
  }

  dispose() {
    for (const walker of this.walkers) {
      walker.groom.dispose();
      // 出ていく途中の馬はもう出走馬に数えられていないので、ここで片付けてもらう
      walker.onLeft?.();
    }
    this.walkersGroup.remove(this.shoeContacts.mesh);
    this.shoeContacts.dispose();
    this.group.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    this.materials.forEach(material => material.dispose());
    this.disposables.forEach(item => item.dispose());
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
    const track = node?.userData?.track as { straight_half?: number; radius?: number } | undefined;
    if (typeof track?.straight_half === "number") this.shape.straightHalf = track.straight_half;
    if (typeof track?.radius === "number") this.shape.radius = track.radius;
    const entrance = node?.userData?.entrance as { x?: number } | undefined;
    if (typeof entrance?.x === "number") this.entranceX = entrance.x;
  }

  private createWalker(horse: HorseModel, index: number): Walker {
    const parts = this.grooms[index % this.grooms.length];
    const groom = new Groom(
      parts.geometry,
      parts.materials[index % parts.materials.length],
      parts.female,
      horse.spec.number
    );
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
        texture: this.texture("rope"),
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
    this.shoeContacts.begin();
    const route = this.passages;
    const count = this.walkers.filter(w => w.state !== "exiting").length;
    stepPaddock(this.walkers, route, route.entryLength(WAIT_LANE), dt, {
      lap: lapLength(this.shape),
      gap: paddockGap(this.shape, count),
      minGap: MIN_GAP,
      walkSpeed: WALK_SPEED,
    });
    const finished: Walker[] = [];
    for (const walker of this.walkers) {
      const point =
        walker.state === "entering" || walker.state === "joining"
          ? route.entrance(walker.lane)
          : walker.state === "exiting"
            ? route.exit(walker.lane)
            : stadiumPoint(this.shape, walker.s);
      this.local.set(point.x, 0, point.z);
      this.placeWalker(walker, point.heading, dt);
      if (walker.state === "exiting" && walker.lane >= route.exitLength(EXIT_LENGTH)) finished.push(walker);
    }
    this.shoeContacts.end();
    for (const walker of finished) this.release(walker);
  }

  /** 歩き手を列から外し、引き手と綱を片付ける。馬は onLeft で呼ぶ側に片付けてもらう */
  private release(walker: Walker) {
    this.walkers = this.walkers.filter(w => w !== walker);
    this.walkersGroup.remove(walker.groom.group, walker.rope);
    walker.groom.dispose();
    walker.rope.geometry.dispose();
    walker.onLeft?.();
  }

  /** 出ていく途中の馬をその場で片付ける。Why not: 残しておくと、レース後に列へ並べ直した馬と重なる */
  private releaseLeaving() {
    for (const walker of this.walkers.filter(w => w.onLeft)) this.release(walker);
  }

  /** 馬・引き手・綱を置く。local は周回路の座標（パドックの中心が原点） */
  private placeWalker(walker: Walker, heading: number, dt: number) {
    const { horse, groom, rope } = walker;
    horse.root.position.copy(this.local).add(PADDOCK_CENTER);
    horse.root.position.y += RING_HEIGHT;
    horse.root.rotation.y = heading;
    horse.update(dt, walker.speed);
    // 出走馬から外れた馬には、描画前の syncCoatSpace() が呼ばれない。騎手を乗せたまま出ていく馬の手綱は、ここで首に合わせる
    if (walker.onLeft) horse.reins?.settle();
    horse.reflectionRing.set(PADDOCK_CENTER.x, PADDOCK_CENTER.z, this.shape.straightHalf, this.shape.radius + 3);
    // 引き手は馬の左（進む向きの左 = 周回の内側）、肩の横
    const forwardX = Math.cos(heading);
    const forwardZ = -Math.sin(heading);
    // Allow the handler to move a few centimetres ahead and ease back
    // alongside the horse. Distance keeps the lead steady at a standstill.
    const path =
      walker.state === "entering"
        ? this.passages.entryS - walker.lane
        : walker.state === "exiting"
          ? this.passages.exitS + walker.lane
          : walker.s;
    const lapAngle = (path * 2 * Math.PI) / lapLength(this.shape);
    const ahead =
      GROOM_AHEAD +
      0.047 * Math.sin(21 * lapAngle + groom.seed * 2.4) +
      0.022 * Math.sin(45 * lapAngle + groom.seed * 0.74);
    const prevX = groom.group.position.x,
      prevZ = groom.group.position.z;
    groom.group.position.set(
      this.local.x + forwardX * ahead + forwardZ * GROOM_SIDE,
      RING_HEIGHT,
      this.local.z + forwardZ * ahead - forwardX * GROOM_SIDE
    );
    // The shoulder is ahead of the horse's centre and cuts a different
    // arc. Turn into that path instead of shuffling sideways on bends.
    const dx = groom.group.position.x - prevX,
      dz = groom.group.position.z - prevZ;
    const travel = Math.hypot(dx, dz);
    const moving = dt > 0 && travel > 1e-5 && travel < WALK_SPEED * dt * 2;
    const scale = groom.group.scale.y;
    if (moving) {
      const tangent = Math.atan2(dx * forwardZ - dz * forwardX, dx * forwardX + dz * forwardZ);
      groom.headingOffset = THREE.MathUtils.lerp(groom.headingOffset, tangent, 1 - Math.exp(-dt * 12));
    } else if (!dt && travel > 1e-5) groom.headingOffset = 0;
    const yaw = heading + groom.headingOffset;
    const delta = yaw - groom.group.rotation.y;
    groom.group.rotation.y = yaw;
    const bridle = horse.bridlePosition(this.w).sub(PADDOCK_CENTER);
    const toBit = this.v.subVectors(bridle, groom.group.position).divideScalar(scale);
    const alongX = Math.cos(yaw),
      alongZ = -Math.sin(yaw);
    groom.motion.forward = (dx * alongX + dz * alongZ) / scale;
    groom.motion.sideways = (dz * alongX - dx * alongZ) / scale;
    groom.motion.turn = Math.atan2(Math.sin(delta), Math.cos(delta));
    groom.gait.walk(
      moving ? travel : 0,
      walker.speed,
      dt,
      scale,
      groom.seed,
      toBit.y,
      toBit.x * alongX + toBit.z * alongZ,
      toBit.z * alongX - toBit.x * alongZ,
      moving || travel <= 1e-5 ? groom.motion : undefined
    );
    groom.group.updateMatrix();
    for (const { shoe } of [groom.gait.left, groom.gait.right]) {
      // The point of contact rolls from the heel to the ball of the foot.
      const center = THREE.MathUtils.clamp(0.058 - 0.36 * shoe.rotation.z, -0.038, 0.146);
      const sole = this.v
        .set(center, -0.078, 0)
        .applyQuaternion(shoe.quaternion)
        .add(shoe.position)
        .applyMatrix4(groom.group.matrix);
      const lift = Math.max(0, sole.y - groom.group.position.y);
      this.shoeContacts.ellipse(
        sole.x,
        RING_HEIGHT + 0.003,
        sole.z,
        alongX,
        -alongZ,
        0.52 + lift,
        0.264 + lift,
        0.68 * (1 - THREE.MathUtils.smoothstep(lift, 0, 0.13))
      );
    }
    const hand = this.v.copy(groom.gait.grip).applyMatrix4(groom.group.matrix);
    const slack = ROPE_CENTERS[LOOP_END].copy(groom.gait.slack).applyMatrix4(groom.group.matrix);
    // The left glove holds a folded length of lead. The short working end
    // stays in the right hand as the bit rises and falls with each step.
    const lag = THREE.MathUtils.clamp(groom.gait.loopOffset, -0.19, 0.19);
    const drop = Math.sqrt(0.38 ** 2 - lag ** 2);
    for (let i = 0; i < LOOP_END; i++) {
      const a = (i / LOOP_END) * Math.PI * 2;
      const depth = 0.5 * (1 - Math.cos(a));
      const width = 0.066 * Math.sin(a) * (0.6 + depth);
      const d = width + lag * depth;
      const out = 0.056 * depth + 0.24 * width;
      ROPE_CENTERS[i].set(
        slack.x + d * alongX + out * alongZ,
        slack.y - drop * depth + (width * lag) / drop,
        slack.z + d * alongZ - out * alongX
      );
    }
    const fold = THREE.MathUtils.clamp((0.91 - slack.distanceTo(hand)) * 0.65, 0.035, 0.18);
    for (let i = LOOP_END + 1; i <= GRIP; i++) {
      const t = (i - LOOP_END) / (GRIP - LOOP_END);
      const p = ROPE_CENTERS[i].lerpVectors(slack, hand, t);
      // Carry the bight across the front of the body, clear of the thigh.
      const bend = Math.sin(t * Math.PI);
      p.x += alongX * 0.155 * bend;
      p.z += alongZ * 0.155 * bend;
      p.y -= fold * bend;
    }
    const sag = THREE.MathUtils.clamp((1.1 - hand.distanceTo(bridle)) * 0.44, 0.024, 0.15);
    for (let i = GRIP + 1; i < ROPE_POINTS; i++) {
      const t = (i - GRIP) / (ROPE_POINTS - 1 - GRIP);
      const p = ROPE_CENTERS[i].lerpVectors(hand, bridle, t);
      p.y -= sag * 4 * t * (1 - t);
    }
    updateRopeGeometry(rope.geometry, ROPE_CENTERS);
  }

  // ----- セット -----

  private buildSet(gltf: GLTF) {
    const signs: Record<string, THREE.Texture> = {
      JockeyRoomSign: this.track(createPaddockSignTexture("jockeyRoom")),
      SaddlingGateSign: this.track(createPaddockSignTexture("saddlingGate")),
    };
    for (const child of gltf.scene.children) {
      if (child.name === "Paddock_Hedge" || child.name === "Paddock_FlowerBed") continue;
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
        mesh.position.copy(node.origin);
        mesh.receiveShadow = true;
        mesh.castShadow = !["PaddockTrack", "PaddockLawn", "Concrete", "Soil"].includes(part.materialName);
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
    let material = this.materials.get(name);
    if (material) return material;
    const color = part.color;
    const wet = { uniforms: { uWetness: this.uniforms.uWetness }, declarations: "uniform float uWetness;" };
    const standard = (params: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...params });
    switch (name) {
      case "PaddockTrack": {
        // 赤茶のゴムチップ舗装。いつも馬が歩く所は擦れて少し明るい
        const ring = new THREE.Vector4(PADDOCK_CENTER.x, PADDOCK_CENTER.z, this.shape.straightHalf, this.shape.radius);
        material = addDetail(standard({ color: "#915e48", roughness: 0.85 }), {
          texture: this.texture("track"),
          period: 3,
          space: "world",
          uniforms: { ...wet.uniforms, uRing: { value: ring } },
          declarations: wet.declarations + "\nuniform vec4 uRing;",
          color: `vec2 local = vDetailPos.xz * 3.0 - uRing.xy;
            float lane = length(vec2(max(abs(local.x) - uRing.z, 0.0), local.y)) - uRing.w;
            float weathering = texture(uDetail, vDetailPos * 0.137).r;
            float worn = 1.0 - smoothstep(0.15, 1.65, abs(lane + 0.24 + 0.62 * (weathering - 0.5)));
            float edge = 1.0 - smoothstep(0.0, 0.24, abs(abs(lane) - 3.0));
            diffuseColor.rgb *= (0.63 + 0.74 * detail.r) * (0.86 + 0.26 * detail.g) * (1.0 - 0.33 * uWetness);
            diffuseColor.rgb *= (0.92 + 0.32 * worn - 0.33 * edge) * (0.84 + 0.31 * weathering);
            diffuseColor.rgb += vec3(0.012, 0.010, 0.007) * worn;`,
          roughness: `roughnessFactor = mix(clamp(detail.b + 0.15 - 0.12 * worn, 0.55, 1.0), 0.3, uWetness * 0.82);`,
          bump: 0.002,
        });
        break;
      }
      case "PaddockLawn":
        material = addDetail(standard({ color: "#607c3c", roughness: 0.9 }), {
          texture: this.texture("lawn"),
          uniforms: { ...wet.uniforms, uTurfPhoto: { value: this.track(loadGroundDetail("turf")) } },
          declarations: wet.declarations + "\nuniform sampler2D uTurfPhoto;",
          period: 1.2,
          space: "world",
          color: `vec3 clippings = texture2D(uTurfPhoto, vDetailPos.xz * 0.48).rgb;
            float turfGrain = dot(clippings, vec3(0.21, 0.72, 0.07));
            diffuseColor.rgb *= clamp(0.68 + turfGrain * 2.0, 0.71, 1.27);
            vec3 tufts = texture(uDetail, vDetailPos * 0.071).rgb;
            float mowing = smoothstep(-0.17, 0.17, sin(vDetailPos.x * 1.08 + vDetailPos.z * 0.3 + tufts.r * 0.15));
            diffuseColor.rgb *= (0.78 + 0.16 * mowing) * (0.80 + 0.36 * detail.r) * (0.74 + 0.52 * tufts.r);
            diffuseColor.rgb *= mix(vec3(0.82, 1.04, 0.90), vec3(1.27, 1.06, 0.65), 0.48 * detail.g + 0.40 * tufts.g);
            diffuseColor.rgb *= 1.0 - 0.3 * uWetness;`,
          roughness: `roughnessFactor = clamp(0.85 + (detail.b - 0.5) * 0.2 - uWetness * 0.25, 0.5, 1.0);`,
          bump: 0.002,
        });
        break;
      case "Soil":
        material = addDetail(standard({ roughness: 0.95 }), {
          texture: this.texture("soil"),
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
      case "RailWhite":
        // 白い塗装の手すり。コースのラチと同じ錆びの材質（塗装が剥げた所から錆が浮き、雨で錆が下へ垂れる）
        material = createRustyMetalMaterial({
          paint: "#f4f4f0",
          rust: 0.22,
          scale: 1.4,
          roughness: 0.4,
          metalness: 0.1,
        });
        break;
      case "Concrete":
      case "ConcreteDark":
        // 観客の段々・通路・広場。雨だれの黒ずみと踏み跡、雨の日は濡れて暗く艶が出る
        material = addDetail(standard({ roughness: 0.9 }), {
          texture: this.texture("concrete"),
          period: 2.5,
          space: "world",
          // B は手すりの支柱や金具から流れて広がった錆のしみ。コンクリートに染みた錆は薄い茶色なので、控えめに混ぜる
          // （濃いオレンジで強く混ぜると、同じ形のしみが模様のように並んで見える）
          color: `diffuseColor.rgb *= (0.82 + 0.3 * detail.r) * (1.0 - 0.25 * detail.g);
            vec2 slabs = vDetailPos.xz * vec2(1.25, 2.5);
            vec2 pitch = max(fwidth(slabs), vec2(0.0001));
            vec2 seam = abs(fract(slabs + 0.5) - 0.5) / pitch;
            float line = max(exp(-seam.x * seam.x) * min(1.0, 0.007 / pitch.x),
                             exp(-seam.y * seam.y) * min(1.0, 0.014 / pitch.y));
            float shade = texture(uDetail, vec3(floor(slabs) * 0.17, 0.7)).g;
            diffuseColor.rgb *= 0.94 + 0.12 * shade - 0.44 * line;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.32, 0.22), smoothstep(0.08, 0.8, detail.b) * 0.45);
            diffuseColor.rgb *= 1.0 - 0.3 * uWetness;`,
          roughness: `roughnessFactor = mix(roughnessFactor, 0.3, uWetness * 0.7);`,
          bump: 0.002,
          ...wet,
        });
        break;
      case "Curb":
        material = addDetail(standard({ roughness: 0.7 }), {
          texture: this.texture("curb"),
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
          texture: this.texture("wall"),
          period: 2,
          space: "world",
          // G は 0〜0.6 が灰色の雨だれ、0.6〜1 が窓枠や金具から垂れた錆の筋
          color: `diffuseColor.rgb *= (0.9 + 0.2 * detail.r) * (1.0 - 0.35 * detail.b);
            float wallGrime = smoothstep(0.05, 0.6, detail.g) * (1.0 - step(0.6, detail.g));
            float wallRust = smoothstep(0.6, 0.95, detail.g);
            diffuseColor.rgb *= 1.0 - 0.3 * wallGrime;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.4, 0.24, 0.13), wallRust * 0.5);`,
          bump: 0.002,
        });
        break;
      case "BoardFrame":
      case "RoofSteel":
        // 掲示板の枠・柱・鉄骨。ボルトのまわりや下端に錆がにじむ
        material = addDetail(standard({ roughness: 0.5, metalness: 0.4 }), {
          texture: this.texture("steel"),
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
          texture: this.texture("roof"),
          period: 3,
          space: "world",
          // G は谷に溜まる錆の帯と、山の釘まわりの点錆・苔
          color: `diffuseColor.rgb *= 0.8 + 0.35 * detail.r;
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.4, 0.24, 0.12), vec3(0.28, 0.3, 0.2), detail.r), smoothstep(0.3, 0.85, detail.g) * 0.7);`,
          roughness: `roughnessFactor = clamp(roughnessFactor + (detail.b - 0.5) * 0.3, 0.25, 0.9);`,
          bump: 0.01,
        });
        break;
      case "Glass":
        material = new THREE.MeshPhysicalMaterial({
          color: "#284550",
          roughness: 0.085,
          metalness: 0.48,
          envMapIntensity: 0.88,
          clearcoat: 1,
          clearcoatRoughness: 0.045,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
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

  private readonly detailTextures = new Map<VolumeName, THREE.Data3DTexture>();

  /** 3D テクスチャは最初に要ったときに 1 回だけ作り、同じ種類の材質で使い回す */
  private texture(name: VolumeName) {
    let texture = this.detailTextures.get(name);
    if (!texture) {
      texture = this.track(createVolumeTexture(name));
      this.detailTextures.set(name, texture);
    }
    return texture;
  }

  /** 芝生の中央に、刈り込みの縞と競馬場のエンブレム */
  private buildLawnLogo() {
    const texture = this.track(createPaddockLawnTexture());
    texture.anisotropy = 8;
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      alphaTest: 0.3,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.materials.set("lawnLogo", material);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(32, 8.33), material);
    // 走路側（−Z）から見て文字が読めるよう、u を −X 向き、v = 1（文字の上）を奥（+Z）に向けて寝かせる
    plane.rotation.x = -Math.PI / 2;
    plane.rotation.z = Math.PI;
    plane.position.y = 0.06;
    plane.receiveShadow = true;
    this.group.add(plane);
  }

  private *buildCrowd() {
    const random = mulberry32(2024);
    const gallery = createPaddockGallery(random, this.shape);
    this.group.add(gallery.group);
    this.disposables.push(...gallery.materials);
    yield;
    const spectators = createPaddockViewers(gallery.viewers, random, {
      ...this.crowdUniforms,
      uSunDir: this.uniforms.uSunDir,
      uCloudCover: this.uniforms.uCloudCover,
    });
    this.group.add(spectators.mesh);
    this.disposables.push(spectators.material, spectators.mesh);
    this.updateSpectators = spectators.update;
  }

  /** 厩務員の 2 種類（GroomA・GroomB）の部品を読む。ジオメトリと材質は全員で使い回す */
  private readGrooms(gltf: GLTF) {
    const faces = this.track(loadRacePhoto("paddock-grooms"));
    faces.colorSpace = THREE.SRGBColorSpace;
    faces.anisotropy = 4;
    const materials = [0xffffff, 0x63819c, 0x975654].map(color => this.track(createGroomMaterial(faces, color)));
    for (const prefix of ["GroomA_", "GroomB_"]) {
      const female = prefix === "GroomB_";
      const node = takeNode(gltf, prefix + "Body");
      if (node) this.grooms.push({ geometry: this.track(createGroomGeometry(node, female)), materials, female });
    }
  }
}

/** 綱の点の数（綱に沿った分割）と、断面の角の数・太さ */
const LOOP_END = 32,
  GRIP = LOOP_END + 14,
  ROPE_POINTS = GRIP + 15;
const ROPE_SIDES = 7;
const ROPE_RADIUS = 0.01;
const ROPE_CENTERS = Array.from({ length: ROPE_POINTS }, () => new THREE.Vector3());
const ropeTangent = new THREE.Vector3();
const ropeNormal = new THREE.Vector3();
const ropeBinormal = new THREE.Vector3();
const ropeUp = new THREE.Vector3(0, 1, 0);
const ropeRim = Array.from({ length: ROPE_SIDES }, (_, i) => {
  const angle = (i * Math.PI * 2) / ROPE_SIDES;
  return new THREE.Vector2(Math.cos(angle), Math.sin(angle));
});

/** 綱の管（中心の点ごとに、断面の角の数だけ頂点を並べる） */
const createRopeGeometry = () => {
  const geometry = new THREE.BufferGeometry();
  for (const attribute of ["position", "normal"]) {
    geometry.setAttribute(
      attribute,
      new THREE.BufferAttribute(new Float32Array(ROPE_POINTS * ROPE_SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage)
    );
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
    // Transport the section along the folded loop. Rebuilding it from up on
    // every segment flips the winding when a hanging section turns vertical.
    if (i === 0) ropeNormal.crossVectors(ropeTangent, ropeUp);
    else ropeNormal.addScaledVector(ropeTangent, -ropeNormal.dot(ropeTangent));
    if (ropeNormal.lengthSq() < 1e-6) ropeNormal.crossVectors(ropeTangent, ropeUp);
    if (ropeNormal.lengthSq() < 1e-6) ropeNormal.set(1, 0, 0);
    ropeNormal.normalize();
    ropeBinormal.crossVectors(ropeTangent, ropeNormal);
    for (let j = 0; j < ROPE_SIDES; j += 1) {
      const { x: c, y: s } = ropeRim[j];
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
    this.draw([], { odds: odds => odds.toFixed(1) });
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
