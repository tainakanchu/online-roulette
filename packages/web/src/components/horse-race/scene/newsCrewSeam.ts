import { type Bone, type Matrix4, type SkinnedMesh, MathUtils, Vector3 } from "three";

const { smoothstep } = MathUtils;
// tailoring.sleeves の上腕方向の分割。最後の二段は実際の肌を測って
// 袖口を折り返すので、肩からの引っ張りで上書きしない。
const hem = 21;
export const outer = hem - 2;
export const join = 15;

// 脇の圧力より上で布の張りを打ち切ると、腕を胸に寄せたときに
// 背中の途中で輪郭が折れる。どちらも肩から同じ距離で減衰させる。
export function underarmWeight(drop: number) {
  return 1 - smoothstep(drop, 0.162, 0.267);
}

// 袖の UV は一周の境界で分かれている。座標だけを照合すると、
// 筒の片方だけが身頃に追従し、反対側が動作中に開く。
export function pattern(shirt: SkinnedMesh, sleeve: SkinnedMesh, sign: number) {
  const { uv, _cloth: cut, restPosition } = sleeve.geometry.attributes;
  const labels = shirt.geometry.attributes._cloth;
  const anchors: number[] = [];
  for (let i = 0; i < labels.count; i++) {
    const tag = Math.round(labels.getZ(i) * sign);
    const onRim = tag >= 2;
    if (onRim) anchors[tag - 2] = i;
  }
  const n = anchors.length;
  const missingRim = n === 0 || n % 4 !== 0 || !Array.from(anchors).every(Number.isInteger);
  if (missingRim) return;
  const columns = Array.from({ length: n + 1 }, (_, i) => {
    const phi = (2 * Math.PI * (i % n)) / n;
    const front = Math.cos(phi),
      rise = -sign * Math.sin(phi);
    // 折り目の位置は型紙に固定し、腕の角度で深さだけを変える。
    const wrinkle = Float32Array.from({ length: join }, (_, row) => {
      const line = rise + 0.51 - 0.043 * row;
      return Math.exp(-((line / 0.23) ** 2)) - 0.7 * Math.exp(-(((line - 0.3) / 0.2) ** 2));
    });
    const fold = Float32Array.from({ length: outer }, (_, row) => {
      const line = rise - 0.083 * row;
      return Math.exp(-(((line + 0.69) / 0.192) ** 2)) - 0.72 * Math.exp(-(((line + 0.49) / 0.23) ** 2));
    });
    // 肘を引いても袖山から脇まで同じ距離を送ると、背中に布がたまる。
    // 袖ぐりの前後と脇底で余る分を型紙の列ごとに決める。
    const back = smoothstep(-front, 0.43, 0.9) * smoothstep(rise, -0.8, -0.15) * (1 - smoothstep(rise, 0.02, 0.69));
    const under = smoothstep(-front, 0.55, 0.93) * smoothstep(-rise, 0.05, 0.45);
    const chest = smoothstep(front, 0.04, 0.67) * (1 - smoothstep(rise, -0.19, 0.38));
    const crown = smoothstep(rise, -0.42, 0.92);
    return {
      root: anchors[i % n],
      fold,
      pinchEase: smoothstep(-rise, 0.09, 0.7),
      rear: smoothstep(-front, 0.32, 0.78) * smoothstep(rise, -0.33, 0.26),
      seamDrop: 0.005 * crown + 0.022 * smoothstep(-rise, 0, 1),
      seamAdvance: 0.018 * (back + chest) + 0.01 * under,
      front,
      rise,
      wrinkle,
      crown,
      lower: smoothstep(-rise, 0.05, 0.9),
      tension: 0.74 * (1 - smoothstep(rise, -0.47, 0.46)),
      ids: new Int32Array(outer + 1).fill(-1),
    };
  });
  for (let i = 0; i < uv.count; i++) {
    const row = Math.round(uv.getY(i) * hem);
    const selected = restPosition.getX(i) * sign > 0 && row <= outer;
    if (!selected) continue;
    const split = uv.getX(i) === 0 && cut.getX(i) > 0;
    columns[split ? n : Math.round(uv.getX(i) * n)].ids[row] = i;
  }
  const incomplete = columns.some(column => column.ids.includes(-1));
  if (incomplete) return;
  return { anchors, columns };
}

type Pattern = NonNullable<ReturnType<typeof pattern>>;

// 腕と胸は別のボーンで動く。縫い線で鎖骨の寄与を揃えないと、
// 頂点を重ねても GPU で変形した後に段差が残る。
export function stitch(shirt: SkinnedMesh, sleeve: SkinnedMesh, { anchors, columns }: Pattern) {
  const { skinIndex, skinWeight } = sleeve.geometry.attributes;
  const { skinIndex: bones, skinWeight: weights } = shirt.geometry.attributes;
  const n = anchors.length;
  const soft = new Float32Array(n);
  for (let pass = 0; pass < 5; pass++) {
    for (let i = 0; i < n; i++) {
      const before = anchors[(i + n - 1) % n],
        after = anchors[(i + 1) % n];
      soft[i] = 0.5 * weights.getY(anchors[i]) + 0.25 * (weights.getY(before) + weights.getY(after));
    }
    for (let i = 0; i < n; i++) weights.setXY(anchors[i], 1 - soft[i], soft[i]);
  }
  for (const { root, ids } of columns) {
    skinIndex.setXYZW(ids[0], bones.getX(root), bones.getY(root), bones.getZ(root), bones.getW(root));
    skinWeight.setXYZW(ids[0], weights.getX(root), weights.getY(root), weights.getZ(root), weights.getW(root));
  }
}

export function smoothRings(shirt: SkinnedMesh, sleeve: SkinnedMesh, { anchors, columns }: Pattern) {
  const n = anchors.length;
  const blend = new Float32Array(n * 3);
  const loops = Array.from({ length: join }, (_, row) =>
    columns.map(({ ids, root }) => 3 * (row === 0 ? root : ids[row]))
  );
  return (row: number, passes: number) => {
    const { array } = (row === 0 ? shirt : sleeve).geometry.attributes.position;
    const ids = loops[row];
    for (let pass = 0; pass < passes; pass++) {
      for (let j = 0; j < n; j++) {
        const prev = ids[(j + n - 1) % n],
          next = ids[j + 1],
          self = ids[j];
        for (let dim = 0; dim < 3; dim++) {
          blend[3 * j + dim] = array[self + dim] * 0.5 + 0.25 * (array[prev + dim] + array[next + dim]);
        }
      }
      for (let j = 0; j <= n; j++) {
        const k = 3 * (j % n);
        array[ids[j]] = blend[k];
        array[ids[j] + 1] = blend[k + 1];
        array[ids[j] + 2] = blend[k + 2];
      }
    }
  };
}

// 身頃と袖を別々にならすと、共有する点は一致しても前後の面が
// 逆向きに折れ曲がる。縫い線を含む近傍だけ連続した一枚の布として扱う。
export function yokeFairing(
  shirt: SkinnedMesh,
  sleeve: SkinnedMesh,
  { anchors, columns }: Pattern,
  pivot: Vector3,
  shoulder: Bone
) {
  const { position: panel, restPosition, skinWeight, _cloth } = shirt.geometry.attributes;
  const { position } = sleeve.geometry.attributes;
  const sign = Math.sign(pivot.x);
  const rows = 14;
  const n = panel.count;
  const seam = new Map<number, number>();
  const graph = new Map<number, Set<number>>();
  const falloff = new Float32Array(n + position.count);
  const first = columns[0].ids;
  const last = columns[anchors.length].ids;
  for (const { root, ids } of columns) {
    seam.set(n + ids[0], root);
    for (let row = 1; row < rows; row++) falloff[n + ids[row]] = 1 - smoothstep(row, 6, rows);
  }
  for (let row = 1; row <= rows; row++) seam.set(n + last[row], n + first[row]);
  for (let i = 0; i < n; i++) {
    const x = sign * restPosition.getX(i),
      y = restPosition.getY(i) - pivot.y;
    const fixed = _cloth.getW(i) !== 0 || x < 0.044;
    if (fixed) continue;
    falloff[i] = smoothstep(x, 0.044, 0.085) * underarmWeight(-y) * (1 - smoothstep(y, 0.055, 0.096));
  }
  for (const mesh of [shirt, sleeve]) {
    const faces = mesh.geometry.index!.array;
    const start = mesh === shirt ? 0 : n;
    const index = (i: number) => seam.get(faces[i] + start) ?? faces[i] + start;
    for (let i = 0; i < faces.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const id = index(i + j);
        if (!falloff[id]) continue;
        let neighbors = graph.get(id);
        if (!neighbors) {
          neighbors = new Set();
          graph.set(id, neighbors);
        }
        neighbors.add(index(i + ((j + 1) % 3)));
        neighbors.add(index(i + ((j + 2) % 3)));
      }
    }
  }
  const vertices = new Map<number, Vector3>();
  const vertex = (id: number) => {
    let point = vertices.get(id);
    if (!point) {
      point = new Vector3();
      vertices.set(id, point);
    }
    return point;
  };
  const active = Array.from(graph, ([id, neighbors]) => ({
    id,
    point: vertex(id),
    weight: 0.6 * falloff[id],
    links: Array.from(neighbors, vertex),
    before: new Vector3(),
    next: new Vector3(),
  }));
  const panelPoints: { id: number; point: Vector3 }[] = [],
    sleevePoints: { id: number; point: Vector3 }[] = [];
  for (const [id, point] of vertices) {
    const inShirt = id < n;
    if (inShirt) panelPoints.push({ id, point });
    else sleevePoints.push({ id: id - n, point });
  }
  const shift = new Vector3(),
    blended = new Vector3();
  return (local: Matrix4, flex: number) => {
    const relaxed = flex < 0.001;
    if (relaxed) return;
    for (const { id, point } of panelPoints) shirt.getVertexPosition(id, point).applyMatrix4(local);
    for (const { id, point } of sleevePoints) point.fromBufferAttribute(position, id);
    for (const { point, before } of active) before.copy(point);
    for (let pass = 0; pass < 9; pass++) {
      for (const { point, links, weight, next } of active) {
        next.set(0, 0, 0);
        for (const link of links) next.add(link);
        next.multiplyScalar(1 / links.length).lerp(point, 1 - weight * flex);
      }
      for (const { point, next } of active) point.copy(next);
    }
    for (const { id, point, before } of active) {
      const inSleeve = id >= n;
      if (inSleeve) {
        position.setXYZ(id - n, point.x, point.y, point.z);
        continue;
      }
      // 型紙の座標へ戻すのは変位だけ。肩の回転を二度適用しない。
      shift.subVectors(point, before).applyQuaternion(shoulder.quaternion);
      shift.lerp(blended.copy(shift).applyQuaternion(shoulder.parent!.quaternion), skinWeight.getX(id));
      blended.fromBufferAttribute(panel, id).add(shift);
      panel.setXYZ(id, blended.x, blended.y, blended.z);
    }
    for (const { root, ids } of columns) {
      shirt.getVertexPosition(root, shift).applyMatrix4(local);
      position.setXYZ(ids[0], shift.x, shift.y, shift.z);
    }
    for (let row = 1; row <= rows; row++) {
      shift.fromBufferAttribute(position, first[row]);
      position.setXYZ(last[row], shift.x, shift.y, shift.z);
    }
  };
}
