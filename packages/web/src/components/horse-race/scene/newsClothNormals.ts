import { BufferAttribute, type BufferGeometry } from "three";

/** 型紙・袖・接触で共通の更新印を参照し、描画直前に最終形だけを使う。 */
export function changedClothNormals(geometry: BufferGeometry) {
  const { position } = geometry.attributes;
  const source = position instanceof BufferAttribute ? position : position.data;
  const update = clothNormals(geometry);
  let seen = source.version;
  return () => {
    const changed = source.version !== seen;
    if (!changed) return;
    update();
    seen = source.version;
  };
}

/**
 * 布を腕・腿・胴体の順に沿わせた後の面法線を、面積を重みとして頂点で平均する。
 * 途中の形に対する法線は描画にも次の接触判定にも使わない。型紙の段階で配列を
 * 一度だけ解決し、毎フレームの三角形ごとの属性変換と一時ベクトルを避ける。
 */
export function clothNormals(geometry: BufferGeometry) {
  const { position, normal } = geometry.attributes;
  const index = geometry.index;
  const packed = (attribute: typeof position) =>
    attribute instanceof BufferAttribute &&
    attribute.itemSize === 3 &&
    !attribute.normalized &&
    attribute.array instanceof Float32Array;
  const direct = index && packed(position) && packed(normal);
  if (!direct) return () => geometry.computeVertexNormals();

  const points = position.array;
  const normals = normal.array;
  const triangles = index.array;
  return () => {
    normals.fill(0);
    for (let i = 0; i < triangles.length; i += 3) {
      const a = 3 * triangles[i],
        b = 3 * triangles[i + 1],
        c = 3 * triangles[i + 2];
      const ux = points[c] - points[b],
        uy = points[c + 1] - points[b + 1],
        uz = points[c + 2] - points[b + 2];
      const vx = points[a] - points[b],
        vy = points[a + 1] - points[b + 1],
        vz = points[a + 2] - points[b + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      normals[a] += x;
      normals[a + 1] += y;
      normals[a + 2] += z;
      normals[b] += x;
      normals[b + 1] += y;
      normals[b + 2] += z;
      normals[c] += x;
      normals[c + 1] += y;
      normals[c + 2] += z;
    }
    for (let i = 0; i < normals.length; i += 3) {
      const x = normals[i],
        y = normals[i + 1],
        z = normals[i + 2];
      const length = Math.sqrt(x * x + y * y + z * z);
      const collapsed = length === 0;
      if (collapsed) continue;
      const inverse = 1 / length;
      normals[i] = x * inverse;
      normals[i + 1] = y * inverse;
      normals[i + 2] = z * inverse;
    }
    normal.needsUpdate = true;
  };
}
