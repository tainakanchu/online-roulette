import { Bone, Group, MathUtils, Quaternion, SkinnedMesh, Vector3 } from "three";
import { skirtContact } from "./newsSkirt";
import type { Person } from "./newsHead";

type Leg = { first: Bone; hinge: Bone; tip: Bone; start: Vector3 };
const { smoothstep } = MathUtils;

// 腿とともに接平面は動くが、腿の周上でどの角度から支えるかは型紙で決まる。
// 頂点別の補助オブジェクトを増やさず、毎フレーム計算したときの倍精度を保つ。
function hemProfile(points: { angle: number; weight: number }[]) {
  const { length } = points;
  const across = new Float64Array(length);
  const over = new Float64Array(length);
  const inset = new Float64Array(length);
  const slipEase = new Float64Array(length);
  const wrinkle = new Float64Array(length);
  const sideHang = new Float64Array(length);
  for (let k = 0; k < length; ++k) {
    const { angle } = points[k];
    const theta = (smoothstep(angle, 0.68, 1.57) * Math.PI) / 2;
    const valley = 1 - smoothstep(angle, 0, 0.54);
    const lateralEase = smoothstep(angle, 0.91, 1.42);
    across[k] = Math.sin(theta);
    over[k] = Math.cos(theta);
    inset[k] = 0.013 * valley + 0.012 * lateralEase;
    slipEase[k] = smoothstep(over[k], 0, 0.85);
    wrinkle[k] = smoothstep(angle, 0.36, 0.82);
    sideHang[k] = smoothstep(angle, 1.02, 1.53) * (1 - smoothstep(angle, 1.65, 2.21));
  }
  return { points, across, over, inset, slipEase, wrinkle, sideHang };
}

class Thigh {
  private readonly axis = new Vector3();
  private sin = 0;
  private cos = 1;
  private swing = 0;
  private flex = 0;
  private roll = 0;
  private lateral = 0;
  pressLift = 0;
  settle = 0;

  constructor(
    private readonly leg: Leg,
    private readonly radius: number,
    private readonly drape: number
  ) {}

  pose() {
    const { first, hinge } = this.leg;
    this.axis.copy(hinge.position).applyQuaternion(first.quaternion).normalize();
    // 腰を基準にした大腿軸。立位と着席だけで補間すると、立ち座りの途中で膝に刺さる。
    const a = Math.atan2(Math.max(0, this.axis.z), -this.axis.y);
    this.sin = Math.sin(a);
    this.cos = Math.cos(a);
    this.swing = this.axis.x;
    this.flex = smoothstep(this.sin, 0.15, 0.78);
    this.roll = smoothstep(this.sin, 0.38, 0.98);
    this.lateral = smoothstep(this.swing * Math.sign(this.leg.start.x), 0.18, 0.55);
    this.settle = 0.0086 * (1 - smoothstep(this.cos, 0.18, 0.254));
    this.pressLift = 0.01 * smoothstep(this.sin, 0.28, 0.55) * (1 - smoothstep(this.sin, 0.65, 0.91));
  }

  get bend() {
    return this.sin;
  }

  get sway() {
    return this.swing;
  }

  // 脚が横へ流れたときは前後の曲げ角だけで押し戻すと外側が折れる。
  // 大腿軸に垂直な丸みに沿って、前裾から脇裾まで余りを分散する。
  rollSide(point: Vector3, outer: number, weight: number) {
    const spread = this.lateral * weight;
    if (!spread) return;
    const origin = this.leg.start;
    const x = point.x - origin.x,
      y = point.y - origin.y,
      z = point.z - origin.z;
    const axis = this.axis;
    const distance = Math.max(0, axis.x * x + axis.y * y + axis.z * z);
    const dx = x - distance * axis.x,
      dy = y - distance * axis.y,
      dz = z - distance * axis.z;
    const radius = Math.hypot(dx, dy, dz);
    const overlap = this.radius + outer - 0.046 * distance - radius;
    const ease = (0.5 * (overlap + Math.hypot(overlap, 0.022)) * spread) / Math.max(radius, 0.025);
    // 余った丈は重力で脇に落ちる。横と同じだけ上へ押すと裾が水平に跳ねる。
    point.x += 0.89 * dx * ease;
    point.y += 0.38 * dy * ease;
    point.z += 0.83 * dz * ease;
  }

  // 太ももの外周まで押し出し、余った丈を膝の方向に逃がす。
  project(point: Vector3, outer: number, side: number, hem: ReturnType<typeof hemProfile>, k: number) {
    const { sin, cos, flex } = this;
    // 直立時まで腰の後ろを大腿前面に投影すると、背面の裾が逆に開く。
    if (!flex) return;
    const { angle, weight } = hem.points[k];
    const across = hem.across[k],
      over = hem.over[k];
    const origin = this.leg.start;
    const deltaY = point.y - origin.y;
    const deltaZ = point.z - origin.z;
    const axial = Math.max(0, deltaZ * sin - deltaY * cos);
    const height = deltaY * sin + deltaZ * cos;
    const lateral = (point.x - origin.x - this.swing * axial) * side;
    const radius = this.radius + outer - 0.046 * axial - hem.inset[k] * sin;
    const overlap = radius - height * over - lateral * across;
    const push = 0.5 * (overlap + Math.hypot(overlap, 0.012)) * weight * flex;
    const slip = push * this.drape * over * sin * hem.slipEase[k];
    // 接平面まで押すだけでは脇に余った布が水平に飛び出す。太ももの
    // 丸みに沿って重力で落ちる分を、円弧からの距離で決める。
    const x = Math.max(0, lateral + push * across);
    const h = height + push * over;
    const roll = this.roll * smoothstep(push, 0, 0.045) * weight;
    // 巻き込みがない姿勢でも、腿に沿った押し戻しと布の滑りは残す。
    let tuck = 0,
      crease = 0;
    if (roll) {
      const distance = x ? Math.hypot(x, h) : Math.abs(h);
      const slack = Math.max(0, distance - radius + 0.043 * slip);
      tuck = (roll * slack) / (radius + slack);
      if (hem.wrinkle[k]) crease = 0.0028 * Math.sin(82 * slip + 4.5 * angle + side) * roll * hem.wrinkle[k];
    }
    const rise = over * push - h * tuck + crease;
    const hang = hem.sideHang[k] * (1 - smoothstep(deltaY, -0.05, 0.085)) * sin * flex;
    point.x += side * (across * push - x * tuck - 0.019 * hang);
    point.y += rise * sin - slip * cos - 0.021 * hang;
    point.z += rise * cos + slip * sin;
  }
}

// 前裾も一緒に下げると、腿の上で離した身頃が再びズボンを横切る。
// 試着の椅子に近い背面だけを扱い、本番で引く椅子には追従させない。
function jacketTail(mesh: SkinnedMesh, hip: Vector3) {
  const { position, restPosition: rest } = mesh.geometry.attributes;
  const pelvis = mesh.skeleton.getBoneByName("Pelvis")!;
  const samples = [];
  for (let i = 0; i < rest.count; ++i) {
    const x = rest.getX(i);
    const y = rest.getY(i) - hip.y + 0.063;
    const z = rest.getZ(i);
    const rear = y < 0.154 && z < 0.016;
    if (!rear) continue;
    const back = smoothstep(-z, 0.044, 0.101);
    const lower = smoothstep(-z, -0.005, 0.097) * (1 - smoothstep(y, 0, 0.154));
    const flank = smoothstep(-z, -0.016, 0.038) * (1 - smoothstep(-z, 0.082, 0.139));
    const roll = flank * smoothstep(y, 0.001, 0.02);
    // 試着の座面は荷重中心が5mmずれている。両脇を同じ高さにすると一方だけ浮く。
    const depth = (x < 0 ? 0.0038 : 0.0024) * smoothstep(Math.abs(x), 0.086, 0.149);
    const pressed = depth + 0.0014 * (1 - smoothstep(-z, 0.029, 0.062));
    const drop = lower * (0.016 + pressed);
    // 接点だけを支えると次の頂点列まで座面に潰れる。余る丈を脇へ返し、折れの上まで支える。
    const lip = flank * (1 - smoothstep(y, 0.001, 0.017));
    const support = 0.48 - pressed + Math.min(y, 0.048) - 0.004 * smoothstep(y, 0.001, 0.024) + 0.0009 * lip;
    // まっすぐ下に伸ばすだけでは裾が板状になる。脇に余る丈を斜めの折れに逃がす。
    const edge = y + 0.42 * (z + 0.041) + 0.004 * Math.sin(x * 57);
    const fold = Math.exp(-(((edge - 0.026) / 0.015) ** 2)) - 0.78 * Math.exp(-(((edge - 0.047) / 0.017) ** 2));
    const gather = back * 0.006 * (1 - smoothstep(y, 0.008, 0.062)) - 0.0028 * roll * fold - 0.0038 * lip;
    samples.push({ i, drop, support, dx: -gather * (x / 0.179), dz: -gather * (z / 0.15) });
  }
  const vertices = samples;
  return (hasChair: boolean) => {
    if (!hasChair) return;
    const load = 1 - smoothstep(pelvis.position.y - hip.y, 0, 0.048);
    if (!load) return;
    for (const { i, drop, support, dx, dz } of vertices) {
      const y = position.getY(i);
      const fall = Math.min(drop, y - support);
      position.setXYZ(i, position.getX(i) + load * dx, y - load * fall, position.getZ(i) + load * dz);
    }
  };
}

export class LapContact {
  private readonly legs: Thigh[];
  private readonly panels: ((hasChair: boolean) => void)[] = [];

  constructor(body: Group, role: Person, legs: Leg[]) {
    const crew = role === "AD";
    const radius = role === "AnchorF" ? 0.094 : crew ? 0.102 : 0.098;
    this.legs = legs.map(leg => new Thigh(leg, radius, crew ? 0.47 : 0.68));
    const hip = legs[0].start.clone().lerp(legs[1].start, 0.5);
    for (const mesh of body.children) {
      if (!(mesh instanceof SkinnedMesh)) continue;
      if (mesh.name === "Skirt") {
        this.panels.push(skirtContact(mesh, legs, hip));
        continue;
      }
      const jacket = mesh.name === "SuitM" || mesh.name === "JacketF";
      const tucked = mesh.name === "Shirt";
      const split = mesh.name === "SuitM";
      const layer = tucked || jacket || ["Blouse", "StaffShirt"].includes(mesh.name);
      if (!layer) continue;
      const { position, restPosition: rest, skinWeight, _cloth: cut } = mesh.geometry.attributes;
      // スラックスの上腿には生地のゆとりとプレス線の高さが加わる。
      const gap = split ? 0.0195 : jacket ? 0.013 : crew ? 0.0075 : 0;
      const samples = [];
      const p = new Vector3();
      for (let i = 0; i < rest.count; i++) {
        p.fromBufferAttribute(rest, i);
        const x = p.x - hip.x,
          y = p.y - hip.y,
          z = p.z - hip.z;
        const width = crew ? 0.168 : 0.154;
        const angle = Math.atan2(Math.abs(x) / width, (z - (crew ? 0.026 : -0.014)) / 0.112);
        // ウエストより下のシャツ裾まで腿に沿わせると、膝を上げるたびにズボンの表へ抜ける。
        const free = tucked ? smoothstep(y, 0.054, 0.115) : 1;
        const weight = free * (1 - smoothstep(y, 0.1, 0.182)) * (1 - smoothstep(angle, 1.54, 2.21));
        const hem = weight > 0 && z < 0.235;
        if (!hem) continue;
        const offset = gap - 0.004 * (cut?.getW(i) ?? 0);
        // ひざを前に振る途中はセンタープレスの山が腿より先に前裾へ届く。
        const crease = split ? (1 - smoothstep(y, -0.041, 0.066)) * (1 - smoothstep(angle, 0.95, 1.52)) : 0;
        const flank = split ? smoothstep(angle, 0.18, 0.76) * weight : 0;
        const press = split ? 1 - smoothstep(angle, 0.6, 1.0) : 0;
        const drop = split ? flank * (1 - smoothstep(y, -0.044, 0.066)) : 0;
        const corner = crew ? Math.exp(-(((angle - 1.085) / 0.143) ** 2)) * (1 - smoothstep(y, -0.032, 0.053)) : 0;
        samples.push({ i, offset, x, angle, weight, crease, flank, press, drop, corner, spine: skinWeight.getY(i) });
      }
      const seam = new Vector3();
      const vertices = samples;
      const profile = hemProfile(vertices);
      const turned = new Vector3();
      // 裾にも胴のウェイトがある。スキニング後の布を押し出し、補正を元の座標へ戻す。
      this.panels.push(() => {
        // 横へ踏み出すと片膝が反対側の前裾まで届く。固定の中心線を使うと、
        // 両膝が同じ側を向いた瞬間に外側のパネルだけが腿を突き抜ける。
        const sway = split ? (this.legs[0].sway + this.legs[1].sway) * 0.5 : 0;
        const transition = split ? 0.058 + 0.052 * Math.abs(sway) : 0.045;
        // 座りきると腕を膝に置き、上腿の前身頃がプレス線を押さえる。
        // 途中から押さえ込むと、まだ上がってくる太腿を裾が突き抜ける。
        const [right, leftLeg] = this.legs;
        const rightRest = split ? right.settle : 0;
        const leftRest = split ? leftLeg.settle : 0;
        const drift = smoothstep(Math.abs(sway), 0.182, 0.53);
        const seated = crew ? 0.009 * smoothstep(Math.min(right.bend, leftLeg.bend), 0.78, 0.965) : 0;
        for (let k = 0; k < vertices.length; k++) {
          const { i, offset, x, crease, flank, press, drop, corner, spine } = vertices[k];
          p.fromBufferAttribute(position, i);
          if (spine) {
            turned.copy(p).sub(hip).applyQuaternion(this.rotation).add(hip);
            p.lerp(turned, spine);
          }
          // 両脚が前後にずれる姿勢でも、中心線で折れ線が生じないようにする。
          const mid = sway * Math.max(0, p.z - hip.z) * 1.83;
          const left = smoothstep(x - mid, -transition, transition);
          if (left < 1) {
            seam.copy(p);
            right.project(seam, offset - rightRest * press + crease * right.pressLift, -1, profile, k);
          }
          if (left > 0) leftLeg.project(p, offset - leftRest * press + crease * leftLeg.pressLift, 1, profile, k);
          if (left < 1) p.lerp(seam, 1 - left);
          if (flank) this.legs[x < 0 ? 0 : 1].rollSide(p, offset, flank);
          // 両脚を同じ方向へ払ったとき、支持を失った側は腿に捕まらず
          // 下へ落ちる。両側を同じだけ広げると後ろの裾が角張って浮く。
          const free = drop > 0 && x * sway < 0;
          if (free) {
            const fall = drift * drop;
            p.x -= Math.sign(x) * 0.021 * fall;
            p.y -= 0.009 * fall;
            p.z -= 0.007 * fall;
          }
          // 両腿に支えられたポロシャツは端だけが横へ余る。
          // 腰まで押さえるとベルトに跡が出るため、裾に向けて内側に返す。
          const fold = corner * seated;
          if (fold) {
            p.x -= Math.sign(x) * fold;
            p.y -= 0.34 * fold;
            p.z -= 0.18 * fold;
          }
          if (spine) {
            turned.copy(p).sub(hip).applyQuaternion(this.undo).add(hip);
            p.lerp(turned, spine);
          }
          position.setXYZ(i, p.x, p.y, p.z);
        }
        position.needsUpdate = true;
      });
      if (split) this.panels.push(jacketTail(mesh, hip));
    }
  }
  private readonly rotation = new Quaternion();
  private readonly undo = new Quaternion();

  apply(torso: Bone, hasChair = false) {
    this.rotation.copy(torso.quaternion);
    this.undo.copy(torso.quaternion).invert();
    for (const leg of this.legs) leg.pose();
    for (const apply of this.panels) apply(hasChair);
  }
}
