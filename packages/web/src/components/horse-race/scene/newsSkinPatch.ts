import type { BufferGeometry } from "three";

// 変形する頂点を先頭に、法線を求めるために必要な隣の1列を末尾にまとめる。
// GLB全体の走査は装着時だけ。三角形の順番は元のメッシュと同じに保つ。
export function skinPatch(geometry: BufferGeometry, select: (i: number) => boolean) {
  const indices = geometry.index!.array;
  const sites: number[] = [];
  const map = new Int32Array(geometry.attributes.position.count).fill(-1);
  for (let i = 0; i < map.length; i++) {
    const active = select(i);
    if (active) map[i] = sites.push(i) - 1;
  }
  const count = sites.length;
  const faces: number[] = [];
  const connected = (i: number) => map[i] >= 0 && map[i] < count;
  for (let k = 0; k < indices.length; k += 3) {
    const active = connected(indices[k]) || connected(indices[k + 1]) || connected(indices[k + 2]);
    if (!active) continue;
    for (let j = k; j < k + 3; ++j) {
      const i = indices[j];
      const border = map[i] < 0;
      if (border) map[i] = sites.push(i) - 1;
      faces.push(map[i]);
    }
  }
  // 各頂点を Vector3 に転記せず、変形後の倍精度座標のまま面法線を足す。
  const outward = new Float64Array(3 * sites.length);
  const triangles = new Uint32Array(faces);
  function normals(points: Float64Array) {
    outward.fill(0);
    for (let k = 0; k < triangles.length; k += 3) {
      const a = triangles[k] * 3,
        b = triangles[k + 1] * 3,
        c = triangles[k + 2] * 3;
      const dx = points[b] - points[a],
        dy = points[b + 1] - points[a + 1],
        dz = points[b + 2] - points[a + 2];
      const ux = points[c] - points[a],
        uy = points[c + 1] - points[a + 1],
        uz = points[c + 2] - points[a + 2];
      const x = dy * uz - dz * uy,
        y = dz * ux - dx * uz,
        z = dx * uy - dy * ux;
      outward[a] += x;
      outward[a + 1] += y;
      outward[a + 2] += z;
      outward[b] += x;
      outward[b + 1] += y;
      outward[b + 2] += z;
      outward[c] += x;
      outward[c + 1] += y;
      outward[c + 2] += z;
    }
    return outward;
  }
  return { sites, count, faces: triangles, normals };
}
