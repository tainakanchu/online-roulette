import { neutral, type NewsPose } from "./newsActions";
import { NewsSkeleton } from "./newsSkeleton";
import { assemble, complete } from "./newsAssembly";
import { ClothClock } from "./newsClothClock";
import { NewsDynamics } from "./newsDynamics";
import { bindRadioContact, bindStrapShadow } from "./newsEquipment";
import { NewsTissue } from "./newsTissue";
import * as THREE from "three";
import { newsCast } from "./newsCast";
import { stillAir, type NewsWind } from "./newsWind";
import { dressBody, type CastAssets } from "./newsWardrobe";
import { blinkWeight, NewsHead, type PersonMaterial } from "./newsHead";
import { NewsCueCard, type CueCardText } from "./newsCueCard";

function* fitCrew(files: CastAssets, material: PersonMaterial) {
  const group = new THREE.Group();
  const origin = dressBody(files, "AD", group, material);
  group.name = "AD";
  yield;
  bindStrapShadow(group);
  yield;
  const head = yield* assemble(defer => new NewsHead(files, "AD", origin, material, defer));
  yield;
  const dynamics = yield* assemble(defer => new NewsDynamics("AD", group, head, defer));
  const card = new NewsCueCard(files, "AD", material);
  card.position.copy(card.restOrigin).sub(origin);
  group.add(card);
  yield;
  const rig = yield* assemble(defer => new NewsSkeleton(files, "AD", group, head, card, defer));
  yield;
  const seatRadio = bindRadioContact(group);
  yield;
  const tissue = new NewsTissue(group, "AD");
  return { group, head, dynamics, card, rig, seatRadio, tissue };
}

export class NewsCrew {
  readonly group: THREE.Group;
  private readonly head: NewsHead;
  private readonly dynamics: NewsDynamics;
  readonly clothClock = new ClothClock(false);
  private readonly tissue: NewsTissue;
  private readonly rig: NewsSkeleton;
  private readonly card: NewsCueCard;
  private readonly seatRadio?: (dt: number) => void;
  private readonly cardHeight: number;
  private time = 0;

  static *assemble(files: CastAssets, material: PersonMaterial) {
    const fitted = yield* fitCrew(files, material);
    return new NewsCrew(files, material, fitted);
  }

  constructor(files: CastAssets, material: PersonMaterial, fitted = complete(fitCrew(files, material))) {
    this.group = fitted.group;
    this.head = fitted.head;
    this.dynamics = fitted.dynamics;
    this.card = fitted.card;
    this.cardHeight = this.card.position.y - 0.038;
    this.rig = fitted.rig;
    this.seatRadio = fitted.seatRadio;
    this.tissue = fitted.tissue;
  }

  /** カンペに書くこと。変わったときだけ描き直し、めくった勢いで少し揺らす */
  setCard(text: CueCardText) {
    this.card.setText(text);
  }

  resume() {
    this.clothClock.reset();
    this.dynamics.resume();
    this.tissue.resume();
  }

  update(dt: number, pose: NewsPose = neutral, wind: NewsWind = stillAir) {
    this.time += dt;
    const t = this.time;
    const performance = newsCast.AD.performance;
    // キャスターの方を見ながら、時計（番組の残り）を気にして少し体を揺らす
    this.head.rotation.set(pose.pitch + Math.sin(t * 0.9) * 0.03, pose.yaw + Math.sin(t * 0.4) * 0.08, 0);
    const blink = blinkWeight((t + 0.85) % performance.blinkInterval);
    this.head.setGaze(pose.yaw - performance.glance * Math.sin(0.9 * t), pose.down + pose.cue);
    const [speech, closure, cornerLift] = pose.dance?.expression ?? [];
    const smile = cornerLift ?? 0.54 * pose.raise;
    const brows = pose.dance ? 0.31 * smile : 0.33 * pose.raise - 0.66 * pose.cue;
    this.head.setExpression(speech ?? 0, closure ?? blink, smile, { brows });
    const shake = this.card.move(dt, t, pose.cue, pose.raise);
    const breath = Math.sin(t * performance.breathRate);
    this.card.position.y = this.cardHeight + Math.sin(t * 1.1) * 0.004 - 0.146 * pose.cue - 0.066 * pose.raise;
    this.card.visible = !pose.dance;
    this.rig.update(breath, pose);
    const step = this.clothClock.sample(dt, pose, wind, this.card.visible);
    const simulate = step !== undefined;
    if (simulate) {
      const detail = this.clothClock.detail;
      const follow = detail === "follow";
      if (!follow) this.tissue.update(step);
      this.dynamics.update(step, breath, shake + pose.raise + pose.cue, wind, follow);
      this.rig.settleHem(detail);
    }
    this.seatRadio?.(dt);
  }

  dispose() {
    this.rig.dispose();
    this.card.dispose();
    this.group.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  }
}
