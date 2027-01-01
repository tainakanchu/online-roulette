import {
  MathUtils,
  Matrix4,
  Quaternion,
  Ray,
  Vector3,
  type BufferAttribute,
  type InterleavedBufferAttribute,
  type Object3D,
  type SkinnedMesh,
} from "three";

const sides = 8;
const { smoothstep, lerp } = MathUtils;

// 腰から襟までを扱い、留め具から耳までは bindHeadsetLead が解く。
// 布の各頂点に固定すると、突風でできた細かな波に芯線が折れ、留め具の手前で埋まる。
export function bindRadioLead(
  shirt: SkinnedMesh,
  collar: Object3D,
  rest: BufferAttribute | InterleavedBufferAttribute,
  fitted: BufferAttribute,
  end: number
) {
  const { restPosition: cloth, position, skinWeight, skinIndex } = shirt.geometry.attributes;
  const index = shirt.geometry.index!.array;
  const p = new Vector3();
  const q = new Vector3();
  const pins = new Map<number, Vector3>();
  function pin(i: number) {
    const v = pins.get(i) ?? new Vector3();
    pins.set(i, v);
    return v;
  }
  // 袖や前身頃は測らない。腰からうなじに向かう斜めの帯だけを各断面で共有する。
  const back: { a: Vector3; b: Vector3; c: Vector3; x: number; y: number; z: number }[] = [];
  for (let j = 0; j < index.length; j += 3) {
    const a = index[j],
      b = index[j + 1],
      c = index[j + 2];
    const x = cloth.getX(a),
      y = cloth.getY(a),
      z = cloth.getZ(a);
    const near = y > 0.94 && y < 1.43 && z < 0.044 && Math.abs(x - 0.025 - 0.25 * (1.345 - y)) < 0.067;
    if (near) back.push({ a: pin(a), b: pin(b), c: pin(c), x, y, z });
  }
  const rows = Array.from({ length: end / sides }, (_, k) => {
    const start = k * sides;
    const center = new Vector3();
    for (let i = start; i < start + sides; i++) center.add(p.fromBufferAttribute(rest, i));
    center.divideScalar(sides);
    const { x, y, z } = center;
    const normal = new Vector3((x + 0.035) * 0.58, 0, z - 0.078).normalize();
    const axis = new Vector3()
      .crossVectors(p.fromBufferAttribute(rest, start).sub(center), q.fromBufferAttribute(rest, start + 2).sub(center))
      .normalize();
    const touch = smoothstep(y, 0.975, 1.023) * (1 - smoothstep(y, 1.343, 1.39));
    // プラグは筐体の外側。アンテナの先へまっすぐ立ち上げず背中側へ回す。
    const route = 0.016 * smoothstep(y, 0.972, 1.022) * (1 - smoothstep(y, 1.022, 1.12));
    const backBend = 0.012 * smoothstep(y, 0.975, 1.004) * (1 - smoothstep(y, 1.022, 1.09));
    const sag = 0.02 * smoothstep(y, 0.972, 1.017) * (1 - smoothstep(y, 1.017, 1.087));
    const span = smoothstep(y, 1.035, 1.171) * (1 - smoothstep(y, 1.171, 1.307));
    const tether = smoothstep(y, 1.325, 1.392);
    const free = smoothstep(y, 0.971, 1.046);
    // 座位は無線機が腰帯と一緒に上がるので、腰だけは上方へ広く取る。
    const top = y + 0.026 + 0.079 * (1 - smoothstep(y, 1.04, 1.24));
    const patch = touch
      ? back.filter(
          f =>
            f.y > y - 0.03 - sag && f.y < top && Math.abs(f.x - x + 0.011) < 0.037 && Math.abs(f.z - z - 0.013) < 0.032
        )
      : [];
    const bend = 0.54 * smoothstep(y, 0.968, 0.979) * (1 - smoothstep(y, 1.362, 1.392));
    return {
      bend,
      route,
      backBend,
      sag,
      tension: 0.18 * smoothstep(y, 1.001, 1.056) * touch,
      start,
      center,
      normal,
      axis,
      touch,
      span,
      tether,
      free,
      patch,
      point: center.clone(),
      fraction: 0,
      stop: -Infinity,
      target: Infinity,
    };
  });
  const frames = new Map<number, Matrix4>();
  const { bones, boneInverses } = shirt.skeleton;
  const support = Array.from(pins, ([i, v]) => {
    const lane = bones[skinIndex.getX(i)] === collar.parent ? 1 : 0;
    const id = skinIndex.getComponent(i, lane);
    const frame = frames.get(id) ?? new Matrix4();
    frames.set(id, frame);
    return { i, v, frame, weight: skinWeight.getComponent(i, lane) };
  });
  const active = Array.from(frames, ([id, frame]) => ({ bone: bones[id], bind: boneInverses[id], frame }));
  const local = new Matrix4();
  const ray = new Ray();
  const turn = new Quaternion();
  let last = rows.length - 2;
  while (last > 0 && !rows[last].touch) last--;
  for (let i = 1; i <= last; i++) {
    const row = rows[i];
    const before = row.center.distanceTo(rows[i - 1].center);
    const after = row.center.distanceTo(rows[i + 1].center);
    row.fraction = before / (before + after);
  }
  return (plug: Matrix4, clip: Vector3, swing: number, folding: number) => {
    // 身頃は胴と骨盤または胴と鎖骨の2骨。胴基準の姿勢で共通の行列は骨ごとに一度だけ計算する。
    local.copy(collar.matrixWorld).invert();
    for (const { bone, bind, frame } of active) {
      bone.updateWorldMatrix(true, false);
      frame.multiplyMatrices(local, bone.matrixWorld).multiply(bind).multiply(shirt.bindMatrix);
    }
    for (const { i, v, frame, weight } of support) {
      v.fromBufferAttribute(position, i);
      v.lerp(p.copy(v).applyMatrix4(frame), weight);
    }
    for (const row of rows) {
      const { center, point, free, normal, touch, span } = row;
      const release = smoothstep(center.y, 0.971, 1.056 + 0.264 * folding);
      point.copy(center).applyMatrix4(plug);
      point.x = lerp(point.x, center.x, free) - row.route;
      point.y = lerp(point.y, center.y, release) - span * 0.008 - row.sag;
      point.z = lerp(point.z, center.z, free) - row.backBend;
      point.addScaledVector(clip, row.tether);
      if (!touch) continue;
      ray.origin.copy(point).addScaledVector(normal, 0.06);
      ray.direction.copy(normal).negate();
      let depth = -Infinity;
      for (const { a, b, c } of row.patch) {
        const far = point.y < Math.min(a.y, b.y, c.y) || point.y > Math.max(a.y, b.y, c.y);
        if (far) continue;
        const hit = ray.intersectTriangle(a, b, c, false, p);
        if (hit) depth = Math.max(depth, normal.dot(hit));
      }
      // 線の半径は1.65mm。断面の間を通る布の稜線にも同じだけ余裕を残す。
      row.stop = depth + 0.0033;
      row.target = Infinity;
      const contact = Number.isFinite(depth);
      if (!contact) continue;
      const slack = 0.00365 + span * (0.00065 + 0.005 * swing);
      point.addScaledVector(normal, (depth + slack - point.dot(normal)) * touch);
      row.target = point.dot(normal);
    }
    // 元の間隔を保って曲げを前後に分散する。片側だけ押し出すと腰のくびれから浮く。
    for (let pass = 0; pass < 16; pass++) {
      for (let i = 2; i <= last; i++) {
        const { point, normal, stop, fraction, bend, target, tension } = rows[i];
        p.copy(rows[i - 1].point).lerp(rows[i + 1].point, fraction);
        point.lerp(p, bend);
        const at = point.dot(normal);
        const pull = tension * Math.min(0, target - at);
        point.addScaledVector(normal, Math.max(stop - at, pull));
      }
    }
    for (let i = 0; i < rows.length; i++) {
      const { point, center, start, axis } = rows[i];
      const anchored = i < 2;
      const fixed = i > last;
      const bending = !fixed && !anchored;
      if (bending) {
        p.subVectors(rows[i + 1].point, rows[i - 1].point).normalize();
        turn.setFromUnitVectors(axis, p);
      }
      for (let j = start; j < start + sides; j++) {
        p.fromBufferAttribute(rest, j);
        if (anchored) p.applyMatrix4(plug);
        else if (fixed) p.add(clip);
        else p.sub(center).applyQuaternion(turn).add(point);
        fitted.setXYZ(j, p.x, p.y, p.z);
      }
    }
  };
}
