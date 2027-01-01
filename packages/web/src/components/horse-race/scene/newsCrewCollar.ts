import { Group, MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";

const { smoothstep, lerp } = MathUtils;
const sectors = 80;
const center = 0.091;
const sector = (x: number, z: number) => (Math.atan2(x, z) / (2 * Math.PI) + 1) * sectors;

interface NeckSample {
  rest: Vector3;
  p: Vector3;
  torso: number;
  neck: number;
  head: number;
  gap: number;
}

// 下顎と首は向きによって断面が変わる。円筒では喉元が空き、俯くと顎が
// 生地に潜るので、肌の頂点を襟ぐりと同じ分割で束ねておく。
function neckLines(face: SkinnedMesh) {
  const { position, skinWeight } = face.geometry.attributes;
  const lines = Array.from({ length: sectors }, () => [] as NeckSample[]);
  for (let i = 0; i < position.count; i++) {
    const nearCollar = position.getY(i) < 0.031 && position.getZ(i) < 0.073;
    if (!nearCollar) continue;
    const rest = new Vector3().fromBufferAttribute(position, i).applyMatrix4(face.bindMatrix);
    const column = Math.round(sector(rest.x, rest.z - center)) % sectors;
    lines[column].push({
      rest,
      p: new Vector3(),
      gap: 0,
      torso: skinWeight.getX(i),
      neck: skinWeight.getY(i),
      head: skinWeight.getZ(i),
    });
  }
  for (const line of lines) line.sort((a, b) => a.rest.y - b.rest.y);
  return lines;
}

export function crewCollar(body: Group) {
  const polo = body.getObjectByName("StaffShirt");
  const face = body.getObjectByName("Face");
  const fitted = polo instanceof SkinnedMesh && face instanceof SkinnedMesh;
  if (!fitted) return;
  const { position, restPosition: rest, _cloth: cut } = polo.geometry.attributes;
  const opening = Array.from({ length: sectors }, () => ({ u: 0, v: 0, radius: 0, y: 0, drop: 0, give: 0 }));
  const edge: Array<{ index: number; k: number; w: number }> = [];
  for (let i = 0; i < rest.count; i++) {
    const binding = cut.getW(i) > 0.99;
    if (!binding) continue;
    const u = cut.getX(i),
      v = cut.getY(i),
      t = cut.getZ(i);
    const k = Math.round(sector(u, v)) % sectors;
    const top = t === 1 && rest.getY(i) > opening[k].y;
    if (top) {
      const radius = Math.hypot(rest.getX(i), rest.getZ(i) - center);
      opening[k] = { u, v, radius, y: rest.getY(i), drop: 0, give: 0 };
    }
    const w = smoothstep(t, 0.17, 0.96);
    if (w) edge.push({ index: i, k, w });
  }
  const missing = edge.length === 0;
  if (missing) return;
  const lines = neckLines(face);
  const { skinIndex } = face.geometry.attributes;
  const origin = new Vector3(),
    q = new Vector3(),
    lean = new Vector3();
  const weights = new Float32Array(sectors),
    radius = new Float32Array(sectors);
  const heights = new Float32Array(sectors);
  return (palette: Matrix4[]) => {
    const torso = palette[skinIndex.getX(0)],
      neck = palette[skinIndex.getY(0)],
      head = palette[skinIndex.getZ(0)];
    // 首を傾けた側は生地が畳まれる。横へ広げるだけでは首紐を押し抜く。
    lean.setFromMatrixColumn(neck, 1).lerp(q.setFromMatrixColumn(head, 1), 0.34);
    for (let i = 0; i < sectors; i++) {
      const rim = opening[i];
      const bend = smoothstep(rim.u * lean.x + rim.v * lean.z, 0.014, 0.278);
      rim.drop = 0.0102 * bend * (1 - 0.64 * Math.max(0, rim.v) ** 2);
      heights[i] = rim.y - rim.drop;
    }
    origin.set(0, 0, center).applyMatrix4(torso);
    const measure = (sample: NeckSample) => {
      const { p, rest } = sample;
      p.copy(rest).applyMatrix4(torso).multiplyScalar(sample.torso);
      p.addScaledVector(q.copy(rest).applyMatrix4(neck), sample.neck);
      p.addScaledVector(q.copy(rest).applyMatrix4(head), sample.head).sub(origin);
      const a = sector(p.x, p.z),
        k = Math.floor(a);
      sample.gap = p.y - lerp(heights[k % sectors], heights[(k + 1) % sectors], a - k);
      return sample.gap;
    };
    radius.fill(0);
    weights.fill(0);
    // 全三角形を調べず、各列で襟の高さを挟む二点を探す。首を回すと
    // 列の角度も変わるので、着付け時の角度のまま縫い付けない。
    for (const line of lines) {
      let lo = 0,
        hi = line.length - 1;
      const short = hi < 1;
      if (short) continue;
      while (lo + 1 < hi) {
        const m = (lo + hi) >> 1;
        const below = measure(line[m]) < 0;
        if (below) lo = m;
        else hi = m;
      }
      const a = line[lo],
        b = line[hi];
      const first = lo === 0,
        last = hi === line.length - 1;
      if (first) measure(a);
      if (last) measure(b);
      const crosses = a.gap < 0 && b.gap >= 0;
      if (!crosses) continue;
      q.lerpVectors(a.p, b.p, a.gap / (a.gap - b.gap));
      const u = sector(q.x, q.z),
        i = Math.floor(u),
        s = u - i;
      const left = i % sectors,
        right = (i + 1) % sectors;
      const d = Math.sqrt(q.x * q.x + q.z * q.z);
      radius[left] += (1 - s) * d;
      weights[left] += 1 - s;
      radius[right] += s * d;
      weights[right] += s;
    }
    // 隣接する畝に張りを分け、折り返しの厚みを含めて1.94 mmを確保する。
    for (let i = 0; i < sectors; i++) {
      const prev = (i + sectors - 1) % sectors,
        next = (i + 1) % sectors;
      const w = weights[prev] + 2 * weights[i] + weights[next];
      const r = (radius[prev] + 2 * radius[i] + radius[next]) / (w || 1);
      opening[i].give = w ? r + 0.00194 - opening[i].radius : 0;
    }
    for (const { index, k, w } of edge) {
      const { u, v, drop, give } = opening[k];
      position.setXYZ(
        index,
        rest.getX(index) + u * w * give,
        rest.getY(index) - w * drop,
        rest.getZ(index) + v * w * give
      );
    }
    position.needsUpdate = true;
  };
}
