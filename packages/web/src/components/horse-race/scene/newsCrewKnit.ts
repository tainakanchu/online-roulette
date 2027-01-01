import { BufferAttribute, MathUtils, Matrix4, Quaternion, SkinnedMesh, Vector3 } from "three";
import { crewShoulderReach, crewShoulderRetraction } from "./newsCrewArm";
import { join, outer, pattern, smoothRings, stitch, underarmWeight, yokeFairing } from "./newsCrewSeam";
import type { TissueState } from "./newsTissue";

const { smoothstep } = MathUtils;
// 脇の一点だけを押し込むと胸側に深い折れが出る。縫い線からの距離で
// 引かれる量を分け、襟や裾には力を伝えない。対応関係は裁断時に固定できる。
function chestPanel(shirt: SkinnedMesh, sign: number, pivot: Vector3, anchors: number[]) {
  const { restPosition: source, _cloth: labels } = shirt.geometry.attributes;
  const seam = anchors.map(index => new Vector3().fromBufferAttribute(source, index));
  const shifts = seam.map(() => new Vector3());
  const neighbors = [];
  const point = new Vector3();
  for (const index of new Set(shirt.geometry.index!.array)) {
    point.fromBufferAttribute(source, index);
    const x = point.x * sign;
    const drop = pivot.y - point.y;
    const falloff = underarmWeight(drop);
    const outside = x < 0.046 || falloff === 0 || labels.getW(index) !== 0 || labels.getZ(index) !== 0;
    if (outside) continue;
    const links = [];
    let sum = 0,
      nearest = Infinity;
    for (let j = 0; j < seam.length; j++) {
      const d = point.distanceTo(seam[j]);
      nearest = Math.min(nearest, d);
      const nearby = d < 0.092;
      if (!nearby) continue;
      const weight = (1 - smoothstep(d, 0.012, 0.092)) ** 2 / (d * d + 0.00007);
      links.push({ weight, shift: shifts[j] });
      sum += weight;
    }
    const pressure = smoothstep(nearest, 0, 0.012) * smoothstep(x, 0.078, 0.117) * falloff;
    const reach = 1 - smoothstep(nearest, 0, 0.081);
    const fixed = pressure === 0 && reach === 0;
    if (fixed) continue;
    for (const link of links) link.weight *= reach / sum;
    const blade =
      smoothstep(-point.z + pivot.z, 0.05, 0.102) *
      smoothstep(x, 0.039, 0.088) *
      (1 - smoothstep(x, 0.119, 0.159)) *
      smoothstep(drop, -0.039, 0.046) *
      (1 - smoothstep(drop, 0.046, 0.186));
    neighbors.push({ index, pressure, links, blade });
  }
  return { shifts, neighbors };
}

// 0 で切ると、接触が始まった瞬間に袖の筋が跳ねる。接触前後の
// 5 mm だけ二次曲線でつなぎ、深い接触では押し戻す距離を変えない。
function pressureDepth(depth: number) {
  return depth > 0.005 ? depth : Math.max(0, depth + 0.005) ** 2 / 0.02;
}

// 肩を球で近似すると、腕を前に出すほど背中側にも同じだけ張り出す。
// 鎖骨から見た三角筋を上向きに5方向、前後に7方向から測る。
// 端の法線を補間し、支える面の切り替わりで稜線が出ないようにする。
function shoulderEnvelope(inner: SkinnedMesh, pivot: Vector3, sign: number) {
  const samples: number[] = [];
  const base = inner.geometry.attributes.position;
  for (let i = 0; i < base.count; i++) {
    const dx = sign * (base.getX(i) - pivot.x);
    const inside = dx >= -0.014 && base.getY(i) - pivot.y >= -0.064 && Math.abs(base.getZ(i) - pivot.z) < 0.075;
    if (inside) samples.push(i);
  }
  const slopes = Array.from({ length: 7 }, (_, i) => (i - 3) * 0.36);
  const planes = Array.from({ length: 5 }, (_, i) => {
    const a = (i * Math.PI) / 8;
    return { x: Math.cos(a), y: Math.sin(a), edge: new Float32Array(slopes.length) };
  });
  const p = new Vector3();
  const offset = new Vector3();

  function measure(local: Matrix4, rotation: Quaternion) {
    for (const plane of planes) plane.edge.fill(-Infinity);
    for (const i of samples) {
      inner.getVertexPosition(i, p).applyMatrix4(local).sub(pivot).applyQuaternion(rotation);
      const bias = Math.max(0, -p.y - 0.025) * 0.8 + Math.max(0, -p.x * sign - 0.01) * 0.67;
      for (const { x, y, edge } of planes) {
        const h = sign * p.x * x + p.y * y - bias;
        for (let k = 0; k < slopes.length; k++) edge[k] = Math.max(edge[k], h + slopes[k] * p.z);
      }
    }
  }

  function support(point: Vector3, row: number, brace: number, clearance: number, flex: number) {
    const x = sign * point.x,
      y = point.y,
      z = point.z;
    const outside = x < -0.027 || y < -0.091 || Math.abs(z) > 0.079;
    if (outside) return;
    let gap = 1,
      dx = 0,
      dy = 0,
      dz = 0;
    for (const { x: nx, y: ny, edge } of planes) {
      let nz = slopes[0];
      let depth = edge[0] - slopes[0] * z;
      for (let k = 1; k < slopes.length; k++) {
        const next = edge[k] - slopes[k] * z;
        const t = MathUtils.clamp(0.5 + (0.5 * (depth - next)) / 0.002, 0, 1);
        nz += (slopes[k] - nz) * t;
        depth += (next - depth) * t - 0.002 * t * (1 - t);
      }
      const d = depth - x * nx - y * ny;
      const t = MathUtils.clamp(0.5 + (0.5 * (gap - d)) / 0.005, 0, 1);
      gap += (d - gap) * t - 0.005 * t * (1 - t);
      dx += (nx - dx) * t;
      dy += (ny - dy) * t;
      dz += (nz - dz) * t;
    }
    const strength =
      brace * smoothstep(x, -0.027, -0.004) * (1 - smoothstep(-y, 0.039, 0.091)) * (1 - smoothstep(row, 12, outer));
    // 胸前まで腕を振ると、布の逃げ場は肩幅の方向だけでは足りない。
    // 前後の勾配の半分を使い、残りは袖の張りで受ける。面までの距離は
    // 方向ベクトルの長さの二乗で割って同じ深さに保つ。
    dz *= 0.5 * flex;
    // 胸の前に腕を寄せるとき、前肩まで押し上げると袖山が高くなる。
    // 三角筋の後ろだけを支え、袖口へ向かって圧力を逃がす。
    const rear = 1 - smoothstep(z, -0.012, 0.012);
    const release = smoothstep(-y, 0.018, 0.046) * smoothstep(row, 6, 9.5);
    const firmness = 1.29 + flex * (0.21 * rear - 0.58 * release);
    const dist = (pressureDepth(gap + clearance) * strength * firmness) / (1 + dz * dz);
    return offset.set(dx * dist, dy * dist, dz * dist);
  }
  return { measure, support };
}

// 袖口での接触を解いた後に同じ量を動かすと、折り返しの内側が腕に食い込む。
const drapeProfile = Array.from({ length: outer }, (_, i) => ({
  slope: 0.004 * smoothstep(i, 0, 3.5) * (1 - smoothstep(i, 4.5, 7.7)),
  taper: 0.0096 * smoothstep(i, 10.3, 14.3) * (1 - smoothstep(i, 15, outer + 1)),
  sag: 0.003 * smoothstep(i, 2, 8) * (1 - smoothstep(i, 14, outer)),
  tuck: 0.004 * smoothstep(i, 3, 9) * (1 - smoothstep(i, 13, outer)),
}));

function sleeveSide(shirt: SkinnedMesh, sleeve: SkinnedMesh, inner: SkinnedMesh, sign: number) {
  const cut = pattern(shirt, sleeve, sign);
  if (!cut) return;
  stitch(shirt, sleeve, cut);
  const { anchors, columns } = cut;
  const smooth = smoothRings(shirt, sleeve, cut);
  const panel = shirt.geometry.attributes;
  const { position, normal, sleeveFold } = sleeve.geometry.attributes;
  const side = sign > 0 ? "L" : "R";
  const shoulder = sleeve.skeleton.getBoneByName("Shoulder" + side)!;
  const upper = sleeve.skeleton
    .getBoneByName("Elbow" + side)!
    .position.clone()
    .normalize();
  const inverse = sleeve.skeleton.boneInverses[sleeve.skeleton.bones.indexOf(shoulder)];
  const pivot = new Vector3().setFromMatrixPosition(inverse.clone().invert());
  const { shifts, neighbors } = chestPanel(shirt, sign, pivot, anchors);
  const outerColumn = columns[((sign > 0 ? 3 : 1) * anchors.length) / 4];
  const local = new Matrix4(),
    rotation = new Quaternion();
  const p = new Vector3(),
    start = new Vector3(),
    goal = new Vector3();
  const up = new Vector3(),
    front = new Vector3(),
    out = new Vector3();
  const cross = new Vector3(),
    across = new Vector3(),
    axis = new Vector3();
  const tip = new Vector3(),
    tipOuter = new Vector3(),
    edge = new Vector3(),
    curve = new Vector3();

  const envelope = shoulderEnvelope(inner, pivot, sign);
  const rest = sleeve.geometry.attributes.restPosition;
  const lengths = columns.map(({ ids }) => {
    start.fromBufferAttribute(rest, ids[0]);
    return start.distanceTo(tipOuter.fromBufferAttribute(rest, ids[outer]));
  });
  // たるみを袖口まで均等に配ると、折り返しまで波打つ。
  // 脇の二本の折り筋は型紙に固定し、圧縮に合わせて深さだけを変える。
  const pleat = (x: number) => Math.exp(-(x * x)) - 0.52 * Math.exp(-(((x + 1.12) / 0.82) ** 2));
  const gathers = columns.flatMap(({ ids, rise, front: c }, j) => {
    const weight = smoothstep(Math.abs(c), 0.36, 0.87);
    if (!weight) return [];
    const restSq = lengths[j] ** 2;
    // 肩甲骨の上は下地が支える。背中に前脇と同じ谷を刻むと下着に刺さる。
    const back = c < 0;
    const supported = back ? smoothstep(rise, -0.16, 0.36) : 0;
    const crease = Float32Array.from({ length: outer }, (_, i) => {
      const high = pleat((i - 8.2 - 5.5 * rise) / 2.2);
      const low = pleat((i - 13.6 - 3.7 * rise) / 1.9);
      const fade = smoothstep(i, 0, 4) * (1 - smoothstep(i, 13, outer));
      const relief = high + 0.57 * low;
      return weight * fade * (relief + supported * Math.max(0, 0.2 - relief));
    });
    return [{ ids, rise, restSq, crease, back }];
  });

  function pullUnderarm(
    down: number,
    flex: number,
    inward: number,
    rearward: number,
    raise: number,
    settleShoulder: number
  ) {
    const tissue: TissueState | undefined = inner.userData.tissue;
    // 縫い目は肩に接したまま。身頃と三角筋にすき間のある部分だけで
    // 接触を解くと、袖山に伝わるはずの筋収縮が途中で消えてしまう。
    const lift = (tissue?.arms[sign < 0 ? 0 : 1].shoulder ?? 0) * 0.18;
    cross.fromBufferAttribute(position, outerColumn.ids[outer]).sub(pivot).projectOnPlane(upper).normalize();
    across.crossVectors(cross, upper).multiplyScalar(-sign);
    for (let j = 0; j < anchors.length; j++) {
      const { root, ids, front: c, rise, tension, crown, seamDrop, seamAdvance } = columns[j];
      shirt.getVertexPosition(root, start).applyMatrix4(local);
      // 挙手で袖下が張ったら身頃ごと引く。腕と同じだけ動かすと脇が持ち上がりすぎる。
      const stretch = raise ? tipOuter.fromBufferAttribute(position, ids[outer]).distanceTo(start) - lengths[j] : 0;
      const excess = raise ? smoothstep(stretch, 0.28 * lengths[j], 0.42 * lengths[j]) : 0;
      const pull =
        (0.009 + 0.004 * excess) * smoothstep(stretch, 0, 0.045) * raise * (1 - smoothstep(rise, -0.25, 0.5));
      const shift = shifts[j]
        .copy(pivot)
        .addScaledVector(upper, 0.023 - rise * 0.049)
        .addScaledVector(cross, -0.044 + rise * 0.033)
        .addScaledVector(across, -0.012 + c * 0.062);
      shift
        .sub(start)
        .multiplyScalar(tension * down)
        .addScaledVector(upper, pull)
        // 肘を後ろへ引くと袖ぐりの背側だけ布が余る。肩先まで引くと三角筋に刺さる。
        .addScaledVector(up, lift * crown - rearward * seamDrop - settleShoulder * crown * crown + 2 * pull)
        .addScaledVector(front, rearward * seamAdvance)
        .addScaledVector(front, 0.005 * (1 - down) * smoothstep(c, 0.31, 0.92))
        .addScaledVector(
          front,
          down *
            (0.02 + 0.002 * smoothstep(axis.z, 0.08, 0.48)) *
            smoothstep(c, 0.21, 0.87) *
            (1 - smoothstep(rise, 0.28, 0.87))
        )
        .addScaledVector(out, down * 0.004 * smoothstep(c, 0.46, 1) * (1 - smoothstep(rise, -0.24, 0.46)))
        .addScaledVector(
          front,
          0.01 *
            down *
            smoothstep(axis.z, -0.04, 0.43) *
            smoothstep(-c, 0.32, 0.99) *
            (1 - smoothstep(rise, 0.04, 0.75))
        )
        .applyQuaternion(shoulder.quaternion)
        .applyQuaternion(shoulder.parent!.quaternion);
      p.fromBufferAttribute(panel.position, root).add(shift);
      panel.position.setXYZ(root, p.x, p.y, p.z);
    }
    // 上腕が体側に戻るにつれて脇の布を内側へ逃がす。前に出した腕の
    // 中心軸だけを使うと袖の後端が刺さるので、楕円断面の内側に沿わせる。
    for (const { index, pressure, links, blade } of neighbors) {
      p.fromBufferAttribute(panel.position, index);
      for (const { weight, shift } of links) p.addScaledVector(shift, weight);
      const tension = 0.022 * blade * flex;
      p.x += sign * tension * 0.63;
      // 後ろへ振った腕を袖だけで包むと、肩甲骨の外縁で背中に段差が出る。
      p.z -= tension * 0.8 + 0.005 * rearward * blade;
      panel.position.setXYZ(index, p.x, p.y, p.z);
      if (!pressure) continue;
      const site = shirt
        .getVertexPosition(index, goal)
        .applyMatrix4(local)
        .sub(pivot)
        .applyQuaternion(shoulder.quaternion);
      const along = Math.max(0, -site.y);
      const z = site.z - axis.z * along * 0.6 + 0.019;
      // 袖口を越えても押し続けると、肘を寄せた側の身頃が胴に食い込む。
      const below = Math.max(0, along - 0.135);
      const radius = 0.067 + 0.006 * inward * smoothstep(site.z, 0.012, 0.063);
      const arcRadius = 0.136;
      const push = sign * (site.x - axis.x * along) + radius - (z * z + below * below) / (2 * arcRadius);
      // 肩より上まで脇の圧力を延長すると、腕を前に出した側の
      // 肩甲骨の上で身頃がくぼむ。
      const correction = pressureDepth(push) * smoothstep(-site.y, -0.015, 0.038);
      // 横に押し込むだけでは前脇に深い縦溝が残る。上腕断面の勾配に
      // 沿って身頃を前にも逃がし、接触の深さは同じに保つ。
      const slope = Math.max(0, z) / arcRadius;
      const forward = 0.55 * flex * slope;
      const shift = (down * pressure * correction) / (1 + slope * forward);
      panel.position.setXYZ(index, p.x - sign * shift, p.y, p.z + forward * shift);
    }
  }

  const fair = yokeFairing(shirt, sleeve, cut, pivot, shoulder);

  const row = Array.from({ length: outer + 1 }, () => new Vector3());
  const arc = row.map((_, i) => 0.115 * smoothstep(i, 2, 5) * (1 - smoothstep(i, 12, outer - 3)));

  const windward = neighbors.filter(({ index, pressure }) => pressure && panel.restPosition.getZ(index) > 0.105);
  const rim = columns.filter(({ rise, front }) => rise < -0.82 && front <= 0.01).map(({ ids }) => ids[outer]);
  const blended = new Vector3();
  // 袖口を固定半径で押すと、横風では貫通し、無風では胸がへこむ。
  // 折り返し手前の内側の弧と身頃の膨らみから、風で詰まった分を測る。
  function clearHem(reach: number) {
    if (!reach) return;
    let bound = 0,
      drift = 0;
    for (const id of rim) {
      edge.fromBufferAttribute(position, id).sub(pivot).projectOnPlane(upper);
      bound = Math.max(bound, edge.lengthSq());
      p.fromBufferAttribute(sleeve.geometry.attributes.simulatedPosition, id).sub(goal.fromBufferAttribute(rest, id));
      drift = Math.max(drift, p.dot(edge.normalize()));
    }
    const support = Math.sqrt(bound) + 0.002;
    for (const { index, pressure } of windward) {
      const inflated = Math.max(drift, panel.simulatedPosition.getZ(index) - panel.restPosition.getZ(index));
      const settled = inflated <= 0.003;
      if (settled) continue;
      shirt.getVertexPosition(index, p).applyMatrix4(local).sub(pivot);
      const along = p.dot(upper);
      const weight = smoothstep(along, 0.063, 0.099) * (1 - smoothstep(along, 0.156, 0.193));
      if (!weight) continue;
      p.addScaledVector(upper, -along);
      const radius = Math.max(p.length(), 0.001);
      const overlap = pressureDepth(support - radius);
      if (!overlap) continue;
      const depth = overlap * weight * pressure * reach * smoothstep(inflated, 0.003, 0.006);
      // 縫い目をならした後で押すと身頃の面が裏返る。
      // 先に変位を身頃のウェイトで戻し、袖ぐりまで圧力を分散する。
      p.multiplyScalar(depth / radius).applyQuaternion(shoulder.quaternion);
      p.lerp(blended.copy(p).applyQuaternion(shoulder.parent!.quaternion), panel.skinWeight.getX(index));
      p.add(goal.fromBufferAttribute(panel.position, index));
      panel.position.setXYZ(index, p.x, p.y, p.z);
    }
  }

  function drape() {
    smooth(0, 3);
    // 身頃を上腕の型紙座標に戻し、脇から袖先に向かって曲面を張る。
    local
      .copy(shirt.bindMatrixInverse)
      .multiply(shoulder.matrixWorld)
      .multiply(inverse)
      .multiply(sleeve.bindMatrix)
      .invert();
    rotation.copy(shoulder.quaternion).invert();
    up.set(0, 1, 0).applyQuaternion(rotation);
    front.set(0, 0, 1).applyQuaternion(rotation);
    out.set(sign, 0, 0).applyQuaternion(rotation);
    axis.copy(upper).applyQuaternion(shoulder.quaternion);
    const spread = smoothstep(upper.dot(up), -0.77, 0.08);
    const down = 1 - spread;
    const brace = 1 - smoothstep(axis.y, -0.46, 0.04);
    const height = p.copy(axis).applyQuaternion(shoulder.parent!.quaternion).y;
    const horizontal = spread * (1 - smoothstep(height, 0, 0.23));
    const flex = crewShoulderReach(axis, sign, down);
    const inward = flex * smoothstep(-axis.x * sign, 0.015, 0.23);
    const relaxedCap = down * (1 - flex);
    // 肘を外へ開いたまま前に振ると、胸に腕を寄せる flex がゼロでも前脇は縮む。
    const reach = relaxedCap * smoothstep(axis.z, 0.055, 0.4);
    // 後ろに引いた側も背中と袖を一緒にならす。縮む分のゆとりを
    // 先に確保しないと、三角筋の上で袖の内側に肌が出る。
    const rearward = crewShoulderRetraction(axis.z, down);
    const raise = spread * smoothstep(height, 0.015, 0.25);
    // 腕を寄せた側と背中に引いた側には、身頃と三角筋が隣り合う。袖口だけを
    // 絞ると肩が張るので、余裕がある範囲で袖ぐりを縫い合わせたまま落とす。
    const openArm = down * smoothstep(axis.x * sign, 0, 0.1) * (1 - smoothstep(rearward, 0.03, 0.56));
    const settleShoulder = 0.0045 * openArm * (1 - 0.6 * flex);
    pullUnderarm(down, flex, inward, rearward, raise, settleShoulder);
    clearHem(flex);
    if (brace) envelope.measure(local, shoulder.quaternion);
    const clearance =
      0.006 +
      0.003 * smoothstep(axis.z, 0.1, 0.47) +
      0.0015 * flex +
      0.0045 * inward +
      0.004 * relaxedCap +
      0.0034 * rearward;

    // 袖全体を細くすると三角筋の下にくびれが残る。
    // 腕を内側に寄せたときは袖山の高さと幅を一緒に抑える。
    const settle = openArm * smoothstep(axis.x * sign, -0.04, 0.33);
    const taper = (0.002 + 0.004 * flex) * down + 0.0015 * settle;
    const capWidth =
      (0.024 -
        0.003 * settle -
        0.012 * rearward -
        (0.0046 + 0.0029 * settle) * reach -
        0.015 * flex -
        0.0045 * smoothstep(axis.z, 0.14, 0.46)) *
      down;
    const capHeight =
      (0.0215 - 0.007 * settle - 0.011 * rearward - (0.0042 + 0.0038 * settle) * reach - 0.013 * flex) * down +
      0.004 * spread +
      0.0025 * horizontal -
      0.006 * rearward;
    const drawBack = 0.014 * flex - 0.003 * inward - 0.006 * rearward;
    const release = 7 + 3 * spread + 1.9 * horizontal;
    for (const { root, front: c, ids, crown, lower, wrinkle, fold, pinchEase, rear } of columns) {
      shirt.getVertexPosition(root, start).applyMatrix4(local);
      tip.fromBufferAttribute(position, ids[join]);
      tipOuter.fromBufferAttribute(position, ids[outer]);
      // 脇側は袖先との距離が短くなる。袖山と同じカーブを残すと
      // 腕を下ろしたときに布が折り返して身頃を突き抜ける。
      const span = edge.subVectors(tipOuter, start).dot(upper);
      const pinch = 1 - smoothstep(span, 0.059, 0.147);
      curve
        .copy(out)
        .multiplyScalar(capWidth * crown - 0.015 * lower * spread)
        .addScaledVector(up, capHeight * crown + 0.016 * lower * spread + 0.005 * c * c * down)
        .addScaledVector(front, (0.004 + 0.0015 * down) * c);
      // 腕を上げると袖の前側に折り筋が寄り、肩甲骨の側は伸びる。
      // 前後を同じ振幅で曲げると背中側に深い溝ができる。
      const gather = 0.0018 * smoothstep(c, 0, 0.8) - 0.0026 * smoothstep(-c, 0, 0.8);
      const wrinkleDepth = 0.0015 + 0.0038 * spread + raise * gather;
      const atFront = 0.006 * rearward * smoothstep(c, 0.18, 0.77);
      const across = crown * smoothstep(c, -0.61, 0.12);
      const armGap = clearance - 0.0031 * settle * crown - 0.0025 * rearward * crown * across;
      const drape = openArm * crown * (1 - 0.42 * flex);
      // 三角筋の後ろは下地が近い。肩の高さは前側で落とし、外周は三角筋の下で絞る。
      const smoothCap = drape * smoothstep(c, -0.26, 0.46);
      const narrow = drape * (1 - 0.33 * reach) + 0.42 * rearward * across;
      const contact = smoothstep(axis.z, 0.06, 0.44) * down * smoothstep(c, 0.32, 0.96);
      for (let i = 1; i < outer; i++) {
        const id = ids[i],
          t = i / join;
        p.fromBufferAttribute(position, id);
        const onCap = i < join;
        if (onCap) {
          const bow = 4 * t * (1 - t);
          goal.lerpVectors(start, tip, t).addScaledVector(curve, bow);
          goal.addScaledVector(front, c * wrinkle[i] * bow * wrinkleDepth);
          goal.lerp(p, smoothstep(i, release, join));
          const shelf = smoothstep(i, 7.1, 11.3) * (1 - smoothstep(i, 11.3, join));
          goal.addScaledVector(up, 0.00385 * horizontal * crown * shelf);
        } else goal.copy(p);
        // 袖口を狭くすると折り返しが腕に刺さる。三角筋から上腕に沿う部分だけを絞る。
        const taperAtRow = taper * smoothstep(i, 7, 12) * (1 - smoothstep(i, 12, outer));
        const tuck = 0.005 * rearward * smoothstep(i, 6, 13) * (1 - smoothstep(i, 14, outer));
        goal.addScaledVector(out, -(taperAtRow + tuck) * crown);
        goal.lerp(edge.lerpVectors(start, tipOuter, i / outer), pinch);
        goal.addScaledVector(up, -drapeProfile[i].sag * raise * lower);
        goal.addScaledVector(out, -drapeProfile[i].tuck * rearward * lower);
        const fullness = smoothstep(i, 0, 5) * (1 - smoothstep(i, 9, outer));
        goal.addScaledVector(front, fullness * (atFront + 0.009 * contact * pinchEase + 0.0033 * down * c * fold[i]));
        goal.addScaledVector(out, -fullness * 0.002 * contact * pinchEase);
        goal.addScaledVector(front, drawBack * rear * smoothstep(i, 0, 8) * (1 - smoothstep(i, 10, outer)));
        if (brace) {
          p.subVectors(goal, pivot).applyQuaternion(shoulder.quaternion);
          const push = envelope.support(p, i, brace, armGap, flex);
          if (push) goal.addScaledVector(out, push.x).addScaledVector(up, push.y).addScaledVector(front, push.z);
        }
        goal.addScaledVector(up, -drapeProfile[i].slope * smoothCap);
        goal.addScaledVector(out, -drapeProfile[i].taper * narrow);
        position.setXYZ(id, goal.x, goal.y, goal.z);
      }
      position.setXYZ(ids[0], start.x, start.y, start.z);
    }
    // 縫い線と袖口を固定したまま、縦の各列をならしてから周方向の張力を伝える。
    for (const { ids, crown } of columns) {
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i <= outer; i++) row[i].fromBufferAttribute(position, ids[i]);
        for (let i = 1; i < outer; i++) {
          goal.copy(row[i]);
          edge.addVectors(row[i - 1], row[i + 1]).addScaledVector(row[i], -2);
          goal.addScaledVector(edge, 0.225 * down);
          // 隣だけで張力を解くと、肩を引いた側の布が三角筋の端で角張る。
          // 袖山の曲げを前後3段へ分散する。脇のひだと袖口の返しは避ける。
          const tension = arc[i] * crown * relaxedCap;
          if (tension) {
            edge.addVectors(row[i - 3], row[i + 3]).addScaledVector(row[i], -2);
            goal.addScaledVector(edge, tension);
          }
          position.setXYZ(ids[i], goal.x, goal.y, goal.z);
        }
      }
    }
    for (let i = 1; i < join; i++) smooth(i, i < 10 ? 3 : 2);
    fair(local, Math.max(flex, 0.72 * rearward));
    // 縫い線をならす前に折ると脇のしわまで消える。端点の距離が
    // 型紙より縮んだ分だけ面外へ曲げ、縫い線と袖口は動かさない。
    const lift = smoothstep(height, 0.02, 0.41);
    const hanging = openArm * (1 - reach);
    const relaxed = flex + rearward + lift + reach + hanging < 0.001;
    if (relaxed) return;
    const chestFold = 0.007 * hanging + 0.041 * reach + 0.026 * flex + 0.027 * rearward + 0.031 * lift;
    const backFold = 0.017 * rearward + 0.012 * reach + 0.019 * lift;
    for (const { ids, rise, restSq, crease, back } of gathers) {
      const strain = back ? backFold : chestFold;
      if (!strain) continue;
      start.fromBufferAttribute(position, ids[0]);
      tipOuter.fromBufferAttribute(position, ids[outer]);
      const slack = Math.sqrt(Math.max(0, restSq - start.distanceToSquared(tipOuter)));
      // 面の法線差から陰を強めると三角形の境目が浮く。ひだの実際の高さを頂点で補間する。
      const depth = strain * slack;
      curve
        .copy(front)
        .multiplyScalar(back ? -1 : 1)
        .addScaledVector(out, 0.38 * rise)
        .multiplyScalar(depth);
      for (let i = 1; i < outer; i++) {
        sleeveFold.setX(ids[i], MathUtils.clamp((depth * crease[i]) / 0.004, -1, 1));
        goal.fromBufferAttribute(position, ids[i]).addScaledVector(curve, crease[i]);
        position.setXYZ(ids[i], goal.x, goal.y, goal.z);
      }
    }
  }

  function finish() {
    // 各面の法線はまだ上腕座標で計算する。最後に縫い線だけを
    // 身頃側の座標と法線へ戻し、stitch と同じウェイトで動かす。
    // UV の切れ目には同じ位置に二つの頂点がある。異なる法線を残すと、
    // 腕を回したときに本来はない縦線が袖口まで光る。
    const a = columns[0].ids,
      b = columns[anchors.length].ids;
    for (let i = 0; i <= outer; i++) {
      p.fromBufferAttribute(normal, a[i]).add(goal.fromBufferAttribute(normal, b[i])).normalize();
      normal.setXYZ(a[i], p.x, p.y, p.z);
      normal.setXYZ(b[i], p.x, p.y, p.z);
    }
    for (let j = 0; j < anchors.length; j++) {
      const { root, ids } = columns[j];
      p.fromBufferAttribute(normal, ids[0]).applyQuaternion(shoulder.quaternion);
      goal.copy(p).applyQuaternion(shoulder.parent!.quaternion);
      p.lerp(goal, panel.skinWeight.getX(root)).normalize();
      p.add(goal.fromBufferAttribute(panel.normal, root)).normalize();
      panel.normal.setXYZ(root, p.x, p.y, p.z);
    }
    for (const { root, ids } of columns) {
      position.setXYZ(ids[0], panel.position.getX(root), panel.position.getY(root), panel.position.getZ(root));
      normal.setXYZ(ids[0], panel.normal.getX(root), panel.normal.getY(root), panel.normal.getZ(root));
    }
  }
  return { drape, finish };
}

export function crewKnit(nodes: SkinnedMesh[]) {
  const shirt = nodes.find(m => m.name === "StaffShirt");
  const sleeve = nodes.find(m => m.name === "StaffSleeve");
  const inner = nodes.find(m => m.name === "BaseLayer");
  const missing = !shirt || !sleeve || !inner;
  if (missing) return;
  const fold = new BufferAttribute(new Int8Array(sleeve.geometry.attributes.position.count), 1, true);
  sleeve.geometry.setAttribute("sleeveFold", fold);
  const left = sleeveSide(shirt, sleeve, inner, 1);
  const right = sleeveSide(shirt, sleeve, inner, -1);
  const unstitched = !left || !right;
  if (unstitched) return;
  return {
    drape() {
      fold.array.fill(0);
      left.drape();
      right.drape();
      fold.needsUpdate = true;
    },
    finish() {
      left.finish();
      right.finish();
    },
  };
}
