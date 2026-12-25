import * as THREE from "three";
import { MAX_HORSES } from "@tainakanchu/roulette-core";
import { centroidColors } from "./centroidColors";
import { horseWeight } from "../../../utils/paddock";
import { adjustWithers, horseBuild, ribExpansion } from "./horseBuild";
import { earMaterial, earShell } from "./horseEar";
import {
  EYE,
  faceFringe,
  HEAD_SIDES,
  headShape,
  headSurface,
  horseEye,
  jawRelease,
  NECK_ROOT,
  NECK_LENGTH,
  noseProjection,
  nostrilFlare,
} from "./horseAnatomy";
import { hoof, hoofMaterial } from "./horseHoof";
import { HorseMane, groomedMane, ManeContact } from "./horseMane";
import { poseScapula } from "./horseMuscles";
import { pollProfile } from "./pollProfile";
import {
  batchRigidMeshes,
  BIT_RING,
  bootLeather,
  fitBridle,
  fitSaddle,
  numberCloth,
  Reins,
  workedLeather,
} from "./horseTack";
import { acquirePortraits, createRiderFace, fitHeadPortrait, goggleMaterial } from "./horsePortraits";
import { eyeMaterial } from "./horseEyeOptics";
import { dressJockey, wovenFabric, type JockeyRig } from "./horseRider";
import { FinishRider } from "./finishRider";
import type { JockeyPoseInput } from "./jockeyPose";
import { fitSkin, LIMBS, NECK_ANGLE, HIP_HEIGHT, UPPER_LENGTH, CANNON_LENGTH } from "./thoroughbredSkin";
import {
  coatDampness,
  createCoatMaterial,
  createCoatUniforms,
  horseBlink,
  racingCoat,
  setCoatAccent,
  type CoatMarking,
} from "./horseCoat";
import { acquireHorseFur } from "./horseFur";
import { blinkerCups, raceGear } from "./raceGear";
import { HorseTail } from "./horseTail";
import { separateVertexLayouts } from "./vertexLayouts";
import { RunnerDetail, type RunnerPart } from "./runnerDetail";
import { RUNNER_HEIGHT } from "./runnerSight";
import { footCycle, HomeStraight } from "./gallopLead";
import type { LegPose, UpperBodyPose } from "./limbMotion";
import { SOLE_CENTER, SOLE_DEPTH, supportHoof } from "./hoofSupport";
import {
  articulateHoof,
  GallopContacts,
  gallopContactTime,
  GallopLeg,
  gallopRoll,
  hockBend,
  poseThigh,
  WALK_MAX_SPEED,
} from "./horseGallop";
import {
  gallopCadence,
  gallopEarTurn,
  gallopElevation,
  gallopPhase,
  gallopPitch,
  HorseWalk,
  GallopCarriage,
  poseEar,
  RACE_NECK,
  RACE_FACE,
} from "./horseGait";
import { StallAttention } from "./stallAttention";
import { createNameLabelTexture, createSilkBadge, createSilkTexture, racingColours } from "./textures";
import { saddleclothFor, type Saddlecloth } from "./saddlecloth";
import { createZekkenTexture, printZekken } from "./paddockTextures";
import {
  createAvatarBadgeTexture,
  createAvatarDecal,
  createAvatarDecalMaterial,
  extractAvatarColors,
  loadGitHubAvatar,
} from "./githubAvatar";

// 競走馬と騎手。馬体は +X 方向を向く。

const MARKINGS: CoatMarking[] = ["none", "star", "blaze"];

/** Places reserved for one runner in the list of opaque meshes, more than it has materials. */
const DRAW_TURNS = 32;

/** For the metal, which flashes in the sun as soon as its surface turns, and for the bridle. Its straps, their
 * coloured inlays and the buckles lie so close together that a small error would bury an inlay in the leather. */
const TACK_CARE = 8;
/** For the face of the horse and the cap of its rider, by which a viewer tells the runners apart. */
const HEAD_CARE = 2;
/** Between two bones of a sleeve, a boot or the tail, which bend but do not fold like the skin of a leg. */
const CLOTH_SWING = 0.1;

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
  hipZ: number;
  shoulder: THREE.Group;
  upper: THREE.Group;
  lower: THREE.Group;
  foot: THREE.Group;
  shoe: THREE.Bone;
  front: boolean;
  load: number;
}

// Project the leading lip onto the track at the mean gallop pose. The
// muzzle is a rounded profile, with the foremost point above its centre.
export const HORSE_NOSE_REACH = noseProjection(0, RACE_NECK, RACE_FACE - RACE_NECK);

// From the closed stall stance through compression, push-off, flight and the
// first forefoot contact. Distances are relative to each shoulder/hip (metres).
type LaunchPose = readonly [time: number, reach: number, height: number, pitch: number];
const HIND_LAUNCH: LaunchPose[] = [
  [0, -0.04, 0, 0],
  [0.09, 0.05, 0.015, -0.05],
  [0.17, 0.16, 0, 0],
  [0.35, -0.49, 0, -0.1],
  [0.43, -0.87, 0.09, -0.49],
  [0.53, -0.59, 0.43, -0.75],
  [0.65, 0.29, 0.58, -0.51],
  [0.79, 0.68, 0, 0],
  [0.93, -0.23, 0, 0],
];
const FORE_LAUNCH: LaunchPose[] = [
  [0, 0.025, 0, 0],
  [0.1, -0.035, 0, -0.04],
  [0.22, -0.4, 0.27, -0.67],
  [0.34, -0.14, 0.6, -0.89],
  [0.45, 0.53, 0.44, -0.35],
  [0.55, 0.81, 0.1, 0.06],
  [0.59, 0.74, 0, 0],
  [0.76, -0.25, 0, -0.07],
  [0.93, -0.61, 0.44, -0.79],
];

function launchPose(keys: LaunchPose[], time: number, out: THREE.Vector3) {
  let i = 1;
  while (i < keys.length - 1 && time > keys[i][0]) i++;
  const a = keys[i - 1],
    b = keys[i];
  const t = THREE.MathUtils.smootherstep(time, a[0], b[0]);
  return out.set(
    THREE.MathUtils.lerp(a[1], b[1], t),
    THREE.MathUtils.lerp(a[2], b[2], t),
    THREE.MathUtils.lerp(a[3], b[3], t)
  );
}

export class HorseModel {
  /** There once the rider is up. */
  finishRider!: FinishRider;
  readonly silkBadge: HTMLCanvasElement;
  readonly root = new THREE.Group();
  readonly label: THREE.Sprite;
  private readonly cloth: THREE.CanvasTexture;
  private readonly hem: number[];
  private readonly updateHemShade: () => void;
  private design = saddleclothFor("G1", "");
  private avatar?: HTMLImageElement;
  private readonly body = new THREE.Group();
  private readonly neck = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly ears: THREE.InstancedMesh;
  private readonly hooves: THREE.InstancedMesh;
  private readonly shoeFrame = new THREE.Matrix4();
  private readonly earPose = new THREE.Object3D();
  private readonly walking: HorseWalk;
  private readonly tail: HorseTail;
  private readonly mane: HorseMane;
  private readonly maneContact = new ManeContact();
  private readonly jockey = new THREE.Group();
  private rider?: JockeyRig;
  /** The rider in the making. Half of the work on a runner, for somebody who does not appear until the call to mount. */
  private tailoring?: Iterator<void, THREE.Object3D[]>;
  private readonly riderFrame: JockeyPoseInput = {
    phase: 0,
    speed: 0,
    effort: 0,
    bodyLift: 0,
    bodyPitch: 0,
    neckPitch: 0.92,
  };
  reins?: Reins;
  private readonly legs: Leg[] = [];
  private readonly skinDetail: ReturnType<typeof fitSkin>;
  private readonly localUp = new THREE.Vector3();
  private withers = 0;
  private readonly disposables: Array<{ dispose: () => void }> = [];
  /** Bits for left/right hind hoof leaving the turf during this frame. */
  hoofStrikes = 0;
  /** All four feet, on contact rather than at the end of stance. */
  hoofLandings = 0;
  /** Local rise per metre along the track. Zero on the paddock floor. */
  groundGrade = 0;
  /** Weight of the timing plane constraint as the horse passes the post. */
  finishAlignment = 0;
  /** Whether a camera may show the runner in this frame. */
  seen = true;
  readonly homeStraight = new HomeStraight();
  /** Seed for stride phase and cadence. RaceScene mixes in each race's draw. */
  gaitSeed: number;
  private readonly support = { ankleY: 0, pitch: 0 };
  private phase: number;
  private strideRate?: number;
  private lastRaceTime = -1;
  private readonly gallop = new GallopLeg();
  private readonly carriage: GallopCarriage;
  private readonly stall: StallAttention;
  private readonly contacts = new GallopContacts();
  private bank = 0;
  private readonly launchTarget = new THREE.Vector3();
  private idleTime = 0;
  private readonly coatUniforms: ReturnType<typeof createCoatUniforms>;
  readonly reflectionTrack = new THREE.Vector4(0, 0, 0, 0);
  readonly reflectionRing = new THREE.Vector4(0, 0, 0, 0);
  private readonly muzzle: THREE.Mesh;
  /** Everything opaque that covers the skin: head, tack and rider, by material. */
  private covers: THREE.Mesh[][] = [];
  private readonly coverage = new Map<THREE.Material, THREE.Mesh[]>();
  private readonly casters: THREE.Mesh[] = [];
  /** How many of its triangles each camera gets to see. */
  readonly detail: RunnerDetail;
  private readonly middle = new THREE.Vector3();
  private disposed = false;

  constructor(readonly spec: HorseSpec) {
    const seed = spec.seed >>> 0;
    this.gaitSeed = seed;
    this.coatUniforms = createCoatUniforms(this.track(acquireHorseFur()).texture, seed);
    const coat = racingCoat(seed);
    this.phase = (seed % 628) / 100;
    this.walking = new HorseWalk(seed);
    this.carriage = new GallopCarriage(seed);
    this.stall = new StallAttention(seed);

    const portraits = this.track(acquirePortraits());
    const socks = (seed >>> 4) % 4;
    const gear = raceGear(seed);
    const coatOptions = {
      color: coat.body,
      roughness: 0.64,
      metalness: 0,
      dapple: coat.dapple,
      gear,
      neck: portraits.neck,
    };
    // 皮膚全体の毛並みは、関節を曲げる前の立ち姿に固定する。
    const bodyMat = this.track(
      createCoatMaterial(this.coatUniforms, {
        ...coatOptions,
        space: "part",
        skin: {
          socks,
          darkPoints: coat.darkPoints,
          webbing: seed % 4,
          trim: spec.color,
          coat: portraits.coat,
        },
      })
    );
    // The coat is drawn after the tack, but still yields to it at an equal depth.
    bodyMat.depthFunc = THREE.LessDepth;
    // 顔の白斑（なし・星・流星）。流星のときは額の星もつける
    const marking = MARKINGS[(seed >>> 9) % MARKINGS.length];
    const faceMat = this.track(
      createCoatMaterial(this.coatUniforms, { ...coatOptions, space: "part", marking, facePlate: portraits.horse })
    );
    const hairCards = this.track(groomedMane(coat.mane, coat.body, portraits.hair, this.maneContact));
    const earMat = this.track(earMaterial(this.coatUniforms.uHorseFur));
    const hoofMat = this.track(hoofMaterial(socks, this.coatUniforms.uSand, this.coatUniforms.uSweat, seed));
    const rein = new THREE.Color(spec.color).multiplyScalar(0.21);
    const leatherMat = this.track(workedLeather("#332018", 0.53, this.coatUniforms.shade, rein));
    const eyeMat = this.track(eyeMaterial(this.coatUniforms, coat, this.reflectionTrack, this.reflectionRing));
    const silks = racingColours(spec.color, seed);
    this.coatUniforms.pack.setColours(coat.body, silks);
    const silkTex = this.track(createSilkTexture(silks, seed >>> 3));
    this.silkBadge = createSilkBadge(silkTex.image);
    const silkMat = this.track(
      wovenFabric(
        new THREE.MeshPhysicalMaterial({
          map: silkTex,
          roughness: 0.665,
          sheen: 0.23,
          sheenColor: "#d5cfca",
          sheenRoughness: 0.74,
        }),
        "silk",
        this.coatUniforms
      )
    );
    const capMat = this.track(
      wovenFabric(
        new THREE.MeshPhysicalMaterial({
          color: spec.color,
          roughness: 0.73,
          sheen: 0.2,
          sheenRoughness: 0.83,
          sheenColor: "#c3c2be",
        }),
        "cap",
        this.coatUniforms
      )
    );
    const breechesMat = this.track(
      wovenFabric(new THREE.MeshStandardMaterial({ color: "#e1ded7", roughness: 0.87 }), "breeches", this.coatUniforms)
    );
    const bootMat = this.track(workedLeather("#221d1b", 0.5));
    const shaftMat = this.track(bootLeather(this.coatUniforms));
    const skinMat = this.track(new THREE.MeshStandardMaterial({ color: "#bc8371", roughness: 0.79 }));
    // ゼッケン（JRA と同じく馬番と馬名）。パドックでは騎手がいないので、鞍の下の布がよく見える
    this.cloth = this.track(createZekkenTexture(spec.number, spec.name, this.design));
    const clothMat = this.track(
      wovenFabric(
        new THREE.MeshStandardMaterial({ map: this.cloth, roughness: 0.8, side: THREE.DoubleSide }),
        "saddlecloth",
        this.coatUniforms
      )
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
    const face = fitHeadPortrait(headShape(seed), HEAD_SIDES);
    const surface = headSurface(face);
    this.mane = new HorseMane(seed, hairCards, surface.rim(0.11, 0).y);
    this.neck.add(this.mane.crest);
    this.head.position.set(NECK_LENGTH, 0, 0);
    this.head.rotation.z = -1.6;
    this.coatUniforms.uHeadToNeck.value = this.head.quaternion;
    this.neck.add(this.head);
    const fringe = mesh(faceFringe(face, surface), eyeMat);
    fringe.castShadow = false;
    this.muzzle = mesh(face, faceMat);
    this.head.add(this.muzzle, fringe, this.mane.forelock);
    const ironMat = this.track(new THREE.MeshStandardMaterial({ color: "#ccbea4", metalness: 0.63, roughness: 0.27 }));
    this.ears = this.track(new THREE.InstancedMesh(earShell(coat.body), earMat, 2));
    this.ears.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ears.castShadow = this.ears.receiveShadow = true;
    this.poseEars();
    this.head.add(this.ears);
    for (const side of [-1, 1]) {
      const eye = mesh(horseEye(surface, side), eyeMat);
      eye.castShadow = false;
      this.head.add(eye);
    }
    fitBridle(this.head, surface, mesh, leatherMat, ironMat, capMat);
    if (gear.hood) {
      const guard = this.track(new THREE.MeshStandardMaterial({ roughness: 0.48, vertexColors: true }));
      guard.onBeforeCompile = centroidColors;
      this.head.add(mesh(blinkerCups(surface), guard));
      // The snaps are part of the same rigid batch as the bridle buckles.
      for (const side of [-1, 1]) {
        for (const [x, y] of [
          [0.147, 0.06],
          [0.314, 0.065],
        ]) {
          const snap = mesh(new THREE.SphereGeometry(0.0049, 10, 6), ironMat);
          snap.position.set(x, y, side * (surface.flank(x, y) + 0.002));
          snap.rotation.set(-0.4 * side, (x > EYE.x ? 0.52 : -0.15) * side, 0);
          snap.scale.z = 0.59;
          this.head.add(snap);
        }
      }
    }

    this.tail = this.track(new HorseTail(spec.seed, coat.mane, portraits.hair));
    this.body.add(this.tail.mesh);

    // ----- 脚 -----
    this.hooves = this.track(new THREE.InstancedMesh(hoof(), hoofMat, LIMBS.length));
    this.hooves.name = "Hooves";
    this.hooves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hooves.castShadow = this.hooves.receiveShadow = true;
    // Includes the launch, the airborne reach and feet passing under the
    // barrel. A bound computed from the first standing pose would clip.
    this.hooves.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.46, 0), 2.28);
    this.body.add(this.hooves);
    LIMBS.forEach(({ x, z, front }) => {
      const upper = new THREE.Group(),
        lower = new THREE.Group(),
        foot = new THREE.Group();
      upper.position.set(x, HIP_HEIGHT, z);
      const shoulder = new THREE.Group();
      shoulder.position.copy(upper.position);
      lower.position.y = -UPPER_LENGTH;
      foot.position.y = -CANNON_LENGTH;
      const shoe = new THREE.Bone();
      foot.add(shoe);
      lower.add(foot);
      upper.add(lower);
      this.body.add(upper, shoulder);
      this.legs.push({ hipX: x, hipZ: z, upper, lower, foot, shoulder, shoe, front, load: 0 });
    });

    this.skinDetail = this.track(fitSkin(this.body, this.neck, this.legs, bodyMat));
    this.setWeight(horseWeight(seed, 0));
    this.poseShoesAndShade();
    const { skin } = this.skinDetail;
    this.coatUniforms.uPoll.value = pollProfile(skin.geometry);
    const stirrupMat = this.track(
      new THREE.MeshStandardMaterial({ color: "#94999b", metalness: 0.74, roughness: 0.34 })
    );
    fitSaddle(this.body, mesh, leatherMat, stirrupMat);
    const panel = mesh(numberCloth(), clothMat);
    this.hem = panel.morphTargetInfluences!;
    this.updateHemShade = this.coatUniforms.shade.bindHem(panel);
    this.body.add(panel);
    this.jockey.visible = false;
    this.body.add(this.jockey);
    batchRigidMeshes(this.root, new Set());
    this.detail = new RunnerDetail(skin);
    this.cover(this.root, faceMat);
    this.track(separateVertexLayouts(this.root));

    this.tailoring = function* (this: HorseModel) {
      // The clothes are bound to the bones in world space. Tailor them at the
      // origin, as they come out a rounding error different elsewhere.
      this.body.remove(this.jockey);
      const rider = this.track(
        yield* dressJockey(
          this.jockey,
          {
            silk: silkMat,
            trim: this.track(new THREE.MeshStandardMaterial({ color: silks.trim, roughness: 0.68 })),
            cap: capMat,
            breeches: breechesMat,
            boot: bootMat,
            shaft: shaftMat,
            skin: skinMat,
            face: this.track(createRiderFace(portraits.rider, (seed >>> 10) % 2, this.coatUniforms)),
            lens: this.track(
              goggleMaterial(
                ["#211a15", "#172629", "#311d0d", "#11141b"][(seed >>> 11) % 4],
                this.coatUniforms,
                this.reflectionTrack
              )
            ),
          },
          mesh,
          seed
        )
      );
      this.body.add(this.jockey);
      this.rider = rider;
      // Keep the jacket's back-face shader independent of the double-sided
      // saddlecloth, even when their morph counts match at the edge of a cut.
      rider.torso.customDepthMaterial = this.track(
        new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
      );
      this.coatUniforms.shade.bind(rider.sides);
      this.reins = new Reins(leatherMat, skin, this.coatUniforms.shade.uReins.value);
      this.body.add(this.reins.mesh);
      this.finishRider = new FinishRider(rider, this.jockey, this.neck, this.head, this.reins, this.maneContact);
      this.poseMountedRider();
      this.reins.settle();
      batchRigidMeshes(this.jockey, new Set([rider.torso]));
      const parts = [this.jockey, this.reins.mesh];
      for (const part of parts) {
        this.cover(part, capMat);
        this.track(separateVertexLayouts(part));
      }
      return parts;
    }.call(this);

    // ----- 馬名ラベル -----
    const labelTex = this.track(createNameLabelTexture(spec.number, spec.name, spec.color));
    const labelMat = this.track(new THREE.SpriteMaterial({ map: labelTex, depthTest: false, transparent: true }));
    this.label = new THREE.Sprite(labelMat);
    this.label.scale.set(2.6, 0.57, 1);
    this.label.position.set(0, 3.05, 0);
    this.label.renderOrder = 10;
    // ターフビジョンの中継映像には映さない（シーンのカメラだけがレイヤー 1 を映す）
    this.label.layers.set(1);
    this.root.add(this.label);

    if (spec.login) void this.applyAvatar(spec.login);
  }

  /** One step towards a rider who waits out of sight. @returns what he has added to the scene, or null while there is more to do */
  tailor(): THREE.Object3D[] | null {
    if (!this.tailoring || this.disposed) return [];
    const { done, value } = this.tailoring.next();
    if (!done) return null;
    this.tailoring = undefined;
    const { login } = this.spec;
    if (login && this.rider) void this.sewAvatar(login, this.rider.torso);
    // Nobody is in the saddle yet, so nothing may shade the coat or part the mane.
    this.setJockeyVisible(false);
    return value ?? [];
  }

  /** All that is left of it at once. */
  mount(): THREE.Object3D[] {
    for (;;) {
      const parts = this.tailor();
      if (parts) return parts;
    }
  }

  /**
   * Own what is below `root`, give the opaque part of it a turn in setDrawOrder(), and let each camera choose its level.
   * @param mark the material by which a viewer tells the runners apart: the face of the horse, or the cap of its rider
   */
  private cover(root: THREE.Object3D, mark: THREE.Material) {
    const { skin } = this.skinDetail;
    const parts: RunnerPart[] = [];
    root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      if (object.castShadow) this.casters.push(object);
      if (object === skin) return;
      this.track(object.geometry);
      // An avatar is printed on the triangles of the jacket, and the reins are laid anew in every pose.
      if (object !== this.rider?.torso && object !== this.reins?.mesh) {
        const { transparent, metalness } = object.material;
        const isBridle = object.parent === this.head && object !== this.muzzle && !transparent;
        let care = object.material === mark ? HEAD_CARE : 1;
        if (isBridle || metalness > 0) care = TACK_CARE;
        parts.push({ mesh: object, care, swing: CLOTH_SWING });
      }
      if (object === this.hooves || Array.isArray(object.material) || object.material.transparent) return;
      this.coverage.set(object.material, [...(this.coverage.get(object.material) ?? []), object]);
    });
    this.covers = [...this.coverage].sort(([a], [b]) => a.id - b.id).map(([, meshes]) => meshes);
    this.detail.add(parts);
  }

  setWeight(weight: number) {
    const build = horseBuild(this.spec.seed, weight);
    this.withers = build.height;
    this.skinDetail.setBuild(build.volume, build.frame);
  }

  setSaddlecloth(design: Saddlecloth) {
    if (this.design === design) return;
    this.design = design;
    printZekken(this.cloth, this.spec.number, this.spec.name, design, this.avatar);
  }

  /** アバターが読めたら、ゼッケンを描き直し、毛色に斑を足す。読めなければ今の見た目のまま */
  private async applyAvatar(login: string) {
    let image: HTMLImageElement;
    try {
      image = await loadGitHubAvatar(login);
    } catch {
      return;
    }
    if (this.disposed) return;
    this.avatar = image;
    printZekken(this.cloth, this.spec.number, this.spec.name, this.design, image);
    const colors = extractAvatarColors(image);
    if (colors) setCoatAccent(this.coatUniforms, colors);
  }

  /** 勝負服の背中にもアバターを貼る。騎手はゼッケンより後に仕立てるので、別に待つ */
  private async sewAvatar(login: string, jockeyTorso: THREE.Mesh) {
    let image: HTMLImageElement;
    try {
      image = await loadGitHubAvatar(login);
    } catch {
      return;
    }
    if (this.disposed) return;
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
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  // Evaluate from the track coordinate on every cut, including replays.
  setKickback(metresOnSand: number, wetness: number, spray = 0) {
    this.coatUniforms.uSpray.value = metresOnSand > 0 ? spray : 0;
    const coverage = 1 - Math.exp(-metresOnSand * (0.0034 + 0.0016 * wetness));
    this.coatUniforms.uSand.value.set(coverage * (0.54 + 0.46 * wetness), wetness);
  }

  /**
   * @param dt 経過秒
   * @param speed 前進速度（ワールド単位/秒）
   * @param effort 追い込み具合 0..1（騎手のアクション）
   * @param raceElapsed 発走からの秒数。ゲート待機中は負、パドックと入線後は未指定
   * @param distance ゲートからの走行距離。リプレイでも同じ時刻・位置で同じ脚が接地する
   * @param courseTime 入線後も連続する発走からの秒数。蹄の接地と騎手の呼吸・まばたきに使う
   */
  update(
    dt: number,
    speed: number,
    effort = 0,
    raceElapsed?: number,
    turnLean = 0,
    runOut = 0,
    distance?: number,
    courseTime?: number
  ) {
    this.reflectionRing.setScalar(0);
    if (distance === undefined) {
      this.reflectionTrack.setScalar(0);
      this.coatUniforms.uSand.value.set(0, 0);
      this.coatUniforms.uSpray.value = 0;
    }
    const gallopTime = raceElapsed !== undefined && raceElapsed >= 0 ? raceElapsed : undefined;
    const newRacePose = gallopTime !== undefined && (this.lastRaceTime < 0 || gallopTime < this.lastRaceTime);
    // Bank around the line of hoof support. The rider's small shift in
    // the saddle is relative to this inclination of the entire horse.
    const bank = THREE.MathUtils.clamp(turnLean, -0.15, 0.15);
    if (gallopTime === undefined) this.bank = 0;
    else if (newRacePose || gallopTime - this.lastRaceTime > 0.12) this.bank = bank;
    else this.bank = THREE.MathUtils.damp(this.bank, bank, 7.5, dt);
    this.body.rotation.x = this.bank;
    const frame = this.riderFrame;
    frame.effort = newRacePose ? effort : THREE.MathUtils.damp(frame.effort, effort, 8, dt);
    frame.runOut = runOut;
    this.poseHorse(dt, speed, gallopTime, newRacePose, distance, courseTime);
    const attention = this.stall.pose(dt, raceElapsed);
    if (attention) {
      // Match the base poll angle on both sides of the gate opening.
      if (gallopTime === undefined) {
        this.neck.rotation.z = 0.94;
        this.head.rotation.z = -1.62;
      }
      attention.orient(this.neck, this.head);
    }
    // The rider absorbs stride motion, not the horse's standing height.
    frame.bodyLift = this.body.position.y;
    adjustWithers(this.body, this.legs, this.withers, this.localUp);
    this.updateTail(dt, speed, newRacePose && gallopTime > 0.91);
    this.poseShoesAndShade();
    const gallop = THREE.MathUtils.smoothstep(speed, 2, 15);
    this.skinDetail.poseJoints(gallop, ribExpansion(this.phase, this.idleTime, gallop));
    const ripple = 2 * this.phase + (this.spec.seed % 31) * 0.2;
    this.hem[0] = gallop;
    this.hem[1] = gallop * Math.sin(ripple);
    this.hem[2] = gallop * Math.cos(ripple);
    this.updateHemShade();
    const expressionTime = courseTime ?? attention?.time ?? gallopTime ?? this.idleTime;
    this.coatUniforms.uLid.value = horseBlink(expressionTime, this.spec.seed, gallop);
    this.coatUniforms.uJaw.value = jawRelease(this.spec.seed, expressionTime, this.phase, gallop, effort);
    const flare = nostrilFlare(this.spec.seed, expressionTime, this.phase, gallop, effort);
    this.coatUniforms.uFlare.value = attention ? attention.flare(flare) : flare;
    this.muzzle.morphTargetInfluences![0] = this.coatUniforms.uFlare.value;
    this.muzzle.morphTargetInfluences![1] = this.coatUniforms.uJaw.value;
    if (!this.walking.active) this.poseEars(gallop, attention);
    this.mane.update(dt, speed, this.phase, this.idleTime, newRacePose);
    frame.phase = this.phase;
    frame.speed = speed;
    frame.bodyPitch = this.body.rotation.z;
    frame.neckPitch = this.neck.rotation.z;
    frame.raceElapsed = raceElapsed;
    frame.expressionTime = courseTime;
    frame.turnLean = turnLean;
    if (this.jockey.visible) this.poseMountedRider();
  }

  private poseMountedRider() {
    const { rider, reins } = this;
    if (!rider || !reins) return;
    rider.pose(this.riderFrame);
    this.maneContact.pose(this.neck, rider.hands);
    reins.hold(this.neck, this.head, rider.hands, this.riderFrame);
  }

  private poseHorse(
    dt: number,
    speed: number,
    raceElapsed: number | undefined,
    newRacePose: boolean,
    distance?: number,
    courseTime?: number
  ) {
    this.hoofStrikes = 0;
    this.hoofLandings = 0;
    const previousRaceTime = this.lastRaceTime;
    this.lastRaceTime = gallopContactTime(raceElapsed, distance !== undefined ? courseTime : undefined, speed);
    if (newRacePose) {
      this.phase = (this.spec.seed % 11) * 0.019;
    }
    // A small separation between the two hindfeet is visible even at the break.
    const startTime = raceElapsed ?? Infinity;
    const launch = 1 - THREE.MathUtils.smootherstep(startTime, 0.6, 0.91);
    const fraction = Math.max(0, speed / 16);
    const s = Math.min(1, fraction);
    this.strideRate = undefined;
    this.idleTime += dt;
    this.coatUniforms.uSweat.value = coatDampness(this.spec.seed, distance);

    // パドックを引かれて歩く速さ（並足）。ギャロップとは脚の運びが違う
    const isWalking = speed > 0.05 && speed < WALK_MAX_SPEED;
    if (isWalking && raceElapsed === undefined) {
      this.walk(dt, speed);
      return;
    }
    if (this.walking.active) {
      this.walking.active = false;
      this.body.position.x = this.neck.rotation.y = this.head.rotation.y = 0;
    }

    if (s < 0.02 && !launch) {
      // 待機中: 呼吸と首振り
      const breathe = Math.sin(this.idleTime * 2 + this.phase) * 0.015;
      this.body.position.set(0, breathe, 0);
      this.body.rotation.z = 0;
      this.neck.rotation.set(0, 0, 0.95 + Math.sin(this.idleTime * 0.9 + this.phase) * 0.06);
      this.head.rotation.set(0, 0, -1.65);
      for (const leg of this.legs) {
        leg.upper.position.z = leg.hipZ;
        this.placeHoof(leg, leg.front ? 0.025 : -0.04, 0, 0);
      }
      return;
    }

    const tau = Math.PI * 2;
    const previous = this.phase / tau;
    let cadence = gallopCadence(fraction, this.gaitSeed);
    if (distance !== undefined && this.lastRaceTime >= 0) {
      const base = gallopPhase(this.lastRaceTime, distance, this.gaitSeed);
      this.phase = this.homeStraight.phase(base);
      cadence *= this.homeStraight.rate(base);
    } else {
      this.phase += dt * tau * cadence;
    }
    const p = this.phase;
    const stride = p / tau;
    const foreLead = this.homeStraight.leftLead(stride, true);
    const hindLead = this.homeStraight.leftLead(stride, false);
    const previousHind = this.homeStraight.leftLead(previous, false);
    const compression = Math.exp(-(((startTime - 0.145) / 0.105) ** 2));
    const thrust = Math.exp(-(((startTime - 0.37) / 0.135) ** 2));
    const landing = Math.exp(-(((startTime - 0.63) / 0.105) ** 2));
    this.strideRate = cadence;
    const elevation = gallopElevation(p, fraction, this.gaitSeed, cadence);
    this.body.rotation.x +=
      gallopRoll(p) * (1 - foreLead - hindLead) * (1 - launch) * THREE.MathUtils.smoothstep(s, 0.25, 1);
    const pitch = gallopPitch(p, fraction, this.gaitSeed);
    this.body.position.y = THREE.MathUtils.lerp(
      elevation,
      -0.18 * compression + 0.08 * thrust - 0.12 * landing,
      launch
    );
    this.body.rotation.z = THREE.MathUtils.lerp(pitch, 0.035 * compression + 0.13 * thrust - 0.089 * landing, launch);
    // Pivot about the barrel. The feet stay in track coordinates during
    // the transfer from the driving hindquarters to the forehand.
    this.body.position.x = HIP_HEIGHT * Math.sin(this.body.rotation.z);
    this.carriage.pose(p, s, this.riderFrame.effort, this.riderFrame.runOut ?? 0, pitch);
    // The first strides after leaving the stalls are still accelerating.
    // Hold the poll out through the transition to a speed-driven stride,
    // opening the angle under the jaw as the horse reaches.
    const extension = 0.14 * (1 - THREE.MathUtils.smootherstep(startTime, 0.84, 1.8)) * (1 - launch);
    // Leave the break and the calibrated photo-finish plane untouched.
    const freedom =
      (1 - this.finishAlignment) *
      THREE.MathUtils.smootherstep(startTime, 0.91, 1.8) *
      THREE.MathUtils.smoothstep(speed, WALK_MAX_SPEED, 13);
    this.carriage.balance(p, this.bank, this.body.rotation.x - this.bank, freedom);
    this.neck.rotation.set(
      0,
      this.carriage.neckYaw,
      THREE.MathUtils.lerp(this.carriage.neck, 0.94 - 0.35 * thrust - 0.2 * landing, launch) - extension
    );
    this.head.rotation.set(
      this.carriage.headRoll,
      this.carriage.headYaw,
      THREE.MathUtils.lerp(this.carriage.head, -1.62 + 0.41 * thrust + 0.13 * landing, launch) + extension
    );
    // Shift the weight over the feet before solving the legs. The actual
    // nose reaches the line on time, even if two runners nod out of phase.
    if (this.finishAlignment > 0) {
      const reach = noseProjection(this.body.rotation.z, this.neck.rotation.z, this.head.rotation.z);
      this.body.position.x = THREE.MathUtils.lerp(this.body.position.x, HORSE_NOSE_REACH - reach, this.finishAlignment);
    }
    const gait = this.gallop;
    const track =
      previousRaceTime >= 0 && this.lastRaceTime >= previousRaceTime && this.lastRaceTime - previousRaceTime <= 0.12;
    this.contacts.advance(this.root.position, this.root.rotation.y, track ? Math.max(0.1, speed) * dt : 0, launch > 0);
    for (const [index, leg] of this.legs.entries()) {
      const left = leg.front ? foreLead : hindLead;
      const lead = leg.hipZ < 0 ? left : 1 - left;
      const cycle = footCycle(stride, leg.front, lead);
      const wrapped = cycle - Math.floor(cycle);
      const stance = gait.sample(leg.front, lead, wrapped, speed, cadence, this.groundGrade);
      if (launch > 0) {
        const delay = (index % 2) * 0.048;
        launchPose(leg.front ? FORE_LAUNCH : HIND_LAUNCH, startTime - delay, this.launchTarget);
        gait.blendLaunch(this.launchTarget, launch, this.groundGrade);
        const toeOff = 0.382 + delay;
        if (!newRacePose && !leg.front && previousRaceTime < toeOff && startTime >= toeOff)
          this.hoofStrikes |= 1 << index;
      }
      if (!newRacePose && !leg.front && startTime > 0.82) {
        const before = footCycle(previous, false, leg.hipZ < 0 ? previousHind : 1 - previousHind);
        if (Math.floor(cycle - stance) > Math.floor(before - stance)) this.hoofStrikes |= 1 << index;
      }
      // During gathered suspension, hind feet pass just outside the
      // returning forefeet. Re-centre both before their next footfall.
      const sweep = leg.front ? 0 : 0.124 * THREE.MathUtils.smoothstep(gait.target.y, 0.012, 0.12);
      const z = leg.hipZ + Math.sign(leg.hipZ) * THREE.MathUtils.lerp(gait.lateral, sweep, launch);
      const drift = this.contacts.correct(index, leg.hipX, z, gait);
      leg.upper.position.z = z + drift;
      this.placeHoof(leg, gait.target.x, gait.target.y, gait.target.z, 1 - launch, launch);
    }
    this.hoofLandings = this.contacts.landings;
  }

  private poseEars(gallop = 0, attention?: StallAttention) {
    const ear = this.earPose;
    const straight = THREE.MathUtils.smootherstep(this.phase / (2 * Math.PI) - this.homeStraight.changeAt, 2, 15);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const turn = this.walking.active
        ? this.walking.ears[i]
        : gallop *
          gallopEarTurn(
            this.phase,
            this.spec.seed,
            side,
            this.riderFrame.effort,
            this.riderFrame.runOut ?? 0,
            straight
          );
      poseEar(
        ear,
        this.spec.seed,
        side,
        attention ? attention.ear(side, turn) : turn,
        attention?.tension(gallop) ?? gallop
      );
      this.ears.setMatrixAt(i, ear.matrix);
    }
    this.ears.instanceMatrix.needsUpdate = true;
  }

  /** 常歩。肩と腰を交互に持ち上げ、接地中の蹄を同じ場所に残す。 */
  private walk(dt: number, speed: number) {
    const walk = this.walking;
    this.phase += walk.advance(dt, speed, this.root.position, this.root.rotation.y);
    walk.pose(this.phase, this.idleTime);
    // Pitch around the barrel instead of swinging the entire body about
    // the floor. placeHoof inverts this translation when solving the legs.
    this.body.position.set(HIP_HEIGHT * Math.sin(walk.pitch), walk.rise, 0);
    this.body.rotation.z = walk.pitch;
    this.neck.rotation.set(0, walk.neckYaw, walk.neckPitch);
    this.head.rotation.set(0, walk.headYaw, walk.headPitch);
    this.poseEars();
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i],
        z = leg.hipZ;
      const foot = walk.foot(i, this.phase, leg.hipX, z);
      leg.upper.position.z = z + foot.lateral;
      this.placeHoof(leg, foot.reach, foot.lift, foot.pitch);
    }
  }

  private placeHoof(leg: Leg, reach: number, clearance: number, pitch: number, galloping = 0, launch = 0) {
    const gait = this.gallop;
    const flexion = gait.flexion * galloping;
    leg.load = gait.load * galloping;
    const shoe = leg.shoe;
    shoe.rotation.z = -flexion;
    articulateHoof(flexion, shoe.position);
    const worldX = leg.hipX + reach;
    const support = supportHoof(worldX, clearance, pitch, this.groundGrade, this.support);
    // Solve in the pitched body's local space after moving the target from
    // the rigid shoe up to the joint bearing the load.
    const pastern = support.pitch + flexion;
    const c = Math.cos(pastern),
      s = Math.sin(pastern);
    const bank = this.body.rotation.x;
    const ankleY = support.ankleY - this.body.position.y - s * shoe.position.x - c * shoe.position.y;
    // Undo the bank before the pitch. A planted hoof stays on its line
    // while a lifted cannon travels in the plane of the leaning body.
    const sinBank = Math.sin(bank),
      cosBank = Math.cos(bank);
    const lateral = leg.upper.position.z + clearance * sinBank;
    const worldY = ankleY * cosBank + lateral * sinBank;
    leg.upper.position.z = lateral * cosBank - ankleY * sinBank;
    const relativeX = worldX - this.body.position.x - c * shoe.position.x + s * shoe.position.y;
    const cos = Math.cos(this.body.rotation.z),
      sin = Math.sin(this.body.rotation.z);
    const x = relativeX * cos + worldY * sin,
      y = worldY * cos - relativeX * sin;
    const upperLength = UPPER_LENGTH,
      lowerLength = CANNON_LENGTH;
    leg.upper.position.x = leg.hipX + reach * 0.2;
    let dx = x - leg.upper.position.x;
    const maxReach = upperLength + lowerLength - 0.003;
    // A foreleg braces at the break. Let the chest drop between the
    // shoulder blades before folding the knee once it leaves the ground.
    const brace = leg.front ? 0.15 * launch * (1 - THREE.MathUtils.smoothstep(clearance, 0, 0.22)) : 0;
    leg.upper.position.y = Math.min(HIP_HEIGHT + brace, y + Math.sqrt(Math.max(0, maxReach * maxReach - dx * dx)));
    if (galloping > 0) {
      // Protract the elbow before the folded cannon opens. A gliding
      // shoulder lets the foreleg straighten under the load while the
      // reciprocal hind mechanism keeps a visible bend in the hock.
      const fold = Math.sin(Math.PI * gait.swing) ** 2;
      // When the hind foot trails the hip, open the hock behind the
      // pelvis. Keeping the same bend as in stance pulls the hock up
      // into the thigh and stretches the hamstring horizontally.
      const trailing = leg.front ? 0 : THREE.MathUtils.smootherstep(leg.hipX - x, 0.28, 1.16);
      const aimX =
        leg.hipX + reach * (leg.front ? 0.274 : 0.27) + fold * (leg.front ? 0.028 : -0.045) + 0.166 * trailing;
      const aimY = HIP_HEIGHT + fold * (leg.front ? 0.071 : -0.02) - 0.147 * trailing;
      const swing =
        THREE.MathUtils.smoothstep(gait.swing, leg.front ? 0 : 0.18, leg.front ? 0.25 : 0.58) *
        (1 - THREE.MathUtils.smoothstep(gait.swing, leg.front ? 0.474 : 0.61, leg.front ? 0.782 : 0.967));
      const extension = leg.front ? gait.carpalBend : hockBend(x - leg.hipX, trailing, gait.swing, gait.load);
      const full = Math.sqrt(upperLength ** 2 + lowerLength ** 2 + 2 * upperLength * lowerLength * Math.cos(extension));
      const distance = Math.hypot(aimX - x, aimY - y);
      // Smooth minimum keeps the hock from snapping at full extension.
      const deficit = full - distance;
      const length = full - swing * 0.5 * (deficit + Math.sqrt(deficit * deficit + 0.0016));
      const scale = length / Math.max(distance, 0.001);
      leg.upper.position.x = THREE.MathUtils.lerp(leg.upper.position.x, x + (aimX - x) * scale, galloping);
      leg.upper.position.y = THREE.MathUtils.lerp(leg.upper.position.y, y + (aimY - y) * scale, galloping);
      dx = x - leg.upper.position.x;
    }
    const dy = leg.upper.position.y - y;
    const cosBend = (dx * dx + dy * dy - upperLength ** 2 - lowerLength ** 2) / (2 * upperLength * lowerLength);
    const bend = (leg.front ? -1 : 1) * Math.acos(THREE.MathUtils.clamp(cosBend, -1, 1));
    const angle =
      Math.atan2(dx, dy) - Math.atan2(lowerLength * Math.sin(bend), upperLength + lowerLength * Math.cos(bend));
    // Incline the leg about the solved fetlock. Narrowing the foot track
    // must not pull the shoulder through the sternum or shorten the bones.
    const adduction = galloping * THREE.MathUtils.clamp(Math.atan2(leg.hipZ - leg.upper.position.z, dy), -0.17, 0.17);
    leg.upper.position.z += dy * Math.sin(adduction);
    leg.upper.position.y = y + dy * Math.cos(adduction);
    leg.upper.rotation.set(adduction, 0, angle);
    leg.lower.rotation.z = bend;
    // Counter the chain before applying the pastern pitch in track space,
    // so neither inside edge of the shoe is driven through the turf.
    leg.foot.quaternion
      .copy(this.body.quaternion)
      .multiply(leg.upper.quaternion)
      .multiply(leg.lower.quaternion)
      .conjugate();
    leg.foot.rotateZ(pastern);

    // Move the muscle over the ribs by a fraction of the elbow/stifle
    // travel. At a walk this bone reproduces the original skin transform.
    const shoulder = leg.shoulder;
    shoulder.position.copy(leg.upper.position);
    shoulder.position.z = THREE.MathUtils.lerp(shoulder.position.z, leg.hipZ, 0.72 * galloping);
    shoulder.rotation.z = angle;
    if (leg.front) {
      poseScapula(shoulder, leg.hipX, HIP_HEIGHT, bend, leg.load, galloping);
    } else {
      poseThigh(shoulder, leg.upper, leg.lower, leg.hipX, HIP_HEIGHT, galloping);
    }
  }

  // One draw for the four shoes, including the shadow pass. Build in
  // body space so an oblique finish camera sees exactly the same feet.
  private poseShoesAndShade() {
    this.coatUniforms.shade.setForehand(this.neck, this.head, this.legs[2].upper.position, this.legs[3].upper.position);
    for (let i = 0; i < this.legs.length; ++i) {
      const { upper, lower, foot, shoe } = this.legs[i];
      upper.updateMatrix();
      lower.updateMatrix();
      foot.updateMatrix();
      shoe.updateMatrix();
      this.shoeFrame.multiplyMatrices(upper.matrix, lower.matrix);
      this.coatUniforms.shade.setCannon(i, this.shoeFrame, foot.matrix);
      this.shoeFrame.multiply(foot.matrix).multiply(shoe.matrix);
      this.coatUniforms.shade.setHoof(i, this.shoeFrame);
      this.hooves.setMatrixAt(i, this.shoeFrame);
    }
    this.hooves.instanceMatrix.needsUpdate = true;
  }

  getUpperBodyPose(pose: UpperBodyPose) {
    pose.croup.copy(this.tail.mesh.position);
    pose.chest.copy(this.neck.position);
    pose.poll.copy(this.head.position).applyQuaternion(this.neck.quaternion).add(this.neck.position);
    pose.muzzle
      .set(0.65, 0, 0)
      .applyQuaternion(this.head.quaternion)
      .applyQuaternion(this.neck.quaternion)
      .add(pose.poll);
    if (this.rider) {
      pose.hips.copy(this.rider.hips);
      pose.helmet.set(0.076, 0.314, 0).applyQuaternion(this.rider.head.quaternion).add(this.rider.head.position);
    }
    this.tail.sampleSwitch(pose.switchMiddle, pose.switchEnd);
    for (const point of pose.points) point.applyQuaternion(this.body.quaternion).add(this.body.position);
  }

  /** 露光中の脚の軌跡。描画前なので matrixWorld に頼らず、解いた関節をそのまま使う。 */
  getLegPose(index: number, pose: LegPose) {
    const { foot, lower, upper } = this.legs[index];
    this.getHoofPosition(index, pose.sole, pose.joint);
    pose.root.copy(upper.position).applyQuaternion(this.body.quaternion).add(this.body.position);
    pose.fetlock
      .copy(foot.position)
      .applyQuaternion(lower.quaternion)
      .add(lower.position)
      .applyQuaternion(upper.quaternion)
      .applyQuaternion(this.body.quaternion)
      .add(pose.root);
  }

  /** 蹄跡の中心を馬のローカル座標で返す。接地を描画できなかった場合は蹄底の投影を使う。 */
  getFootprint(index: number, target: THREE.Vector3) {
    return this.contacts.footprint(index, target) ?? this.getHoofPosition(index, target);
  }

  /** 蹄底、前膝または飛節の中心、蹄先の向きを root のローカル座標で返す。 */
  getHoofPosition(index: number, target: THREE.Vector3, joint?: THREE.Vector3, axis?: THREE.Vector3): THREE.Vector3 {
    const { lower, upper } = this.legs[index];
    joint
      ?.copy(lower.position)
      .applyQuaternion(upper.quaternion)
      .add(upper.position)
      .applyQuaternion(this.body.quaternion)
      .add(this.body.position);
    this.hooves.getMatrixAt(index, this.shoeFrame);
    axis?.set(1, 0, 0).transformDirection(this.shoeFrame).applyQuaternion(this.body.quaternion);
    return target
      .set(SOLE_CENTER, -SOLE_DEPTH, 0)
      .applyMatrix4(this.shoeFrame)
      .applyQuaternion(this.body.quaternion)
      .add(this.body.position);
  }

  /** 騎手を乗せる / 降ろす（パドックでは騎乗合図まで鞍だけ） */
  setJockeyVisible(visible: boolean) {
    if (visible) this.mount();
    this.jockey.visible = visible;
    this.coatUniforms.shade.uMounted.value = visible;
    if (this.reins) this.reins.mesh.visible = visible;
    if (visible) {
      this.poseMountedRider();
      // prepareRace() draws its warm-up shots before the next frame is synced.
      this.reins?.settle();
    } else this.maneContact.pose(this.neck);
  }

  /** 引き手が歩く左側（−Z）のハミ環。綱が口を横切らない位置へ結ぶ。 */
  bridlePosition(out: THREE.Vector3) {
    return this.head.localToWorld(out.set(BIT_RING.x, BIT_RING.y - BIT_RING.radius, -BIT_RING.z));
  }

  setWind(world: THREE.Vector3) {
    this.tail.setWind(world, this.root.rotation.y);
    this.mane.setWind(world, this.root.rotation.y);
    if (this.jockey.visible) this.rider?.applyWind(this.riderFrame, world, this.root.rotation.y);
  }

  private updateTail(dt: number, speed: number, cut = false) {
    const croupHeight = this.tail.attachmentHeight(this.body.position.y, this.body.rotation.z);
    this.tail.update(dt, speed, this.phase, this.idleTime, cut, croupHeight, this.strideRate);
  }

  setTailAtCut(speed: number) {
    this.updateTail(0, speed, true);
  }

  /**
   * 毛並みの模様を体に貼りつけるため、描画直前（行列の更新後）に呼ぶ
   * @param seen どのカメラにも映らない馬は false。手綱の変形を、次に映るフレームまで省く
   */
  syncCoatSpace(camera?: THREE.PerspectiveCamera, viewportHeight = 720, seen = true) {
    this.seen = seen;
    // The straps lie on the neck of the frame before. Settle them first, since
    // the choice of the LOD below can change it.
    if (seen) this.reins?.settle();
    this.coatUniforms.pack.place(this.body, this.head, this.jockey.visible ? this.rider : undefined);
    const distance = camera?.position.distanceTo(this.root.position) ?? 1;
    const pixels = camera
      ? (1.3 * viewportHeight * camera.projectionMatrix.elements[5]) / Math.max(0.1, distance)
      : Infinity;
    this.skinDetail.setProjectedHeight(pixels);
    this.coatUniforms.uPoll.value = pollProfile(this.skinDetail.skin.geometry);
    this.coatUniforms.uRootInverse.value.copy(this.root.matrixWorld).invert();
  }

  /** Draw what this camera can resolve, instead of every triangle, until the end of the frame. */
  aimDetail(camera: THREE.Camera, viewportHeight: number, portrait = false) {
    this.middle.copy(this.root.position).y += RUNNER_HEIGHT;
    this.detail.aim(camera, viewportHeight, this.middle, portrait);
  }

  shadeBeside(other: HorseModel) {
    this.coatUniforms.pack.block(other.coatUniforms.pack);
  }

  /** Leave the runner out of every pass, the shadow map included. The name above it stays.
   * @param casting false to leave it out of the shadow map alone */
  setDrawn(drawn: boolean, casting = drawn) {
    // The renderer bounds the ears in the pose in which it first meets them, and
    // blends them in the order of those bounds. Being skipped must not delay that.
    if (!this.ears.boundingSphere) this.ears.computeBoundingSphere();
    this.body.visible = drawn;
    for (const mesh of this.casters) mesh.castShadow = casting;
  }

  /**
   * Draw the nearest runner first (rank 0), and its coat after the tack and the
   * rider covering it. The depth test then rejects the hidden part of the most
   * expensive shaders. The course and the sky follow, for the same reason.
   *
   * At the far turns many layers a few millimetres apart share one depth value,
   * and the last one drawn shows. So the tack and the clothes keep the order in
   * which their materials were made, and the hooves their turn after the ground
   * they stand on. Hair, ears and lenses blend, and are sorted on their own.
   */
  setDrawOrder(rank: number) {
    const { skin } = this.skinDetail;
    const first = (rank - MAX_HORSES) * DRAW_TURNS;
    const last = first + this.covers.length;
    if (skin.renderOrder === last) return;
    skin.renderOrder = last;
    this.covers.forEach((meshes, turn) => {
      for (const mesh of meshes) mesh.renderOrder = first + turn;
    });
  }

  /** 後脚の蹄のワールド座標（土煙用） */
  hindHoofWorld(target: THREE.Vector3) {
    return target.set(this.root.position.x - 0.7, 0.05, this.root.position.z);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.detail.dispose();
    for (const item of this.disposables) item.dispose();
  }
}
