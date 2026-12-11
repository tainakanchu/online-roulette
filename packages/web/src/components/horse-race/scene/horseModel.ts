import * as THREE from "three";
import { drapedCloth, earShell, headShape, hoof, maneShape, maneLocks, oval, piping } from "./horseAnatomy";
import { batchRigidMeshes, fitBridle, fitSaddle, Reins } from "./horseTack";
import { acquirePortraits, createRiderFace, fitHeadPortrait } from "./horsePortraits";
import { dressJockey, wovenFabric, type JockeyRig } from "./horseRider";
import type { JockeyPoseInput } from "./jockeyPose";
import { fitSkin, LIMBS, NECK_ROOT, NECK_ANGLE, HIP_HEIGHT, UPPER_LENGTH, CANNON_LENGTH } from "./thoroughbredSkin";
import { createCoatMaterial, createCoatUniforms, setCoatAccent, type CoatMarking } from "./horseCoat";
import { HorseTail } from "./horseTail";
import { gallopCadence, gallopElevation, gallopPitch } from "./horseGait";
import { createNameLabelTexture, createSilkTexture } from "./textures";
import { createZekkenTexture } from "./paddockTextures";
import {
  createAvatarBadgeTexture,
  createAvatarDecal,
  createAvatarDecalMaterial,
  extractAvatarColors,
  loadGitHubAvatar,
} from "./githubAvatar";

// 競走馬と騎手。馬体は +X 方向を向く。

const COATS = [
  { body: "#654336", mane: "#151313" }, // 鹿毛
  { body: "#845132", mane: "#402a25" }, // 栗毛
  { body: "#503b33", mane: "#141415" }, // 黒鹿毛
  { body: "#383439", mane: "#151417" }, // 青毛
  { body: "#918e89", mane: "#575757" }, // 芦毛
  { body: "#664034", mane: "#8d7665" }, // 栃栗毛
];

const SILK_ACCENTS = ["#ffffff", "#111111", "#ffd23f", "#e53935", "#1e88e5", "#43a047"];
/** 芦毛（まだら模様をつける毛色） */
const GREY_COAT = 4;
const MARKINGS: CoatMarking[] = ["none", "star", "blaze"];

export interface HorseSpec {
  number: number;
  name: string;
  color: string;
  seed: number;
  /** GitHub 連携したユーザー名。あればゼッケンと勝負服にアバターを付け、毛色にアバターの色の斑を足す */
  login?: string;
}

interface Leg {
  hipX: number;
  upper: THREE.Group;
  lower: THREE.Group;
  foot: THREE.Group;
  offset: number;
  front: boolean;
}

/**
 * 走っているときの鼻先が、馬の中心（root）からどれだけ前にあるか（ワールド単位）。
 * 首の付け根 0.78 から、首（長さ 0.98、ギャロップの平均の角度 0.78rad）と、頭（首に対して −1.55rad）の鼻先まで 0.72 を足した長さ。
 * JRA の着順は鼻先（鼻端）が決勝線に達した順なので、レースの位置はこの鼻先の位置として描く
 */
export const HORSE_NOSE_REACH = 0.78 + 0.98 * Math.cos(0.78) + 0.72 * Math.cos(0.78 - 1.55);

/** これより遅いと並足で歩く（ワールド単位/秒） */
const WALK_MAX_SPEED = 4;
/** 並足の 1 完歩の長さ（約 1.7m） */
const WALK_STRIDE = 1.75;
/** 並足の脚を運ぶ順（legs の並び: 左後・右後・左前・右前） */
const WALK_LEG_OFFSET = [0, 0.5, 0.25, 0.75];

// From the closed stall stance through compression, push-off, flight and the
// first forefoot contact. Distances are relative to each shoulder/hip (metres).
type LaunchPose = readonly [time: number, reach: number, height: number, pitch: number];
const HIND_LAUNCH: LaunchPose[] = [
  [0, -0.04, 0, 0], [0.09, 0.05, 0.015, -0.05], [0.17, 0.16, 0, 0],
  [0.35, -0.49, 0, -0.10], [0.43, -0.87, 0.09, -0.49],
  [0.53, -0.59, 0.43, -0.75], [0.65, 0.29, 0.58, -0.51], [0.79, 0.68, 0, 0], [0.93, -0.23, 0, 0],
];
const FORE_LAUNCH: LaunchPose[] = [
  [0, 0.025, 0, 0], [0.10, -0.12, 0, -0.04], [0.22, -0.40, 0.27, -0.67],
  [0.34, -0.14, 0.60, -0.89], [0.45, 0.53, 0.44, -0.35],
  [0.55, 0.81, 0.10, 0.06], [0.59, 0.74, 0, 0], [0.76, -0.52, 0, -0.07], [0.93, -0.61, 0.44, -0.79],
];

function launchPose(keys: LaunchPose[], time: number, out: THREE.Vector3) {
  let i = 1;
  while (i < keys.length - 1 && time > keys[i][0]) i++;
  const a = keys[i - 1], b = keys[i];
  const t = THREE.MathUtils.smootherstep(time, a[0], b[0]);
  return out.set(THREE.MathUtils.lerp(a[1], b[1], t), THREE.MathUtils.lerp(a[2], b[2], t), THREE.MathUtils.lerp(a[3], b[3], t));
}

export class HorseModel {
  readonly root = new THREE.Group();
  readonly label: THREE.Sprite;
  private readonly body = new THREE.Group();
  private readonly neck = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly tail: HorseTail;
  private readonly jockey = new THREE.Group();
  private readonly rider: JockeyRig;
  private readonly riderFrame: JockeyPoseInput = { phase: 0, speed: 0, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.92 };
  private readonly reins: Reins;
  private readonly legs: Leg[] = [];
  private readonly skinDetail: ReturnType<typeof fitSkin>;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  /** Bits for left/right hind hoof leaving the turf during this frame. */
  hoofStrikes = 0;
  private phase: number;
  private lastRaceTime = -1;
  private readonly footTarget = new THREE.Vector3();
  private readonly launchTarget = new THREE.Vector3();
  private idleTime = 0;
  private readonly coatUniforms = createCoatUniforms();
  /** 汗のツヤ 0..1。走るほど増え、止まると引いていく */
  private sweat = 0;
  private disposed = false;

  constructor(readonly spec: HorseSpec) {
    const seed = spec.seed >>> 0;
    const coatIndex = seed % COATS.length;
    const coat = COATS[coatIndex];
    this.phase = (seed % 628) / 100;

    const coatOptions = { color: coat.body, roughness: 0.64, metalness: 0, dapple: coatIndex === GREY_COAT };
    // 皮膚全体の毛並みは、関節を曲げる前の立ち姿に固定する。
    const bodyMat = this.track(createCoatMaterial(this.coatUniforms, {
      ...coatOptions, space: "part", skin: { socks: (seed >>> 4) % 4, darkPoints: coatIndex === 0 || coatIndex === 2 },
    }));
    // 顔の白斑（なし・星・流星）。流星のときは額の星もつける
    const portraits = this.track(acquirePortraits());
    const marking = MARKINGS[(seed >>> 9) % MARKINGS.length];
    const faceMat = this.track(createCoatMaterial(this.coatUniforms, { ...coatOptions, space: "part", marking, facePlate: portraits.horse }));
    const maneMat = this.track(
      new THREE.MeshStandardMaterial({ color: coat.mane, roughness: 0.8 })
    );
    const hairCards = this.track(new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(coat.mane).lerp(new THREE.Color(coat.body), 0.24),
      roughness: 0.68,
      sheen: 0.48,
      sheenRoughness: 0.66,
      sheenColor: new THREE.Color(coat.mane).lerp(new THREE.Color("#8b776b"), 0.55),
      map: portraits.hair,
      alphaTest: 0.18,
      alphaToCoverage: true,
      side: THREE.DoubleSide,
    }));
    const earMat = this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide }));
    const hoofMat = this.track(new THREE.MeshStandardMaterial({ color: "#40372e", roughness: 0.64 }));
    const leatherMat = this.track(new THREE.MeshStandardMaterial({ color: "#322621", roughness: 0.62 }));
    const eyeMat = this.track(new THREE.MeshPhysicalMaterial({
      color: "#332c29", roughness: 0.13, specularIntensity: 0.76, clearcoat: 1, clearcoatRoughness: 0.08,
      transparent: true, opacity: 0.14, depthWrite: false,
    }));
    const accent = SILK_ACCENTS[(seed >>> 6) % SILK_ACCENTS.length];
    const silkTex = this.track(
      createSilkTexture(spec.color, seed >>> 3, accent)
    );
    const silkMat = this.track(
      wovenFabric(new THREE.MeshPhysicalMaterial({ map: silkTex, roughness: 0.59, sheen: 0.53, sheenColor: "#b5c0c8", sheenRoughness: 0.76 }))
    );
    const capMat = this.track(wovenFabric(new THREE.MeshPhysicalMaterial({ color: spec.color, roughness: 0.61, sheen: 0.42, sheenRoughness: 0.72, sheenColor: "#c3c2be" })));
    const breechesMat = this.track(wovenFabric(new THREE.MeshStandardMaterial({ color: "#dedbd6", roughness: 0.81 })));
    const bootMat = this.track(new THREE.MeshStandardMaterial({ color: "#1d1a19", roughness: 0.52 }));
    const skinMat = this.track(new THREE.MeshStandardMaterial({ color: "#bc8371", roughness: 0.79 }));
    // ゼッケン（JRA と同じく馬番と馬名）。パドックでは騎手がいないので、鞍の下の布がよく見える
    const clothTex = this.track(createZekkenTexture(spec.number, spec.name, spec.color));
    const clothMat = this.track(
      new THREE.MeshStandardMaterial({ map: clothTex, roughness: 0.8, side: THREE.DoubleSide })
    );

    const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    // ----- 胴体 -----
    this.root.add(this.body);
    this.neck.position.set(...NECK_ROOT);
    this.neck.rotation.z = NECK_ANGLE;
    this.body.add(this.neck);
    this.neck.add(mesh(maneShape(), maneMat), mesh(maneLocks(), hairCards));
    this.head.position.set(0.98, 0, 0);
    this.head.rotation.z = -1.6;
    this.neck.add(this.head);
    this.head.add(mesh(fitHeadPortrait(headShape(), 36), faceMat), mesh(maneLocks(true), hairCards));
    const ironMat = this.track(new THREE.MeshStandardMaterial({ color: "#afaea6", metalness: 0.76, roughness: 0.32 }));
    for (const side of [-1, 1]) {
      const ear = mesh(earShell(coat.body), earMat);
      ear.position.set(-0.055, 0.106, side * 0.074);
      ear.rotation.z = 0.71 + 0.16 * side;
      ear.rotation.x = side * 0.31;
      ear.rotation.y = side * -0.39;
      const eye = mesh(oval(0.032, 0.019, 0.010), eyeMat);
      eye.position.set(0.128, 0.057, side * 0.157);
      const lip = mesh(piping([[0.50, -0.072, side * 0.081], [0.594, -0.081, side * 0.105], [0.686, -0.079, side * 0.102], [0.718, -0.063, side * 0.064]], 0.005), maneMat);
      eye.castShadow = false;
      this.head.add(ear, eye, lip);
    }
    fitBridle(this.head, mesh, leatherMat, ironMat);

    this.tail = this.track(new HorseTail(spec.seed, coat.mane, portraits.hair));
    this.body.add(this.tail.mesh);

    // ----- 脚 -----
    LIMBS.forEach(({ x, z, offset, front }) => {
      const upper = new THREE.Group(), lower = new THREE.Group(), foot = new THREE.Group();
      upper.position.set(x, HIP_HEIGHT, z);
      lower.position.y = -UPPER_LENGTH;
      foot.position.y = -CANNON_LENGTH;
      foot.add(mesh(hoof(), hoofMat));
      lower.add(foot);
      upper.add(lower);
      this.body.add(upper);
      this.legs.push({ hipX: x, upper, lower, foot, offset, front });
    });

    this.skinDetail = this.track(fitSkin(this.body, this.neck, this.legs, bodyMat));
    const { skin } = this.skinDetail;
    fitSaddle(this.body, mesh, leatherMat, ironMat);
    for (const side of [-1, 1]) this.body.add(mesh(drapedCloth(side), clothMat));
    this.body.add(this.jockey);
    this.rider = this.track(dressJockey(this.jockey, {
      silk: silkMat, trim: this.track(new THREE.MeshStandardMaterial({ color: accent, roughness: 0.68 })), cap: capMat, breeches: breechesMat, boot: bootMat, skin: skinMat,
      face: this.track(createRiderFace(portraits.rider, (seed >>> 10) % 2)),
      lens: this.track(new THREE.MeshPhysicalMaterial({
        color: "#bcab80", roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06,
        transparent: true, opacity: 0.28, depthWrite: false,
      })),
    }, mesh, seed));
    this.reins = new Reins(leatherMat);
    this.body.add(this.reins.mesh);
    this.poseMountedRider();
    batchRigidMeshes(this.root, new Set([this.rider.torso, this.reins.mesh]));
    this.root.traverse(object => { if (object instanceof THREE.Mesh && object !== skin) this.track(object.geometry); });

    // ----- 馬名ラベル -----
    const labelTex = this.track(createNameLabelTexture(spec.number, spec.name, spec.color));
    const labelMat = this.track(
      new THREE.SpriteMaterial({ map: labelTex, depthTest: false, transparent: true })
    );
    this.label = new THREE.Sprite(labelMat);
    this.label.scale.set(2.6, 0.57, 1);
    this.label.position.set(0, 3.05, 0);
    this.label.renderOrder = 10;
    // ターフビジョンの中継映像には映さない（シーンのカメラだけがレイヤー 1 を映す）
    this.label.layers.set(1);
    this.root.add(this.label);

    if (spec.login) void this.applyAvatar(spec.login, clothMat, this.rider.torso);
  }

  /** アバターが読めたら、ゼッケンを描き直し、勝負服の背中に貼り、毛色に斑を足す。読めなければ今の見た目のまま */
  private async applyAvatar(login: string, clothMat: THREE.MeshStandardMaterial, jockeyTorso: THREE.Mesh) {
    let image: HTMLImageElement;
    try {
      image = await loadGitHubAvatar(login);
    } catch {
      return;
    }
    if (this.disposed) return;
    clothMat.map = this.track(createZekkenTexture(this.spec.number, this.spec.name, this.spec.color, image));
    clothMat.needsUpdate = true;
    // 背中（前傾した胴の -X 側）。上は頭の向き
    const material = this.track(createAvatarDecalMaterial());
    material.map = this.track(createAvatarBadgeTexture(image));
    const decal = createAvatarDecal(
      jockeyTorso,
      new THREE.Vector3(-0.126, 0.025, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      0.26,
      material
    );
    this.track(decal.geometry);
    const colors = extractAvatarColors(image);
    if (colors) setCoatAccent(this.coatUniforms, colors);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  /**
   * @param dt 経過秒
   * @param speed 前進速度（ワールド単位/秒）
   * @param effort 追い込み具合 0..1（騎手のアクション）
   * @param raceElapsed 発走からの秒数。ゲート待機中は負、パドックと入線後は未指定
   */
  update(dt: number, speed: number, effort = 0, raceElapsed?: number, turnLean = 0, runOut = 0) {
    const gallopTime = raceElapsed !== undefined && raceElapsed >= 0 ? raceElapsed : undefined;
    const newRacePose = gallopTime !== undefined && (this.lastRaceTime < 0 || gallopTime < this.lastRaceTime);
    this.poseHorse(dt, speed, effort, gallopTime, newRacePose);
    const frame = this.riderFrame;
    frame.phase = this.phase;
    frame.speed = speed;
    frame.effort = newRacePose ? effort : THREE.MathUtils.damp(frame.effort, effort, 8, dt);
    frame.bodyLift = this.body.position.y;
    frame.bodyPitch = this.body.rotation.z;
    frame.neckPitch = this.neck.rotation.z;
    frame.raceElapsed = raceElapsed;
    frame.turnLean = turnLean;
    frame.runOut = runOut;
    if (this.jockey.visible) this.poseMountedRider();
  }

  private poseMountedRider() {
    this.rider.pose(this.riderFrame);
    this.reins.pose(this.neck, this.head, this.rider.hands);
  }

  private poseHorse(dt: number, speed: number, effort: number, raceElapsed: number | undefined, newRacePose: boolean) {
    this.hoofStrikes = 0;
    const previousRaceTime = this.lastRaceTime;
    this.lastRaceTime = raceElapsed ?? -1;
    if (newRacePose) {
      this.phase = (this.spec.seed % 11) * 0.019;
    }
    // A small separation between the two hindfeet is visible even at the break.
    const startTime = raceElapsed ?? Infinity;
    const launch = 1 - THREE.MathUtils.smootherstep(startTime, 0.60, 0.91);
    const s = Math.min(1, Math.max(0, speed / 16));
    this.idleTime += dt;
    // 追い込むほど早く汗をかく
    this.sweat = s < 0.02 ? Math.max(0, this.sweat - dt * 0.05) : Math.min(1, this.sweat + dt * 0.04 * s * (0.4 + effort));
    this.coatUniforms.uSweat.value = this.sweat;

    // パドックを引かれて歩く速さ（並足）。ギャロップとは脚の運びが違う
    const isWalking = speed > 0.05 && speed < WALK_MAX_SPEED;
    if (isWalking && raceElapsed === undefined) {
      this.walk(dt, speed);
      this.updateTail(dt, speed);
      return;
    }

    if (s < 0.02 && !launch) {
      // 待機中: 呼吸と首振り
      const breathe = Math.sin(this.idleTime * 2 + this.phase) * 0.015;
      this.body.position.y = breathe;
      this.body.rotation.z = 0;
      this.neck.rotation.z = 0.95 + Math.sin(this.idleTime * 0.9 + this.phase) * 0.06;
      this.head.rotation.z = -1.65;
      for (const leg of this.legs) {
        this.placeHoof(leg, leg.front ? 0.025 : -0.04, 0, 0);
      }
      this.updateTail(dt, speed);
      return;
    }

    const oldPhase = this.phase;
    const cadence = gallopCadence(s, this.spec.seed);
    this.phase += dt * Math.PI * 2 * cadence;
    const p = this.phase;
    const compression = Math.exp(-(((startTime - 0.145) / 0.105) ** 2));
    const thrust = Math.exp(-(((startTime - 0.37) / 0.135) ** 2));
    const landing = Math.exp(-(((startTime - 0.63) / 0.105) ** 2));
    this.body.position.y = gallopElevation(p, s);
    this.body.rotation.z = gallopPitch(p, s);
    this.body.position.y = THREE.MathUtils.lerp(this.body.position.y, -0.18 * compression + 0.08 * thrust - 0.12 * landing, launch);
    this.body.rotation.z = THREE.MathUtils.lerp(this.body.rotation.z, 0.035 * compression + 0.13 * thrust - 0.089 * landing, launch);
    const stance = 0.245;
    const stride = THREE.MathUtils.clamp(speed * stance / (2 * cadence), 0.40, 0.92);
    for (const [index, leg] of this.legs.entries()) {
      const cycle = p / (Math.PI * 2) - leg.offset;
      const wrapped = cycle - Math.floor(cycle);
      this.legTarget(leg, wrapped, stance, stride, (leg.front ? 0.63 : 0.60) * (0.58 + 0.42 * s));
      if (launch > 0) {
        const delay = (index % 2) * 0.048;
        launchPose(leg.front ? FORE_LAUNCH : HIND_LAUNCH, startTime - delay, this.launchTarget);
        this.footTarget.lerp(this.launchTarget, launch);
        const toeOff = 0.382 + delay;
        if (!leg.front && previousRaceTime < toeOff && startTime >= toeOff) this.hoofStrikes |= 1 << index;
      }
      if (!leg.front && startTime > 0.82 && Math.floor(cycle - stance) > Math.floor(oldPhase / (2 * Math.PI) - leg.offset - stance)) {
        this.hoofStrikes |= 1 << index;
      }
      this.placeHoof(leg, this.footTarget.x, this.footTarget.y, this.footTarget.z);
    }
    this.neck.rotation.z = THREE.MathUtils.lerp(0.74 + Math.sin(p + 1.8) * 0.12 * s, 0.94 - 0.35 * thrust - 0.20 * landing, launch);
    this.head.rotation.z = THREE.MathUtils.lerp(-1.47 + Math.sin(p + 1.15) * 0.08 * s, -1.62 + 0.41 * thrust + 0.13 * landing, launch);
    this.updateTail(dt, speed, newRacePose && startTime > 0.91);
  }

  /**
   * 並足（常歩）。左後 → 左前 → 右後 → 右前 の順に 1/4 ずつずれて脚を運ぶ 4 拍子の歩き方で、
   * 首は 1 歩ごとに上下に振る（1 完歩で 2 回）。1完歩は約1.75m
   */
  private walk(dt: number, speed: number) {
    this.phase += (dt * Math.PI * 2 * speed) / WALK_STRIDE;
    const p = this.phase;
    this.body.position.y = Math.sin(p * 2) * 0.012;
    this.body.rotation.z = 0;
    this.legs.forEach((leg, index) => {
      const cycle = THREE.MathUtils.euclideanModulo(p / (Math.PI * 2) - WALK_LEG_OFFSET[index], 1);
      this.legTarget(leg, cycle, 0.6, WALK_STRIDE * 0.30, 0.15);
      this.placeHoof(leg, this.footTarget.x, this.footTarget.y, this.footTarget.z);
    });
    this.neck.rotation.z = 0.92 + Math.sin(p * 2 + 0.8) * 0.05;
    this.head.rotation.z = -1.62 + Math.sin(p * 2 + 1.4) * 0.03;
  }

  private legTarget(leg: Leg, cycle: number, stance: number, stride: number, lift: number) {
    // A planted hoof travels straight back relative to the moving horse. Only
    // after toe-off does it move through the folded recovery arc.
    if (cycle <= stance) {
      this.footTarget.set(stride * (1 - 2 * cycle / stance), 0, -0.17 * THREE.MathUtils.smoothstep(cycle / stance, 0.72, 1));
      return;
    }
    const t = (cycle - stance) / (1 - stance);
    const swing = Math.sin(Math.PI * t);
    const reach = -stride * Math.cos(Math.PI * t) - (leg.front ? 0.29 : 0.13) * Math.sin(2 * Math.PI * t);
    const fold = Math.pow(swing, 1.45) * (1 + (leg.front ? 0.20 : -0.12) * Math.cos(Math.PI * t));
    this.footTarget.set(reach, lift * fold, -0.17 * (1 - t) - (leg.front ? 0.98 : 0.74) * fold);
  }

  private placeHoof(leg: Leg, reach: number, clearance: number, pitch: number) {
    // Solve the knee/hock against the ground in the pitched body's local space.
    // Sliding of the scapula and hip lets an extended limb reach through the stride.
    const worldX = leg.hipX + reach, worldY = 0.173 + clearance - this.body.position.y;
    const cos = Math.cos(this.body.rotation.z), sin = Math.sin(this.body.rotation.z);
    const x = worldX * cos + worldY * sin, y = worldY * cos - worldX * sin;
    const upperLength = UPPER_LENGTH, lowerLength = CANNON_LENGTH;
    leg.upper.position.x = leg.hipX + reach * 0.20;
    const dx = x - leg.upper.position.x;
    const maxReach = upperLength + lowerLength - 0.003;
    leg.upper.position.y = Math.min(HIP_HEIGHT, y + Math.sqrt(Math.max(0, maxReach * maxReach - dx * dx)));
    const dy = leg.upper.position.y - y;
    const cosBend = (dx * dx + dy * dy - upperLength ** 2 - lowerLength ** 2) / (2 * upperLength * lowerLength);
    const bend = (leg.front ? -1 : 1) * Math.acos(THREE.MathUtils.clamp(cosBend, -1, 1));
    const angle = Math.atan2(dx, dy) - Math.atan2(lowerLength * Math.sin(bend), upperLength + lowerLength * Math.cos(bend));
    leg.upper.rotation.z = angle;
    leg.lower.rotation.z = bend;
    leg.foot.rotation.z = pitch - this.body.rotation.z - angle - bend;
  }

  /** 騎手を乗せる / 降ろす（パドックでは騎乗合図まで鞍だけ） */
  setJockeyVisible(visible: boolean) {
    this.jockey.visible = visible;
    this.reins.mesh.visible = visible;
    if (visible) this.poseMountedRider();
  }

  /** 引き手綱をつなぐ頭絡の位置（ワールド座標） */
  bridlePosition(out: THREE.Vector3) {
    return this.head.localToWorld(out.set(0.52, -0.072, 0.105));
  }

  setTailWind(world: THREE.Vector3) {
    this.tail.setWind(world, this.root.rotation.y);
  }

  private updateTail(dt: number, speed: number, cut = false) {
    const croupHeight = this.tail.attachmentHeight(this.body.position.y, this.body.rotation.z);
    this.tail.update(dt, speed, this.phase, this.idleTime, cut, croupHeight);
  }

  setTailAtCut(speed: number) {
    this.updateTail(0, speed, true);
  }

  /** 毛並みの模様を体に貼りつけるため、描画直前（行列の更新後）に呼ぶ */
  syncCoatSpace(camera?: THREE.PerspectiveCamera, viewportHeight = 720) {
    const distance = camera?.position.distanceTo(this.root.position) ?? 1;
    const pixels = camera ? 1.3 * viewportHeight * camera.projectionMatrix.elements[5] / Math.max(0.1, distance) : Infinity;
    this.skinDetail.setProjectedHeight(pixels);
    this.coatUniforms.uRootInverse.value.copy(this.root.matrixWorld).invert();
  }

  /** 後脚の蹄のワールド座標（土煙用） */
  hindHoofWorld(target: THREE.Vector3) {
    return target.set(this.root.position.x - 0.7, 0.05, this.root.position.z);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const item of this.disposables) item.dispose();
  }
}
