import { MathUtils, Matrix4, type Mesh, Quaternion, Ray, type SkinnedMesh, Vector3 } from "three";

const { clamp, smoothstep } = MathUtils;
// headset.strap の断面。縁の丸みを避け、裏の平らな部分で接触を取る。
const edge = 0.00535;
const inset = 0.5 - edge / 0.0114;

// 首紐は胴体に吊るされ、肩の布は鎖骨にも乗る。片側だけに接触した
// ときは断面ごと回さないと、11.4 mm の帯が細い線に潰れる。
export function strapContact(strap: Mesh, shirt: SkinnedMesh) {
  const { position, restPosition: rest, uv } = strap.geometry.attributes;
  const groups = new Map<number, number[]>();
  for (let i = 0; i < rest.count; i++) {
    const at = uv.getY(i);
    const ids = groups.get(at) ?? [];
    ids.push(i);
    groups.set(at, ids);
  }
  const ref = shirt.geometry.attributes.restPosition;
  const faces = shirt.geometry.index!.array;
  const vertices = new Map<number, Vector3>();
  const pin = (i: number) => {
    const q = vertices.get(i) ?? new Vector3();
    vertices.set(i, q);
    return q;
  };
  const p = new Vector3(),
    q = new Vector3();
  const rows: {
    ids: number[];
    center: Vector3;
    normal: Vector3;
    axis: Vector3;
    gain: number;
    slack: number;
    surface: { a: Vector3; b: Vector3; c: Vector3 }[];
    left: number;
    right: number;
    mid: number;
    tilt: number;
    lift: number;
    leftDepth: number;
    rightDepth: number;
    midDepth: number;
  }[] = [];
  for (const v of [...groups.keys()].sort((a, b) => a - b)) {
    const ids = groups.get(v)!;
    const center = new Vector3();
    for (const i of ids) center.add(p.fromBufferAttribute(rest, i));
    center.divideScalar(ids.length);
    const gain = smoothstep(center.y, 1.236, 1.266) * smoothstep(center.z, 0.069, 0.099);
    if (!gain) continue;
    // 胸では布が正面から押す。肩を中心とする放射状のままでは紐が下に滑る。
    const normal = new Vector3(0, Math.max(0, center.y - 1.344), center.z - 0.105).normalize();
    // UV の同じ表裏を距離だけで選ぶと、表側の点を支点にして裏側が沈む。
    const underside = (u: number) =>
      ids.reduce((best, i) => {
        const delta = Math.abs(uv.getX(i) - u) - Math.abs(uv.getX(best) - u);
        const sameColumn = Math.abs(delta) < 0.0001;
        if (!sameColumn) return delta < 0 ? i : best;
        const z = p.fromBufferAttribute(rest, i).sub(q.fromBufferAttribute(rest, best)).dot(normal);
        return z < 0 ? i : best;
      });
    const left = underside(inset),
      right = underside(1 - inset),
      mid = underside(0.5);
    const axis = new Vector3()
      .subVectors(p.fromBufferAttribute(rest, right), q.fromBufferAttribute(rest, left))
      .cross(normal)
      .normalize();
    // 首紐の通り道は胸の前でだけ大きく動く。肩では元の縫い位置に近い
    // 三角形に絞っておくと、毎フレーム全身にレイを当てずに済む。
    const surface = [];
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k],
        b = faces[k + 1],
        c = faces[k + 2];
      const close = p.fromBufferAttribute(ref, a).distanceToSquared(center) < 0.027 ** 2;
      if (close) surface.push({ a: pin(a), b: pin(b), c: pin(c) });
    }
    rows.push({
      ids,
      center,
      normal,
      axis,
      gain,
      // 襟を越えた部分だけを自重で生地に沿わせる。垂直に下がる帯は金具に引かれる。
      slack: 0.0055 * smoothstep(center.y, 1.332, 1.372) * smoothstep(center.z, 0.124, 0.162),
      surface,
      left,
      right,
      mid,
      tilt: 0,
      lift: 0,
      leftDepth: 0,
      rightDepth: 0,
      midDepth: 0,
    });
  }
  const empty = rows.length === 0;
  if (empty) return;
  const points = Array.from(vertices, ([i, point]) => ({ i, point }));
  const local = new Matrix4(),
    turn = new Quaternion();
  const ray = new Ray(),
    hit = new Vector3();
  function depth(row: (typeof rows)[number], i: number) {
    const { normal, surface } = row;
    p.fromBufferAttribute(position, i);
    ray.direction.copy(normal).negate();
    ray.origin.copy(p).addScaledVector(normal, 0.021);
    let result = -0.012;
    for (const { a, b, c } of surface) {
      const cross = ray.intersectTriangle(a, b, c, false, hit);
      if (cross) result = Math.max(result, hit.sub(p).dot(normal));
    }
    // 横糸の間を通る肩の稜線と紐の丸い縁にも余裕を残す。
    return result + 0.00077;
  }
  return (socket: Matrix4) => {
    local.copy(socket).invert().multiply(shirt.matrixWorld);
    for (const { i, point } of points) shirt.getVertexPosition(i, point).applyMatrix4(local);
    for (const row of rows) {
      const a = depth(row, row.left),
        b = depth(row, row.right),
        mid = depth(row, row.mid);
      const tilt = clamp((b - a) / (2 * edge), -0.32, 0.32) * smoothstep(Math.max(a, b), -0.001, 0.002);
      row.tilt = tilt;
      row.leftDepth = a;
      row.rightDepth = b;
      row.midDepth = mid;
      row.lift = Math.max(-row.slack, a + edge * tilt, b - edge * tilt, mid);
    }
    // 肩から胸への折れを1本の横糸だけで受けないよう張りを伝える。
    for (let pass = 0; pass < 7; pass++) {
      const prev = rows[0];
      let tilt = prev.tilt,
        lift = prev.lift;
      for (let i = 1; i < rows.length - 1; i++) {
        const row = rows[i],
          next = rows[i + 1];
        const smoothTilt = 0.5 * row.tilt + 0.25 * (tilt + next.tilt);
        const smoothLift = 0.5 * row.lift + 0.25 * (lift + next.lift);
        tilt = row.tilt;
        lift = row.lift;
        row.tilt = smoothTilt;
        row.lift = Math.max(
          row.leftDepth + edge * smoothTilt,
          row.rightDepth - edge * smoothTilt,
          row.midDepth,
          smoothLift
        );
      }
    }
    for (const { ids, center, normal, axis, gain, tilt, lift } of rows) {
      turn.setFromAxisAngle(axis, gain * tilt);
      center.set(0, 0, 0);
      for (const i of ids) center.add(p.fromBufferAttribute(position, i));
      center.divideScalar(ids.length);
      for (const i of ids) {
        p.fromBufferAttribute(position, i)
          .sub(center)
          .applyQuaternion(turn)
          .add(center)
          .addScaledVector(normal, gain * lift);
        position.setXYZ(i, p.x, p.y, p.z);
      }
    }
  };
}
