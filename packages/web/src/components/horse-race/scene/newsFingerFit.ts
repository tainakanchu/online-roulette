import { Bone, BufferGeometry, MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from "three";

import { skinPatch } from "./newsSkinPatch";
import type { gripCueCard } from "./newsCardGrip";

interface Hand {
  cardGrip: ReturnType<typeof gripCueCard>;
  sign: number;
  fingers: Bone[];
  open: Quaternion[];
  arm: { end: Vector3; tip: Bone };
}

const { smoothstep } = MathUtils;
const thumbBase = 11; // mm

// 掌側から親指へ重みが切り替わる水かきと、拳を曲げた内側だけを緩める。
// 指腹まで均すと紙を押さえる指先が浮く。距離は伸ばした掌のmm座標。
function mobility(x: number, y: number) {
  const base = 84 - Math.max(0, -x) * 0.4;
  const thumb = smoothstep(x, 8, 27) * smoothstep(y, thumbBase, 36) * (1 - smoothstep(y, 53, 69));
  const knuckle =
    smoothstep(y, base - 29, base - 10) * (1 - smoothstep(y, base + 31, base + 45)) * (1 - smoothstep(x, 33, 49));
  return 0.64 * Math.max(thumb, knuckle);
}

interface Contact {
  index: number;
  finger: number;
  distal: boolean;
  web: boolean;
}

// 紙に触れた指腹は中央が平らになり、左右へ少し広がる。紙の裏は
// 親指の腹だけが当たる。側面では掌の縁を台紙の外側に残す。
function cardPressure(hand: Hand, pads: Contact[]) {
  const { cardGrip, sign } = hand;
  const centers = Array.from({ length: 5 }, () => new Vector3());
  const spread = cardGrip.crew ? 1.13 : 1;
  const inverse = new Matrix4();
  const p = new Vector3();
  return (points: Float64Array) => {
    const { plane, pressure, size } = cardGrip;
    if (!pressure) return;
    inverse.copy(plane).invert();
    for (const c of centers) c.z = Infinity;
    for (const { index, finger, distal } of pads) {
      if (!distal) continue;
      p.fromArray(points, 3 * index)
        .sub(hand.arm.end)
        .applyMatrix4(plane);
      const c = centers[finger];
      const d = finger === 0 ? -0.0155 * size - p.z : p.z;
      const near = d >= 0 && d < c.z && Math.abs(p.x) < 0.2 * size;
      if (near) c.set(p.x, p.y, d);
    }
    for (const { index, finger, distal, web } of pads) {
      p.fromArray(points, 3 * index)
        .sub(hand.arm.end)
        .applyMatrix4(plane);
      if (distal) {
        const c = centers[finger];
        const thumb = finger === 0;
        const d = (thumb ? -0.0155 * size - p.z : p.z) - c.z;
        const clear = d < 0 || d >= 0.0046 * spread || Math.abs(p.x) > 0.2 * size;
        if (clear) continue;
        const radius = Math.hypot(p.x - c.x, p.y - c.y);
        const stress =
          pressure * (1 - smoothstep(d / spread, 0.0008, 0.0046)) * (1 - smoothstep(radius / spread, 0.0035, 0.009));
        p.z += (thumb ? 1 : -1) * 0.965 * d * stress;
        p.x += (p.x - c.x) * 0.065 * stress;
        p.y += (p.y - c.y) * 0.065 * stress;
      } else {
        // 台紙の角をまたぐ辺も食い込まないよう、手が当たる部分を
        // 裏側の角に接する斜面に沿わせる。
        const offset = p.z + 0.0155 * size;
        const depth = Math.abs(offset);
        // 母指球は面に斜めに当たる。小指側と同様に真横に押すと
        // 水かきの裏を通る辺が台紙を横切る。
        const slope = web ? 0.84 : 0.065;
        const surface = 0.203 * size + 0.0001 + slope * offset;
        const distance = p.x * sign - surface;
        const clear = depth > 0.012 || distance > 0.005 || distance < -0.003;
        if (clear) continue;
        const stress = pressure * (1 - smoothstep(distance, 0.0009, 0.0048)) * (1 - smoothstep(depth, 0.005, 0.012));
        const shift = (stress * distance) / (web ? 1 + slope * slope : 1);
        p.x -= sign * shift;
        if (web) p.z += slope * shift;
      }
      p.applyMatrix4(inverse)
        .add(hand.arm.end)
        .toArray(points, 3 * index);
    }
  };
}

// 関節ごとに別の方向へ引かれる頂点を、曲げた後の座標でならす。
// 前腕の動きは掌に対して剛体変換なので、指の姿勢が同じ間は再計算しない。
export function fingerFit(geometry: BufferGeometry, hand: Hand) {
  const { position, normal, uv1, palmMap } = geometry.attributes;
  const { sign, fingers } = hand;
  const pivots = fingers.map((_, i) => {
    const p = hand.arm.end.clone();
    for (let k = i - (i % 3); k <= i; k++) p.add(fingers[k].position);
    return p;
  });
  const frame = fingers.map(() => new Matrix4());
  const previous = fingers.map(() => new Quaternion(0, 0, 0, 0));
  const wrist = new Matrix4();
  const root = (id: number) => (id % 3 === 0 ? wrist : frame[id - 1]);

  const movable: { base: number; fold: number; finger: number }[] = [];
  const bend = new Float32Array(5);
  const pads: Contact[] = [];
  const { sites, count, faces, normals } = skinPatch(geometry, i => {
    const sameHand = uv1.getX(i) * sign > 0;
    if (!sameHand) return false;
    const amount = mobility(palmMap.getX(i), palmMap.getY(i));
    const finger = Math.ceil(Math.abs(uv1.getX(i)) / 3) - 1;
    const phase = palmMap.getW(i);
    const distal = phase > 1.79;
    const face = palmMap.getZ(i);
    const heel = palmMap.getX(i) < -10 && palmMap.getY(i) > 31 && palmMap.getY(i) < 88;
    const web = hand.cardGrip.crew && !distal && palmMap.getX(i) > 6 && palmMap.getY(i) > 42 && palmMap.getY(i) < 82;
    const edge = web || (heel && palmMap.getW(i) < 0.45);
    const pressing = face > 0.1 && (distal || edge);
    // 強く握った時だけ関節の内側を緩める。常時ならすと机や紙に触れる指腹まで浮く。
    const crease = Math.min(Math.abs(phase - 1), Math.abs(phase - 2));
    const fold = finger === 0 ? 0 : 0.57 * smoothstep(face, 0.05, 0.8) * (1 - smoothstep(crease, 0.06, 0.34));
    // 母指球の下端は固定でも、隣接する面は親指の曲げで傾く。
    // 変位を与えずに面法線だけ追従させ、手首側との照りの段差を避ける。
    const thenar = hand.cardGrip.crew && finger === 0 && palmMap.getY(i) <= thumbBase && uv1.getY(i) > 0;
    const active = amount > 0 || fold > 0 || pressing || thenar;
    if (!active) return false;
    if (pressing) pads.push({ index: movable.length, finger, distal, web });
    movable.push({ base: amount, fold: Math.max(0, fold - amount), finger });
    return true;
  });
  const adjacent = Array.from({ length: count }, () => [] as number[]);
  for (let k = 0; k < faces.length; ++k) {
    const next = k % 3 === 2 ? k - 2 : k + 1;
    adjacent[faces[k]]?.push(faces[next]);
  }
  const samples = sites.map(i => {
    const id = Math.round(uv1.getX(i) * sign) - 1;
    const point = new Vector3().fromBufferAttribute(position, i);
    return { i, point, a: id < 0 ? wrist : root(id), b: frame[id] ?? wrist, t: uv1.getY(i) };
  });
  // 繰り返しごとに各頂点の隣接配列を辿らず、座標と重みを連続して読む。
  // 指先の接触が0.1mm未満で変わるので、逆変換までは倍精度を使う。
  const current = new Float64Array(samples.length * 3);
  const buffer = new Float64Array(current.length);
  // 各行の先頭に対象頂点、続けて隣接頂点を置く。行同士は直前の反復だけを
  // 参照するため、行内の加算順を変えずに頂点順で読み書きできる。
  const indices: number[] = [];
  const weights: number[] = [];
  const rowEnds: number[] = [];
  const rows = adjacent.flatMap((ids, i) => {
    const { base, fold } = movable[i];
    const fixed = !base && !fold;
    if (fixed) return [];
    const weight = ids.map(j => 1 / Math.max(0.0007, samples[i].point.distanceTo(samples[j].point)));
    const sum = weight.reduce((a, b) => a + b, 0);
    indices.push(3 * i);
    weights.push(0);
    for (const j of ids) indices.push(3 * j);
    for (const w of weight) weights.push(w / sum);
    rowEnds.push(indices.length);
    return [movable[i]];
  });
  // 行頭はその頂点の移動率、残りは移動率を掛けた隣接点の重み。
  const factors = weights.slice();
  let wasRelaxed = false;
  const press = cardPressure(hand, pads);
  let wasPressed = 0;
  const matrix = new Matrix4();
  const inverse = new Matrix3();
  const v = new Vector3();
  return () => {
    const changed =
      wasPressed !== hand.cardGrip.pressure || fingers.some((joint, i) => !previous[i].equals(joint.quaternion));
    if (!changed) return;
    wasPressed = hand.cardGrip.pressure;
    for (let j = 0; j < fingers.length; ++j) {
      const q = previous[j].copy(fingers[j].quaternion);
      const pivot = pivots[j];
      const shift = v.copy(pivot).applyQuaternion(q).negate().add(pivot);
      frame[j].multiplyMatrices(root(j), matrix.makeRotationFromQuaternion(q).setPosition(shift));
    }
    for (let j = 0; j < samples.length; ++j) {
      const { point, a, b, t } = samples[j];
      const { x, y, z } = point;
      // 指の行列はアフィン変換なので同次座標の除算を省ける。
      // 行列を先に混ぜると丸めが変わるため、変換した両端の座標を補間する。
      const left = a.elements,
        right = b.elements;
      for (let row = 0; row < 3; ++row) {
        const start = left[row] * x + left[row + 4] * y + left[row + 8] * z + left[row + 12];
        const end = right[row] * x + right[row + 4] * y + right[row + 8] * z + right[row + 12];
        current[j * 3 + row] = start + (end - start) * t;
      }
    }
    for (let finger = 1; finger < 5; ++finger) {
      const hinge = 3 * finger + 1;
      const angle = fingers[hinge].quaternion.angleTo(hand.open[hinge]);
      bend[finger] = smoothstep(angle, 0.92, 1.21);
    }
    // 偶数回で元のバッファに戻る。周囲1列は動かさず爪先との境界を保つ。
    // 指を強く握ると水かきと節の内側にできる鋭い折れを緩める。
    // 指を離す途中で回数だけを切り替えると輪郭が跳ねる。
    const grip = hand.cardGrip.crew ? hand.cardGrip.pressure : 0;
    const clench = Math.max(grip, bend[1], bend[2], bend[3], bend[4]);
    const passes = clench ? 12 : 8;
    buffer.set(current);
    for (let pass = 0; pass < passes; pass++) {
      // 握りが浅い間は指の位置が変わっても全行の重みは同じ。
      // 深く握る場合も、同じ姿勢での再計算は9回目の減衰があるときだけ。
      const refresh = pass === 0 ? !wasRelaxed || clench > 0 : pass === 8 && clench !== 1;
      if (refresh) {
        const release = pass < 8 ? 0 : 1 - clench;
        let k = 0;
        for (let j = 0; j < rows.length; ++j) {
          const { base, fold, finger } = rows[j];
          const amount = (base + fold * bend[finger]) * (1 - release);
          const end = rowEnds[j];
          factors[k++] = amount;
          for (; k < end; ++k) factors[k] = weights[k] * amount;
        }
      }
      const src = pass % 2 ? buffer : current;
      const dst = pass % 2 ? current : buffer;
      let k = 0;
      for (let j = 0; j < rowEnds.length; ++j) {
        const end = rowEnds[j];
        const offset = indices[k];
        const amount = factors[k++];
        const fixed = amount === 0;
        if (fixed) {
          k = end;
          continue;
        }
        let x = src[offset] * (1 - amount);
        let y = src[offset + 1] * (1 - amount);
        let z = src[offset + 2] * (1 - amount);
        // 指の頂点は多くが6近傍。3点ずつ読んでループの判定を減らす。
        // 和を先にまとめると丸めが変わるため、元の点から順に足す。
        for (; k + 2 < end; k += 3) {
          const a = indices[k],
            b = indices[k + 1],
            c = indices[k + 2];
          const wa = factors[k],
            wb = factors[k + 1],
            wc = factors[k + 2];
          x = x + src[a] * wa + src[b] * wb + src[c] * wc;
          y = y + src[a + 1] * wa + src[b + 1] * wb + src[c + 1] * wc;
          z = z + src[a + 2] * wa + src[b + 2] * wb + src[c + 2] * wc;
        }
        for (; k < end; ++k) {
          const neighbor = indices[k];
          const w = factors[k];
          x += src[neighbor] * w;
          y += src[neighbor + 1] * w;
          z += src[neighbor + 2] * w;
        }
        dst[offset] = x;
        dst[offset + 1] = y;
        dst[offset + 2] = z;
      }
    }
    wasRelaxed = clench === 0;
    press(current);
    const outward = normals(current);
    // three.js が位置と法線に再度スキニングを掛けるため、同じ混合行列で逆変換する。
    for (let j = 0; j < count; ++j) {
      const { i, a, b, t } = samples[j];
      // ボーンはアフィン変換だけなので、平行移動を先に戻せば逆行列は3×3で足りる。
      const left = a.elements,
        right = b.elements;
      const rest = 1 - t;
      const k = j * 3;
      const x = current[k] - (left[12] * rest + right[12] * t),
        y = current[k + 1] - (left[13] * rest + right[13] * t),
        z = current[k + 2] - (left[14] * rest + right[14] * t);
      inverse.set(
        left[0] * rest + right[0] * t,
        left[4] * rest + right[4] * t,
        left[8] * rest + right[8] * t,
        left[1] * rest + right[1] * t,
        left[5] * rest + right[5] * t,
        left[9] * rest + right[9] * t,
        left[2] * rest + right[2] * t,
        left[6] * rest + right[6] * t,
        left[10] * rest + right[10] * t
      );
      // 位置と法線を毎回 Vector3 に転記せず、同じ逆行列の各行を直接掛ける。
      const e = inverse.invert().elements;
      position.setXYZ(
        i,
        e[0] * x + e[3] * y + e[6] * z,
        e[1] * x + e[4] * y + e[7] * z,
        e[2] * x + e[5] * y + e[8] * z
      );
      const nx = outward[k],
        ny = outward[k + 1],
        nz = outward[k + 2];
      const dx = e[0] * nx + e[3] * ny + e[6] * nz;
      const dy = e[1] * nx + e[4] * ny + e[7] * nz;
      const dz = e[2] * nx + e[5] * ny + e[8] * nz;
      // Vector3.normalize と同じ加算順・ゼロ長の扱いで指先の陰影を保つ。
      const scale = 1 / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1);
      normal.setXYZ(i, dx * scale, dy * scale, dz * scale);
    }
    position.needsUpdate = normal.needsUpdate = true;
  };
}
