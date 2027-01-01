import { neutral, type NewsPose } from "./newsActions";
import { NewsSkeleton } from "./newsSkeleton";
import { assemble, complete } from "./newsAssembly";
import { NewsCueCard, type CueCardText } from "./newsCueCard";
import { ClothClock } from "./newsClothClock";
import { NewsDynamics } from "./newsDynamics";
import { NewsTissue } from "./newsTissue";
import * as THREE from "three";
import type { Direction } from "./newsDirection";
import { newsCast } from "./newsCast";
import { handCloth } from "./newsHandCloth";
import { stillAir, type NewsWind } from "./newsWind";
import { dressBody, pinToLapel, type CastAssets } from "./newsWardrobe";
import { blinkWeight, NewsHead, type PersonMaterial } from "./newsHead";

export type AnchorRole = "main" | "sub";

const PREFIX = { main: "AnchorM", sub: "AnchorF" } as const;

/** 決定的な乱数（キャスターごとにしゃべりの癖とまばたきの間隔を変える） */
const createRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

function* fitAnchor(files: CastAssets, role: AnchorRole, material: PersonMaterial) {
  const person = PREFIX[role];
  const body = new THREE.Group();
  const origin = dressBody(files, person, body, material);
  yield;
  const head = yield* assemble(defer => new NewsHead(files, person, origin, material, defer));
  yield;
  const dynamics = yield* assemble(defer => new NewsDynamics(person, body, head, defer));
  const followLapel = pinToLapel(body, files.equipment);
  yield;
  const rig = yield* assemble(defer => new NewsSkeleton(files, person, body, head, undefined, defer));
  yield;
  const tissue = new NewsTissue(body, person);
  return { origin, body, head, dynamics, followLapel, rig, tissue };
}

export class NewsAnchor {
  readonly group = new THREE.Group();
  private readonly head: NewsHead;
  private readonly card: NewsCueCard;
  private readonly dynamics: NewsDynamics;
  readonly clothClock: ClothClock;
  private readonly tissue: NewsTissue;
  private readonly rig: NewsSkeleton;
  private readonly followLapel: () => void;
  private readonly handCloth?: ReturnType<typeof handCloth>;
  private readonly body: THREE.Group;
  private readonly random: () => number;
  private speaking = false;
  /** 口の開き 0..1 */
  private open = 0;
  private syllablePhase = 0;
  private readonly performance: (typeof newsCast)["AnchorM" | "AnchorF"]["performance"];
  private syllableAmp = 0.8;
  private pauseUntil = 0;
  private nextBlinkAt = 1.5;
  private blinkStart = -1;
  /** 顔を向けたい方向（ラジアン。+ は自分から見て左 = 画面の右） */
  private targetYaw = 0;
  private yaw = 0;
  private nod = 0;
  private nodVelocity = 0;
  private time = 0;

  static *assemble(files: CastAssets, role: AnchorRole, material: PersonMaterial) {
    const fitted = yield* fitAnchor(files, role, material);
    return new NewsAnchor(files, role, material, fitted);
  }

  constructor(
    files: CastAssets,
    readonly role: AnchorRole,
    material: PersonMaterial,
    fitted = complete(fitAnchor(files, role, material))
  ) {
    const person = PREFIX[role];
    this.clothClock = new ClothClock(role === "sub");
    this.performance = newsCast[person].performance;
    this.random = createRandom(this.performance.seed);
    this.nextBlinkAt = role === "main" ? 1.51 : 2.67;
    this.group.name = person;
    this.body = fitted.body;
    this.head = fitted.head;
    this.dynamics = fitted.dynamics;
    this.followLapel = fitted.followLapel;
    this.rig = fitted.rig;
    this.tissue = fitted.tissue;
    const skirted = role === "sub";
    if (skirted) this.handCloth = handCloth(this.body);
    this.card = new NewsCueCard(files, person, material);
    this.body.add(this.card);
    this.group.position.copy(fitted.origin);
    this.group.add(this.body);
  }

  setCard(text: CueCardText) {
    this.card.setText(text);
  }

  /** 話し始める / 話し終える。話し始めにうなずく */
  setSpeaking(speaking: boolean) {
    if (speaking && !this.speaking) {
      this.nodVelocity += 0.5;
      this.pauseUntil = this.time + 0.12;
    }
    this.speaking = speaking;
  }

  /** 顔を向ける方向（ラジアン）。0 で正面のカメラ */
  setLook(yaw: number) {
    this.targetYaw = yaw;
  }

  resume() {
    this.clothClock.reset();
    this.dynamics.resume();
    this.tissue.resume();
  }

  update(dt: number, pose: NewsPose = neutral, wind: NewsWind = stillAir, direction?: Direction) {
    this.time += dt;
    const delivery = direction?.voice;
    if (delivery) this.open = delivery.jaw;
    else this.updateMouth(dt);
    this.updateBlink();

    // うなずきは減衰するバネ。話している間は文の区切りで小さくうなずく
    // Analytic damped spring. A delayed rendering frame cannot inject energy into the motion.
    const damping = 4.5;
    const frequency = Math.sqrt(60 - damping * damping);
    const decay = Math.exp(-damping * dt);
    const sine = Math.sin(frequency * dt),
      cosine = Math.cos(frequency * dt);
    const displacement = this.nod;
    const velocity = this.nodVelocity;
    this.nod = decay * (displacement * cosine + ((velocity + damping * displacement) / frequency) * sine);
    this.nodVelocity = decay * (velocity * cosine - ((60 * displacement + damping * velocity) / frequency) * sine);
    this.yaw += (this.targetYaw - this.yaw) * (1 - Math.exp(-dt * 3.5));
    const t = this.time;
    const idle = this.role === "main" ? 0 : 1.7;
    // 藤沢のTポーズは元動画の目尻・頬・口角が約2度右上がり。回転中も頭の傾きを保つ。
    const holdReferencePose = this.role === "sub" && pose.tpose;
    if (holdReferencePose) {
      this.head.rotation.set(pose.pitch, pose.yaw, pose.roll ?? 0.036, "YXZ");
    } else {
      // 話している間は頭が少し動く。聞いている間はほとんど動かない。
      const talk = this.speaking ? 1 : 0.35;
      this.head.rotation.set(
        pose.pitch + (direction?.pitch ?? 0) + this.nod * 0.12 + Math.sin(t * 1.9 + idle) * 0.012 * talk,
        pose.yaw + (direction?.yaw ?? this.yaw) + Math.sin(t * 0.7 + idle) * 0.02 * talk,
        (direction?.roll ?? 0) + Math.sin(t * 0.53 + idle) * 0.012,
        "YXZ"
      );
    }
    // 呼吸で胸がわずかに上下する
    const breath = Math.sin(t * this.performance.breathRate + idle);
    const holding = !!pose.holdCard && !pose.dance && !pose.tpose && !this.card.userData.releaseGrip;
    this.card.visible = holding;
    if (holding) {
      const sub = this.role === "sub";
      const height = (sub ? 0.921 : 0.965) - 0.029 * pose.cue + 0.003 * breath;
      this.card.position.set(0, height, (sub ? 0.39 : 0.405) - 0.017 * pose.cue);
      this.card.move(dt, t, pose.cue);
    }
    this.rig.update(breath, pose, holding ? this.card : undefined);
    const step = this.clothClock.sample(dt, pose, wind, holding);
    const simulate = step !== undefined;
    if (simulate) {
      const detail = this.clothClock.detail;
      const follow = detail === "follow";
      if (!follow) this.tissue.update(step);
      this.dynamics.update(step, breath, pose.raise + pose.reach, wind, follow);
      this.handCloth?.(pose, wind.speed);
      this.rig.settleHem(detail);
    }
    this.followLapel();
    const blink = holdReferencePose ? 0 : blinkWeight(t - this.blinkStart);
    const gaze = pose.yaw + this.targetYaw - this.yaw + this.performance.glance * Math.sin(2.3 * t + idle);
    if (direction?.camera && !holding) {
      this.head.lookToCamera(
        direction.camera,
        direction.lookAway,
        direction.gazeYaw,
        direction.gazeDown - direction.reading * direction.lookAway * 0.101 + pose.down * 0.145,
        this.head.rotation.y + pose.turn
      );
    } else this.head.setGaze(holdReferencePose ? 0 : gaze, pose.down + (holding ? 0.64 * pose.cue : 0));
    const [speech, closure, cornerLift] = pose.dance?.expression ?? [];
    const talking = this.speaking && !pose.dance;
    const vowels = Math.sin(t * 7.6 + idle) * 0.53 + Math.sin(t * 11.2 + idle) * 0.36;
    // 原稿では視線とともに眉を寄せ、カメラに戻ってから口角を上げる。
    // 放送中の瞬きを重ねると、同じ振付でも再生開始位置によって目が閉じる。
    const reading = Math.max(direction?.reading ?? 0, THREE.MathUtils.smoothstep(pose.down, 0.08, 0.58));
    const attention = THREE.MathUtils.smoothstep(Math.sin(1.42 * t + idle), -0.76, 0.96);
    const warmth = (this.role === "main" ? 0.36 : 0.49) * attention;
    const relaxed = pose.tpose ? 0 : (1 - reading) * (warmth + 0.34 * pose.raise + (direction?.smile ?? 0));
    const emphasis = talking ? 0.13 + 0.18 * Math.sin(t * 3.06 + idle) : 0;
    const stretch = delivery?.cheek ?? 0;
    const smile = cornerLift ?? relaxed * (1 - (delivery ? 0.51 : 0.43) * this.open) + 0.163 * stretch;
    const lowered = (direction?.soften ?? 0) * 0.46;
    // GNM の Cheek は頬骨の上で終わり、まぶたの自由縁には作用しない。
    // 下瞼を持ち上げる成分は発音の強さと微笑みの両方に合わせる。
    const expressive = delivery && this.role === "sub";
    const phrase = direction?.stress ?? 0;
    const pause = direction?.pause ?? 0;
    const lowerLid = expressive
      ? 0.28 * relaxed + 0.13 * this.open + 0.24 * stretch + 0.25 * phrase + 0.68 * pause
      : undefined;
    const eyebrow = emphasis + 0.23 * relaxed - 0.44 * reading + 0.345 * phrase - 0.12 * pause;
    this.head.setExpression(speech ?? this.open, closure ?? Math.max(blink, lowered, 0.068 * pause), smile, {
      lips: delivery?.lips ?? (pose.dance ? 0 : vowels * Math.min(1, this.open * 1.55)),
      reveal: delivery?.teeth,
      tongue: delivery?.tongue,
      tighten: lowerLid,
      cheek: 0.8 * (cornerLift ?? relaxed) + stretch,
      brows: pose.dance ? 0.27 * smile + 0.19 * (speech ?? 0) : eyebrow,
    });
  }

  /**
   * 口の動き。1 音節ごとに開いて閉じ、音節ごとに開きの大きさを変え、ときどき息継ぎで止まる
   */
  private updateMouth(dt: number) {
    let target = 0;
    if (this.speaking && this.time >= this.pauseUntil) {
      this.syllablePhase += dt * this.performance.speechRate;
      if (this.syllablePhase >= 1) {
        this.syllablePhase %= 1;
        this.syllableAmp = 0.35 + this.random() * 0.65;
        // 息継ぎ（読点・句点）
        if (this.random() < 0.1) {
          this.pauseUntil = this.time + 0.18 + this.random() * 0.25;
          this.nodVelocity += 0.25;
        }
      }
      target = this.syllableAmp * Math.pow(Math.sin(this.syllablePhase * Math.PI), 0.8);
    }
    this.open += (target - this.open) * (1 - Math.exp(-dt * 28));
  }

  private updateBlink() {
    if (this.time >= this.nextBlinkAt) {
      this.blinkStart = this.time;
      // ときどき 2 回続けてまばたきする
      const twice = this.random() < 0.15;
      this.nextBlinkAt = this.time + (twice ? 0.28 : this.performance.blinkInterval + (this.random() - 0.5) * 2.9);
    }
  }

  dispose() {
    this.rig.dispose();
    this.card.dispose();
    this.group.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  }
}
