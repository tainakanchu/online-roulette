import { Bone, MathUtils, SkinnedMesh, Vector3 } from "three";
import { skirtSeat } from "./newsSkirtSeat";

type Leg = { first: Bone; hinge: Bone; tip: Bone; start: Vector3 };
type HemRow = { top: number; edge: number; fold: number; inside: number };
const { smoothstep, lerp, clamp } = MathUtils;

// 立位で下へ返した裾をそのまま座位に移すと、内側の布が表へ反転する。
// 変形後の面に沿って折り返す。後ろ中心は独立した持ち出しがあるので結ばない。
function turnedHem(mesh: SkinnedMesh) {
  const { position, uv, _cloth: cut } = mesh.geometry.attributes;
  const rows = new Map<number, HemRow>();
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i) - Math.round(uv.getX(i));
    const depth = cut.getW(i);
    const hem = depth < 0.017 && Math.abs(u) < 0.45;
    if (!hem) continue;
    const row = rows.get(u) ?? { top: -1, edge: -1, fold: -1, inside: -1 };
    const panel = depth > 0,
      border = depth === 0,
      folded = depth > -0.003;
    if (panel) row.top = i;
    else if (border) row.edge = i;
    else if (folded) row.fold = i;
    else row.inside = i;
    rows.set(u, row);
  }
  const loop = [...rows.entries()].sort(([a], [b]) => a - b);
  const samples: (HemRow & { before: number; after: number; taper: number })[] = [];
  for (let i = 1; i < loop.length - 1; i++) {
    const [u, row] = loop[i];
    const before = loop[i - 1][1].edge;
    const after = loop[i + 1][1].edge;
    const complete = Math.min(before, after, row.top, row.fold, row.edge, row.inside) >= 0;
    if (!complete) continue;
    samples.push({ ...row, before, after, taper: 1 - smoothstep(Math.abs(u), 0.382, 0.45) });
  }
  const edge = new Vector3(),
    down = new Vector3(),
    normal = new Vector3(),
    q = new Vector3();
  return (bend: number) => {
    if (!bend) return;
    for (const row of samples) {
      edge.fromBufferAttribute(position, row.edge);
      down.fromBufferAttribute(position, row.top).sub(edge).normalize();
      q.fromBufferAttribute(position, row.after);
      normal.fromBufferAttribute(position, row.before).sub(q).cross(down).normalize();
      const weight = bend * row.taper;
      edge.addScaledVector(normal, 0.0021);
      q.fromBufferAttribute(position, row.fold).lerp(edge.addScaledVector(down, -0.001), weight);
      position.setXYZ(row.fold, q.x, q.y, q.z);
      q.fromBufferAttribute(position, row.inside).lerp(edge.addScaledVector(down, 0.006), weight);
      position.setXYZ(row.inside, q.x, q.y, q.z);
    }
  };
}

// The flare surrounds BOTH knees. Skinning each half to the nearer thigh
// tears the panel at centre front on the first stride.
export function skirtContact(mesh: SkinnedMesh, legs: Leg[], hip: Vector3) {
  const { position, restPosition: rest, uv, _cloth: cut } = mesh.geometry.attributes;
  const turnHem = turnedHem(mesh);
  const seat = skirtSeat(mesh, legs, hip);
  const length = legs[0].hinge.position.length();
  const legsAt = legs.map(leg => ({
    leg,
    knee: new Vector3(),
    calf: new Vector3(),
    base: leg.start.clone().sub(hip),
    thighInvY: 0,
    shinInvY: 0,
    thighScale: 0,
    shinScale: 0,
    releaseZ: 0,
  }));
  const lineR = new Float64Array(2 * position.count),
    lineL = new Float64Array(2 * position.count);
  const pattern = Array.from({ length: position.count }, (_, i) => {
    const a = uv.getX(i) * Math.PI * 2;
    const t = uv.getY(i);
    const c = Math.cos(a),
      s = Math.sin(a);
    const front = Math.sign(c) * Math.abs(c) ** 0.66;
    // 脇では前裾が膝に乗る面から、後ろ裾が垂れる面へ滑らかに回る。
    // 正負で分けたべき乗は脇線の傾きが無限大になり、裾先が尖る。
    const radius = 0.46 * (1 - smoothstep(Math.abs(c), 0.19, 0.75));
    const turn = c / (c * c + radius * radius) ** 0.17;
    const edge = Math.max(0, -cut.getW(i));
    // ウエスト位置を補正しても膝から裾までの長さは型紙の実寸に従う。
    const station = hip.y - rest.getY(i);
    const sitting = station + 0.058;
    const flare = smoothstep(t, 0.2, 1);
    const waist = 1 - smoothstep(t, 0.1, 0.31);
    const wrap = smoothstep(station, 0.24, 0.41) * s * s;
    const flank = s * s * smoothstep(c, -0.6, 0.15) * smoothstep(t, 0.37, 0.56) * (1 - smoothstep(t, 0.79, 0.99));
    const crease = 0.0026 * (Math.sin(141 * station + 8 * s) + 0.48 * Math.sin(92 * station - 6 * s));
    const settle =
      smoothstep(t, 0.29, 0.45) *
      (1 - smoothstep(t, 0.71, 0.83)) *
      smoothstep(Math.abs(s), 0.64, 0.96) *
      (1 - smoothstep(c, 0.05, 0.55));
    const pressure = smoothstep(station, 0.072, 0.14) * (1 - smoothstep(station, 0.18, 0.234));
    const gathers = 0.0018 * pressure * Math.sin(174 * station + 11 * c + 2 * s);
    const pucker = settle * (0.0038 + 0.0032 * Math.sin(74 * station - 6 * s + 13 * c) + gathers);
    // 脇の折り返しは裾から数センチで内側へ曲がる。縁を水平に
    // 詰めるだけでは、正面から見た両端に鋭い角が残る。
    const lip = smoothstep(Math.abs(s), 0.78, 0.974) * Math.max(0, (t - 0.955) / 0.045) ** 1.8;
    const width = 0.164 + 0.026 * flare - 0.026 * wrap + flank * crease + pucker - 0.0054 * lip;
    const lap = 0.5 * (turn + Math.hypot(turn, radius));
    const out = sitting + 0.093 * lap * (1 - smoothstep(sitting, 0.16, 0.47)) - 0.136 * (lap - turn);
    const around = smoothstep(out, 0.35, 0.49);
    const across = 0.079 - 0.042 * Math.max(0, out);
    // 膝の間では二本の脚それぞれの丸みに沿う。左右を鋭く結ぶと
    // 裾の中央がV字に折れ、薄い裏返しが表にのぞく。
    const knee = smoothstep(t, 0.67, 0.88) * smoothstep(c, 0.28, 0.69);
    const fall = knee * Math.exp(-12 * s * s);
    const ridge = Math.abs(s) + (knee * Math.max(0, 0.21 - Math.abs(s)) ** 2) / 0.42;
    const top = turn * across + 0.023 * Math.sin(ridge * Math.PI) + 0.006 * lap - 0.0135 * fall;
    const corner = clamp((out - 0.36) / 0.14, 0, 1);
    // 膝の外で垂れた布を後ろ裾と同じ向きに引くと、膝裏へ巻き込む。
    const curtain = smoothstep(c, -0.86, -0.52) * wrap;
    const curl = smoothstep(Math.abs(s), 0.68, 0.95) * smoothstep(c, 0.03, 0.49) * smoothstep(t, 0.85, 1);
    const d =
      0.026 * curtain -
      0.0086 * curl -
      0.0055 * knee -
      0.005 * fall +
      Math.min(out, 0.36) +
      0.092 * Math.sin(Math.PI * 0.5 * corner) -
      (0.036 - 0.078 * c) * wrap;
    // 後ろ身頃は座面から太腿の裏を通る。膝頭と同じ幅の楕円では、
    // 臀部の厚いところを後ろ裾が横断してしまう。
    const back = smoothstep(-c, 0.423, 0.913) ** 2;
    const seat = smoothstep(d, -0.096, -0.019) * (1 - smoothstep(d, 0.037, 0.167));
    const lower = -0.088 + 0.085 * Math.max(0, d) - 0.052 * seat;
    const lining =
      smoothstep(t, 0.865, 1) * (0.01 * smoothstep(-c, 0.714, 0.87) - 0.0055 * Math.exp(-(((c + 0.664) / 0.108) ** 2)));
    const rounded = smoothstep(t, 0.945, 1) * (1 - smoothstep(Math.abs(c), 0.035, 0.53));
    const rolled = smoothstep(t, 0.848, 1) * Math.exp(-(((c - 0.03) / 0.42) ** 2));
    const drape =
      0.018 * rolled +
      lining +
      top -
      back * Math.max(0, top - lower) -
      0.106 * corner ** 2 -
      0.044 * around * (1 - lap) -
      0.0105 * curtain +
      0.002 * lip;
    const thigh = smoothstep(c, 0.21, 0.52) * smoothstep(t, 0.241, 0.32) * (1 - smoothstep(t, 0.76, 0.83));
    const panel = new Vector3().fromBufferAttribute(rest, i).sub(hip);
    const norm = Math.hypot(0.71 * s, c);
    const nx = (0.71 * s) / norm,
      nz = c / norm;
    const free = smoothstep(station, 0.015, 0.067);
    const room = smoothstep(station, -0.023, 0.022) - free;
    const unpinned = smoothstep(station, 0.02, 0.168);
    const wind = smoothstep(station, -0.012, 0.136);
    const u = clamp(station / length, 0, 1);
    const below = Math.max(0, station - length);
    // 布目の波は型紙上で一定。歩行中に同じ三角関数を全頂点で評価しない。
    const vent = Math.abs(s) < 0.00001 && c < 0 ? panel.x : 0;
    const fold = new Vector3(
      s * (width - (edge > 0 ? 0.0011 : 0)) + vent,
      flare * (0.0027 * (1 - 0.84 * rolled) * Math.sin(111 * d + 9 * s) - 0.003 * c),
      0.25 * (panel.z - 0.15 * c) * flare
    );
    // 膝に取られた丈を脇から寄せる。下端を水平のまま広げると釣鐘型になる。
    const loose = smoothstep(t, 0.47, 0.98);
    const forward = smoothstep(c, -0.66, 0.66);
    // 膝幅をそのまま裾幅に足すと、脇が直線のまま周長だけが伸びる。
    // 膝上では幅を少し寄せ、下端で戻す。山は型紙の九つのひだに重ねる。
    const hanging = smoothstep(t, 0.38, 0.93);
    const bow = smoothstep(t, 0.495, 1);
    const arc = 4 * bow * (1 - bow);
    const phase = 6 * a - 1.65 * t + 0.66 * s;
    const pleatBase = Math.cos(phase) + 0.64 * Math.cos(9 * a + 0.78 * t);
    const pleatDepth = hanging * (0.014 * pleatBase * (1 - 0.73 * s * s * s * s) - 0.017 + 0.007 * Math.max(0, c) ** 4);
    const curve = pleatDepth + s * s * (0.014 * smoothstep(t, 0.765, 1) - 0.0185 * arc);
    const riseHem = loose * (0.0042 * pleatBase + 0.0037 * Math.sin(4 * a + 0.69));
    const lateral = smoothstep(Math.abs(s), 0.48, 0.94);
    const pleat = Math.sin(10 * a + 2.3 * t + 1.5 * s) + 0.58 * Math.sin(15 * a - 1.9 * t + 2 * c);
    const gather =
      loose * (-0.027 * lateral + 0.009 * pleat * (1 - 0.43 * forward)) -
      (0.001 + 0.005 * lateral) * smoothstep(t, 0.89, 1);
    const ripple = smoothstep(t, 0.7, 1) * (0.0052 * Math.sin(5 * a + 0.68) + 0.0032 * Math.sin(8 * a + 0.97));
    const hike = loose * (0.0061 * forward - 0.003 * (1 - forward));
    // 膝から脇に走る押しジワ。布目がずれないよう山と谷の位置は型紙で決める。
    const line = t - 0.565 - 0.19 * s * s + 0.046 * s + 0.017 * Math.sin(7 * s);
    const band = (d: number) => Math.exp(-((d / 0.064) ** 2)) - 0.3 * Math.exp(-(((d - 0.072) / 0.052) ** 2));
    const pinch = 0.0022 * forward * (band(line) + 0.45 * band(line - 0.158 + 0.06 * s));
    // 膝から反対の腰へ引かれると、同じ側の布が稜線へ寄る。脚を
    // 踏み替えるたびにひだを横断させず、左右の型紙の山を交互に起こす。
    const weight = smoothstep(t, 0.22, 0.397) * (1 - smoothstep(t, 0.615, 0.8)) * smoothstep(c, 0.06, 0.725);
    const pullLine = (slope: number, into: Float64Array) => {
      if (!weight) return;
      const u = (t - 0.49 - 0.28 * slope - 0.062 * slope * slope) / 0.057;
      const v = (t - 0.6 - 0.164 * slope) / 0.0439;
      const major = Math.exp(-u * u);
      const minor = 0.58 * Math.exp(-v * v);
      const ridge = 0.009 * weight * (major * (1 - 0.77 * u * u) + minor * (1 - 0.77 * v * v));
      const tuck = 0.007 * weight * (u * major + v * minor);
      into[2 * i] = ridge;
      into[2 * i + 1] = tuck;
    };
    pullLine(-s, lineR);
    pullLine(s, lineL);
    return {
      i,
      curve,
      riseHem,
      ease: s * loose,
      lag: Math.sin(phase) * hanging * 0.28 * (1 - 0.7 * s * s),
      gather,
      hike,
      ripple,
      pinch,
      // 歩幅に対する布の移動率は型紙上の列と丈で決まる。
      side: (s + 1) * 0.5,
      drift: (0.94 - 0.12 * flare) * unpinned,
      forward: 1 - 0.54 * flare,
      sideBias: s * 0.32,
      frontBias: 0.87 * front,
      rise: flare * (0.09 + 0.17 * Math.abs(c)),
      overKnees: station > 0.18 ? smoothstep(front, 0, 0.34) : 0,
      waist,
      d,
      drape,
      panel,
      fold,
      thigh,
      knee,
      nx,
      nz,
      free,
      room,
      rounded,
      unpinned,
      wind,
      u,
      below,
    };
  });
  const p = new Vector3(),
    q = new Vector3(),
    delta = new Vector3();
  const outside = (point: Vector3, nx: number, nz: number, stride: number, tension: number) => {
    let limit = -Infinity;
    let span = 0;
    for (const axis of legsAt) {
      const { knee, calf, base } = axis;
      const above = point.y - knee.y;
      const soft = 0.5 * (above + Math.sqrt(above * above + 0.055 ** 2));
      const fraction = clamp(1 + soft * axis.thighScale, 0, 1);
      const shin = clamp((above - soft) * axis.shinScale, 0, 0.31);
      const front = nz > 0 && axis.releaseZ > 0;
      const release = front ? smoothstep(shin, 0, 0.085) * axis.releaseZ * nz : 0;
      // 膝と脛への距離は同じ法線に投影してから合成し、断面の傾きにも使う。
      const upper = nx * knee.x + nz * knee.z;
      const lower = nx * calf.x + nz * calf.z;
      const reach = nx * base.x + nz * base.z + upper * fraction + (lower - 0.72 * nz * calf.z * release) * shin;
      const pad = 0.074 + 0.012 * smoothstep(above, 0.035, 0.2) - 0.009 * smoothstep(shin, 0.06, 0.18);
      // 脚を前や横へ振ると水平断面は楕円になる。布に向かう軸成分だけ
      // 半径を広げ、膝で脛と腿を急に切り替えてできる稜線を避ける。
      let margin = 0;
      if (stride) {
        const slope = Math.max(0, upper) * axis.thighInvY;
        const shinSlope = Math.max(0, lower) * axis.shinInvY;
        const tilt = lerp(shinSlope, slope, smoothstep(above, -0.103, 0.089));
        const wide = stride * smoothstep(tilt, 0.29, 0.64);
        if (wide) {
          const gain = lerp(0.66, 1, smoothstep(above, 0.048, 0.123));
          margin = wide * pad * gain * (Math.sqrt(1 + tilt * tilt) - 1);
        }
      }
      const edge = reach + pad + margin;
      span = edge - limit;
      limit = Math.max(limit, edge);
    }
    // 膝を持ち上げると両脚の間の布が張る。支持面を一度に切り替えると
    // 反対側の膝の下で谷が深く折れてしまうので、前身頃だけを丸くつなぐ。
    const shared = tension > 0 && nz > 0 && Math.abs(span) < 0.046;
    if (shared) {
      const overlap = 0.046 - Math.abs(span);
      limit += (tension * nz * overlap * overlap) / (4 * 0.046);
    }
    const gap = limit - nx * point.x - nz * point.z;
    return 0.5 * (gap + Math.sqrt(gap * gap + 0.012 ** 2));
  };
  // 歩行と着座を補間すると膝の手前を直線で横切る。腰の高さに関係なく、
  // 最後に前身頃を左右の膝頭とその間を結ぶ丸い面に沿わせる。
  const support = (point: Vector3, weight: number, shin: number) => {
    const [right, left] = legsAt;
    const start = right.base.x + right.knee.x;
    const end = left.base.x + left.knee.x;
    const span = end - start;
    const t = Math.abs(span) < 0.001 ? 0.5 : clamp((point.x - start) / span, 0, 1);
    const x = point.x - lerp(start, end, t);
    const y = point.y - lerp(right.knee.y, left.knee.y, t);
    const z = lerp(right.leg.start.z + right.knee.z, left.leg.start.z + left.knee.z, t) - hip.z;
    // 立ち座りで裾が脛を通る。膝頭を中心とした対称な丸みだけでは、
    // 斜めの突風で折り返しが膝下の細くなるところに巻き込まれる。
    const height = y < 0 ? shin : 0.074;
    const r2 = (x / 0.06) ** 2 + (y / height) ** 2;
    const clear = r2 >= 1 || point.z > z + 0.052;
    if (clear) return;
    const dip = 0.012 * (1 - smoothstep(Math.abs(t - 0.5), 0, 0.29));
    const limit = z + 0.041 * Math.sqrt(1 - r2) - dip;
    const gap = limit - point.z;
    const push = 0.5 * (gap + Math.sqrt(gap * gap + 0.005 ** 2));
    point.z += weight * push * (1 - smoothstep(r2, 0.55, 1));
  };
  return (hasChair = false) => {
    for (const axis of legsAt) {
      const { leg, knee, calf } = axis;
      knee.copy(leg.hinge.position).applyQuaternion(leg.first.quaternion);
      calf
        .copy(leg.tip.position)
        .normalize()
        .applyQuaternion(leg.hinge.quaternion)
        .applyQuaternion(leg.first.quaternion);
      // 水平断面における軸の傾きは姿勢で決まり、布の全頂点で同じ。
      axis.thighScale = 1 / Math.min(knee.y, -0.11);
      axis.shinScale = 1 / Math.min(calf.y, -0.42);
      axis.thighInvY = 1 / Math.max(-knee.y, 0.16);
      axis.shinInvY = 1 / Math.max(-calf.y, 0.38);
      axis.releaseZ = smoothstep(calf.z * -0.8, 0.08, 0.36);
    }
    const [right, left] = legsAt;
    const swing = (right.knee.z + left.knee.z) * 0.5;
    const height = -(right.knee.y + left.knee.y) * 0.5;
    const angle = Math.atan2(Math.max(0, swing), height);
    const seated = smoothstep(angle, 0.53, 1.36);
    const supportSeat = seat?.(angle, hasChair);
    const bend = smoothstep(seated, 0, 0.1);
    const shin = hasChair ? 0.074 + 0.037 * smoothstep(angle, 0.8, 1.015) : 0.074;
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    const pressure = seated ? mesh.geometry.getAttribute("handPressure")?.array : undefined;
    // 左右を揃えて腰を落とすときは座位の型紙に任せる。
    const incline = (axis: (typeof legsAt)[number]) => Math.hypot(axis.knee.x, axis.knee.z) * axis.thighInvY;
    const sideways = Math.max(Math.abs(left.knee.x), Math.abs(right.knee.x));
    const upright = 1 - smoothstep(angle, 0.72, 1.02);
    const lateral = smoothstep(sideways, 0.026, 0.053);
    const step = smoothstep(angle, 0.35, 0.445) * smoothstep(Math.abs(left.knee.y - right.knee.y), 0.002, 0.016);
    const stride = Math.max(lateral, step) * smoothstep(Math.max(incline(left), incline(right)), 0.38, 0.62) * upright;
    const rising = smoothstep(angle, 0.32, 0.47) * (1 - smoothstep(angle, 1.075, 1.243));
    // 左右の膝が同じ高さで交差しても、張った身頃は一瞬で垂れ戻らない。
    // 膝の高低差だけで切り替えず、横への張りと持ち上げた弧長を合わせる。
    const open = Math.hypot(left.knee.x, right.knee.x, left.knee.y - right.knee.y);
    const travel = Math.hypot(Math.max(0, sideways - 0.026), length * Math.max(0, angle - 0.35));
    const tension = smoothstep(travel, 0, 0.163) * smoothstep(open, 0.004, 0.012) * upright;
    // 前後に歩くときは幅をほぼ保ち、左右へ踏み込むと脇を引く。
    // 大股では張った身頃が細かいひだを抑える。
    const spreadX = 0.5 * Math.max(0, left.knee.x - right.knee.x);
    const reach = Math.hypot(travel, Math.max(0, spreadX - 0.026), (left.knee.z - right.knee.z) * 0.16);
    const outward = smoothstep(sideways, 0.09, 0.167);
    const drapeWeight = smoothstep(reach, 0, 0.092) * smoothstep(open, 0.004, 0.038) * upright * (1 - 0.34 * outward);
    const lean = clamp((left.knee.x + right.knee.x) * 2, -0.45, 0.45);
    const narrow = 0.61 * drapeWeight * spreadX;
    const pull = (k: Vector3) => tension * (0.48 + 0.52 * smoothstep(Math.hypot(k.x, k.z), 0.052, 0.29));
    const pullR = pull(right.knee),
      pullL = pull(left.knee);
    const kneeReach = Math.max(left.knee.z, right.knee.z);
    const kneeLift = 0.13 + 0.87 * smoothstep(kneeReach, 0.162, 0.253);
    // 高く振った膝で縦のゆとりを使い切ると、波よりも左右の膝の高低差が裾に出る。
    const lifted = smoothstep(kneeReach, 0.18, 0.26);
    const drag = 0.035 * (left.knee.y - right.knee.y);
    const flex = smoothstep(kneeReach, 0.122, 0.243) * smoothstep(open, 0.012, 0.087) * upright;
    const swingBias = left.knee.z - right.knee.z;
    // 膝が前後にすれ違う瞬間だけ、脚の間で布が急に閉じて反転するのを抑える。
    // 脛が平行な立ち座りや、横へ踏み出すときに同じゆとりを足すと裾が膨らむ。
    const passing =
      upright *
      (1 - smoothstep(sideways, 0.027, 0.059)) *
      smoothstep(Math.abs(left.calf.z - right.calf.z), 0.1, 0.35) *
      (1 - smoothstep(Math.abs(swingBias), 0.11, 0.195));
    const raisedLeft = swingBias > 0;
    const tug = flex * smoothstep(Math.abs(swingBias), 0.012, 0.089);
    const line = raisedLeft ? lineL : lineR;
    const gatherX = raisedLeft ? 0.63 : -0.63;
    // 立ち座りでは両腿がほぼ平行。片膝の踏み上げで同じ面を当てると、
    // 軸脚の裾まで一緒に押し上がり、膝下で急に折れ返る。
    const sitPressure = rising * (1 - 0.86 * flex);
    for (const piece of pattern) {
      const { i, panel, thigh, nx, nz, unpinned, u, below } = piece;
      delta.fromBufferAttribute(position, i).sub(panel).sub(hip);
      const nearR = right.knee.z * u + below * right.calf.z;
      const nearL = left.knee.z * u + below * left.calf.z;
      const sx = lerp(right.knee.x * u + below * right.calf.x, left.knee.x * u + below * left.calf.x, piece.side);
      const swingZ = (nearR + nearL) * 0.5;
      const difference = (nearL - nearR) * 0.5;
      const gap = Math.abs(difference);
      const blend = passing * u;
      const spread = blend
        ? Math.sqrt(gap * gap + (0.007 * blend) ** 2) + (0.0015 - 0.0068 * smoothstep(gap, 0.014, 0.043)) * blend
        : gap;
      p.copy(panel);
      p.x += sx * piece.drift;
      p.z += unpinned * (swingZ * piece.forward + difference * piece.sideBias + spread * piece.frontBias);
      p.y += (length - height) * u * 0.64 + spread * piece.rise;
      // 弧長を膝頭で下に回す。座面と膝裏の間では、後ろ裾は座面に沿わせる。
      if (seated) {
        const { d, drape, fold } = piece;
        q.set(
          fold.x + sx,
          drape * sin - d * cos + fold.y,
          d * sin + drape * cos + fold.z + 0.012 * piece.knee * (1 - seated)
        );
        if (piece.rounded) {
          const slack = -0.168 - q.y;
          q.y += 0.7 * piece.rounded * 0.5 * (slack + Math.sqrt(slack * slack + 0.003 ** 2));
        }
        p.lerp(q, seated * (1 - piece.waist));
      }
      p.addScaledVector(delta, piece.wind * (1 - 0.84 * seated));
      // 横風で既に伸ばされた部分まで二重に絞ると、後ろ裾が脛へ回り込む。
      const draw = tension
        ? lerp(pullR, pullL, piece.side) * (1 - outward * smoothstep(Math.abs(delta.z), 0.011, 0.034))
        : 0;
      if (draw) {
        p.x += nx * draw * piece.gather;
        p.y += draw * (piece.hike * kneeLift + piece.ripple);
        p.z += nz * draw * piece.gather;
      }
      // 膝の加速度と風を積分した格子の、地の目に沿う横ずれでひだを傾ける。
      // 脚に接した後で絞ると膝をすり抜けるため、次の接触判定より先に寄せる。
      if (drapeWeight) {
        const tangent = nz * delta.x - nx * delta.z;
        const wave = drapeWeight * ((0.94 + nx * lean) * piece.curve + piece.lag * tangent);
        p.x += nx * wave - narrow * piece.ease;
        p.y += drapeWeight * lerp(piece.riseHem, drag * piece.ease + 0.16 * piece.hike, lifted);
        p.z += nz * wave;
        const tuck = tug * line[2 * i + 1];
        p.x += gatherX * tuck;
        p.y += tuck;
      }
      // Support planes of the two swept leg capsules. Project after adding
      // wind so even a fast direction reversal cannot pull the hem through a knee.
      const moving = (piece.free + stride * piece.room) * (1 - seated);
      if (moving) {
        const clearance = outside(p, nx, nz, stride, flex);
        const push = clearance * moving + draw * piece.pinch + tug * line[2 * i];
        p.x += push * nx;
        p.z += push * nz;
      }
      // 立ち座りの中間は膝だけでなく、膝と股関節の間も半径が残る。
      // 腿の軸で測ると、水平に置いた裾へ膝が入り込むのを防げる。
      const touching = sitPressure && thigh;
      if (touching) {
        const along = p.z * sin - p.y * cos;
        const across = Math.max(0, Math.abs(p.x) - 0.084);
        const radius = 0.096 - 0.1 * along - 7.5 * across * across;
        const overlap = radius - (p.y * sin + p.z * cos);
        const push = 0.5 * (overlap + Math.sqrt(overlap * overlap + 0.000064)) * sitPressure * thigh;
        p.y += push * sin;
        p.z += push * cos;
      }
      const overKnees = bend * piece.overKnees;
      if (overKnees) support(p, overKnees, shin);
      if (pressure) p.y -= 0.00055 * pressure[i] * seated;
      p.add(hip);
      supportSeat?.(p);
      position.setXYZ(i, p.x, p.y, p.z);
    }
    // 大股で脇が引っ張られるときも折り返しを裏に保つ。
    turnHem(Math.max(seated, stride));
    position.needsUpdate = true;
  };
}
