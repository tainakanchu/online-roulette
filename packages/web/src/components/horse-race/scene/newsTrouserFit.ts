import { MathUtils, Matrix4, Quaternion, type SkinnedMesh, Vector3 } from "three";

const { smoothstep } = MathUtils;

export type InseamSample = { i: number; point: Vector3; sum: Vector3; ring: Vector3[]; inverse?: Matrix4 };

// 左右の脚は股下で連続したメッシュになっている。
// 左右の筒を別々に押しのけると、脚を交差するたび縫い目が折り返す。
export function suitDrape(mesh: SkinnedMesh, points: InseamSample[], gain: Float32Array) {
  const { _cloth: cut, restPosition: origin } = mesh.geometry.attributes;
  const pelvis = mesh.skeleton.getBoneByName("Pelvis")!;
  const torso = mesh.skeleton.getBoneByName("Torso")!;
  const legs = ["R", "L"].map(side => ({
    hip: mesh.skeleton.getBoneByName("Hip" + side)!,
    knee: mesh.skeleton.getBoneByName("Knee" + side)!,
    axis: new Vector3(),
    fold: 0,
    bend: 0,
    sweep: 0,
    press: 0,
    direction: side === "R" ? -1 : 1,
  }));
  const strip = points.map(({ i, point, ring, sum }) => {
    const x = Math.abs(cut.getX(i)),
      length = cut.getW(i);
    const side = Number(cut.getX(i) < 0);
    // 毎フレームの指数計算を避け、股から斜めに入る山と谷を型紙上で決めておく。
    const line = length - 0.6 + 0.05 * (0.77 - x);
    const fold =
      Math.exp(-((line / 0.016) ** 2)) -
      0.55 * Math.exp(-(((line - 0.026) / 0.018) ** 2)) +
      0.4 * Math.exp(-(((line + 0.035) / 0.021) ** 2));
    const front = smoothstep(origin.getY(i), 0.525, 0.578) * smoothstep(cut.getY(i), 0.29, 0.73);
    const roll = 0.005 * gain[i] * fold * smoothstep(cut.getY(i), 0.06, 0.85) * smoothstep(x, 0.16, 0.48);
    return {
      point,
      ring,
      inv: 1 / ring.length,
      blend: gain[i],
      ease: 1 - smoothstep(length, 0.421, 0.577),
      lower: 0.95 * (1 - smoothstep(length, 0.517, 0.63)),
      frontSlack: 0.96 * front * (1 - smoothstep(length, 0.55, 0.68)),
      allowance: 0.0114 * front * smoothstep(length, 0.48, 0.58) * gain[i],
      tension: gain[i] * smoothstep(length, 0.512, 0.596) * (1 - smoothstep(length, 0.653, 0.72)),
      // 法線を集計するまで sum は空いている。接触前の形を別配列へ複製せず一時保持。
      initial: sum,
      taper: 0.0066 * gain[i] * smoothstep(x, 0.51, 0.835) * Math.exp(-(((length - 0.489) / 0.071) ** 2)),
      crease: 0.94 * front * smoothstep(length, 0.47, 0.53) * (1 - smoothstep(length, 0.58, 0.66)),
      leg: legs[side],
      roll,
    };
  });
  const creaseLine = strip.filter(v => v.crease);
  const seam = strip.filter(v => v.taper > 0.00001);
  const links = strip.flatMap(q => q.ring);

  // 内側だけを胴へ押し込むと股下が折り返す。左右の縫い目をまたいで隣の三角形へ張力を渡す。
  function relax(passes: number, factor: number) {
    for (let pass = 0; pass < passes; pass++) {
      let j = 0;
      for (let i = 0; i < strip.length; i++) {
        const { point: p, ring, inv, blend } = strip[i];
        let x = 0,
          y = 0,
          z = 0;
        const end = j + ring.length;
        for (; j < end; j++) {
          const q = links[j];
          x += q.x;
          y += q.y;
          z += q.z;
        }
        const t = blend * factor;
        p.x += (x * inv - p.x) * t;
        p.y += (y * inv - p.y) * t;
        p.z += (z * inv - p.z) * t;
      }
    }
  }
  const local = new Matrix4(),
    back = new Matrix4();
  const a = new Vector3(),
    b = new Vector3(),
    n = new Vector3();
  return () => {
    for (const leg of legs) leg.axis.copy(leg.knee.position).applyQuaternion(leg.hip.quaternion).normalize();
    local.copy(pelvis.matrixWorld).invert().multiply(torso.matrixWorld);
    back.copy(local).invert();
    const seated = smoothstep(Math.min(legs[0].axis.z, legs[1].axis.z), 0.6, 0.94);
    // 着座姿勢で膝裏まで引くと布が浮く。座面に沿う部分を弱め、股ぐりだけに落ち分を足す。
    // 前後へ踏み出しただけで縫い代を緩めると、脚を閉じたときに左右の布が突き抜ける。
    const open =
      smoothstep(legs[1].axis.x - legs[0].axis.x, 0.135, 0.19) *
      smoothstep(legs[0].axis.distanceToSquared(legs[1].axis), 0.04, 0.16) *
      (1 - seated);
    const strain = open * smoothstep(Math.abs(legs[1].axis.z - legs[0].axis.z), 0.25, 0.44);
    const drop = (0.021 + 0.006 * seated) * (1 - 0.157 * open);
    const grip = 1 - 0.064 * open;

    for (const leg of legs) {
      // 支え脚まで太くしないよう、左右の広がりと各膝の外転を分ける。
      leg.sweep = open * smoothstep(leg.direction * leg.axis.x, 0.11, 0.2);
      leg.press = leg.sweep * smoothstep(leg.axis.z, 0.43, 0.66);
      leg.fold = 0.38 + 0.62 * smoothstep(leg.axis.z, 0.14, 0.72);
      leg.bend = smoothstep(leg.axis.z, 0.18, 0.73);
    }
    if (open) {
      for (const { point, initial } of strip) initial.copy(point);
    }
    // 接触前は逐次過緩和で大きな折り返しを解き、接触後は弱く馴染ませる。
    relax(10, 1.68);
    for (const { point: p, blend, ease, leg, roll, frontSlack, lower, initial, allowance, tension } of strip) {
      p.applyMatrix4(local);
      a.subVectors(p, legs[0].hip.position);
      b.subVectors(p, legs[1].hip.position);
      const u = a.dot(legs[0].axis),
        v = b.dot(legs[1].axis);
      a.addScaledVector(legs[0].axis, -u);
      b.addScaledVector(legs[1].axis, -v);
      const span = n.subVectors(a, b).length();
      // 大腿の軸に下ろした垂線の長さだけで分けると、片脚を上げた側の布が痩せる。
      // 軸方向のずれも加味し、両軸からほぼ等距離の面へ左右の生地を寄せる。
      const apart = span > 0.02;
      if (apart) {
        const bias = 0.17 + 0.18 * smoothstep(-p.y - p.z, -0.04, 0.09);
        const d = (a.lengthSq() - b.lengthSq()) / (2 * span) + bias * (u - v);
        const touch = blend * grip * (1 - seated * ease) * (1 - smoothstep(Math.abs(d), 0.0343, 0.1015));
        const close = 0.795 - 0.055 * smoothstep(span, 0.157, 0.213);
        p.addScaledVector(n, (-close * touch * d) / span);
        p.y -= touch * drop;
        p.z += touch * 0.006;
      }
      const ridge = allowance * leg.sweep + roll * (1 - 0.62 * leg.sweep) * leg.fold;
      p.y += ridge * leg.axis.z;
      p.z -= ridge * leg.axis.y;
      // 脚を大きく開いて前後に踏むときは両方の筒に張力がかかる。片側だけ持ち上げると股底が折れる。
      const taut = strain && tension;
      if (taut) {
        const pull =
          tension *
          strain *
          smoothstep(-p.y, 0.058, 0.11) *
          (1 - smoothstep(-p.y, 0.17, 0.21)) *
          (1 - smoothstep(Math.abs(p.x), 0.12, 0.175));
        p.y += pull * 0.008;
        p.x += pull * 0.0015 * Math.max(-1, Math.min(1, p.x / 0.074));
      }
      p.applyMatrix4(back);
      if (!leg.sweep) continue;
      // 膝の上まで中央へ寄せると内腿が袋状になる。開いた側の幅を、元の型紙へ滑らかに戻す。
      const hang = lower * leg.sweep;
      const loose = hang + (1 - hang) * frontSlack * leg.sweep * leg.bend;
      if (loose) p.lerp(initial, loose);
    }
    relax(4, 0.7);
    // 縫い合わせで内側へ寄った布を大腿の軸に戻す。接触前に戻しても再び中央へ引かれる。
    const spread = a
      .setFromMatrixPosition(legs[0].knee.matrixWorld)
      .distanceToSquared(b.setFromMatrixPosition(legs[1].knee.matrixWorld));
    const load = smoothstep(spread, 0.208 ** 2, 0.274 ** 2) * (1 - seated);
    if (load) {
      n.set(1, 0, 0).transformDirection(back);
      for (const { point, taper, leg } of seam) point.addScaledVector(n, load * taper * leg.direction);
    }
    // 最後の平滑化で前身頃の折り線がつぶれると、踏み込んだ腿の上に深いくぼみが残る。
    if (!open) return;
    for (const { point, initial, crease, leg } of creaseLine) {
      const share = leg.press * crease;
      if (share) point.lerp(initial, share);
    }
  };
}

// 太腿とすねの直接補間は裏側が潰れる。製作時に newsSkeleton と同じ
// 中間骨を通して回転を補間すれば、着用時の逆変換も毎フレームは要らない。
function kneeRotation(mesh: SkinnedMesh, angle: number) {
  const { uv1 } = mesh.geometry.attributes;
  const pivot = mesh.name === "Trousers" ? 22 / 36 : 0.5;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const halfCos = Math.cos(angle / 2),
    halfSin = Math.sin(angle / 2);
  return (i: number) => {
    const t = 2 * smoothstep(uv1.getY(i), pivot - 0.12, pivot + 0.12);
    const upper = t < 1;
    const a = upper ? MathUtils.lerp(1, halfCos, t) : MathUtils.lerp(halfCos, c, t - 1);
    const b = upper ? t * halfSin : MathUtils.lerp(halfSin, s, t - 1);
    return { a, b, inv: 1 / (a * a + b * b) };
  };
}

// 膝を曲げると、裏側の布は太腿とふくらはぎを最短距離でつなぐ。
// 屈曲の中心を鋭く折らず、スーツは約26mm、綿パンは約37mmにわたって連続的に丸める。
function kneeBridge(mesh: SkinnedMesh, knee: Vector3, thigh: number, shin: number) {
  const { restPosition: origin } = mesh.geometry.attributes;
  const wool = mesh.name === "Trousers";
  const flex = 0.77;
  const half = thigh - 0.5 * flex,
    ca = Math.cos(half),
    sa = Math.sin(half);
  const fold = kneeRotation(mesh, flex - (thigh - shin));
  return (i: number, y: number, z: number) => {
    const rear = z < -0.28 && Math.abs(y) < 0.146;
    if (!rear) return { sideY: 0, sideZ: 0 };
    const { a: u, b: v, inv } = fold(i);
    const dy = origin.getY(i) - knee.y,
      dz = origin.getZ(i) - knee.z;
    const py = u * dy - v * dz,
      pz = v * dy + u * dz;
    const axial = -ca * py + sa * pz;
    const depth = sa * py + ca * pz;
    const breadth = (wool ? 0.07 : 0.069) + 0.008 * smoothstep(-y, -0.032, 0.084) + 0.006 * smoothstep(y, 0.064, 0.132);
    const bridge =
      (z * breadth - Math.sin(flex * 0.5) * Math.sqrt(axial * axial + (wool ? 0.00068 : 0.0014))) /
      Math.cos(flex * 0.5);
    const face = smoothstep(-z, 0.28, 0.86) * (1 - smoothstep(Math.abs(y), 0.075, 0.146));
    const push = MathUtils.clamp(bridge - depth, wool ? -0.018 : -0.026, 0.001) * face * inv;
    return { sideY: push * (u * sa + v * ca), sideZ: push * (u * ca - v * sa) };
  };
}

// 折った型紙をそのまま厚くすると裏の折り返しと明るい縁が強まる。
// 太腿とふくらはぎの接線をつなぐ断面を着座時に作り、動かす前の座標で保持する。
function seatedKnee(mesh: SkinnedMesh, knee: Vector3, thigh: number, shin: number) {
  const { restPosition: rest } = mesh.geometry.attributes;
  const wool = mesh.name === "Trousers";
  const c = Math.cos(thigh),
    s = Math.sin(thigh);
  // 綿パンは立位で裁断しているため、着座時の約87度の屈曲を取り除いておく。
  const fold = kneeRotation(mesh, wool ? 0 : 1.52 - (thigh - shin));
  return (i: number, y: number, z: number) => {
    const support = !wool && z < -0.6 && y > 0.084 && y < 0.295;
    if (support) {
      const depth = (rest.getY(i) - knee.y) * s + (rest.getZ(i) - knee.z) * c;
      const target = z * (0.069 + 0.079 * (y - 0.09));
      const weight = smoothstep(y, 0.084, 0.138) * (1 - smoothstep(y, 0.246, 0.295)) * smoothstep(-z, 0.6, 0.95);
      const shift = MathUtils.clamp(target - depth, -0.0065, 0.001) * weight;
      return { dy: shift * s, dz: shift * c };
    }
    const behind = z < -0.36 && Math.abs(y) < 0.104;
    if (!behind) return { dy: 0, dz: 0 };
    const t = (0.105 - y) / 0.21,
      u = 1 - t;
    const cubic = (a: number, b: number, c: number, d: number) =>
      a * u * u * u + 3 * b * t * u * u + 3 * c * t * t * u + d * t * t * t;
    const along = wool ? cubic(0.105, 0.054, 0.065, 0.067) : cubic(0.105, 0.049, 0.071, 0.074);
    const depth = wool ? cubic(0.073, 0.064, 0.059, 0.124) : cubic(0.07, 0.067, 0.056, 0.115);
    const axial = MathUtils.lerp(y > 0 ? -y : -(wool ? 0.13 : 0.05) * y, -along, -z);
    const rear = MathUtils.lerp(y > 0 ? 0 : y * 0.992, -depth, -z);
    const py = -c * axial + s * rear,
      pz = s * axial + c * rear;
    const { a, b, inv: scale } = fold(i);
    const weight = smoothstep(-z, 0.36, 0.9) * (1 - smoothstep(Math.abs(y), 0.067, 0.104));
    return {
      dy: (knee.y + (a * py + b * pz) * scale - rest.getY(i)) * weight,
      dz: (knee.z + (a * pz - b * py) * scale - rest.getZ(i)) * weight,
    };
  };
}

// 静止型紙だけの皺は脚を伸ばしても残り、横へ踏み込んだときは膝裏から外れる。
// 張る側と余る側は毎回ボーンから求め、折り目の位置は地の目に留めておく。
export function trouserKnees(mesh: SkinnedMesh) {
  const { _cloth: cut, uv1, position } = mesh.geometry.attributes;
  const wool = mesh.name === "Trousers";
  const hingeAt = wool ? 22 / 36 : 0.5;
  const inverse = new Quaternion();
  const lobe = (d: number) => Math.exp(-d * d);
  const panels = ["R", "L"].map((side, index) => {
    const knee = mesh.skeleton.getBoneByName("Knee" + side)!;
    const ankle = mesh.skeleton.getBoneByName("Ankle" + side)!;
    const hinge = mesh.skeleton.getBoneByName("KneeFold" + side)!;
    const upper = knee.position.clone().normalize();
    const lower = ankle.position.clone().normalize();
    const a = Math.atan2(upper.z, -upper.y);
    const b = Math.atan2(lower.z, -lower.y);
    const sign = index === 0 ? -1 : 1;
    const bind = mesh.skeleton.boneInverses[mesh.skeleton.bones.indexOf(knee)].clone().invert();
    const rest = new Vector3().setFromMatrixPosition(bind);
    const chair = seatedKnee(mesh, rest, a, b);
    const ring = wool && mesh.skeleton.getBoneByName("Ring3" + side);
    const tip = new Vector3();
    const press: { i: number; amount: number }[] = [];
    const bridge = kneeBridge(mesh, rest, a, b);
    const folds: { i: number; ny: number; nz: number }[] = [];
    let weight = 0;
    const strip: {
      i: number;
      x: number;
      y: number;
      z: number;
      slack: number;
      pull: number;
      ease: number;
      spread: number;
      dy: number;
      dz: number;
      sideY: number;
      sideZ: number;
      shin: number;
    }[] = [];
    for (let i = 0; i < cut.count; i++) {
      // figure.ease_knee の膝高 0.465 m を裾からの裁断丈へ移した位置。
      const y = cut.getW(i) - 0.344;
      // 上に手を置く座位では、薬指が当たるセンタープレスの山を薄く沈める。
      const top = ring && uv1.getX(i) === 2 * sign && Math.abs(y - 0.078) < 0.052 && cut.getY(i) > 0.87;
      if (top) press.push({ i: 3 * i, amount: 0.00076 * lobe((y - 0.078) / 0.025) * lobe(cut.getX(i) / 0.29) });
      const near = uv1.getX(i) === 2 * sign && y < 0.298 && y > -0.157 && (!wool || cut.getY(i) < 0.98);
      if (!near) continue;
      const x = cut.getX(i),
        z = cut.getY(i);
      const flank = x * sign;
      // 静止時の法線には皺の傾きが乗る。裁断時の向きを figure.ease_knee と揃え、地の目から押し出す。
      const axis = y > 0 ? (-y * hingeAt) / 0.43 : (-y * (1 - hingeAt)) / 0.4;
      const pitch = a + (b - a) * smoothstep(axis, -0.126, 0.126);
      // 膝の両側から斜めに寄る布を内側に溜める。谷を削ると脛の付け根が細くなる。
      const fold = y + 0.003 + 0.058 * z + 0.01 * flank + 0.004 * sign;
      const tuck = y - 0.043 - 0.034 * z + 0.008 * flank;
      const high = wool ? 0.0048 * lobe(fold / 0.022) : 0.0055 * lobe(fold / 0.018);
      const low = wool ? 0.0028 * lobe(tuck / 0.026) : 0.0036 * lobe(tuck / 0.019);
      const edge = 1 - smoothstep(Math.abs(y), 0.084, 0.112);
      const ridge = Math.max(high, low) + 0.24 * Math.min(high, low);
      const tension = (wool ? 0.0045 : 0.0052) * smoothstep(z, 0.06, 0.64) * (1 - smoothstep(z, 0.88, 0.98));
      const down = (y + 0.055 - 0.053 * flank + 0.02 * (z - 0.65) + 0.006 * sign) / 0.022;
      const up = (y - 0.056 + 0.036 * flank - 0.012 * (z - 0.65) - 0.005 * sign) / 0.023;
      const lowerPull = (wool ? 1 : 0.63) * tension * lobe(down) * (0.595 + 0.405 * smoothstep(flank, -0.5, 0.28)),
        upperPull = 0.7 * tension * lobe(up);
      const pull = lowerPull + upperPull;
      // 布の格子より狭い斜めの引き皺は頂点の移動だけでは斜面が均される。
      // 皺の山の位置を動かさず、同じ高さ関数の傾きを裁断方向へ補う。
      const slope = (wool ? 2.35 : 1.68) * ((down * lowerPull) / 0.022 + (up * upperPull) / 0.023);
      const visible = Math.abs(slope) > 0.001;
      if (visible) folds.push({ i: 3 * i, ny: Math.cos(pitch) * slope, nz: -Math.sin(pitch) * slope });
      const slack =
        ridge *
        smoothstep(z, -0.96, -0.52) *
        (1 - smoothstep(z, 0.56, 0.91)) *
        edge *
        (wool ? 1 : 1 - 0.8 * smoothstep(-flank, 0.64, 0.97));
      // 全周にゆとりを出すと膝頭の上下が膨らむ。脇の縫い線を裾に向けてなだらかに絞る。
      const width = wool ? 0.0105 * lobe((y - 0.057) / 0.106) : 0.0075 * lobe((y - 0.03) / 0.126);
      // 内股の縫い代には膝から逃がした布を重ねない。
      const inner = wool ? 0.91 : 0.79 * (1 - smoothstep(y, 0.006, 0.106));
      const ease =
        width *
        (smoothstep(flank, 0.38, 0.96) + inner * smoothstep(-flank, 0.46, 0.96)) *
        (1 - smoothstep(y, 0.139, 0.197)) *
        smoothstep(y, -0.156, -0.105);
      // 脚を開いた時に内股からの張力で太腿の中央がせり出す。内側の縫い目だけ
      // 布を膝寄りに移し、膝頭や外側の折れ線はそのまま残す。
      const seam = smoothstep(-flank, 0.64, 0.96);
      // 綿の内側は中間骨の前後で回転の配分が変わる。膝の上下に分けて
      // ゆとりを配り、中央の盛り上がりには重ねすぎない。
      const spread =
        seam *
        (wool
          ? 0.0015 * lobe((y - 0.022) / 0.039) - 0.0034 * lobe((y - 0.08) / 0.044) * smoothstep(z, -0.25, 0.24)
          : (0.0122 * lobe((y + 0.02) / 0.057) +
              0.0032 * lobe((y - 0.034) / 0.023) -
              0.0019 * lobe((y - 0.013) / 0.009) +
              0.0016 * lobe((y + 0.018) / 0.029)) *
            (1 - smoothstep(z, 0.01, 0.42)));
      // 深く折った綿の筒がすねへ張り付かないよう、脇と前面にふくらはぎまで続くゆとりを残す。
      const calfRoom = wool ? 0 : 0.004 * lobe((y + 0.074) / 0.069) * smoothstep(y, -0.157, -0.105);
      const { sideY, sideZ } = bridge(i, y, z);
      const { dy, dz } = chair(i, y, z);
      const fill = wool ? 0 : 0.003 * lobe((y + 0.091) / 0.024) * smoothstep(-z, 0.52, 0.97);
      strip.push({
        i: 3 * i,
        x,
        y: z * Math.sin(pitch),
        z: z * Math.cos(pitch),
        slack,
        pull,
        ease,
        spread: spread + calfRoom,
        dy,
        dz: dz - fill,
        sideY,
        sideZ: sideZ + calfRoom * smoothstep(z, 0.1, 0.9),
        shin: smoothstep(-y, 0.016, 0.057),
      });
    }
    const normal = new Vector3();
    const center = new Vector3();
    const calf = new Vector3();
    const flex = () => {
      // 両骨の単位ベクトルの差が膝の張る方向。中間骨の回転を戻して型紙と比較する。
      normal.copy(lower).applyQuaternion(knee.quaternion).sub(upper).negate();
      // 長さは屈曲角の半分の正弦を2倍した値。直立時は膝の上下に山を作らない。
      return normal.length();
    };
    const update = (room: number, bend: number, seated: number, open: number) => {
      const amount = room * smoothstep(bend, 0.35, 0.74);
      normal.multiplyScalar(1 / Math.max(0.001, bend)).applyQuaternion(inverse.copy(hinge.quaternion).invert());
      const loose = room * (1 - seated),
        sitting = room * seated,
        shaping = amount * (1 - seated);
      weight = shaping;
      const round = loose * smoothstep(bend, 0, 0.89);
      const easeIn = open * (wool ? loose : round);
      const output = position.array;
      const touches = ring && sitting > 0;
      if (touches) {
        const gap = tip.setFromMatrixPosition(ring.matrixWorld).distanceToSquared(center);
        const force = sitting * (1 - smoothstep(gap, 0.129 ** 2, 0.145 ** 2));
        for (const entry of press) output[entry.i + 1] -= force * entry.amount;
      }
      for (const { i, x, y, z, slack, pull, ease, spread, dy, dz, sideY, sideZ, shin } of strip) {
        const front = normal.x * x + normal.y * y + normal.z * z;
        const free = 1 - smoothstep(front, 0.48, 0.97);
        const lift = amount * (slack * free + pull) * (1 - seated * (1 - 0.55 * shin));
        output[i] += x * (lift + loose * ease + easeIn * spread);
        output[i + 1] += y * lift + sitting * dy + round * sideY;
        output[i + 2] += z * lift + sitting * dz + round * sideZ;
      }
    };
    const shade = () => {
      const held = weight === 0;
      if (held) return;
      const arr = mesh.geometry.attributes.normal.array;
      for (const { i, ny, nz } of folds) {
        const x = arr[i],
          y = arr[i + 1] + weight * ny,
          z = arr[i + 2] + weight * nz;
        const scale = 1 / Math.sqrt(x * x + y * y + z * z);
        arr[i] = x * scale;
        arr[i + 1] = y * scale;
        arr[i + 2] = z * scale;
      }
    };
    return { knee, ankle, center, calf, flex, update, shade };
  });

  const spacing = (a: Vector3, b: Vector3) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  let crossed = false;
  const drape = () => {
    // 脚を交差させる横歩きでは、膝頭が離れていても膝下どうしは接する。
    // 上げた足側のふくらはぎが反対の膝に当たるので、高低差は含めない。
    for (const leg of panels) {
      leg.center.setFromMatrixPosition(leg.knee.matrixWorld);
      leg.calf.setFromMatrixPosition(leg.ankle.matrixWorld).lerp(leg.center, 0.6);
    }
    const [right, left] = panels;
    const span = Math.min(spacing(right.center, left.center), spacing(right.calf, left.calf));
    const room = smoothstep(span, 0.143 ** 2, 0.164 ** 2);
    crossed = room === 0;
    if (crossed) return;
    const r = right.flex(),
      l = left.flex();
    // 片脚を振り上げたときに、着席で両膝を曲げたときの補正を入れない。
    const seated = smoothstep(Math.min(r, l), 0.88, 1.31);
    const open = smoothstep(span, 0.198 ** 2, 0.259 ** 2);
    right.update(room, r, seated, open);
    left.update(room, l, seated, open);
  };
  const shade = () => {
    if (crossed) return;
    for (const leg of panels) leg.shade();
  };
  return Object.assign(drape, { shade });
}
