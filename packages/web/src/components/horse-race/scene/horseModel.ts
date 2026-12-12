import * as THREE from "three";
import RAPIER, { type Vector } from "@dimforge/rapier3d-compat";
import { drapedCloth, earShell, headShape, hoof, oval, piping } from "./horseAnatomy";
import { batchRigidMeshes, fitBridle, fitSaddle, Reins } from "./horseTack";
import { HorseStirrups } from "./horseStirrups";
import { addDetail } from "./newsMaterials";
import { getNoise3D } from "./noise3d";
import { acquirePortraits, createRiderFace, fitHeadPortrait } from "./horsePortraits";
import { dressJockey, wovenFabric } from "./horseRider";
import { fitSkin } from "./thoroughbredSkin";
import { FinishRider } from "./finishRider";
import { HorseRig, WALK_STRIDE, type HorseMotion } from "./horseRig";
import { createCoatMaterial, createCoatUniforms, setCoatAccent, type CoatMarking } from "./horseCoat";
import { raceHairMaterials } from "./hairMaterials";
import { HorseTail } from "./horseTail";
import { HorseMane } from "./horseMane";
import type { HairBackend } from "../../../../vendor/threejs-hair-shader/hair-shader.js";
import { gallopCadence, gallopElevation, gallopPitch } from "./horseGait";
import { createNameLabelTexture, createSilkTexture } from "./textures";
import { createZekkenTexture } from "./paddockTextures";
import {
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

/**
 * 走っているときの鼻先が、馬の中心（root）からどれだけ前にあるか（ワールド単位）。
 * 首の付け根 0.78 から、首（長さ 0.98、ギャロップの平均の角度 0.78rad）と、頭（首に対して −1.55rad）の鼻先まで 0.72 を足した長さ。
 * JRA の着順は鼻先（鼻端）が決勝線に達した順なので、レースの位置はこの鼻先の位置として描く
 */
export const HORSE_NOSE_REACH = 0.78 + 0.98 * Math.cos(0.78) + 0.72 * Math.cos(0.78 - 1.55);

/** これより遅いと並足で歩く（ワールド単位/秒） */
const WALK_MAX_SPEED = 4;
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
  silkAtlas: HTMLCanvasElement;
  readonly label: THREE.Sprite;
  private readonly rig = new HorseRig();
  private readonly body = this.rig.body;
  private readonly neck = this.rig.neck;
  private readonly head = this.rig.head;
  private readonly legs = this.rig.legs;
  private readonly mixer = new THREE.AnimationMixer(this.root);
  private action?: THREE.AnimationAction;
  private readonly tail: HorseTail;
  private readonly mane: HorseMane;
  private readonly hairWind = new THREE.Vector3();
  private resetSecondaryMotion = false;
  private readonly stirrups: HorseStirrups;
  private readonly jockey = new THREE.Group();
  private readonly riderUpper = new THREE.Group();
  private readonly riderClothes: ReturnType<typeof dressJockey>["clothes"];
  private readonly riderHead: THREE.Group;
  private readonly poseCrop: ReturnType<typeof dressJockey>["poseCrop"];
  private readonly reins: Reins;
  readonly finishRider: FinishRider;
  private readonly skinDetail: ReturnType<typeof fitSkin>;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private grounded = 0;
  private readonly sole = new RAPIER.Ball(0.05);
  private readonly ground = new RAPIER.HalfSpace({ x: 0, y: 1, z: 0 });
  private readonly hoofCenter = new THREE.Vector3();
  private readonly groundOrigin = new THREE.Vector3();
  private phase: number;
  private lastRaceTime = -1;
  private readonly footTarget = this.rig.footTarget;
  private readonly launchTarget = new THREE.Vector3();
  private idleTime = 0;
  private readonly coatUniforms = createCoatUniforms();
  /** 汗のツヤ 0..1。走るほど増え、止まると引いていく */
  private sweat = 0;
  private disposed = false;

  constructor(readonly spec: HorseSpec, hairBackend: HairBackend = THREE,
    private readonly windAt?: (position: THREE.Vector3) => THREE.Vector3) {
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
    const [inner, outer] = raceHairMaterials(hairBackend, portraits.mane,
      new THREE.Color(coat.mane).lerp(new THREE.Color(coat.body), 0.24));
    const earMat = this.track(addDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide }), {
      texture: getNoise3D(), period: 0.12, space: "object",
      color: `vec4 fur = texture(uDetail, vDetailPos * vec3(1.0, 0.21, 1.0));
        diffuseColor.rgb *= 0.76 + 0.40 * fur.r + 0.10 * detail.g;`,
    }));
    const hoofMat = this.track(addDetail(new THREE.MeshStandardMaterial({ color: "#494038", roughness: 0.64 }), {
      texture: getNoise3D(), period: 0.25, space: "object",
      color: `detail = texture(uDetail, vDetailPos * vec3(1.0, 0.16, 1.0));
        diffuseColor.rgb *= 0.60 + 0.65 * detail.r + 0.13 * detail.g;`,
      roughness: "roughnessFactor += 0.16 * (detail.r - 0.5);", bump: 0.00045,
    }));
    const leather = (color: string, roughness: number) => this.track(addDetail(new THREE.MeshStandardMaterial({ color, roughness }), {
      texture: portraits.leather, period: 0.18, space: "object",
      color: `vec4 fineGrain = texture(uDetail, vDetailPos.yzx * 2.17 + vec3(0.38, 0.17, 0.61));
        detail = mix(detail, fineGrain, 0.48);
        diffuseColor.rgb *= 1.0 + 2.2 * (detail.r - 0.5) - 0.20 * detail.g;`,
      roughness: "roughnessFactor += 1.4 * (detail.b - 0.45);", bump: 0.0015,
    }));
    const leatherMat = leather("#3e2e25", 0.52);
    const eyeMat = this.track(new THREE.MeshPhysicalMaterial({
      color: "#332c29", roughness: 0.13, specularIntensity: 0.76, clearcoat: 1, clearcoatRoughness: 0.08,
      transparent: true, opacity: 0.14, depthWrite: false,
    }));
    const accent = SILK_ACCENTS[(seed >>> 6) % SILK_ACCENTS.length];
    const silkTex = this.track(
      createSilkTexture(spec.color, seed >>> 3, accent)
    );
    this.silkAtlas = silkTex.image;
    const silkMat = this.track(
      wovenFabric(new THREE.MeshPhysicalMaterial({ map: silkTex, roughness: 0.59, sheen: 0.53, sheenColor: "#b5c0c8", sheenRoughness: 0.76 }))
    );
    const capMat = this.track(wovenFabric(new THREE.MeshPhysicalMaterial({ color: spec.color, roughness: 0.61, sheen: 0.42, sheenRoughness: 0.72, sheenColor: "#c3c2be" })));
    const breechesMat = this.track(wovenFabric(new THREE.MeshStandardMaterial({ color: "#dedbd6", map: portraits.breeches, roughness: 0.81 })));
    const bootMat = leather("#282321", 0.45);
    const skinMat = this.track(new THREE.MeshStandardMaterial({ color: "#bc8371", roughness: 0.79 }));
    // ゼッケン（JRA と同じく馬番と馬名）。パドックでは騎手がいないので、鞍の下の布がよく見える
    const clothTex = this.track(createZekkenTexture(spec.number, spec.name, spec.color));
    const clothMat = this.track(
      wovenFabric(new THREE.MeshStandardMaterial({ map: clothTex, roughness: 0.8, side: THREE.DoubleSide }))
    );

    const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    // ----- 胴体 -----
    this.root.add(this.body);
    const hair = [this.track(inner), this.track(outer)];
    this.mane = new HorseMane(hair, seed);
    this.neck.add(this.mane.neck);
    this.head.add(mesh(fitHeadPortrait(headShape(), 36), faceMat), this.mane.forelock);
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

    this.tail = this.track(new HorseTail(seed, hair, portraits.mane));
    this.body.add(this.tail.mesh);

    // ----- 脚 -----
    for (const leg of this.legs) leg.foot.add(mesh(hoof(), hoofMat));
    this.skinDetail = this.track(fitSkin(this.rig, bodyMat));
    const { skin } = this.skinDetail;
    fitSaddle(this.body, mesh, leatherMat);
    for (const side of [-1, 1]) this.body.add(mesh(drapedCloth(side), clothMat));
    this.jockey.position.set(0.02, 1.86, 0);
    this.body.add(this.jockey);
    const rider = dressJockey(this.jockey, this.riderUpper, {
      silk: silkMat, trim: this.track(wovenFabric(new THREE.MeshStandardMaterial({ color: accent, roughness: 0.68 }))), cap: capMat, breeches: breechesMat, boot: bootMat, skin: skinMat,
      face: this.track(createRiderFace(portraits.rider, (seed >>> 10) % 2)),
      lens: this.track(new THREE.MeshPhysicalMaterial({
        color: "#bcab80", roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06,
        transparent: true, opacity: 0.28, depthWrite: false,
      })),
    }, mesh);
    const { clothes, head: riderHead, cropHand, poseCrop } = rider;
    this.riderClothes = this.track(clothes);
    this.riderHead = riderHead;
    this.poseCrop = poseCrop;
    this.mane.bindRider(this.jockey, this.riderUpper, cropHand);
    this.reins = new Reins(leatherMat);
    this.stirrups = this.track(new HorseStirrups(this.jockey, rider.boots, leatherMat, ironMat));
    this.finishRider = new FinishRider(rider, this.jockey, this.riderUpper, this.neck, this.head, this.reins, this.stirrups);
    this.body.add(this.reins.mesh);
    this.reins.pose(this.neck, this.head, this.jockey, this.riderUpper);
    batchRigidMeshes(this.root, new Set([skin, clothes.jacket, clothes.breeches, this.tail.mesh, this.reins.mesh]));
    this.root.traverse(object => {
      const ownsGeometry = object instanceof THREE.Mesh && object !== skin && object !== clothes.jacket && object !== clothes.breeches;
      if (ownsGeometry) this.track(object.geometry);
    });
    this.body.add(this.stirrups.group);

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

    if (spec.login) void this.applyAvatar(spec.login, clothMat, silkMat, accent);
  }

  /** アバターが読めたら、ゼッケンを描き直し、勝負服の背中に貼り、毛色に斑を足す。読めなければ今の見た目のまま */
  private async applyAvatar(login: string, clothMat: THREE.MeshStandardMaterial, silkMat: THREE.MeshStandardMaterial, accent: string) {
    let image: HTMLImageElement;
    try {
      image = await loadGitHubAvatar(login);
    } catch {
      return;
    }
    if (this.disposed) return;
    clothMat.map = this.track(createZekkenTexture(this.spec.number, this.spec.name, this.spec.color, image));
    clothMat.needsUpdate = true;
    const silk = this.track(createSilkTexture(this.spec.color, this.spec.seed >>> 3, accent, image));
    this.silkAtlas = silk.image;
    silkMat.map = silk;
    silkMat.needsUpdate = true;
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
   */
  update(dt: number, speed: number, effort = 0, raceElapsed?: number, remainingMeters = Infinity) {
    this.finishRider.reset();
    const previousRaceTime = this.lastRaceTime;
    this.lastRaceTime = raceElapsed ?? -1;
    const newRacePose = raceElapsed !== undefined && (previousRaceTime < 0 || raceElapsed < previousRaceTime);
    if (newRacePose) {
      this.phase = (this.spec.seed % 11) * 0.019;
      this.grounded = 0;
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
      this.poseRider();
      this.updateSecondaryMotion(dt, speed);
      return;
    }

    if (s < 0.02 && !launch) {
      // 待機中: 呼吸と首振り
      this.playMotion("idle", (this.idleTime * 2 + this.phase) / (2 * Math.PI));
      this.riderUpper.rotation.z = 0.23;
      this.poseRider();
      this.updateSecondaryMotion(dt, speed, newRacePose);
      return;
    }

    const cadence = gallopCadence(s, this.spec.seed);
    this.phase += dt * Math.PI * 2 * cadence;
    const p = this.phase;
    const compression = Math.exp(-(((startTime - 0.145) / 0.105) ** 2));
    const thrust = Math.exp(-(((startTime - 0.37) / 0.135) ** 2));
    const landing = Math.exp(-(((startTime - 0.63) / 0.105) ** 2));
    const inLaunch = launch > 0;
    if (inLaunch) {
      this.action?.stop();
      this.action = undefined;
      this.body.position.y = THREE.MathUtils.lerp(gallopElevation(p, s), -0.18 * compression + 0.08 * thrust - 0.12 * landing, launch);
      this.body.rotation.z = THREE.MathUtils.lerp(gallopPitch(p, s), 0.035 * compression + 0.13 * thrust - 0.089 * landing, launch);
      this.neck.rotation.z = THREE.MathUtils.lerp(0.74 + Math.sin(p + 1.8) * 0.12 * s, 0.94 - 0.35 * thrust - 0.20 * landing, launch);
      this.head.rotation.z = THREE.MathUtils.lerp(-1.47 + Math.sin(p + 1.15) * 0.09, -1.62 + 0.41 * thrust + 0.13 * landing, launch);
      const stance = 0.245;
      const stride = THREE.MathUtils.clamp(speed * stance / (2 * cadence), 0.40, 0.92);
      for (const [index, leg] of this.legs.entries()) {
        const cycle = p / (Math.PI * 2) - leg.offset;
        const wrapped = cycle - Math.floor(cycle);
        this.rig.legTarget(leg, wrapped, stance, stride, (leg.front ? 0.63 : 0.60) * (0.58 + 0.42 * s));
        const delay = (index % 2) * 0.048;
        launchPose(leg.front ? FORE_LAUNCH : HIND_LAUNCH, startTime - delay, this.launchTarget);
        this.footTarget.lerp(this.launchTarget, launch);
        this.rig.placeHoof(leg, this.footTarget.x, this.footTarget.y, this.footTarget.z);
      }
    } else {
      this.playMotion("gallop", p / (2 * Math.PI));
    }
    const stridePitch = Math.sin(p + 1.6) * s * (0.035 + 0.035 * effort);
    this.riderUpper.rotation.z = -0.07 - 0.10 * effort - this.body.rotation.z * 0.42 - 0.145 * thrust + stridePitch;
    this.poseRider(raceElapsed === undefined ? Infinity : remainingMeters);
    this.updateSecondaryMotion(dt, speed, newRacePose);
  }

  private poseRider(remainingMeters = Infinity) {
    this.poseCrop(remainingMeters, (this.spec.seed >>> 0) % 17);
    // Counter the pitch at the neck while the elbows and torso follow the stride.
    this.riderHead.rotation.z = THREE.MathUtils.clamp(-0.78 * (this.riderUpper.rotation.z + this.body.rotation.z), -0.20, 0.27);
    this.reins.pose(this.neck, this.head, this.jockey, this.riderUpper);
  }

  /**
   * 並足（常歩）。左後 → 左前 → 右後 → 右前 の順に 1/4 ずつずれて脚を運ぶ 4 拍子の歩き方で、
   * 首は 1 歩ごとに上下に振る（1 完歩で 2 回）。1完歩は約1.75m
   */
  private walk(dt: number, speed: number) {
    this.phase += (dt * Math.PI * 2 * speed) / WALK_STRIDE;
    this.playMotion("walk", this.phase / (2 * Math.PI));
    this.riderUpper.rotation.z = 0.20;
  }

  private playMotion(name: HorseMotion, phase: number) {
    const cycle = THREE.MathUtils.euclideanModulo(phase, 1);
    const clip = this.skinDetail.clips.find(candidate => candidate.name === name);
    if (!clip) {
      this.rig.pose(name, cycle);
      return;
    }
    let action = this.action;
    if (!action || action.getClip() !== clip) {
      this.action?.stop();
      action = this.mixer.clipAction(clip).play();
      this.action = action;
    }
    action.time = cycle * clip.duration;
    this.mixer.update(0);
  }

  /** 騎手を乗せる / 降ろす（パドックでは騎乗合図まで鞍だけ） */
  setJockeyVisible(visible: boolean) {
    this.jockey.visible = visible;
    this.stirrups.poseTack();
    this.reins.pose(this.neck, this.head, this.jockey, this.riderUpper);
  }

  /** 引き手綱をつなぐ頭絡の位置（ワールド座標） */
  bridlePosition(out: THREE.Vector3) {
    return this.head.localToWorld(out.set(0.52, -0.072, 0.105));
  }

  setHairWind(world: THREE.Vector3) {
    const heading = this.root.rotation.y;
    const c = Math.cos(heading), s = Math.sin(heading);
    this.hairWind.set(world.x * c - world.z * s, world.y, world.x * s + world.z * c);
    this.tail.setWind(world, heading);
  }

  private updateSecondaryMotion(dt: number, speed: number, newRace = false) {
    if (this.windAt) this.setHairWind(this.windAt(this.root.position));
    const cut = newRace || this.resetSecondaryMotion;
    this.resetSecondaryMotion = false;
    this.stirrups.update(dt, speed, this.root.rotation.y, this.body, this.legs[2].upper.position.x, this.legs[3].upper.position.x, cut);
    const croupHeight = this.tail.attachmentHeight(this.body.position.y, this.body.rotation.z);
    this.tail.update(dt, speed, this.phase, this.idleTime, cut, croupHeight);
    this.mane.update(dt, speed, this.hairWind, this.root, cut);
  }

  resetSecondaryMotionOnNextPose() {
    this.resetSecondaryMotion = true;
  }

  /** 毛並みの模様を体に貼りつけるため、描画直前（行列の更新後）に呼ぶ */
  syncCoatSpace(camera?: THREE.PerspectiveCamera, viewportHeight = 720) {
    const distance = camera?.position.distanceTo(this.root.position) ?? 1;
    const pixels = camera ? 1.3 * viewportHeight * camera.projectionMatrix.elements[5] / Math.max(0.1, distance) : Infinity;
    this.skinDetail.setProjectedHeight(pixels);
    this.riderClothes.setProjectedHeight(pixels);
    this.mane.setProjectedHeight(pixels);
    this.coatUniforms.uRootInverse.value.copy(this.root.matrixWorld).invert();
  }

  /** Stamp the first contact of each sole on the local track surface. */
  sampleHoofContacts(groundY: number, onContact: (point: Vector) => void) {
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    this.groundOrigin.set(this.root.position.x, groundY, this.root.position.z);
    let grounded = 0;
    this.legs.forEach(({ foot }, index) => {
      foot.localToWorld(this.hoofCenter.set(0.06, -0.123, 0));
      const hit = this.ground.contactShape(this.groundOrigin, identity, this.sole, this.hoofCenter, identity, 0.018);
      if (!hit) return;
      const bit = 1 << index;
      grounded |= bit;
      const touchedDown = (this.grounded & bit) === 0;
      if (touchedDown) onContact(hit.point1);
    });
    this.grounded = grounded;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    for (const item of this.disposables) item.dispose();
  }
}
