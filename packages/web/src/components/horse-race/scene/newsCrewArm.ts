import { type Bone, type SkinnedMesh, MathUtils, Quaternion, Vector3 } from "three";
import { skinPatch } from "./newsSkinPatch";

const { smoothstep } = MathUtils;

// 同じ高さの肘でも、胸を横切るときだけ肩甲骨が前へ回る。
// 服と筋肉が別の可動域を使うと、片方だけが早く張り出す。
export function crewShoulderReach(axis: Vector3, sign: number, down: number) {
  const across = 1 - smoothstep(axis.x * sign, 0.08, 0.3);
  return down * smoothstep(axis.z, 0.15, 0.43) * across;
}

// 肩をすくめたり、腕を横に広げたりしたときは後ろに引く量を抑える。
export function crewShoulderRetraction(forward: number, down: number) {
  return down * smoothstep(-forward, 0.01, 0.36);
}

interface Arm {
  start: Vector3;
  first: Bone;
  hinge: Bone;
  tip: Bone;
}

// GNMの腕は肩・肘・手首が8、32、56番目の断面に対応する。
// 手首の途中で線形スキニングに戻すと、掌を返すほど手根部が細くなる。
const joint = 32 / 56;

// 面の交差を防ぐだけでは、肘の内側に黒い隙間が残る。深く曲げるときは
// 折り目の両側だけを二等分面から約0.5mmの位置まで寄せる。
function pressFold(
  x: number,
  y: number,
  height: number,
  lateralSq: number,
  volume: number,
  closed: number,
  { side, reach }: { side: number; reach: number }
) {
  const touching = closed * smoothstep(y, 0.046, 0.072) * volume;
  const compressed = x * (1 - 0.83 * touching * Math.exp(-((x / 0.021) ** 2)));
  const overlap = 0.002 - Math.sign(side) * compressed;
  const repel = overlap > 0.005 ? overlap : Math.max(0, overlap + 0.005) ** 2 / 0.02;
  const touch = compressed + side * closed * repel * reach;
  // 奥の皮膚を残して手前から寄せると、横から見た折り目が袋状に開く。
  const force = closed * reach * smoothstep(height, 0.061, 0.077);
  const center = 1 - smoothstep(lateralSq, 0.006 ** 2, 0.00062);
  const sealing = 0.93 * center * force * (1 - smoothstep(Math.abs(touch), 0.003, 0.019));
  return touch + (0.00049 * side - touch) * sealing;
}

// 補正が遠くまで残ると肘をたたんだときに前腕と干渉する。範囲の端で傾きもゼロにする。
function cushion(x: number, y: number) {
  const f = Math.max(0, 1 - (x * x + y * y) / 8);
  const square = f * f;
  const fourth = square * square;
  return fourth * fourth;
}

// 角度が深くなるほど、肘頭の尖りは抑えて上顆を覆う皮膚を両側へ広げる。
function shapeElbow(
  point: Vector3,
  along: Vector3,
  inward: Vector3,
  axis: Vector3,
  load: number,
  foldedBack: number,
  slack: number
) {
  const x = point.dot(along),
    y = point.dot(inward),
    z = point.dot(axis);
  const ridge = cushion((x + 0.007) / 0.023, (y + 0.002) / 0.024);
  point.addScaledVector(axis, 0.0042 * load * ridge * (z / Math.sqrt(z * z + 0.013 ** 2)));
  const back = load * (1 - smoothstep(y, -0.021, 0));
  if (back) {
    const head = 0.00185 * (1 - 0.96 * foldedBack) * cushion((x - 0.002) / 0.017, z / 0.018);
    const bridge = (0.22 + 0.78 * foldedBack) * cushion(x / 0.027, z / 0.025);
    point.addScaledVector(inward, -back * (head + 0.0015 * bridge));
    point.addScaledVector(along, 0.007 * back * bridge * (x / Math.sqrt(x * x + 0.011 ** 2)));
  }
  // 接触前の肘窩では折り目の両側を丸く保つ。
  const crook = slack * load * smoothstep(y, 0.011, 0.036) * (1 - smoothstep(y, 0.052, 0.066));
  if (crook) {
    const fold = cushion((x + 0.002) / 0.011, z / 0.031);
    const mound = cushion((Math.abs(x) - 0.025) / 0.015, z / 0.033);
    point.addScaledVector(inward, crook * (0.0035 * mound - 0.00255 * fold));
  }
}

export function crewArm(mesh: SkinnedMesh, arm: Arm) {
  const { geometry, skeleton } = mesh;
  const { position, normal, uv1, _straight, armMap, skinIndex, skinWeight } = geometry.attributes;
  const wrist = skeleton.bones.indexOf(arm.tip);
  const shoulder = skeleton.bones.indexOf(arm.first);
  const { sites, count, normals } = skinPatch(geometry, i => {
    const sameSide = position.getX(i) * arm.start.x > 0;
    const exposed = uv1.getX(i) === 0 && uv1.getY(i) > 0.34;
    const heel = skinIndex.getY(i) === wrist && skinWeight.getY(i) < 1;
    return sameSide && (exposed || heel);
  });
  const elbow = arm.start.clone().add(arm.hinge.position);
  const upper = arm.hinge.position.clone().normalize();
  const armLength = arm.hinge.position.length();
  const forearmLength = arm.tip.position.length();
  const lower = arm.tip.position.clone().normalize();
  const held = upper.angleTo(lower);
  const bind = new Quaternion().setFromUnitVectors(upper, lower);
  const unbend = bind.clone().invert();
  const pivot = arm.tip.position.clone().applyQuaternion(unbend);

  const sideName = arm.start.x > 0 ? "L" : "R";
  const bendKey = "elbow" + sideName;
  mesh.userData[bendKey] = held;
  const radial = skeleton
    .getBoneByName("Index1" + sideName)!
    .position.clone()
    .sub(skeleton.getBoneByName("Little1" + sideName)!.position)
    .projectOnPlane(lower)
    .normalize()
    .applyQuaternion(unbend);
  const palm = upper.clone().cross(radial).multiplyScalar(Math.sign(arm.start.x));
  const thenar = radial.clone().multiplyScalar(0.74).addScaledVector(palm, 0.67);
  const inside = lower.clone().projectOnPlane(upper).normalize();
  const crease = lower.clone().sub(upper).normalize();
  const outside = lower.clone().cross(upper).normalize();
  const rotation = new Quaternion();
  const handAxis = skeleton
    .getBoneByName("Middle1" + sideName)!
    .position.clone()
    .normalize()
    .applyQuaternion(unbend);
  const flexion = new Vector3(),
    bisector = new Vector3();
  const samples = sites.map(i => {
    const t = uv1.getX(i) === 0 ? uv1.getY(i) : 1;
    const weight = skinIndex.getY(i) === wrist ? skinWeight.getY(i) : skinIndex.getX(i) === wrist ? 1 : 0;
    const arc = smoothstep(t, joint - 0.16, joint + 0.16);
    const lift = smoothstep(t, 0.35, 0.51);
    const reach = smoothstep(t, 0.351, 0.46) * (1 - smoothstep(t, 0.67, 0.79));
    const folded = new Vector3().fromBufferAttribute(position, i).sub(elbow);
    // 関節の内側と外側で頂点の間隔が違う。頂点列の番号だけで捻ると
    // 肘のすぐ下に余りが集中するため、前腕骨に沿った長さで分配する。
    const span = folded.dot(lower) / forearmLength;
    const progress = MathUtils.clamp((span - 0.048) / 0.9, 0, 1);
    const turn = MathUtils.lerp(progress, smoothstep(progress, 0, 1), 0.31);
    const roll = smoothstep(t, 0.57, 0.69) * Math.max(turn, smoothstep(t, 0.9, 0.97));
    const contact = smoothstep(folded.dot(crease), 0.014, 0.052) * (1 - smoothstep(Math.abs(t - joint), 0.053, 0.152));
    folded.applyQuaternion(rotation.identity().slerp(bind, arc).invert());
    const lateral = folded.dot(outside) * Math.sign(arm.start.x);
    const marked = t < 0.88;
    const distance = (t - joint) * (56 / 24) * (t < joint ? armLength : forearmLength);
    armMap.setXYZ(i, lateral / 0.08, distance / 0.3, marked ? folded.dot(inside) / 0.08 : 0);
    const extend = new Vector3().fromBufferAttribute(_straight, i).sub(folded).multiplyScalar(reach);
    // 回外では橈骨と尺骨がほぼ平行に並ぶ。握りの形のまま捻ると手首の少し上が痩せすぎる。
    const along = folded.dot(upper);
    const r = Math.sqrt(Math.max(0.000001, folded.lengthSq() - along * along));
    const distal = smoothstep(span, 0.24, 0.55) * (1 - smoothstep(span, 0.7, 0.98));
    const thumb = folded.dot(radial) / r;
    const ellipse = thumb * thumb;
    const contour =
      0.037 +
      0.00265 * (1 - ellipse) -
      0.0131 * smoothstep(span, 0.24, 0.91) +
      0.0056 * ellipse * smoothstep(span, 0.38, 0.82);
    // 親指の側面を一様に太らせると、横から見た手関節にこぶができる。
    // 前腕の橈骨側から母指球に向きを移し、掌の固定点に達する前に補正を抜く。
    const ridge = smoothstep(span, 0.43, 0.67) * (1 - smoothstep(span, 0.69, 0.89)) * smoothstep(thumb, 0.03, 0.56);
    const heel =
      smoothstep(span, 0.69, 0.96) *
      (1 - smoothstep(span, 0.96, 1.08)) *
      (1 - smoothstep(weight, 0.82, 1)) *
      smoothstep(folded.dot(thenar) / r, 0.62, 0.97);
    const fullness = t > joint ? 0.78 * distal * (contour / r - 1) + 0.064 * ridge + 0.096 * heel : 0;
    const side = Math.sign(t - joint) * smoothstep(Math.abs(t - joint), 0.033, 0.11);
    return {
      wristFit: smoothstep(span, 0.42, 0.47) * (1 - smoothstep(weight, 0.81, 1)),
      weight,
      radialShift: 0.006 * weight * (1 - weight),
      arc,
      fullness,
      contact: contact * (0.5 - arc),
      side,
      reach,
      lift: lift * (1 - roll),
      roll,
      folded,
      extend,
    };
  });
  // 肩座標で肘と手首を解く。GPUでは肩の回転だけを掛け、指先は通常の骨に残す。
  for (let k = 0; k < count; ++k) {
    const i = sites[k];
    skinIndex.setXY(i, shoulder, shoulder);
    skinWeight.setXY(i, 1, 0);
  }
  const lastWrist = new Quaternion(0, 0, 0, 0);
  const bendWrist = new Quaternion();
  const bendAxis = new Vector3();
  const wristAxis = new Vector3();
  const last = new Quaternion(0, 0, 0, 0);
  const points = new Float64Array(3 * sites.length);
  const p = new Vector3();
  const along = new Vector3();
  const inward = new Vector3();
  const fullBend = new Quaternion();
  const swing = new Quaternion();
  const twist = new Quaternion();
  return () => {
    const hinge = arm.hinge.quaternion;
    const hand = arm.tip.quaternion;
    const unchanged = Math.abs(hinge.dot(last)) > 0.99999995 && Math.abs(hand.dot(lastWrist)) > 0.99999995;
    if (unchanged) return;
    last.copy(hinge);
    lastWrist.copy(hand);
    bendWrist.copy(unbend).multiply(hand).multiply(bind);
    flexion.copy(handAxis).applyQuaternion(bendWrist);
    bisector.addVectors(upper, flexion).normalize();
    flexion.projectOnPlane(upper);
    wristAxis.set(bendWrist.x, bendWrist.y, bendWrist.z);
    const wristAngle = 2 * Math.atan2(wristAxis.length(), Math.abs(bendWrist.w));
    wristAxis.normalize().multiplyScalar(bendWrist.w < 0 ? -1 : 1);
    const forearm = p.copy(lower).applyQuaternion(hinge);
    swing.setFromUnitVectors(upper, forearm);
    bendAxis.set(swing.x, swing.y, swing.z).normalize();
    const angle = upper.angleTo(forearm);
    mesh.userData[bendKey] = angle;
    fullBend.setFromAxisAngle(bendAxis, angle);
    const extension = Math.max(0, 1 - (angle / held) ** 2);
    // 前腕の回内を肘頭まで渡すと、掌を返すだけで上腕の内側が裏へ回る。
    // 伸び切ったときは曲げる面が定まらないので、上腕の軸回転を止める。
    const swivel = -Math.atan2(forearm.dot(outside), Math.max(0, forearm.dot(inside))) * smoothstep(angle, 0.23, 1.24);
    // 深く曲げると上腕と前腕が接する。内側まで骨と一緒に回すと
    // 接触する皮膚が突き抜けるため、そこだけ曲げ角の二等分面に沿わせる。
    const compression = Math.max(0, angle - held + 0.21) / Math.max(angle, 1);
    // 最大屈曲まで待つと、前腕を返さない側だけ上腕の肉付きが遅れて戻る。
    const closed = smoothstep(angle, 2.09, 2.36);
    along.addVectors(upper, forearm).normalize();
    inward.subVectors(forearm, upper).normalize();
    const half = Math.sin(angle / 2);
    const opening = Math.cos(angle / 2);
    twist.copy(swing).invert().multiply(hinge).multiply(bind);
    const sine = twist.x * upper.x + twist.y * upper.y + twist.z * upper.z;
    const roll = 2 * Math.atan2(twist.w < 0 ? -sine : sine, Math.abs(twist.w));
    // 掌が正面に戻るだけで肘の内側が痩せないよう、前腕の捻りは
    // 手首側の厚みだけに使い、上腕と前腕の接触は曲げ角で決める。
    const turned = smoothstep(Math.abs(roll - swivel), 0.52, 1.92);
    // 原型はカンペを持った肘。そこに屈筋を重ねると紙を支える度に深い溝ができる。
    const moved = 1 - smoothstep(lower.dot(forearm), 0.93, 0.998);
    const flex = smoothstep(angle, 1.05, 2.25) * Math.max(moved, closed);
    const bent = smoothstep(angle, 0.29, 1.28);
    const foldedBack = smoothstep(angle, 1.41, 2.26);
    const slack = 1 - smoothstep(angle, 1.64, 2.14);
    const triceps = 0.0065 * flex * smoothstep(angle, 1.98, 2.5);
    const folded = triceps > 0 || closed > 0;
    const innerEdge = 0.012;
    // 腕ごとに回転軸を共有し、各頂点で同じ球面補間の角度を求め直さない。
    for (let k = 0; k < samples.length; ++k) {
      const sample = samples[k];
      p.copy(sample.folded).addScaledVector(sample.extend, extension);
      const spread = (0.76 + 0.24 * turned) * sample.fullness;
      if (spread) {
        const height = p.dot(upper);
        p.multiplyScalar(1 + spread).addScaledVector(upper, -spread * height);
      }
      const carpus = sample.weight > 0;
      if (carpus)
        p.sub(pivot)
          .applyQuaternion(rotation.setFromAxisAngle(wristAxis, wristAngle * sample.weight))
          .add(pivot);
      // 原型は手も曲げた状態なので、手首の回転だけを滑らかにしても
      // 親指の側が細くくびれる。前腕と中指の二等分線に沿って荷重を移す。
      if (sample.wristFit) {
        const d = p.sub(pivot).dot(bisector);
        const ease = smoothstep(d, -0.114, -0.051) * (1 - smoothstep(d, -0.018, 0.007));
        const shift = MathUtils.lerp(-0.017, 0.0045, smoothstep(d, -0.051, -0.018));
        p.addScaledVector(flexion, sample.wristFit * ease * shift).addScaledVector(radial, sample.radialShift);
        // 手根部まで一様に細くすると関節を失う。尺骨の頭を残し、
        // その手前で骨軸から離れすぎた皮膚だけを滑らかに押し戻す。
        const length = p.dot(upper);
        const support = smoothstep(-length, 0.002, 0.044) * (1 - smoothstep(-length, 0.073, 0.119));
        if (support) {
          const radius = Math.sqrt(Math.max(1e-8, p.lengthSq() - length * length));
          const excess = radius - (0.031 + 0.002 * smoothstep(-length, 0.026, 0.081));
          const sink = (0.5 * support * (excess + Math.hypot(excess, 0.002))) / radius;
          p.multiplyScalar(1 - sink).addScaledVector(upper, sink * length);
        }
        p.add(pivot);
      }
      twist.setFromAxisAngle(upper, sample.lift * swivel + sample.roll * roll);
      // 肘を過ぎると曲げは全量で、前腕の捻りだけが頂点ごとに変わる。
      const arc = sample.arc + sample.contact * compression;
      const bend = arc === 1 ? fullBend : rotation.setFromAxisAngle(bendAxis, angle * arc);
      p.applyQuaternion(rotation.multiplyQuaternions(bend, twist));
      // 肘を深く畳むまでは、内側の圧力がゼロの頂点に対して緩和曲線を評価しない。
      const y = flex && sample.reach ? p.dot(inward) : 0;
      const insideBend = sample.reach && (folded || y > innerEdge);
      if (insideBend) {
        const x = p.dot(along);
        const depth = y * opening - Math.abs(x) * half;
        // 横の面まで押し込むと、押し出された肘の先端に段差が残る。
        const lateral = p.dot(bendAxis);
        const lateralSq = lateral * lateral;
        const weight = flex * sample.reach * (1 - smoothstep(lateralSq, 0.009 ** 2, 0.041 ** 2));
        const outer = -x * half - y * opening;
        const alongUpper = y * half - x * opening;
        const mound = (alongUpper - 0.067) / 0.029;
        const relief = triceps ? triceps * sample.reach * smoothstep(outer, 0.006, 0.04) * Math.exp(-mound * mound) : 0;
        const outsideForearm = x * half - y * opening;
        const alongLower = y * half + x * opening;
        const prominence = (alongLower - 0.052) / 0.034;
        const ulna = closed
          ? 0.005 *
            closed *
            sample.reach *
            smoothstep(outsideForearm, 0.006, 0.037) *
            Math.exp(-prominence * prominence)
          : 0;
        const pressure = weight * smoothstep(depth, -0.024, 0.013) * smoothstep(y, innerEdge, 0.052);
        let volume = 0,
          settle = 0,
          gather = x;
        if (pressure) {
          volume = pressure * Math.exp(-(((y - 0.071) / 0.042) ** 2));
          settle = Math.exp(-(((y - 0.05) / 0.044) ** 2) - (x / 0.037) ** 2);
          // 深く畳んだときも谷底は動かさない。面が向き合った部分だけを寄せる。
          gather -= (0.018 + 0.022 * compression) * volume * Math.tanh(x / 0.028);
        }
        p.addScaledVector(inward, (relief + ulna) * opening + (0.013 - 0.002 * closed) * pressure * settle);
        const height = closed ? p.dot(inward) : 0;
        const separation = closed ? pressFold(gather, y, height, lateralSq, volume, closed, sample) : gather;
        // 中央だけを寄せると、横からは上腕と前腕の間が楔形に抜けて見える。
        // 接触部の両脇に厚みを戻し、二等分面のすぐ近くには折り目を残す。
        const band = closed * smoothstep(height, 0.029, 0.05) * (1 - smoothstep(height, 0.072, 0.111));
        if (band) {
          const flank = Math.abs(lateral);
          const fold = Math.exp(-((separation / 0.022) ** 2));
          const tissue = band * sample.reach * fold * smoothstep(flank, 0.001, 0.015);
          const contact = tissue * (1 - smoothstep(flank, 0.024, 0.039));
          // 上腕と前腕で太い側が逆になるため、同じ半径で押すとこぶが残る。
          const slope = 0.003 * Math.tanh(separation / 0.016);
          const radius = lateral * arm.start.x > 0 ? 0.038 - slope : 0.0295 + slope;
          const gap = radius - flank;
          const fill = 0.5 * (gap + Math.sqrt(gap * gap + 0.003 ** 2));
          p.addScaledVector(inward, 0.006 * contact);
          p.addScaledVector(along, -0.54 * contact * separation * fold);
          p.addScaledVector(bendAxis, 0.8 * Math.sign(lateral) * tissue * fill);
        }
        p.addScaledVector(along, (relief - ulna) * half + separation - x);
      }
      const aroundElbow = bent * (1 - smoothstep(p.lengthSq(), 0.052 ** 2, 0.081 ** 2));
      if (aroundElbow) shapeElbow(p, along, inward, bendAxis, aroundElbow, foldedBack, slack);
      p.toArray(points, 3 * k);
    }
    const outward = normals(points);
    for (let k = 0; k < count; ++k) {
      const i = sites[k];
      const offset = 3 * k;
      position.setXYZ(i, points[offset] + elbow.x, points[offset + 1] + elbow.y, points[offset + 2] + elbow.z);
      // 各頂点を一時ベクトルに転記せず、Vector3.normalize と同じ順で正規化する。
      const x = outward[offset],
        y = outward[offset + 1],
        z = outward[offset + 2];
      const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      normal.setXYZ(i, x * scale, y * scale, z * scale);
    }
    position.needsUpdate = normal.needsUpdate = true;
  };
}
