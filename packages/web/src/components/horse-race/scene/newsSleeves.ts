import { complete, type Schedule } from "./newsAssembly";
import { Bone, BufferAttribute, Group, MathUtils, Matrix4, Quaternion, SkinnedMesh, Vector3 } from "three";
import { crewShoulderRetraction } from "./newsCrewArm";
import type { TissueState } from "./newsTissue";

interface Arm {
  first: Bone;
  hinge: Bone;
  tip: Bone;
  start: Vector3;
  deskRest: number;
}

const { smoothstep } = MathUtils;

// 折り返した側だけ細い溝を作り、引っ張られた側の生地は広くなだらかに戻す。
function pleat(distance: number) {
  return Math.exp(-((distance + 0.94) ** 2)) - 0.64 * Math.exp(-(((distance - 0.56) / 0.74) ** 2));
}

// 袖付けの折り返し。縫い目からの距離と折り山の高さ（m）。
// 半径を増やすだけでは布の両面が離れ、肩パッドのように膨らむ。
const shoulderPleat = [
  [-0.0134, 0.00157],
  [-0.01, 0.00334],
  [-0.00579, 0.0052],
  [-0.00152, 0.00591],
  [0.00178, 0.00544],
  [0.00383, 0.00316],
  [0.00251, 0.00125],
] as const;

// 前からは細い縦のひだ、真横からは滑らかな弧になる。半径だけを周期的に
// 変えると輪郭が歯形になるため、余った長さは周方向にも寄せておく。
function sleeveTuck(row: number, phi: number, sign: number) {
  const section = shoulderPleat[row - 4];
  if (!section) return;
  const [run, rise] = section;
  const phase = 11 * phi + 0.91 * Math.sin(4 * phi + 0.39 * sign) + 0.53 * Math.cos(3 * phi) + 0.56 * sign;
  const ripple = Math.sin(phase) - 0.29 * Math.cos(7 * phi - 0.26 * sign);
  return {
    axial: run + 0.006 + (0.00052 + 0.125 * rise) * ripple,
    pinch: 0.12 * rise * Math.cos(phase + 0.34 * (row - 7)),
    side: rise * (0.892 + 0.103 * ripple),
    lift: rise * (0.108 - 0.083 * ripple),
  };
}

// 前腕の座標で手首近くの皮膚を計測する。手のひら全体を当たり判定に
// 含めると、指を曲げるだけで袖口まで膨らむ。
function wristContact(mesh: SkinnedMesh, fit: Lift, blouse: boolean, shirt: boolean) {
  const { arm, facing, opening } = fit;
  const { position, skinIndex, skinWeight, uv1, palmMap } = mesh.geometry.attributes;
  const { bones, boneInverses } = mesh.skeleton;
  const end = arm.start.clone().add(arm.hinge.position).add(arm.tip.position);
  const direction = arm.tip.position.clone().normalize();
  const p = new Vector3(),
    second = new Vector3(),
    inverse = new Matrix4();
  const palette = new Map<number, Matrix4>();
  const transform = (i: number) => {
    const matrix = palette.get(i) ?? new Matrix4();
    palette.set(i, matrix);
    return matrix;
  };
  const samples: {
    original: Vector3;
    first: Matrix4;
    last: Matrix4;
    weight: number;
    contact: boolean;
    inset?: Vector3;
  }[] = [];
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const same = (uv1.getX(i) || p.x) * arm.start.x > 0;
    const t = uv1.getY(i);
    // ブラウスとメンズの手首では、手のひらへ切り替わる断面が異なる。
    const band = shirt ? t >= 0.949 && t <= 0.972 : t >= 0.848 && t <= 0.86;
    const underCuff = (shirt || blouse) && same && uv1.getX(i) === 0 && band;
    const contact = same && p.distanceToSquared(end) <= 0.078 ** 2;
    // 母指球の先まで拾うと指を曲げただけで白いカフスがジャケットを突き抜ける。
    // ブラウスの表は返しより手首側にあるため、同じ前腕の断面では支えられない。
    const heel = shirt && same && Math.abs(uv1.getX(i)) === 1 && palmMap.getY(i) <= (palmMap.getX(i) < -8 ? 23 : 14);
    const lip = heel || (blouse && same && uv1.getX(i) === 0 && t >= 0.9 && t <= 0.924);
    const skip = !underCuff && !contact && !lip;
    if (skip) continue;
    const inset = underCuff || lip ? new Vector3() : undefined;
    if (inset) (lip ? opening : facing).push(inset);
    samples.push({
      original: p.clone(),
      first: transform(skinIndex.getX(i)),
      last: transform(skinIndex.getY(i)),
      weight: skinWeight.getY(i),
      contact,
      inset,
    });
  }
  return () => {
    arm.hinge.updateWorldMatrix(true, true);
    inverse.copy(arm.hinge.matrixWorld).invert();
    for (const [id, m] of palette)
      m.multiplyMatrices(inverse, bones[id].matrixWorld).multiply(boneInverses[id]).multiply(mesh.bindMatrix);
    let radius = 0.028;
    for (const s of samples) {
      p.copy(s.original)
        .applyMatrix4(s.first)
        .lerp(second.copy(s.original).applyMatrix4(s.last), s.weight)
        .sub(arm.tip.position);
      s.inset?.copy(p);
      const measure = s.contact;
      if (!measure) continue;
      const depth = -direction.dot(p);
      if (depth < 0 || depth > 0.071) continue;
      const distance = p.addScaledVector(direction, depth).length();
      const weight = smoothstep(depth, 0, 0.009) * (1 - smoothstep(depth, 0.047, 0.071));
      radius = Math.max(radius, MathUtils.lerp(0.028, distance, weight));
    }
    return Math.min(0.041, radius);
  };
}

class Lift {
  extended = 0;
  loaded = 0;
  raised = 0;
  reach = 0;
  tucked = 0;
  slide = 0;
  rise = 0;
  advance = 0;
  fall = 0;
  tension = 0;
  release = 0;
  seamEase = 0.86;
  waistPull = 0;
  gust = 0;
  underarm = 0;
  acrossChest = 0;
  forward = 0;
  abduction = 0;
  readonly gravity = new Vector3();
  readonly pull = new Vector3();
  private readonly world = new Quaternion();
  radius = 0.029;
  private readonly measure?: () => number;
  readonly end: Vector3;
  readonly axis: Vector3;
  readonly facing: Vector3[] = [];
  readonly opening: Vector3[] = [];
  constructor(
    readonly arm: Arm,
    skin?: SkinnedMesh,
    blouse = false,
    shirt = false
  ) {
    if (skin) this.measure = wristContact(skin, this, blouse, shirt);
    this.end = arm.start.clone().add(arm.hinge.position).add(arm.tip.position);
    this.axis = arm.tip.position.clone().normalize();
  }
  // 肘が下を向いたままでも鎖骨は動く。上げた量をそのまま伝えると
  // 袖山だけが尖るので、落ちる側は重力で下がり、上がる側は布に逃がす。
  followClavicle() {
    const { first, hinge } = this.arm;
    const rotation = first.parent!.quaternion;
    const shift = this.pull.copy(first.position).applyQuaternion(rotation).sub(first.position);
    const loose = (1 - this.extended) * (1 - this.loaded);
    this.rise = loose * shift.y * (0.68 - 0.29 * smoothstep(shift.y, -0.015, 0.016));
    this.advance = loose * 0.45 * shift.z;
    const direction = this.pull
      .copy(hinge.position)
      .normalize()
      .applyQuaternion(first.quaternion)
      .applyQuaternion(rotation);
    // 腕を胸の前で交差させると三角筋が後ろへ張るので、袖の絞りを弱める。
    this.release = Math.max(0, -this.rise);
    const outward = Math.sign(this.arm.start.x) * direction.x;
    // 肘を前に出すと脇の縫い代が胸と上腕の間で畳まれる。挙上角だけでは
    // 胸の前で腕を交差した姿勢と、真横に張った姿勢を区別できない。
    this.underarm =
      Math.max(this.arm.deskRest, this.tucked * (1 - smoothstep(outward, 0.44, 0.68))) * (1 - this.extended);
    this.acrossChest = this.underarm * smoothstep(-outward, -0.2, 0.3) * smoothstep(direction.z, -0.04, 0.4);
    this.forward = this.acrossChest * smoothstep(direction.z, 0.61, 0.76);
    // 腕を前に出すと後ろ脇の布が引かれる。肘が机に乗っている間は袖で支える。
    this.waistPull = this.underarm * (1 - this.arm.deskRest) * smoothstep(direction.z, 0.2, 0.56);
    this.abduction = (1 - this.extended) * smoothstep(outward, 0.35, 0.72);
    this.tension =
      smoothstep(outward, -0.28, 0.15) * smoothstep(direction.z, 0.06, 0.45) * smoothstep(this.release, 0.002, 0.015);
    this.fall = loose * this.tucked * (0.17 + 0.83 * smoothstep(-direction.y, 0.75, 0.97));
  }
  cuffRadius(radial: Vector3) {
    let contact = 0.0218;
    for (const p of this.facing) contact = Math.max(contact, p.dot(radial));
    return contact;
  }
  update() {
    const { first, hinge, tip } = this.arm;
    const upper = first.getWorldQuaternion(this.world);
    const height = this.pull.copy(hinge.position).normalize().applyQuaternion(upper).y;
    this.raised = smoothstep(height, -0.85, 0.43);
    this.reach = smoothstep(height, 0.025, 0.43);
    this.tucked = 1 - smoothstep(height, -0.79, -0.08);
    // 肩を引いたときまで同じ強さで袖を身頃に寄せると、袖ぐりの縫い代が裏返る。
    this.seamEase = 0.86 - 0.12 * this.arm.deskRest;
    this.gravity.set(0, -1, 0).applyQuaternion(upper.invert());
    const lower = hinge.getWorldQuaternion(this.world);
    const pitch = this.pull.copy(tip.position).normalize().applyQuaternion(lower).y;
    this.slide = smoothstep(pitch, 0.14, 0.87);
    const direction = this.pull.copy(tip.position).normalize().applyQuaternion(hinge.quaternion);
    const bend = 1 - direction.dot(hinge.position) / hinge.position.length();
    this.extended = smoothstep(this.raised, 0.15, 0.68) * (1 - smoothstep(bend, 0.02, 0.44));
    this.loaded = smoothstep(this.raised, 0.18, 0.84) * (1 - this.extended);
    this.radius = this.measure?.() ?? 0.029;
  }
}

function sleevePull(top: number, front: number, side: number) {
  const face = smoothstep(Math.abs(front), 0.21, 0.84);
  const weight = face * (front < 0 ? 0.81 : 1) * (1 - smoothstep(top, 0.36, 0.71));
  if (!weight) return;
  // 脇から前後に広がる扇形のしわ。縫い目を越えて腕の輪郭にも
  // 同じ折り目を入れると、肘を伸ばしたときに筒の端が角張る。
  return Array.from({ length: 14 }, (_, i) => {
    const fade = smoothstep(i, 2, 5) * (1 - smoothstep(i, 10, 14));
    const along = i - 5;
    const ridge = pleat((top + 0.64 - 0.056 * along + 0.045 * side) / 0.174);
    const tuck = pleat((top + 0.255 - 0.089 * along - 0.026 * side) / 0.194);
    return weight * fade * (0.0059 * ridge + 0.0037 * tuck);
  });
}

// 一枚の袖ぐりを通る縦糸を列ごとに追う。頂点番号は圧縮で並び替わるので
// 型紙の UV が同じ列を結び、両端の接線を身頃と上腕の動きから決める。
function sleeveCap(mesh: SkinnedMesh, rings: { samples: { id: number; phi: number }[] }[], lift: Lift) {
  const { position, _cloth: cut, sleeveFold } = mesh.geometry.attributes;
  const rows = rings.slice(0, 17).map(ring => ring.samples.slice().sort((a, b) => a.phi - b.phi));
  const columns = rows[0].map(({ id }, j) => ({
    ids: rows.map(row => row[j].id),
    side: cut.getY(id),
    front: cut.getZ(id),
    top: -cut.getW(id),
    pull: sleevePull(-cut.getW(id), cut.getZ(id), cut.getY(id)),
    rearWeight: smoothstep(-cut.getZ(id), 0.45, 0.9) * smoothstep(-cut.getW(id), -0.21, 0.4),
  }));
  // 縫い目の両端では変位をゼロにする。上腕側まで絞ると背面に段差が残る。
  const drape = Array.from({ length: 14 }, (_, i) => {
    const t = i / 14;
    const arc = Math.sin(Math.PI * t);
    const settle = smoothstep(i, 0, 3.05) * (1 - smoothstep(i, 1.7, 11.3));
    return { arc, pull: arc * arc * (1 - smoothstep(t, 0.38, 0.62)), settle };
  });
  const seam = new Vector3(),
    upper = new Vector3(),
    across = new Vector3(),
    slope = new Vector3();
  const panel = new Vector3(),
    next = new Vector3(),
    delta = new Vector3();
  const ridge = columns.map(() => new Vector3());
  const shape = (extended: number) => {
    for (const { ids, side, front, top, rearWeight } of columns) {
      seam.fromBufferAttribute(position, ids[0]);
      upper.fromBufferAttribute(position, ids[14]);
      const high = smoothstep(top, -0.48, 0.96);
      const under = smoothstep(-top, 0.3, 1);
      const slack = lift.loaded * (1 - lift.reach) * smoothstep(front, -0.3, 0.5) * smoothstep(-top, -0.1, 0.8);
      const tucked = lift.tucked * smoothstep(-top, -0.08, 0.78) * (1 - 0.66 * lift.underarm);
      const span = seam.distanceTo(upper);
      across.set(
        side * (0.025 + high * (0.049 - 0.006 * lift.fall) - 0.017 * lift.reach - 0.044 * tucked + 0.012 * slack),
        (0.015 - 0.008 * lift.fall) * high +
          under * (0.015 * extended - 0.009) +
          lift.reach * 0.012 -
          0.008 * tucked -
          0.014 * slack,
        front * (0.02 + 0.012 * lift.underarm) * (1 - 0.66 * tucked) * (1 - 0.91 * extended) +
          0.006 * tucked +
          0.018 * slack
      );
      across.clampLength(0, 0.56 * span);
      slope
        .fromBufferAttribute(position, ids[16])
        .sub(upper)
        .multiplyScalar(2.33)
        .clampLength(0, span * 0.48);
      // 腕を水平に張ると脇にも張力がかかる。上腕の細かいしわまで
      // 袖ぐりへ延長すると、脇の周囲を一周する折れ線が残る。
      const tuckedEdge = lift.tucked * smoothstep(-top, -0.26, 0.42);
      const taut = Math.max(0.51, extended * 0.83, tuckedEdge * 0.91, lift.reach * under * 0.73);
      slope.lerp(delta.subVectors(upper, seam).multiplyScalar(0.33), taut);
      across.lerp(delta, tuckedEdge * 0.68 + lift.reach * under * 0.41);
      // 袖ぐりと上腕の両側で接線を変える。片方だけを押すと、挙手で肩先が
      // くびれ、腕を胸に寄せたときは脇の縫い目が裏返る。
      across.x += side * 0.006 * lift.gust * lift.abduction * under;
      across.y += lift.abduction * 0.012 * high;
      slope.y += lift.abduction * 0.011 * under;
      const wrap = lift.acrossChest * smoothstep(-top, -0.25, 0.65);
      across.x += side * 0.06 * wrap * (1 - front);
      across.y += (-0.015 + 0.05 * front) * wrap;
      across.z += 0.046 * wrap;
      slope.z -= 0.052 * lift.forward * smoothstep(-top, -0.42, 0.71);
      const pleated = extended * smoothstep(top, -0.18, 0.55);
      const drop = lift.fall * high;
      const rear = lift.tension * rearWeight;
      for (let i = 1; i < 14; i++) {
        const id = ids[i],
          t = i / 14,
          s = 1 - t;
        panel
          .copy(seam)
          .lerp(upper, cut.getX(id))
          .addScaledVector(across, 3 * s * s * t)
          .addScaledVector(slope, -3 * s * t * t);
        // 折り返しを横断して平均すると、挙手した途端に袖山が丸い塊になる。
        const inner = i < 4;
        const outer = i > 10;
        if (pleated) {
          if (inner) next.fromBufferAttribute(position, ids[4]).lerp(seam, 1 - i / 4);
          else if (outer) next.fromBufferAttribute(position, ids[10]).lerp(upper, (i - 10) / 4);
          else next.fromBufferAttribute(position, id);
          panel.lerp(next, pleated);
        }
        // 腕と体側が近づくと縫い代が潰れる。脇底を水平に渡さず、
        // 短くなった分を袖の内側へ折り込んで三角形の反転を抑える。
        const { arc, pull } = drape[i];
        const inset = 0.006 * tucked * arc * (1 - lift.underarm);
        const fall = drop * arc;
        const flatten = rear * pull;
        panel.x += side * (0.5 * inset + 0.0039 * fall - 0.0148 * flatten);
        panel.y += inset - 0.0075 * fall;
        panel.z += inset + 0.0058 * fall + 0.013 * flatten;
        position.setXYZ(id, panel.x, panel.y, panel.z);
      }
      // 脇の伸びを隣の列に分配する。袖ぐり側と上腕側の境界は固定する。
      const tautPleat = pleated === 1;
      if (tautPleat) continue;
      const limit = Math.max(0.009, span * 0.106);
      for (let i = 1; i < 14; i++) {
        panel.fromBufferAttribute(position, ids[i]);
        delta.fromBufferAttribute(position, ids[i - 1]).sub(panel);
        next.fromBufferAttribute(position, ids[i + 1]).sub(panel);
        const tension = Math.max(delta.length(), next.length());
        const slack = tension <= limit;
        if (slack) continue;
        panel.addScaledVector(delta.add(next), 0.38 * (1 - pleated) * (1 - limit / tension));
        position.setXYZ(ids[i], panel.x, panel.y, panel.z);
      }
    }
  };
  const arc = rows.slice(0, 15).map(() => new Vector3());
  const length = new Float32Array(arc.length);
  const redistribute = (extended: number) => {
    // 身頃と袖で三角形の向きが違う。脇の張力を分けた後、縦糸の間隔まで
    // そのままにすると肩先で一段だけ大きく伸びた三角形が生じる。
    const fixed = extended === 1;
    if (fixed) return;
    // 先に縦糸を配り、その後で鎖骨側に傾斜をつける。先に下げると袖山のひだまで伸びてしまう。
    const relaxed = 0.0113 * lift.arm.deskRest * lift.tucked;
    for (const { ids, top, front } of columns) {
      const settle = relaxed * smoothstep(top, -0.48, 0.96) * (1 - 0.77 * smoothstep(Math.abs(front), 0.025, 0.425));
      arc[0].fromBufferAttribute(position, ids[0]);
      for (let i = 1; i < arc.length; i++) {
        arc[i].fromBufferAttribute(position, ids[i]);
        length[i] = length[i - 1] + arc[i].distanceTo(arc[i - 1]);
      }
      let j = 1;
      for (let i = 1; i < 14; i++) {
        const target = (length[14] * i) / 14;
        while (j < 14 && length[j] < target) j++;
        const ratio = (target - length[j - 1]) / Math.max(1e-7, length[j] - length[j - 1]);
        panel
          .copy(arc[j - 1])
          .lerp(arc[j], ratio)
          .lerp(arc[i], extended);
        position.setXYZ(ids[i], panel.x, panel.y - settle * drape[i].settle, panel.z);
      }
    }
  };
  let lastPull = 0;
  const finish = () => {
    const extended = lift.extended;
    const tension = lift.raised * (1 - 0.28 * lift.loaded) * (1 - 0.28 * lift.abduction * (1 - lift.reach));
    const shade = Math.round(tension * 127);
    const refresh = shade !== lastPull;
    lastPull = shade;
    if (refresh) sleeveFold.needsUpdate = true;
    redistribute(extended);
    // ひじを曲げると袖山は身頃へ回り込む。袖全体の芯線のままひだを
    // 持ち上げると脇側へ倒れるので、縫い合わせ後の布の法線を使う。
    const n = columns.length;
    for (let j = 0; j < n; j++) ridge[j].fromBufferAttribute(position, columns[j].ids[5]);
    for (let j = 0; j < n; j++) {
      const { ids, top, front, side, pull } = columns[j];
      const weight = smoothstep(top, -0.32, 0.58);
      const updateShade = pull && refresh;
      if (updateShade) {
        // 折り目の根本には環境光が回り込みにくい。腕を戻したときもゼロを送る。
        for (let i = 3; i < 14; i++)
          sleeveFold.setX(ids[i], MathUtils.clamp((pull[i] / 0.0056) * (shade / 127), -1, 1));
      }
      const pulled = pull && tension > 0;
      const underarm = weight === 0;
      const flat = !pulled && underarm;
      if (flat) continue;
      slope.fromBufferAttribute(position, ids[8]).sub(next.fromBufferAttribute(position, ids[3]));
      across.subVectors(ridge[(j + 2) % n], ridge[(j + n - 2) % n]);
      const normal = delta.crossVectors(across, slope).normalize();
      if (pulled) {
        for (let i = 3; i < 14; i++) {
          panel.fromBufferAttribute(position, ids[i]).addScaledVector(normal, tension * pull[i]);
          position.setXYZ(ids[i], panel.x, panel.y, panel.z);
        }
      }
      if (underarm) continue;
      // 腕を下ろしたときの肩の頂点では折り返しを寝かせる。前後へ回った
      // 部分は小さく寄せ、袖ぐりに沿う一本の硬い角にならないようにする。
      const flank = smoothstep(Math.abs(front), 0.1, 0.78);
      const ripple = Math.sin(6.5 * front + side) + 0.42 * Math.cos(4 * front);
      const soft = lift.arm.deskRest * 0.68;
      // 肩先の返りをやや高く残し、脇に向かって徐々に寝かせる。
      const crown = 0.00628 - 0.00149 * flank;
      const height =
        (crown + 0.00055 * lift.raised + (0.00042 - 0.00118 * soft) * ripple) *
        (1 - extended) *
        (1 - 0.75 * lift.loaded) *
        (1 - 0.49 * lift.abduction) *
        (1 - 0.105 * soft);
      const peak = 5.21 + 0.7 * lift.raised + (0.32 - 0.63 * soft) * ripple + 1.37 * flank;
      const pinch = (1 - (0.46 + 0.12 * lift.tucked * smoothstep(front, 0.04, 0.68)) * flank) * height;
      const rear = smoothstep(-front, 0.28, 0.88);
      const seam = 1 - 1.08 * soft * smoothstep(Math.abs(front), 0.05, 0.55);
      for (let i = 2; i < 14; i++) {
        const u = (i - peak) / (1.26 + 0.086 * lift.tucked + 0.36 * lift.abduction + 0.34 * soft);
        const crest =
          Math.exp(-((u / (0.95 + 0.37 * soft)) ** 2)) - (0.136 - 0.13 * soft) * Math.exp(-(((u + 1.54) / 1.23) ** 2));
        const phase = 19 * front + side + 0.7 * Math.sin(5 * front + side) + 0.58 * u;
        const bias = Math.sin(phase) - 0.27 * Math.cos(2 * phase);
        const gather =
          (0.00213 + 0.00089 * (1 - extended) + 0.0003 * soft) *
          (0.15 + 0.85 * flank + 0.09 * soft) *
          bias *
          Math.exp(-(((u - 0.9) / 2.25) ** 2));
        const fold = 0.00127 * flank * Math.exp(-(((u - 3.6 * top) / 1.18) ** 2));
        panel.fromBufferAttribute(position, ids[i]);
        panel.addScaledVector(
          normal,
          weight *
            (1 - (0.43 + 0.51 * (1 - extended)) * rear) *
            (pinch * seam * crest + (gather - fold) * (1 - 0.3 * lift.tucked - 0.38 * soft))
        );
        position.setXYZ(ids[i], panel.x, panel.y, panel.z);
      }
    }
  };
  return { shape, finish };
}

// 肘を曲げた型紙の頂点に肩と肘の回転を線形に混ぜると、伸ばすときに
// 袖が節状に膨らむ。肩座標で芯線を曲げ、断面の向きを縫い目に沿って運ぶ。
type SleeveSample = {
  id: number;
  phi: number;
  c: number;
  s: number;
  ease: number;
  turn: number;
  creases: number;
  gathers: number;
  elbow: number;
  wrinkle: number;
  tuck: ReturnType<typeof sleeveTuck>;
};

// 上腕骨は二の腕の中心を通らない。袖口の全周に同じ半径を使うと、
// 挙手で重みのかかる上側にまで大きな隙間が残る。
function upperArmSupport(skin: SkinnedMesh, start: Vector3) {
  const { position, uv1 } = skin.geometry.attributes;
  const band: number[] = [];
  for (let i = 0; i < position.count; ++i) {
    const t = uv1.getY(i);
    const underHem = uv1.getX(i) === 0 && t > 0.34 && t < 0.388 && start.x * position.getX(i) > 0;
    if (underHem) band.push(i);
  }
  const points = band.map(() => new Vector3());
  return {
    update() {
      for (let k = 0; k < band.length; ++k) points[k].fromBufferAttribute(position, band[k]).sub(start);
    },
    support(direction: Vector3, axis: Vector3, offset: number, reach: number) {
      let distance = 0;
      if (!reach) {
        for (const point of points) distance = Math.max(distance, point.dot(direction));
        return distance;
      }
      // 挙手では袖口が肩へずれる。肘寄りの太い断面をそのまま使うと、
      // 腕から離れた袖下だけが角になるので、ずれた距離に応じて支えを弱める。
      for (const point of points) {
        const along = Math.max(0, point.dot(axis) - offset);
        distance = Math.max(distance, point.dot(direction) - 0.25 * reach * along);
      }
      return distance;
    },
  };
}

function drapeSleeve(mesh: SkinnedMesh, lift: Lift, crew: boolean, occlusion?: BufferAttribute) {
  const { restPosition: rest, uv, position, _contact: contact, _cloth: cut } = mesh.geometry.attributes;
  const { arm } = lift;
  const sign = Math.sign(arm.start.x);
  const narrow = Math.abs(arm.start.x) < 0.17;
  const gathered = mesh.name === "StudioBlouse";
  const body = gathered ? mesh.parent?.getObjectByName("BaseLayer") : undefined;
  const lining = mesh.userData.underJacket;
  const end = crew ? 21 : 56;
  const suit = mesh.name === "SleeveM" || mesh.name === "ShirtSleeve";
  const rings = Array.from({ length: end + 1 }, (_, i) => ({
    gather: Math.exp(-(((i - 45.5) / 7.7) ** 2)),
    crown: Math.exp(-(((i - 7.25) / 1.69) ** 2)),
    center: new Vector3(),
    axis: new Vector3(),
    seam: new Vector3(),
    cross: new Vector3(),
    liningRadius: 0,
    samples: [] as SleeveSample[],
  }));
  // ひだの位相は裁断した時点で決まる。風で動く折り目の深さと、
  // 肘の角度に応じた縮みだけを描画中に掛け合わせる。
  function cutSample(id: number, i: number, turn: number): SleeveSample {
    const phi = uv.getX(id) * Math.PI * 2;
    const c = Math.cos(phi),
      s = Math.sin(phi);
    const tuck = gathered ? sleeveTuck(i, phi, sign) : undefined;
    const sample = { id, phi, c, s, turn, ease: 0, creases: 0, gathers: 0, elbow: 0, wrinkle: 0, tuck };
    if (crew) {
      // 袖口を横切る溝に見えないよう、裁ち目に沿って引きじわを斜めに逃がす。
      const d = (i - 14.8 + 3.4 * c - 0.8 * s * sign) / 1.8;
      sample.creases =
        smoothstep(-s * sign, -0.36, 0.46) * (0.0034 * Math.exp(-d * d) - 0.0013 * Math.exp(-((d - 1.4) ** 2)));
    }
    const upperSleeve = suit && i < 34;
    if (upperSleeve) {
      const bias = i + 2.8 * s + 1.1 * c + 0.8 * sign;
      sample.creases = 0.0048 * pleat((bias - 24) / 2.2) + 0.0034 * pleat((bias - 18.4) / 2.3);
    }
    if (!gathered) return sample;
    const { gather, crown } = rings[i];
    const phase = sign * (10 * phi + 0.72 * s) + 0.22 * i + 0.68 * Math.cos(3 * phi) - 1.8;
    sample.gathers =
      (0.0072 * gather + 0.0028 * crown) * (Math.sin(phase) + 0.21 * Math.cos(2 * phase)) +
      0.0017 * Math.sin(5 * phi + 0.062 * i + sign);
    sample.wrinkle = Math.sin(0.71 * i + 4.1 * s + 2.2 * c + sign);
    const slant = i + 3.9 * c + sign * (3.3 * s - 0.41);
    // 肘を曲げたときの布の圧縮を左右でずらす。輪状のひだでは袖が節に見える。
    const crook = i + 3.2 * c + sign * (2.8 * s - 0.3);
    sample.creases =
      0.0036 * pleat((crook - 27 - 0.92 * Math.sin(2 * phi)) / 2.32) +
      0.0035 * pleat((crook - 34.8 + 1.6 * Math.cos(2 * phi)) / 1.7) +
      0.0032 * pleat((i - 41.4 - 3.9 * c + sign * s) / 1.85) +
      0.0014 * pleat((i - 22 + 3.4 * c - 1.6 * sign * s) / 1.64);
    // 袖口に寄った余りは腕を一周しない。垂れた側だけ着席中の短い折り返しを残す。
    const bunch = i > 36 && i < 49;
    if (bunch) sample.creases += 0.0038 * pleat((i - 45.3 - 1.86 * c + 0.89 * sign * s) / 1.51);
    sample.elbow =
      0.0037 * pleat((slant - 18 - 1.3 * Math.cos(2 * phi)) / 2.2) +
      0.0041 * pleat((slant - 25 - 1.8 * Math.sin(2 * phi)) / 2.1) +
      0.0044 * pleat((slant - 30) / 1.9);
    return sample;
  }
  const p = new Vector3(),
    radial = new Vector3(),
    fold = new Vector3();
  for (let id = 0; id < rest.count; id++) {
    const sameSide = (gathered ? cut.getY(id) : rest.getX(id)) * sign > 0;
    if (!sameSide) continue;
    const i = Math.round(uv.getY(id) * end);
    const ring = rings[i];
    const folded = (mesh.name === "SleeveM" || crew) && cut.getW(id) < 0;
    const turn = folded ? (crew ? 0.00075 : 0.0016) : 0;
    ring.samples.push(cutSample(id, i, turn));
    ring.center.add(p.fromBufferAttribute(rest, id));
  }
  const capFit = gathered ? sleeveCap(mesh, rings, lift) : undefined;
  const tailored = suit || mesh.name === "StaffSleeve";
  const shoulderUp = new Vector3(),
    shoulderFront = new Vector3(),
    shoulderOut = new Vector3();
  const { bones, boneInverses } = mesh.skeleton;
  const torso = bones.findIndex(bone => bone.name === "Torso");
  const shoulderBind = boneInverses[bones.indexOf(arm.first)];
  const intoTorso = new Matrix4(),
    inverseBind = mesh.bindMatrix.clone().invert();
  const wind = new Vector3(),
    twist = new Quaternion();
  // Keep the original cut, folded edge and bias in the circumference. A sleeve
  // reduced to the radius of the arm loses the drape at the crook of the elbow.
  for (const ring of rings) {
    ring.center.multiplyScalar(1 / ring.samples.length);
    let mean = 0;
    for (const sample of ring.samples) {
      sample.ease = p.fromBufferAttribute(rest, sample.id).distanceTo(ring.center) + sample.turn;
      mean += sample.ease;
    }
    mean /= ring.samples.length;
    ring.liningRadius = mean;
    for (const sample of ring.samples) sample.ease -= mean;
  }
  const join = 18;
  const upper = arm.hinge.position.clone().normalize();
  const start = arm.start;
  const biceps = crew ? upperArmSupport(mesh.parent!.getObjectByName("Skin") as SkinnedMesh, start) : undefined;
  const finish = start.clone().addScaledVector(arm.hinge.position, (join - 8) / 24);
  const elbow = start.clone().add(arm.hinge.position);
  const clearance = new Vector3();
  // 肘の内側は袖の中心線より上腕と前腕のほうが近い。風で変位した後に
  // 両方の骨のカプセルを満たすよう交互に離す。
  const clearElbow = (axis: Vector3, side: number, radius: number) => {
    clearance.subVectors(p, elbow);
    const along = clearance.dot(axis);
    clearance.addScaledVector(axis, -side * Math.max(0, along * side));
    const distance = clearance.length();
    const outside = distance >= radius + 0.004 || distance < 1e-7;
    if (outside) return false;
    const gap = radius - distance;
    const push = gap > 0.004 ? gap : (gap + 0.004) ** 2 / 0.016;
    p.addScaledVector(clearance, push / distance);
    return true;
  };
  const inverse = new Quaternion(),
    forearmFrame = new Quaternion(),
    rotate = new Quaternion();
  const a = new Vector3(),
    b = new Vector3(),
    c = finish.clone().addScaledVector(arm.hinge.position, -0.225);
  const lower = new Vector3();
  const atJoin = rings[join].samples.find(s => uv.getX(s.id) < 0.001)!;
  const hem = gathered
    ? rings[end].samples.map(({ id, phi, c, s }) => ({
        id,
        c,
        s,
        tip: rings[end - 1].samples.find(sample => sample.phi === phi)!.id,
        edge: rings[end - 2].samples.find(sample => sample.phi === phi)!.id,
      }))
    : [];
  const seam = new Vector3().fromBufferAttribute(rest, atJoin.id).sub(rings[join].center);
  seam.addScaledVector(upper, -seam.dot(upper)).normalize();
  const transport = (from: number, to: number) => {
    const source = rings[from],
      dest = rings[to];
    rotate.setFromUnitVectors(source.axis, dest.axis);
    dest.seam.copy(source.seam).applyQuaternion(rotate);
  };
  let wasTaut = false;
  const shape = () => {
    biceps?.update();
    if (gathered) {
      // 袖だけ別ボーンでスキニングすると袖ぐりで法線が割れる。腕で解いた
      // 座標を身頃へ戻してから、全三角形の法線をまとめて更新する。
      arm.first.updateWorldMatrix(true, false);
      intoTorso
        .multiplyMatrices(bones[torso].matrixWorld, boneInverses[torso])
        .invert()
        .premultiply(inverseBind)
        .multiply(arm.first.matrixWorld)
        .multiply(shoulderBind)
        .multiply(mesh.bindMatrix);
    }
    inverse.copy(arm.first.quaternion).invert();
    shoulderUp.set(0, 1, 0).applyQuaternion(inverse);
    shoulderFront.set(0, 0, 1).applyQuaternion(inverse);
    shoulderOut.set(sign, 0, 0).applyQuaternion(inverse);
    a.set(-0.092 * sign, -0.024, -0.003)
      .applyQuaternion(inverse)
      .add(start);
    const setIn = suit ? lift.tucked : 0;
    const swing = upper.dot(shoulderFront);
    const forward = setIn * smoothstep(swing, 0.16, 0.5);
    const overhead = suit ? lift.reach : 0;
    // 前へ差し出した腕には胸のゆとりが要る。横へ開くほど縫い代は
    // 肩甲骨に沿って伸びるので、脇へ同じ厚みを残すと丸くせり出す。
    const drawn = crew ? crewShoulderRetraction(swing, 1 - smoothstep(upper.dot(shoulderUp), -0.77, 0.08)) : 0;
    const drawSide = crew
      ? smoothstep(upper.dot(shoulderUp), -0.42, 0.03) * smoothstep(upper.dot(shoulderOut), 0.24, 0.77)
      : 0;
    // 前振りに合わせて後ろ丈を引く。立位に同じ補正を残すと袖口が斜めに跳ねる。
    const swept = crew ? smoothstep(swing, 0.09, 0.28) : 0;
    const overheadHem = crew ? smoothstep(lift.reach, 0.05, 0.61) : 0;
    // 腕を胸まで寄せると身頃に押さえられる。解放中と同じ量を垂らすと袖山まで引かれる。
    const freeHem = crew ? (1 - smoothstep(swing, 0.39, 0.54)) * smoothstep(upper.dot(shoulderOut), 0, 0.1) : 0;
    const taut = suit
      ? smoothstep(upper.dot(shoulderUp), -0.55, 0.02) * smoothstep(Math.abs(upper.dot(shoulderOut)), 0.3, 0.68)
      : 0;
    // 引きじわが消えたフレームで値を戻し、着席中は毎フレームのGPU転送を避ける。
    const shading = occlusion && (taut > 0 || wasTaut);
    wasTaut = taut > 0;
    const slope = gathered ? 0.007 - 0.004 * lift.raised : 0.018 - 0.013 * lift.raised;
    b.set((gathered ? 0.005 : 0.013 - 0.012 * setIn) * sign, slope - 0.0032 * setIn, -0.002)
      .applyQuaternion(inverse)
      .add(start);
    lower.copy(arm.tip.position).applyQuaternion(arm.hinge.quaternion);
    if (suit) forearmFrame.copy(arm.hinge.quaternion).invert();
    const forearmLength = lower.length();
    lower.normalize();
    const bend = MathUtils.clamp(1 - upper.dot(lower), 0, 1);
    const deepBend = upper.dot(lower) < -0.25;
    const resting = gathered ? arm.deskRest * bend : 0;
    const draped = gathered
      ? (1 - lift.extended) *
        Math.max(
          lift.underarm,
          bend * (1 - 0.64 * lift.abduction) * smoothstep(lift.raised, 0.055, 0.35) * (1 - lift.reach)
        )
      : 0;
    const tissue: TissueState | undefined = body?.userData.tissue;
    const muscle = tissue?.arms[sign < 0 ? 0 : 1];
    const extended = gathered ? lift.extended : 0;
    const cuffSlope = extended * (1 - smoothstep(Math.abs(lower.dot(lift.gravity)), 0.16, 0.62));
    const stretched = cuffSlope * (1 - smoothstep(bend, 0.005, 0.08));
    // 左右で前腕の骨長が違う。手首へのかぶりを一定にすると、横へ
    // 伸ばした時に短い側だけギャザーが肘の近くまで引き込まれる。
    const overlap = MathUtils.lerp(0.046, MathUtils.clamp(forearmLength - 0.185, 0.043, 0.048), stretched);
    const length = forearmLength - (gathered ? overlap : 0.014) - 0.017 * lift.slide;
    for (let i = 0; i <= end; i++) {
      const { center } = rings[i];
      if (i <= join) {
        const t = i / join,
          s = 1 - t;
        center
          .copy(a)
          .multiplyScalar(s ** 3)
          .addScaledVector(b, 3 * s * s * t)
          .addScaledVector(c, 3 * s * t * t)
          .addScaledVector(finish, t ** 3);
        continue;
      }
      // The two tangent points on the arm straddle the elbow. A quadratic
      // transition keeps the outer cloth taut and gathers the inside.
      const distance = (i - 32) / 24;
      const half = 0.24 + 0.09 * bend;
      const t = MathUtils.clamp(0.5 + (0.5 * distance) / half, 0, 1);
      const back = Math.min(distance, -half) * (1 - t) ** 2;
      const fore = Math.max(distance, half) * t * t;
      center
        .copy(elbow)
        .addScaledVector(arm.hinge.position, back)
        .addScaledVector(lower, length * fore);
      // 手首を通る軸のまま袖口を閉じると、重みで傾くカフスまで水平になる。
      const atCuff = cuffSlope > 0 && i > 35;
      if (atCuff) {
        const easing = 0.0048 * stretched * smoothstep(i, 35, 41) * Math.exp(-(((i - 44) / 5.5) ** 2));
        center.addScaledVector(lift.gravity, 0.00088 * (i - 53) * cuffSlope * smoothstep(i, 40, 47) + easing);
      }
    }
    for (let i = 0; i <= end; i++)
      rings[i].axis.subVectors(rings[Math.min(i + 1, end)].center, rings[Math.max(0, i - 1)].center).normalize();
    rings[join].seam.copy(seam).applyQuaternion(rotate.setFromUnitVectors(upper, rings[join].axis));
    for (let i = join - 1; i >= 0; i--) transport(i + 1, i);
    for (let i = join + 1; i <= end; i++) transport(i - 1, i);
    for (const ring of rings) ring.cross.crossVectors(ring.axis, ring.seam);
    // 袖山の内外は、袖を縫うとき身頃と上腕の間で張り直す。
    // そこへ先に腕の皺と風を解いても上書きされる。水平時の折り返しだけ残す。
    const first = gathered ? (extended ? 4 : 14) : 0;
    for (let i = first; i <= end; i++) {
      const rejoined = gathered && i > 10 && i < 14;
      if (rejoined) continue;
      const ring = rings[i];
      if (gathered) twist.identity().slerp(arm.hinge.quaternion, smoothstep(i / end, 0.38, 0.74));
      const top = narrow ? 0.054 : 0.06;
      const middle = narrow ? 0.045 : 0.049;
      const shoulder = top - 0.018 * (1 - smoothstep(i, 0, 8));
      // 独立した袖の円弧だけでは、身頃の下り勾配と袖山の間に谷ができる。
      // 鎖骨の座標で肩線を延ばし、水平に張った袖の頂点は少し押さえる。
      const support = tailored && i < 15;
      const spread = support ? smoothstep(upper.dot(shoulderUp), -0.87, 0.03) : 0;
      const bridge = support
        ? 0.044 * (1 - smoothstep(i, -0.6, 6.8)) -
          0.024 * overhead * (1 - smoothstep(i, 0.3, 10.7)) +
          0.0058 * spread * Math.exp(-(((i - 5.2) / 2.75) ** 2)) -
          0.0032 * Math.exp(-(((i - 9.6) / 3.1) ** 2))
        : 0;
      const hanging = biceps ? smoothstep(i, 8, 21) : 0;
      const edgeFit = biceps ? freeHem * smoothstep(i, 13, 21) : 0;
      const yoke = support ? Math.exp(-(((i - 4.4) / 3.9) ** 2)) * smoothstep(i, 0, 2) : 0;
      const crownPull = drawSide * (1 - smoothstep(i, 10, 20));
      const forearm = middle + (0.034 - middle) * smoothstep(i, 35, 56);
      const trim = setIn * smoothstep(i, 1, 8) * (1 - smoothstep(i, 20, 33));
      const pad = setIn * Math.exp(-(((i - 8.1) / 4.0) ** 2)) * smoothstep(i, 0, 3);
      const flatten = setIn * Math.exp(-(((i - 5.1) / 3.8) ** 2));
      const tensionFan = support && taut ? taut * smoothstep(i, 2.8, 5.9) * (1 - smoothstep(i, 10.8, 15)) : 0;
      const hinge = overhead * (1 - smoothstep(i, 4, 13.7));
      const pullHeight = overhead ? overhead * smoothstep(i, 8, 12) * (1 - smoothstep(i, 21, 27)) : 0;
      // 脇側だけの生地が伸びる。袖下まで同じ折り山を足すと上腕中央が膨れる。
      const stretch = pullHeight ? 0.00415 * Math.exp(-(((i - 19.6) / 1.95) ** 2)) : 0;
      const radius = MathUtils.lerp(shoulder, forearm, smoothstep(i, 11, 33)) - (lining ? 0.0035 : 0) - 0.005 * trim;
      const folds = (0.18 + 0.72 * smoothstep(i, 10, 28)) * (1 - 0.53 * (1 - bend) * Math.exp(-(((i - 32) / 12) ** 2)));
      const band = smoothstep(i, 46, 49);
      // 腕を横へ張ると布が引かれる。下ろした時と同じ幅で絞ると手首に食い込む。
      const cuffEase = band * (1 - stretched);
      const { gather, crown } = ring;
      const envelope = smoothstep(i, 0, 8) * (1 - band);
      const softness = 0.004 * envelope;
      const taper = smoothstep(i, 31, 49);
      const tension = extended * smoothstep(i, 9, 17) * (1 - smoothstep(i, 27, 41));
      const droop = (1 - extended) * (1 - taper);
      const pull = smoothstep(i, 8, 16) * (1 - smoothstep(i, 29, 40));
      const draw = smoothstep(i, 36, 46) * (1 - band);
      // 机で支えた袖は肘の周りに余った布を寄せる。袖口まで絞るとギャザーと段差ができる。
      const compressionAtDesk = resting ? resting * smoothstep(i, 13, 28) * (1 - smoothstep(i, 35, 49)) : 0;
      // 脇下で余った幅を上腕のひだへ逃がす。肘や袖口まで詰めると
      // 腕を曲げるたびに前腕のギャザーが動いてしまう。
      const shrink = draped ? draped * smoothstep(i, 6, 14) * (1 - smoothstep(i, 20, 32)) : 0;
      const inner = lift.underarm * shrink;
      const brace = lift.gust * (1 - smoothstep(i, 20, 29));
      const upperGap = inner && i < 24 ? 0.035 * smoothstep(lift.acrossChest, 0, 0.7) : 0;
      const fullness =
        0.036 -
        0.0035 * band -
        (0.0046 + 0.00085 * smoothstep(i, 49, 54)) * cuffEase +
        envelope * (0.025 - 0.017 * taper + 0.002 * gather - 0.0029 * tension - 0.005 * droop - 0.0035 * pull) -
        0.007 * draw -
        0.013 * compressionAtDesk -
        0.0054 * shrink;
      // 脇に残った布が袖下を支える。肘の先では手首に向かってなだらかに絞る。
      const underarm = 0.013 * Math.exp(-(((i - 8) / 4.4) ** 2));
      const forearmLift = 0.011 * Math.exp(-(((i - 41) / 5.7) ** 2));
      const fall =
        envelope *
          (1 + 0.07 * droop) *
          (0.009 +
            0.025 * smoothstep(i, 6, 15) -
            0.025 * taper -
            0.0048 * tension -
            0.0035 * pull +
            extended * (underarm + 0.008 * pull - forearmLift)) -
        0.001 * compressionAtDesk -
        0.0045 * shrink;
      const cap =
        extended * 0.0035 * Math.exp(-(((i - 16) / 6) ** 2)) + stretched * 0.012 * Math.exp(-(((i - 16) / 8.6) ** 2));
      // 肘を境に別々に絞ると、袖下に水平な棚が残る。余りを肘の手前から
      // 徐々に引き上げて、カフス直前のギャザーへ送る。
      const drape =
        stretched *
        (0.004 * Math.exp(-(((i - 32) / 6.6) ** 2)) - 0.004 * band + 0.0035 * Math.exp(-(((i - 14) / 5.5) ** 2)));
      const pressure = lift.gravity.dot(ring.axis);
      // 袖先まで同じ周長を残すと、挙手時に袖の縁だけが外へ跳ねる。
      const hemTaper = edgeFit * (0.0037 + 0.0014 * pressure * pressure + 0.0055 * drawSide);
      const hemTurn = biceps ? freeHem * drawSide * smoothstep(i, 17, 22) : 0;
      // 水平な腕の下では自重で断面の上下が伸びる。同じ幅を前後にも残すと
      // パイプのように張るため、余った生地を袖下と袖口のひだへ逃がす。
      const hang = (1 - pressure * pressure) * envelope * smoothstep(i, 14, 22);
      const bulge = muscle
        ? MathUtils.lerp(muscle.shoulder, muscle.upperArm, smoothstep(i, 11, 21)) * (1 - smoothstep(i, 24, 32))
        : 0;
      const liningRadius = ring.liningRadius + bulge - 0.0022 * shrink;
      // 垂れた袖では重力の方向が袖の軸に重なる。斜めの折り目をそのまま
      // 伸ばすと肘を曲げた瞬間に上腕を一周する輪になる。
      const diagonal = (0.13 + 0.87 * extended + 0.33 * shrink) * (1 - smoothstep(Math.abs(pressure), 0.26, 0.85));
      const compression = bend * Math.exp(-(((i - 32) / 6) ** 2));
      // 上腕が下がると、袖山に寄せた余りは肘へ向かう縦ひだになる。
      // 芯線を横断するしわを強めると輪状の段が残るので、縦糸に沿わせる。
      const loose = (1 - extended) * smoothstep(i, 8, 16) * (1 - smoothstep(i, 24, 35));
      const padding = 0.037 * smoothstep(i, 18, 24) * (1 - smoothstep(i, 41, 46));
      const forearmGap = 0.035 * smoothstep(i, 35, 40) * (1 - smoothstep(i, 46, 49));
      const hangingPleat = (lift.tucked + 0.88 * shrink) * smoothstep(i, 11, 15) * (1 - smoothstep(i, 31, 40));
      const contactRadius = gathered
        ? MathUtils.lerp(lift.radius + 0.0022, 0.0268, cuffEase)
        : lift.radius + (lining ? 0.001 : 0.004);
      const coverage = crew ? 0 : smoothstep(i, 44, 51);
      const slack = lift.loaded * Math.exp(-(((i - 14) / 6.6) ** 2));
      for (const sample of ring.samples) {
        const { id, c, s, ease, phi, tuck } = sample;
        radial.copy(ring.seam).multiplyScalar(c).addScaledVector(ring.cross, s);
        const movement = wind.fromBufferAttribute(position, id).sub(a.fromBufferAttribute(rest, id));
        const shift = gathered ? 0 : movement.dot(a.fromBufferAttribute(contact, id));
        const outside = MathUtils.clamp(shift + ease * folds, -0.0035, 0.0065);
        let size = radius + outside;
        const upperSleeve = suit && i < 34;
        if (upperSleeve) {
          // 上腕を一周するしわにすると、肘を前に出すたびに節のように見える。
          size += (0.24 + 0.76 * bend) * (0.62 + 0.38 * radial.dot(shoulderFront)) * sample.creases;
        }
        if (pullHeight) {
          // 袖山の固定じわを全周で深くすると、挙手で上腕が輪状にくびれる。
          // 腕の向きに応じて脇底から肘の内側へ引かれた所だけをたたむ。
          const rise = radial.dot(shoulderUp);
          const draw = i - 15.1 + 5.4 * rise - 1.8 * radial.dot(shoulderFront);
          const pull = 0.0039 * pleat(draw / 2.38) + 0.0023 * pleat((draw - 6.2) / 2.63);
          const sidePull = smoothstep(rise, -0.94, -0.47) * (1 - smoothstep(rise, -0.43, 0.26));
          size += pullHeight * (sidePull * pull - smoothstep(-rise, 0.42, 0.88) * stretch);
        }
        if (gathered) {
          // 脇から斜めに走る二本の折り目は、袖下に近づくほど浅くなる。
          // 袖を一周させると、腕を伸ばしても等間隔の節が残ってしまう。
          const gravity = lift.gravity.dot(radial);
          wind.applyQuaternion(twist).multiplyScalar(1 - coverage);
          const crownHeight = smoothstep(-gravity, -0.18, 0.9);
          const seam = i === 49 || i === 55 ? 0.0011 : 0;
          const lateral = Math.max(0, 1 - pressure * pressure - gravity * gravity);
          let free = fullness + seam,
            liftOff = 0;
          // カフスはひだの重みがゼロでも、裏地の半径と重力の補正を残す。
          if (envelope) {
            const crest =
              crown * (1 - extended) * (0.0024 + lift.raised * (0.0032 + (0.0105 - 0.004 * lift.reach) * crownHeight));
            // 袖下は芯線より低くたわむので、輪の角度だけで山を作ると
            // 折り目が脇底へ集中する。自重と風で動いた布の高さを含めて斜めに渡す。
            const drop = gravity + (lateral * (0.49 * fall + wind.dot(lift.gravity))) / fullness;
            const radialWind = wind.dot(radial);
            const strain = MathUtils.clamp(1 - 16 * radialWind, 0.68, 1.15);
            // 袖の側面ほど一つの辺がまたぐひだの幅が大きい。谷を細いまま
            // 折り返すと斜めの陰が一列ずつ階段状に並ぶ。
            const span = 1 + 0.48 * lateral;
            const crestSupport =
              (1 - 0.43 * stretched * smoothstep(-gravity, 0.42, 0.97)) * (1 - 0.46 * lift.reach * crownHeight);
            const bias =
              !diagonal || i <= 12 || drop >= 0.97
                ? 0
                : diagonal *
                  crestSupport *
                  strain *
                  smoothstep(i, 12.5, 17) *
                  (1 - smoothstep(drop, 0.59, 0.97)) *
                  (0.0164 * pleat((i - 18.6 + 5.13 * drop - 0.6 * sign) / (1.9 * span)) +
                    0.0129 * pleat((i - 26.5 + 7.15 * drop + 0.8 * sign) / (2.07 * span)) +
                    0.0068 * pleat((i - 37.7 + 7.45 * drop) / 2.06));
            const seamAngle = sign * phi + 0.018 * (i - 14) + 1.35 * radialWind;
            const fluting = !loose
              ? 0
              : loose * strain * (0.0032 * Math.sin(4 * seamAngle + c) + 0.0018 * Math.cos(6 * seamAngle - 0.1 * i));
            // カフスのギャザーは手首に固定し、たるむ側だけ短辺を深く畳む。
            const gathers = sample.gathers * (1 - 0.33 * compressionAtDesk);
            const crease = (0.0032 - 0.0016 * resting) * compression * sample.wrinkle;
            const foldDepth = resting ? 1.5 * resting * (0.68 + 0.32 * radial.dot(shoulderFront)) : 0;
            const pool = resting && draw ? 1 + draw * MathUtils.clamp(gravity - 0.12, -0.68, 0.82) : 1;
            const elbowGathers = hangingPleat * strain * sample.elbow + strain * foldDepth * sample.creases * pool;
            free += envelope * (crest + gathers + bias + crease + elbowGathers + fluting + 0.43 * outside);
            // 袖の上半分を裏地の半径で切り揃えると、腕に触れた所で斜めの山が途切れる。
            // 接触している側でも外向きの折り目を残し、谷だけを滑らかに押し戻す。
            // 山の片側で急にゼロに切ると、斜めの谷に沿って頂点ごとに法線が折れる。
            const raisedFold = bias + elbowGathers + 0.7 * fluting + 1.1 * shrink * sample.creases;
            liftOff = 0.5 * (raisedFold + Math.hypot(raisedFold, 0.004));
          }
          free -= 0.008 * hang * lateral + 0.002 * loose + 0.0038 * tension;
          const support = liningRadius - cap * crownHeight - gravity * fall + envelope * liftOff - 0.0045 * draw;
          const gap = support - free;
          const distance = envelope ? Math.hypot(gap, softness) : Math.abs(gap);
          size = free + 0.5 * (gap + distance) - drape * smoothstep(gravity, -0.15, 0.87);
        }
        let width = size + coverage * Math.max(0, contactRadius - size);
        const cuff = suit && i >= 48;
        if (cuff) {
          const wrist = lift.cuffRadius(fold.copy(radial).applyQuaternion(forearmFrame));
          const clearance = lining ? 0.005 : 0.009;
          width = MathUtils.lerp(width, wrist + clearance + 0.27 * outside, smoothstep(i, 48, 56));
        }
        p.copy(ring.center).addScaledVector(radial, width - sample.turn);
        if (support) {
          const up = smoothstep(radial.dot(shoulderUp), -0.08, 0.96);
          p.addScaledVector(shoulderUp, up * bridge);
          // 脇に残る縫い代を胸からの引きに沿って開く。上腕全周を膨らませると
          // 肘側にも段ができるので、袖下だけに余りと斜めの引きじわを配る。
          const underside = smoothstep(-radial.dot(shoulderUp), -0.16, 1);
          const ease = 0.0075 * (1 - 0.53 * taut) * (1 - 0.9 * lift.reach) * Math.exp(-(((i - 7.3) / 3.75) ** 2));
          const front = radial.dot(shoulderFront);
          const gusset =
            (crew ? 0.32 : 1) *
            yoke *
            (1 - 0.53 * taut * (1 - 0.95 * smoothstep(front, 0, 0.85))) *
            (0.011 + 0.005 * lift.reach) *
            (1 + 0.37 * underside);
          p.addScaledVector(shoulderFront, front * gusset * spread);
          if (suit) {
            // 腕を下ろした時も三角筋の頂点は肩に残る。上腕全体を太くして
            // そこを覆うと、肘を前に出した時に胸と袖の間に深い溝ができる。
            const out = radial.dot(shoulderOut);
            // 挙手では袖の付け根を鎖骨の下へ返す。身頃に隠れる端まで
            // 上腕と等しく持ち上げると、ラペルを横切る筒になってしまう。
            p.addScaledVector(shoulderUp, -0.0095 * hinge * (1 + 0.85 * underside));
            p.addScaledVector(shoulderFront, -0.018 * hinge * Math.max(0, front));
            p.addScaledVector(shoulderOut, 0.0053 * hinge * underside);
            p.addScaledVector(shoulderUp, 0.0024 * tensionFan * underside);
            // 袖下の縫い目を支点に引かれた布は、脇底から前後へ扇状に開く。
            // 袖を一周する山は肩を球状に見せるため、上側へ向けて浅くする。
            let strain = 0;
            if (tensionFan) {
              const rise = radial.dot(shoulderUp);
              const arc = smoothstep(-rise, -0.14, 0.52);
              // 袖を張っても袖山のゆとりは消えない。高い側の肩だけ、
              // 袖付けから肘に向かう浅いひだに逃がす。
              const tuck = pleat((i - 8.6 + 2.2 * front + 0.64 * rise) / 1.85);
              const slack = smoothstep(rise, -0.09, 0.88) * (0.0024 * tuck + 0.00075);
              const trim = smoothstep(-front, 0.27, 0.92) * (1 - smoothstep(rise, 0.15, 0.91));
              p.addScaledVector(radial, tensionFan * (slack - 0.0033 * trim));
              const angle = front + 0.09 * (1 + rise) + 0.043 * overhead;
              const rear = pleat(-(angle + 0.315 + (0.057 + 0.012 * overhead) * (i - 5)) / 0.205);
              const chest = pleat((angle - 0.192 - 0.045 * (i - 5)) / 0.193);
              strain = tensionFan * arc * (0.00305 * rear + 0.0027 * chest);
              p.addScaledVector(radial, strain);
            }
            if (shading) occlusion.setX(id, MathUtils.clamp(strain / 0.0031, -1, 1));
            const arch = smoothstep(radial.dot(shoulderUp) + 0.87 * out - 0.47 * front, -0.07, 0.94);
            p.addScaledVector(shoulderUp, (0.029 - 0.0072 * forward) * arch * pad - 0.0038 * flatten * up);
            p.addScaledVector(shoulderFront, -0.023 * forward * arch * pad - 0.006 * flatten * front);
            const flat = smoothstep(front, 0.04, 0.66) * (0.008 + 0.013 * out);
            p.addScaledVector(shoulderFront, -forward * (0.008 * yoke * front + pad * flat));
          }
          const crease = (i - 9.2 + 4.2 * radial.dot(shoulderUp)) / 2.1;
          const foldDepth = 0.0034 * pleat(crease) - 0.002 * pleat(crease - 2.35);
          const tension = spread * (1 - smoothstep(i, 11, 15));
          const seamEase = crew ? -0.004 * Math.exp(-(((i - 8) / 4.4) ** 2)) : ease;
          p.addScaledVector(radial, tension * (underside * seamEase + (1 - up) * foldDepth));
        }
        if (crownPull) {
          const armpit = drawSide * Math.exp(-(((i - 6.7) / 4.8) ** 2));
          const rise = radial.dot(shoulderUp);
          const front = radial.dot(shoulderFront);
          const top = smoothstep(rise, -0.15, 0.95);
          const pit = smoothstep(-rise, 0, 0.94);
          const ease = 0.006 + 0.006 * smoothstep(front, 0.01, 0.75);
          p.addScaledVector(shoulderFront, -crownPull * ease * front);
          p.addScaledVector(
            shoulderUp,
            -crownPull * (0.009 + 0.007 * smoothstep(i, 3, 10)) * top - 0.021 * armpit * pit
          );
        }
        if (hanging && biceps) {
          const outward = fold.subVectors(p, start).projectOnPlane(upper);
          const radius = outward.length();
          outward.normalize();
          const below = lift.gravity.dot(outward);
          const lateral = outward.dot(shoulderOut);
          // 横へ引いた袖では余り布だけが伸びる。袖全体を絞ると
          // 腕に触れる側の折り返しまで肌に入ってしまう。
          const ease = 1 - 0.44 * drawSide;
          const free = freeHem * smoothstep(lateral, -0.66, -0.08);
          const ripples = ease * (0.0017 * Math.cos(5 * phi + 0.18 * i) + 0.46 * outside);
          const slack =
            (0.0041 - 0.0024 * drawn) * pressure * pressure * ease +
            0.0042 -
            0.006 * drawn * smoothstep(lateral, -0.4, 0.76) +
            (0.0026 + free * (0.005 - 0.003 * lift.reach)) * below +
            0.003 * lift.reach * smoothstep(below, 0.06, 0.72) +
            (0.004 - 0.0023 * freeHem) * smoothstep(lateral, 0.19, 0.79) * (1 - drawSide);
          const looseGap = Math.max(
            0.0021,
            slack - hemTaper + freeHem * sample.creases + (0.4 + 0.6 * pressure * pressure) * ripples
          );
          // 袖を横に張ったとき、垂れた中央と同じ距離を両端にも残すと、折り返しが下向きに尖る。
          const shoulderSide = MathUtils.clamp(-1.65 * below, 0, 1);
          const corner = overheadHem * shoulderSide * (2 - shoulderSide);
          const gap = MathUtils.lerp(
            looseGap,
            0.0018 - 0.0004 * corner,
            hemTurn * smoothstep(Math.abs(below), 0.34, 0.91)
          );
          // 腕が上がると袖口の下半分に布が垂れ、その分だけ肩へずり落ちる。
          const slide = 0.025 * lift.reach * smoothstep(below, -0.63, 0.51);
          // 直立では袖下の縫い目を支点に外側へ長さが残る。腕を上げると支点は上腕の上側へ移る。
          const restingEdge = 0.003 * lateral + 0.002 * c + 0.0014 * c * lateral + 0.0016 * c * c;
          const swingingEdge = 0.005 * lateral + 0.003 * c + 0.004 * c * lateral + 0.002 * (1 - 2 * c * c);
          // 挙手時に袖の真上だけが肩へ戻ると、隣の縁に余った丈が S 字に浮く。
          const retreat = MathUtils.lerp(
            0.006 * smoothstep(-below, 0.25, 0.94),
            0.0039 + 0.0017 * c + 0.0013 * c * c,
            corner
          );
          const raisedEdge = 0.002 + 0.002 * c - 0.001 * lateral - retreat;
          const freeEdge = MathUtils.lerp(restingEdge, swingingEdge, swept);
          const fallAtEdge = free * 0.005 * pressure * below + edgeFit * MathUtils.lerp(freeEdge, raisedEdge, drawSide);
          const drop = 0.011 * pressure - 0.007 - slide + 0.0015 * (below + s) + fallAtEdge;
          // 表側と同じ位置まで裏を押し戻すと折り返しが潰れ、逆向きの面が重なる。
          const reachHem = hemTurn * lift.reach * smoothstep(below, 0.28, 0.9);
          const offset = reachHem ? p.dot(upper) - start.dot(upper) + hanging * drop : 0;
          const armRadius = biceps.support(outward, upper, offset, reachHem);
          p.addScaledVector(outward, hanging * (armRadius + gap - radius - sample.turn));
          p.addScaledVector(upper, hanging * drop);
        }
        if (gathered) {
          p.addScaledVector(lift.gravity, fall).addScaledVector(ring.axis, -pressure * fall);
          if (inner) {
            // 腕が胸を横切ると押さえられる面は袖の内側から背面へ移る。
            const toward = radial.dot(shoulderOut) + 1.45 * lift.acrossChest * radial.dot(shoulderFront);
            const press = inner * smoothstep(-toward, 0.21, 0.82);
            p.addScaledVector(shoulderOut, (0.0095 + 0.001 * lift.acrossChest) * press);
            p.addScaledVector(shoulderFront, (0.018 * lift.acrossChest + 0.024 * lift.forward) * press);
          }
        }
        if (tuck) {
          // 折り返しの表と裏を同じ断面から起こす。各輪の接線で別々に
          // 押し出すと、肩を回したときに薄い縁が裏返ってしまう。
          const base = rings[7];
          radial.copy(base.seam).multiplyScalar(c).addScaledVector(base.cross, s);
          const height = -lift.gravity.dot(radial);
          const foldWeight = extended * smoothstep(height, -0.23, 0.48);
          // 真横から見える薄い返しを袖ぐり一周に延ばすと、腕の前後に黒い溝が残る。
          const release = i > 8 ? 0.00145 * (i - 8) ** 2 * (1 - smoothstep(height, 0.39, 0.94)) : 0;
          const axial = tuck.axial - 0.01 * height + release;
          const pleatHeight = tuck.side + height * tuck.lift;
          fold
            .copy(base.center)
            .addScaledVector(base.axis, axial + 0.002 * lift.gravity.dot(base.axis))
            .addScaledVector(lift.gravity, -0.00225)
            .addScaledVector(radial, 0.05565 + pleatHeight)
            .addScaledVector(base.seam, -s * tuck.pinch)
            .addScaledVector(base.cross, c * tuck.pinch);
          p.lerp(fold, foldWeight);
        }
        if (gathered) {
          const reserve = Math.max(0, size + lift.gravity.dot(radial) * fall - liningRadius);
          if (brace) {
            // 脇の内側へ入る風圧だけを逃がし、外袖・肘・カフスは自由に揺らす。
            const toward = radial.dot(shoulderOut) + 1.45 * lift.acrossChest * radial.dot(shoulderFront);
            const load = brace * smoothstep(-toward, -0.2, 0.5);
            wind.addScaledVector(shoulderOut, 0.9 * load * Math.max(0, -wind.dot(shoulderOut)));
            wind.addScaledVector(shoulderFront, 0.9 * lift.acrossChest * load * Math.max(0, -wind.dot(shoulderFront)));
          }
          wind.addScaledVector(radial, Math.max(0, -reserve - wind.dot(radial)));
          p.add(wind);
          // 曲げた肘を上げると肩の下で布が余る。袖山を骨に固定したままに
          // すると肩から上腕へ急な段ができるので、脇底まで一緒に下ろす。
          const lowerSide = smoothstep(lift.gravity.dot(radial), 0.08, 0.93);
          p.addScaledVector(lift.gravity, slack * (0.014 - lift.reach * 0.004 - 0.009 * lowerSide));
          // 胸側の逃げを設けると上腕の背面が内側へ寄る。肘から遠い列でも
          // 腕に当たった分だけ押し戻し、前腕と接していない列はそのまま残す。
          if (upperGap) clearElbow(upper, -1, upperGap);
          const bentElbow = padding > 0 && bend > 0.02;
          if (bentElbow) {
            const passes = deepBend ? 12 : 2;
            for (let pass = 0; pass < passes; pass++) {
              const movedUpper = clearElbow(upper, -1, padding);
              const movedLower = clearElbow(lower, 1, padding);
              // 両方で位置が変わらなければ、同じ姿勢でもう一度解いても動かない。
              const settled = !movedUpper && !movedLower;
              if (settled) break;
            }
          }
          // ギャザーの谷が風で内向きに変位すると、伸ばした腕でも前腕に当たる。
          const nearCuff = forearmGap > 0;
          if (nearCuff) clearElbow(lower, 1, forearmGap);
          p.applyMatrix4(intoTorso);
        }
        position.setXYZ(id, p.x, p.y, p.z);
      }
    }
    // 袖口から肩の奥が透けるのを防ぐ。手首は骨の軸から偏るため、同心円で
    // 閉じず、最後の一列を前腕の肌に沿ってカフスの内側へ折り返す。
    const foldBack = gathered && lift.facing.length > 0;
    if (foldBack) {
      const center = a.set(0, 0, 0);
      for (const sample of lift.facing) center.add(sample);
      center.divideScalar(lift.facing.length);
      const rim = rings[end];
      inverse.copy(arm.hinge.quaternion).invert();
      const horizontal = 1 - smoothstep(Math.abs(lower.dot(lift.gravity)), 0.47, 0.87);
      for (const { id, c, s, tip, edge } of hem) {
        wind.fromBufferAttribute(position, id);
        radial.copy(rim.seam).multiplyScalar(c).addScaledVector(rim.cross, s).applyQuaternion(inverse);
        let radius = 0;
        for (const sample of lift.facing) radius = Math.max(radius, fold.subVectors(sample, center).dot(radial));
        let support = 0;
        for (const sample of lift.opening) support = Math.max(support, sample.dot(radial));
        const clearance = Math.max(0, 0.025 - support);
        // 前腕の断面は楕円で、接線までの距離は斜めの半径より長い。
        // 手首を曲げたときに返しの奥が開かない分だけ縫い代を取る。
        p.copy(center)
          .addScaledVector(radial, radius - 0.0035)
          .add(arm.tip.position)
          .applyQuaternion(arm.hinge.quaternion)
          .add(elbow)
          .applyMatrix4(intoTorso);
        position.setXYZ(id, p.x, p.y, p.z);
        radial.applyQuaternion(arm.hinge.quaternion);
        // 腕を下ろすと縁は全周が少しすぼむ。前腕を寝かせたときは上側だけに重みを掛ける。
        const upper = smoothstep(-radial.dot(lift.gravity), -0.68, 0.13);
        const drop = (1 - stretched) * MathUtils.lerp(0.42, upper, horizontal) * Math.min(0.00425, clearance);
        radial.transformDirection(intoTorso);
        fold.copy(wind).addScaledVector(radial, -drop);
        position.setXYZ(edge, fold.x, fold.y, fold.z);
        fold.addScaledVector(p.sub(fold).normalize(), 0.00046).addScaledVector(radial, -0.0011);
        position.setXYZ(tip, fold.x, fold.y, fold.z);
      }
    }
    if (shading) occlusion.needsUpdate = true;
    capFit?.shape(extended);
  };
  return { shape, finish: capFit?.finish };
}

// 袖付けの両側の三角形を使う。片側だけで曲げを解くと、腕を下ろしたとき
// 脇底が水平な棚になってしまう。張った袖山は折り返しを保ち、腕が下がるときだけ丸める。
function relaxArmholes(mesh: SkinnedMesh, arms: Lift[]) {
  const { position, restPosition: rest, _cloth: cut, uv } = mesh.geometry.attributes;
  const faces = mesh.geometry.index!.array;
  const weights = new Float32Array(cut.count);
  const span = new Float32Array(cut.count);
  for (let i = 0; i < cut.count; i++) {
    // 袖ぐりの境界だけで緩めると段差が隣の列へ移る。袖山から脇にかけて
    // 前後の身頃ごと張力を分け、襟ぐり・腰のひだ・肘は動かさない。
    const dy = rest.getY(i) - arms[0].arm.start.y;
    const panel = cut.getY(i) === 0;
    const yoke = smoothstep(dy, -0.087, -0.032);
    span[i] = panel
      ? smoothstep(Math.abs(rest.getX(i)), 0.075 + 0.025 * yoke, 0.124 + 0.023 * yoke) * smoothstep(dy, -0.227, -0.15)
      : (1 - smoothstep(uv.getY(i) * 56, 10, 21)) * (1 - 0.29 * yoke);
    const rim = cut.getY(i) !== 0 && cut.getX(i) === 0;
    if (rim) weights[i] = 0.84 * smoothstep(cut.getW(i), -0.35, 0.54);
  }
  const neighbors = new Map<number, number[]>();
  const reach = 8;
  for (let pass = 0; pass <= reach; pass++) {
    const collect = pass === reach;
    const next = weights.slice();
    for (let i = 0; i < faces.length; i++) {
      const a = faces[i],
        b = faces[i % 3 === 2 ? i - 2 : i + 1];
      const active = weights[a] > 0 || (collect && span[a] > 0);
      if (!active) continue;
      const inside = !collect || weights[b] > 0;
      if (inside) next[b] = Math.max(next[b], 0.65 * weights[a]);
      if (!collect) continue;
      const list = neighbors.get(a) ?? [];
      list.push(b);
      neighbors.set(a, list);
    }
    weights.set(next);
  }
  // 接続順は服を着せたときに決まり、腕の角度では変わらない。
  // 緩和の各反復で同じ隣接リストをたどれるように一列に詰める。
  const edges = new Uint32Array(faces.length);
  let end = 0;
  const stitches = Array.from(neighbors, ([i, adjacent]) => {
    const start = end;
    for (const j of adjacent) edges[end++] = 3 * j;
    return {
      i: 3 * i,
      start,
      end,
      scale: 0,
      seam: weights[i],
      ease: Math.sqrt(weights[i]),
      span: span[i],
      under:
        cut.getY(i) === 0
          ? smoothstep(-rest.getY(i), -0.965, -0.91)
          : smoothstep(cut.getW(i), -0.2, 0.58) * (1 - smoothstep(uv.getY(i) * 56, 13, 22)),
      relax: 0,
      arm: arms[rest.getX(i) < 0 ? 0 : 1],
    };
  });
  const active = new Array<(typeof stitches)[number]>(stitches.length);
  const buffer = new Float32Array(position.array.length);
  const gussets = stitches.filter(stitch => stitch.under > 0);
  const relaxCloth = (region: typeof stitches) => {
    let count = 0;
    for (const stitch of region) {
      const fixed = stitch.relax === 0;
      if (fixed) continue;
      stitch.scale = stitch.relax / (stitch.end - stitch.start);
      active[count++] = stitch;
    }
    if (!count) return;
    // 書き込んだ座標を同じ反復の隣の頂点で使うと、圧縮時の並び順に結果が依存する。
    buffer.set(position.array);
    for (let pass = 0; pass < 12; pass++) {
      const writeBack = pass % 2 === 1;
      const source = writeBack ? buffer : position.array;
      const next = writeBack ? position.array : buffer;
      for (let n = 0; n < count; n++) {
        const { i, start, end, scale, relax } = active[n];
        // 型紙の内側では隣が六点。各座標を同じ順で足し、縫い目には通常の走査を使う。
        const regular = end - start === 6;
        if (regular) {
          const a = edges[start],
            b = edges[start + 1],
            c = edges[start + 2];
          const d = edges[start + 3],
            e = edges[start + 4],
            f = edges[start + 5];
          for (let k = 0; k < 3; k++) {
            const sum = source[a + k] + source[b + k] + source[c + k] + source[d + k] + source[e + k] + source[f + k];
            next[i + k] = sum * scale + (1 - relax) * source[i + k];
          }
          continue;
        }
        let x = 0,
          y = 0,
          z = 0;
        for (let k = start; k < end; ++k) {
          const j = edges[k];
          x += source[j];
          y += source[j + 1];
          z += source[j + 2];
        }
        next[i] = x * scale + (1 - relax) * source[i];
        next[i + 1] = y * scale + (1 - relax) * source[i + 1];
        next[i + 2] = z * scale + (1 - relax) * source[i + 2];
      }
    }
  };
  return () => {
    for (const stitch of stitches) {
      const spread = stitch.arm.extended * (1 - stitch.arm.reach);
      // 脇底だけ強く丸めると、次の一列が突き出す。腕を張る間は
      // 縫い目からの重みを緩やかに減らし、身頃の斜めのひだは残す。
      stitch.relax = Math.max(
        stitch.arm.seamEase * stitch.span * (1 - stitch.arm.extended),
        0.49 * stitch.seam,
        spread * stitch.ease
      );
    }
    relaxCloth(stitches);
    // 肘を横へ開く間は脇のマチも緩める。反対の袖のひだに影響しないよう、
    // 左右の肩の角度からそれぞれの緩みを求める。
    const taut = arms.every(arm => arm.loaded === 0 || arm.reach === 1);
    if (taut) return;
    for (const stitch of gussets) {
      stitch.relax *= stitch.under * stitch.arm.loaded * (1 - stitch.arm.reach);
    }
    relaxCloth(gussets);
  };
}

// 肩と袖口の接合部だけを縫い目に沿って動かす。肩を上げると体側の丈も
// 引かれるため、袖だけ動かした場合にできる直角の段差を脇の布で渡す。
export class SleeveFit {
  private readonly arms: Lift[];
  private readonly fit: (() => void)[] = [];

  constructor(body: Group, arms: Arm[], crew: boolean, schedule: Schedule = complete) {
    const skin = crew ? undefined : (body.getObjectByName("Skin") as SkinnedMesh);
    const blouse = !!body.getObjectByName("StudioBlouse");
    const shirt = !!body.getObjectByName("SleeveM");
    this.arms = arms.map(arm => new Lift(arm, skin, blouse, shirt));
    schedule(this.bind(body, crew));
  }

  private *bind(body: Group, crew: boolean) {
    for (const mesh of body.children) {
      yield;
      if (!(mesh instanceof SkinnedMesh)) continue;
      const sleeve = mesh.name.endsWith("Sleeve") || ["SleeveF", "SleeveM"].includes(mesh.name);
      const torso = ["SuitM", "JacketF", "StudioBlouse", "StaffShirt", "Blouse", "Shirt"].includes(mesh.name);
      if (!sleeve && !torso) continue;
      const { position, restPosition: rest, uv, _contact: contact, _cloth: cut } = mesh.geometry.attributes;
      const joined = mesh.name === "StudioBlouse";
      const fromSimulation = sleeve || mesh.name === "StaffShirt";
      const tailoredBody = ["SuitM", "StaffShirt", "Shirt"].includes(mesh.name);
      const formal = mesh.name === "SuitM";
      const lined = formal || mesh.name === "Shirt";
      type Pad = {
        rear: number;
        rest: number;
        chest: number;
        wedge: number;
        crease: number;
        shade: number;
        x: number;
        y: number;
        z: number;
      };
      const vertices: { i: number; lift: Lift; dx: number; dy: number; dz: number; pad?: Pad }[] = [];
      const cuffs: { i: number; lift: Lift; radial: Vector3; depth: number; fitted: boolean; inner: boolean }[] = [];
      const tucks: { i: number; lift: Lift; x: number; z: number; weight: number; side: number }[] = [];
      const stops: { i: number; lift: Lift; side: number; front: number }[] = [];
      const gussets: {
        i: number;
        lift: Lift;
        dx: number;
        dy: number;
        inset: number;
        gusset: number;
        spread: number;
        rear: number;
        dart: number;
        yoke: number;
        clavicle: number;
        blade: number;
        front: number;
        rested: number;
      }[] = [];
      const point = new Vector3();
      for (let i = 0; i < rest.count; i++) {
        const inSleeve = joined && cut.getX(i) > 0;
        if (inSleeve) continue;
        const x = rest.getX(i),
          y = rest.getY(i),
          z = rest.getZ(i);
        const side = Math.sign(x);
        const lift = this.arms[x > 0 ? 1 : 0];
        const joint = lift.arm.start;
        const dy = y - joint.y;
        const dz = z - joint.z;
        const armhole = smoothstep(Math.abs(x), 0.074, Math.abs(joint.x) + 0.002);
        const cuff = !crew && z > 0.25 && !sleeve;
        if (cuff) {
          const radial = new Vector3(x, y, z).sub(lift.end);
          const depth = radial.dot(lift.axis);
          radial.addScaledVector(lift.axis, -depth).normalize();
          const fitted = mesh.name === "Shirt" && cut.getZ(i) === 4;
          cuffs.push({ i, lift, radial, depth, fitted, inner: fitted && cut.getW(i) < 0 });
          continue;
        }
        if (torso) {
          const rearWaist = joined && y > 0.756 && y < 0.84 && z < 0.05;
          if (rearWaist) {
            const taper = smoothstep(y, 0.756, 0.763) * (1 - smoothstep(y, 0.773, 0.84));
            const side = smoothstep(Math.abs(x), 0, 0.086);
            const back = 1 - smoothstep(z, -0.02, 0.05);
            // presenter.py の帯上端の断面。帯の中まで引き込むと裾からスカートがのぞく。
            const ratio = 1 / Math.max(1, Math.hypot(x / 0.116, (z + 0.018) / 0.091));
            tucks.push({ i, lift, x: x * ratio, z: (z + 0.018) * ratio - 0.018, side, weight: 0.46 * back * taper });
          }
          const nearArm = joined && dy > -0.23 && dy < 0.005 && Math.abs(x) > 0.014;
          if (nearArm) {
            const weight = smoothstep(dy, -0.23, -0.17) * (1 - smoothstep(dy, -0.046, 0.005));
            const side = weight * smoothstep(Math.abs(x), 0.072, 0.136);
            const front = weight * smoothstep(Math.abs(x), 0.014, 0.058) * smoothstep(dz, -0.022, 0.037);
            stops.push({ i, lift, side, front });
          }
          const sidePanel = joined && Math.abs(x) > 0.06 && dy > -0.225;
          if (sidePanel) {
            const strain = smoothstep(Math.abs(x), 0.06, 0.16) * smoothstep(dy, -0.225, -0.115);
            // 腕を下ろすときは縫い目を含む脇布を畳む。袖側だけ畳むと
            // 袖ぐりの底が身頃から後方へ水平に張り出す。
            const pinch = smoothstep(dy, -0.225, -0.125) * (1 - smoothstep(dy, -0.077, -0.013));
            // 後ろ身頃の脇線まで同じ量を畳むと、腕を下ろすたびに背中へ
            // 縦溝が走る。肩甲骨の下から脇へ向かう余りを残す。
            const ease =
              smoothstep(-z, 0.016, 0.075) *
              smoothstep(Math.abs(x), 0.068, 0.128) *
              Math.exp(-(((dy + 0.144) / 0.061) ** 2));
            const inset = side * (Math.max(0, Math.abs(x) - 0.064) * 0.37 * pinch - 0.008 * ease);
            const rear = ease * Math.exp(-(((Math.abs(x) - 0.143 - 0.5 * (dy + 0.117)) / 0.035) ** 2));
            // 袖に引かれる生地は脇から斜めに寄り、身頃中央でゆるむ。
            const tension =
              smoothstep(Math.abs(x), 0.061, 0.105) *
              smoothstep(Math.abs(dz), 0.041, 0.084) *
              smoothstep(dy, -0.22, -0.159) *
              (1 - smoothstep(dy, -0.07, -0.015));
            const line = (Math.abs(x) - 0.123 - 0.67 * (dy + 0.12)) / 0.021;
            const draw = dy + 0.64 * (0.141 - Math.abs(x)) + 0.011 * side;
            const panel = smoothstep(dz, 0.015, 0.066) * smoothstep(Math.abs(x), 0.062, 0.108);
            const grain = 79 * dy + 143 * Math.abs(x) + 0.55 * Math.cos(36 * dz + side);
            const ripple =
              0.0018 * Math.sin(grain) +
              0.0011 * Math.cos(1.49 * grain - 0.59 * side) +
              0.00072 * Math.sin(2.19 * grain - 0.84 * Math.cos(42 * dy));
            gussets.push({
              i,
              lift,
              dx: -side * strain * 0.012 * (1 - smoothstep(dy, -0.13, -0.018)),
              dy: strain * 0.033,
              inset,
              gusset: strain * Math.exp(-(((dy + 0.111) / 0.046) ** 2)),
              spread: 0.21 * Math.tanh(z * 26) * Math.abs(inset) - 0.002 * ease,
              rear: 0.011 * rear,
              dart: Math.sign(dz) * tension * (0.0045 * pleat(line) - 0.002 * pleat(line + 2.8)),
              rested:
                panel *
                (ripple + 0.0032 * pleat((draw + 0.101) / 0.015) + 0.0021 * pleat((draw + 0.045 - 0.22 * dz) / 0.018)),
              // 肩甲骨の上では、鎖骨だけに合わせると身頃の後ろ側まで下がる。
              blade: 0.47 * smoothstep(-dz, 0.015, 0.051),
              clavicle: smoothstep(Math.abs(x), 0.06, 0.134) * smoothstep(dy, -0.105, 0.018),
              yoke: 0.017 * smoothstep(Math.abs(x), 0.059, 0.141) * smoothstep(dy, -0.081, 0.021),
              front:
                smoothstep(dz, -0.016, 0.036) *
                smoothstep(Math.abs(x), 0.085, 0.16) *
                Math.exp(-(((dy + 0.105) / 0.046) ** 2)),
            });
          }
          const weight =
            (joined ? 0.29 : 1) * armhole * smoothstep(dy, -0.265, -0.069) * (1 - smoothstep(dy, -0.048, 0.052));
          // 腕を下ろした時は胸側にもゆとりを配る。袖を広げるだけでは縫い目に溝が残る。
          const chest = formal
            ? 0.017 *
              Math.exp(-(((Math.abs(x) - 0.134) / 0.038) ** 2) - ((dy + 0.049) / 0.097) ** 2) *
              smoothstep(dz, 0.007, 0.041)
            : 0;
          const carry = crew
            ? smoothstep(Math.abs(x), 0.061, 0.113) * smoothstep(dy, -0.097, 0.034) * (1 - smoothstep(dy, 0.056, 0.065))
            : 0;
          const bladeRoll = carry * smoothstep(-dz, 0.022, 0.078) * smoothstep(dy, -0.018, 0.027);
          const yoke = formal
            ? smoothstep(Math.abs(x), 0.072, 0.148) *
              smoothstep(dy, -0.193, -0.071) *
              (1 - smoothstep(dy, 0.026, 0.088))
            : 0;
          const wedge = formal
            ? 0.0048 * Math.exp(-(((Math.abs(x) - 0.113) / 0.033) ** 2)) * smoothstep(dy, -0.056, 0.024)
            : 0;
          const back = formal
            ? smoothstep(-dz, 0.031, 0.062) *
              smoothstep(Math.abs(x), 0.009, 0.072) *
              (1 - smoothstep(Math.abs(x), 0.121, 0.17)) *
              smoothstep(dy, -0.233, -0.151) *
              (1 - smoothstep(dy, -0.017, 0.043))
            : 0;
          const outsideArmhole =
            weight === 0 && chest < 0.0001 && yoke === 0 && carry === 0 && wedge < 0.0001 && back === 0;
          if (outsideArmhole) continue;
          const fold = Math.cos(97 * dy - 54 * Math.abs(x) + 26 * dz);
          const dart = (dy + 0.11 - 0.68 * (Math.abs(x) - 0.141)) / 0.018;
          const pull = tailoredBody ? 0.004 * pleat(dart) - 0.003 * pleat(dart + 2.25) : 0;
          const ease = tailoredBody ? 0.009 * Math.exp(-(((dy + 0.082) / 0.049) ** 2)) : 0;
          // 身頃とシャツはすでに鎖骨の回転に追従する。袖と同じだけ
          // 外に引くと脇下から背中まで膨らむので、腕の付け根だけにゆとりを残す。
          const high = smoothstep(dy, -0.125, -0.038);
          const sweep = crew ? 0.014 * smoothstep(dy, -0.18, -0.038) : 0;
          const fullness = crew
            ? (0.008 + 0.005 * pleat(dart + 0.47) - 0.004 * pleat(dart - 1.7)) * smoothstep(dz, -0.015, 0.037)
            : 0;
          const width = lined || crew ? 0.0005 + 0.0037 * high + 0.001 * fold : 0.029 + 0.002 * fold + ease;
          const depth = lined || crew ? 0.0018 + 0.001 * fold + 0.91 * pull : 0.013 + 0.003 * fold + pull;
          // 高く伸ばした腕の袖ぐりに布が集まる。前身頃と肩甲骨側で
          // 傾きを変えて、背中から胸まで平行な溝が続かないようにする。
          let crease = 0,
            blade = 0;
          if (formal) {
            const across = Math.abs(x) - 0.148;
            const face = Math.tanh(dz * 37);
            const fan =
              smoothstep(Math.abs(x), 0.095, 0.136) *
              smoothstep(Math.abs(dz), 0.023, 0.063) *
              smoothstep(dy, -0.209, -0.159) *
              (1 - smoothstep(dy, 0.001, 0.038));
            const draw = dy + 0.082 - (0.54 + 0.15 * face) * across;
            const upper = pleat((draw - 0.037 - 0.006 * side) / 0.017);
            const lower = pleat((draw + 0.009 - 0.17 * across) / 0.017);
            crease =
              face *
              fan *
              (0.00065 +
                0.0031 * upper +
                0.0032 * lower +
                0.00225 * pleat((draw - 0.008 + 0.37 * across - 0.005 * face) / 0.012));
            // 腕が外へ開くと肩甲骨と背の中心を結ぶ斜めの張力が生まれる。
            // 背縫いの左右を同じ深さで通すと山形の折れ線になる。
            const sweep = dy + 0.064 - 0.61 * across + 0.009 * side;
            blade = 0.0048 * back * Math.exp(-(((dy + 0.052) / 0.067) ** 2) - ((across + 0.055) / 0.055) ** 2);
            crease -=
              back *
              (0.0036 * pleat(sweep / 0.015) +
                0.00255 * pleat((sweep + 0.043 - 0.18 * across) / 0.015) +
                0.00215 * pleat((sweep - 0.021 + 0.34 * across) / 0.012));
          }
          vertices.push({
            i,
            lift,
            // 袖につられて胸から肩甲骨側へ布が張る。身頃の全周を上げると、
            // 肩甲骨側に隙間ができて白シャツが露出する。
            pad:
              formal || carry > 0
                ? {
                    rest: 0.0095 * carry - 0.014 * bladeRoll,
                    rear: 0.011 * bladeRoll,
                    chest,
                    wedge,
                    x: -0.0028 * side * yoke,
                    y: 0.009 * yoke + 1.75 * wedge + 0.025 * carry * (1 - 0.52 * smoothstep(-dz, 0, 0.046)),
                    z: (0.003 + 0.0025 * smoothstep(dz, -0.036, 0.041)) * yoke - blade,
                    crease,
                    shade: MathUtils.clamp((crease * Math.sign(dz)) / 0.0045, -1, 1),
                  }
                : undefined,
            dx: side * weight * (width + sweep),
            dy: (0.011 + 0.65 * ease) * weight + 0.0105 * carry,
            dz: weight * (Math.tanh(dz * 48) * depth + fullness),
          });
          continue;
        }
        const t = uv.getY(i);
        const crown = (1 - smoothstep(t * (crew ? 0.375 : 1), 0.15, 0.32)) * armhole;
        const seam = Math.sin(uv.getX(i) * Math.PI * 2);
        const folds = Math.exp(-(((t - 0.704) / 0.135) ** 2)) * Math.sin(86 * t + 1.45 * seam);
        const slack = crew ? 0.003 * smoothstep(t, 0.58, 1) * seam : 0.0025 * folds;
        const normal = contact ? new Vector3().fromBufferAttribute(contact, i) : new Vector3();
        vertices.push({
          i,
          lift,
          dx: slack * normal.x,
          dy: slack * normal.y + 0.007 * crown,
          dz: slack * normal.z + 0.006 * crown * Math.tanh(dz * 54),
        });
      }
      // 法線だけを平均しても、袖口の輪郭には掌根の段差がそのまま残る。
      const corners = this.arms.flatMap(side => {
        const edge = cuffs.filter(p => p.fitted && !p.inner && p.depth > -0.001 && p.lift === side);
        const angle = (i: number) => Math.atan2(cut.getX(i), cut.getY(i));
        edge.sort((a, b) => angle(a.i) - angle(b.i));
        return edge.map(({ i }, j) => ({
          i,
          left: edge[(j + edge.length - 1) % edge.length].i,
          right: edge[(j + 1) % edge.length].i,
          mean: new Vector3(),
        }));
      });
      const samples = vertices;
      const occlusion =
        formal || joined || mesh.name === "SleeveM"
          ? new BufferAttribute(new Int8Array(position.count), 1, true)
          : undefined;
      if (occlusion) mesh.geometry.setAttribute("sleeveFold", occlusion);
      const heads = sleeve || joined ? this.arms.map(lift => drapeSleeve(mesh, lift, crew, occlusion)) : [];
      const settle = joined ? relaxArmholes(mesh, this.arms) : undefined;
      const braceUnderarms = () => {
        // 袖と身頃は別の格子で揺れる。呼吸と着席の範囲なら縫い目だけで
        // 追従できるので、風で脇のゆとりを超えた場合だけ内側を支える。
        let peak = 0;
        // 物理格子は型紙より粗い。風の強さは疎に拾い、接触する位置は頂点ごとに解く。
        for (let j = 0; j < stops.length; j += 32) {
          const { i } = stops[j];
          const x = position.getX(i) - rest.getX(i),
            z = position.getZ(i) - rest.getZ(i);
          peak = Math.max(peak, x * x + z * z);
        }
        const load = smoothstep(peak, 0.012 ** 2, 0.017 ** 2);
        for (const lift of this.arms) lift.gust = load * (1 - lift.extended) * smoothstep(-lift.pull.y, 0.12, 0.65);
        if (!load) return;
        for (const { i, lift, side, front } of stops) {
          const weight = lift.gust * Math.max(side, lift.acrossChest * front);
          if (!weight) continue;
          const sign = Math.sign(lift.arm.start.x);
          const x = position.getX(i),
            z = position.getZ(i);
          const lateral = Math.max(0, sign * (x - rest.getX(i)) - 0.0015);
          const ahead = Math.max(0, z - rest.getZ(i) - 0.0026);
          position.setX(i, x - sign * weight * lateral);
          position.setZ(i, z - weight * ahead * MathUtils.lerp(0.6, 1, lift.acrossChest));
        }
      };
      let wasPulled = false;
      this.fit.push(() => {
        if (fromSimulation) position.copyArray(mesh.geometry.attributes.simulatedPosition.array);
        for (const { i, lift, radial, depth, fitted, inner } of cuffs) {
          // 手首は掌側と小指側で半径が異なる。外接円のまま絞ると、
          // 指を曲げた際に布が乗り上げ、反対側には穴が残る。
          let retreat = 0;
          let radius = lift.radius + 0.0016;
          if (fitted) {
            const flare = 0.0035 * smoothstep(-depth, 0.007, 0.052);
            radius = lift.cuffRadius(radial) + (inner ? -0.0035 : 0.0037 + flare);
            // 折り返しとジャケットの下まで広げると、白布が紺の袖を突き抜ける。
            const atOpening = !inner && depth > -0.001;
            if (atOpening) {
              const back = 0.017 * lift.slide - depth;
              for (const p of lift.opening) {
                const side = p.dot(radial);
                const reach = p.dot(lift.axis) + back;
                radius = Math.max(radius, side + 0.00135 - 0.49 * Math.max(0, reach));
                // 手首を返すと掌に押された分だけ縁が肘側へ逃げる。半径だけ広げると硬い角になる。
                retreat = Math.max(retreat, Math.min(0.012, -2 * reach, 1.8 * (side - 0.0295)));
              }
              // 隣の点と弦で平均する分だけ、円弧の半径が縮む。
              radius += 0.00027;
              // 縁が手首に近い側を絞り過ぎず、紺の袖の内側には余裕を残す。
              const taper = smoothstep(radius - 0.75 * retreat, 0.0305, 0.0318);
              radius -= (0.66 + 0.09 * taper) * retreat;
            }
          }
          point
            .copy(lift.end)
            .addScaledVector(lift.axis, depth - 0.017 * lift.slide - (inner ? 0.012 : retreat))
            .addScaledVector(radial, radius);
          position.setXYZ(i, point.x, point.y, point.z);
        }
        for (const { i, left, right, mean } of corners)
          mean
            .fromBufferAttribute(position, i)
            .multiplyScalar(0.4)
            .addScaledVector(point.fromBufferAttribute(position, left), 0.3)
            .addScaledVector(point.fromBufferAttribute(position, right), 0.3);
        for (const { i, mean } of corners) position.setXYZ(i, mean.x, mean.y, mean.z);
        // 着席中の小さな腕振りは符号付き8ビットでゼロに丸まる。
        // 明るさが変わらないのに毎フレーム転送しない。
        const pulled = formal && this.arms.some(arm => arm.raised > 1 / 127);
        const redraw = formal && (pulled || wasPulled) && occlusion;
        for (const { i, lift, dx, dy, dz, pad } of samples) {
          const { raised, reach, tucked } = lift;
          let x = position.getX(i) + raised * dx;
          let y = position.getY(i) + raised * dy;
          let z = position.getZ(i) + raised * dz;
          if (pad) {
            x += pad.x * reach;
            y += pad.y * reach + pad.wedge * tucked + pad.rest * (1 - raised);
            const strain = 0.52 * reach + 0.48 * raised;
            z += pad.rear * (1 - raised) + pad.z * reach + pad.chest * tucked + pad.crease * strain;
            if (redraw) redraw.setX(i, pad.shade * strain);
          }
          position.setXYZ(i, x, y, z);
        }
        position.needsUpdate = true;
        if (redraw) redraw.needsUpdate = true;
        wasPulled = pulled;
        if (joined) {
          for (const arm of this.arms) arm.followClavicle();
          braceUnderarms();
          // 背中心の左右で別々に引くと前後の振りで布が割れるので、中央は張力を共有する。
          const center = 0.5 * (this.arms[0].waistPull + this.arms[1].waistPull);
          if (center) {
            for (const { i, lift, x, z, weight, side } of tucks) {
              const strain = weight * MathUtils.lerp(center, lift.waistPull, side);
              if (!strain) continue;
              position.setX(i, MathUtils.lerp(position.getX(i), x, strain));
              position.setZ(i, MathUtils.lerp(position.getZ(i), z, strain));
            }
          }
        }
        for (const {
          i,
          lift,
          dx,
          dy,
          inset,
          gusset,
          spread,
          rear,
          dart,
          yoke,
          clavicle,
          blade,
          front,
          rested,
        } of gussets) {
          // 背中側まで脇を畳み切ると、肩甲骨から袖の間に谷が残る。
          const relax = lift.arm.deskRest * 1.3;
          // 袖側だけで布を畳むと身頃を横切って暗い段差ができるので、
          // 前身頃も同じ荷重で脇の奥へ引き込む。
          const close = lift.underarm * 1.3;
          const slackBack = blade * lift.release;
          const tuck = inset * lift.tucked * (1 + 0.217 * close);
          const ease = rear * (1 - lift.extended);
          const slack = front * lift.loaded * (1 - lift.reach);
          const pull = gusset * lift.extended * (1 - lift.reach);
          position.setXYZ(
            i,
            position.getX(i) +
              dx * lift.reach -
              tuck * (1 - 0.94 * smoothstep(clavicle * slackBack, 0, 0.0029)) +
              Math.sign(lift.arm.start.x) *
                (ease + 0.007 * slack + 0.002 * pull + (0.005 * relax - 0.0092 * close) * front),
            position.getY(i) +
              dy * lift.reach +
              0.006 * pull +
              0.29 * Math.abs(tuck) -
              0.57 * ease +
              yoke * lift.loaded +
              clavicle * (lift.rise + slackBack) -
              0.006 * slack,
            position.getZ(i) +
              clavicle * (lift.advance - 0.83 * slackBack) +
              spread * lift.tucked -
              ease +
              dart * (0.4 + 0.6 * lift.raised) +
              0.009 * slack +
              0.006 * front * lift.tucked +
              (0.006 * front + rested) * relax +
              (0.01 * close - 0.034 * lift.acrossChest - 0.003 * lift.forward) * front
          );
        }
        for (const head of heads) head.shape();
        settle?.();
        for (const head of heads) head.finish?.();
      });
    }
  }

  apply() {
    for (const arm of this.arms) arm.update();
    for (const fit of this.fit) fit();
  }
}
