import { Bone, BufferAttribute, Group, MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";
import type { ClothDetail } from "./newsMotionBudget";
import { clothHistory } from "./newsClothHistory";
import { jacketFit } from "./newsJacketFit";
import { suitDrape, trouserKnees, type InseamSample } from "./newsTrouserFit";
import { crewKnit } from "./newsCrewKnit";
import { crewCollar } from "./newsCrewCollar";
import { changedClothNormals } from "./newsClothNormals";
import type { Person } from "./newsHead";

// 衣装の重なり順は固定。腰の周囲を円筒座標で調べ、内側の層を突き抜けた
// 頂点だけを法線方向へ戻す。接線方向を拘束すると椅子から立つ時に引っ掛かる。
const cols = 96,
  rows = 66,
  step = 0.006;
const { smoothstep } = MathUtils;

// シャツのカフスは身頃と同じメッシュにある。腕を下ろすと腰の高さに
// 来るため、着用後の位置で分類するとジャケットの裾を外へ押してしまう。
function isCuff(mesh: SkinnedMesh, i: number) {
  const shirt = mesh.name === "Shirt" || mesh.name === "Blouse";
  return shirt && mesh.geometry.attributes.restPosition.getZ(i) > 0.25;
}

// 頂点ごとに最大 3 層の半径と重みを読むので、補間関数をループ内で作らない。
function interpolate(data: Float32Array, a: number, b: number, s: number, t: number) {
  return (data[a] * (1 - s) + data[b] * s) * (1 - t) + (data[a + cols] * (1 - s) + data[b + cols] * s) * t;
}

class ContactSurface {
  private readonly radius = new Float32Array(rows * cols);
  private readonly weight = new Float32Array(rows * cols);
  clear() {
    this.radius.fill(0);
    this.weight.fill(0);
  }
  private accumulate(index: number, r: number, bias: number, distance: number) {
    const w = bias * Math.max(0, 1 - distance * 0.44);
    this.radius[index] += w * r;
    this.weight[index] += w;
  }
  add(r: number, u: number, v: number, fold: number) {
    // ベルト下には折り返した布が重なる。半径の単純平均では奥の面に
    // 引かれるので、ポロシャツの下だけ手前の面ほど重くする。
    const bias = fold ? Math.exp(96 * fold * (r - 0.11)) : 1;
    const x = Math.round(u),
      y = Math.round(v);
    const a = (x - 1) % cols,
      b = x % cols,
      c = (x + 1) % cols;
    const left = (x - 1 - u) ** 2,
      center = (x - u) ** 2,
      right = (x + 1 - u) ** 2;
    for (let j = y - 1; j <= y + 1; j++) {
      const offset = j * cols,
        d = (j - v) ** 2;
      this.accumulate(offset + a, r, bias, left + d);
      this.accumulate(offset + b, r, bias, center + d);
      this.accumulate(offset + c, r, bias, right + d);
    }
  }
  at(a: number, b: number, s: number, t: number) {
    return interpolate(this.radius, a, b, s, t) / Math.max(0.01, interpolate(this.weight, a, b, s, t));
  }
}

// ボーン番号と重みは NewsSkeleton の各 4 要素。姿勢ごとに変わる座標は
// glTF で属性を交互配置する場合もあるため、連続した Float32 だけ直接読む。
class ContactPose {
  private readonly inverse = new Matrix4();
  private readonly position;
  private readonly direct;
  private readonly indices;
  private readonly weights;
  constructor(mesh: SkinnedMesh) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const packed = (attr: typeof position, n: number) =>
      attr instanceof BufferAttribute && attr.itemSize === n && !attr.normalized;
    const standard =
      packed(position, 3) &&
      position.array instanceof Float32Array &&
      packed(skinIndex, 4) &&
      skinIndex.array instanceof Uint16Array &&
      packed(skinWeight, 4) &&
      skinWeight.array instanceof Float32Array;
    this.direct = standard ? { positions: position.array, bones: skinIndex.array, blend: skinWeight.array } : undefined;
    this.position = position;
    this.indices = skinIndex;
    this.weights = skinWeight;
  }
  read(target: Vector3, i: number, palette: Matrix4[]) {
    const source = this.direct;
    let x: number, y: number, z: number, first: Matrix4, second: Matrix4, t: number;
    if (source) {
      const j = 4 * i;
      first = palette[source.bones[j]];
      second = palette[source.bones[j + 1]];
      t = source.blend[j + 1];
      const p = 3 * i;
      x = source.positions[p];
      y = source.positions[p + 1];
      z = source.positions[p + 2];
    } else {
      first = palette[this.indices.getX(i)];
      second = palette[this.indices.getY(i)];
      t = this.weights.getY(i);
      x = this.position.getX(i);
      y = this.position.getY(i);
      z = this.position.getZ(i);
    }
    // ボーンはアフィン変換なので射影用の内積が要らない。逆行列の丸めも
    // applyMatrix4 と揃えるため、同次座標の w は残してから補間する。
    const a = t === 1 ? second.elements : first.elements;
    const scale = 1 / a[15];
    target.set(
      (a[0] * x + a[4] * y + a[8] * z + a[12]) * scale,
      (a[1] * x + a[5] * y + a[9] * z + a[13]) * scale,
      (a[2] * x + a[6] * y + a[10] * z + a[14]) * scale
    );
    const rigid = t === 0 || t === 1 || first === second;
    if (rigid) return target;
    const b = second.elements;
    const nextScale = 1 / b[15];
    target.x += ((b[0] * x + b[4] * y + b[8] * z + b[12]) * nextScale - target.x) * t;
    target.y += ((b[1] * x + b[5] * y + b[9] * z + b[13]) * nextScale - target.y) * t;
    target.z += ((b[2] * x + b[6] * y + b[10] * z + b[14]) * nextScale - target.z) * t;
    return target;
  }
  toPattern(i: number, palette: Matrix4[]) {
    const m = this.inverse.elements;
    const t = this.weights.getY(i);
    const a = palette[this.indices.getX(i)].elements;
    const b = palette[this.indices.getY(i)].elements;
    for (let j = 0; j < 16; j++) m[j] = a[j] * (1 - t) + b[j] * t;
    return this.inverse.invert();
  }
}

class Layer {
  private readonly pose: ContactPose;
  private readonly point = new Vector3();
  private readonly direction = new Vector3();
  private readonly ids: number[] = [];
  readonly bounds = new ContactSurface();
  constructor(
    private readonly mesh: SkinnedMesh,
    center: Vector3
  ) {
    this.pose = new ContactPose(mesh);
    const { restPosition, position, uv1 } = mesh.geometry.attributes;
    const rest = restPosition ?? position;
    const body = mesh.name === "BaseLayer";
    const selected = new Set<number>(mesh.geometry.index!.array);
    for (const i of selected) {
      const y = rest.getY(i) - center.y;
      const arm = body ? Math.abs(uv1.getX(i)) === 1 : isCuff(mesh, i);
      if (arm) continue;
      const inBand = (mesh.name === "Skirt" || y > -0.2) && y < 0.28;
      if (inBand) this.ids.push(i);
    }
  }

  resolve(center: Vector3, palette: Matrix4[], inner: ContactSurface[], outer: boolean) {
    const { position, uv } = this.mesh.geometry.attributes;
    const belted = this.mesh.name === "Skirt";
    const tucked = this.mesh.name === "Shirt";
    const tailored = this.mesh.name === "SuitM";
    const polo = this.mesh.name === "StaffShirt";
    const a = this.point,
      n = this.direction;
    let moved = false;
    const loose = this.mesh.name === "StaffPants";
    if (!outer) this.bounds.clear();
    for (const i of this.ids) {
      this.pose.read(a, i, palette).sub(center);
      const { x, y, z } = a;
      const outside = y < -0.12 || y > 0.252;
      if (outside) continue;
      let r = Math.sqrt(x * x + z * z);
      const measure = !outer && r > 0.06 && r < 0.26 && z < 0.144;
      // 腿の上面は独立した膝の接触面で扱う。膝を腰の半径に含めると前裾が水平に浮く。
      const waistband = belted ? smoothstep(uv.getY(i), 0.08, 0.17) : 1;
      const flank =
        waistband * (1 - smoothstep(z, 0.014, 0.093)) * (1 - smoothstep(y, 0.149, 0.24)) * smoothstep(y, -0.12, -0.071);
      // 立位と小さな歩幅では膝が下がり、前裾の下にも大腿の立体が残る。
      // 座位でこの帯を越えたら、太ももの接平面への投影で回り込みを解く。
      const quarter = tailored ? smoothstep(z, 0.025, 0.072) * (1 - smoothstep(y, 0.006, 0.056)) : 0;
      // ポロシャツの脇はベルトの下まで続き、深い踏み込みで腰の横から前へ出る腿に当たる。
      const sideHem = polo
        ? smoothstep(Math.abs(x), 0.018, 0.061) * (1 - smoothstep(z, 0.137, 0.172)) * (1 - smoothstep(y, 0.006, 0.055))
        : 0;
      const gain = Math.max(flank, quarter, sideHem);
      const contact = inner.length > 0 && r > 0.073 && gain > 0;
      const inactive = !measure && !contact;
      if (inactive) continue;
      // 押し戻しは半径方向だけ。外の層へ渡すときも角度と高さは変わらない。
      const u = (Math.atan2(x, z) / (2 * Math.PI) + 1) * cols;
      const v = (y + 0.126) / step;
      if (contact) {
        const left = Math.floor(u),
          bottom = Math.floor(v);
        const i0 = bottom * cols + (left % cols),
          i1 = bottom * cols + ((left + 1) % cols);
        const du = u - left,
          dv = v - bottom;
        let reach = 0;
        // ズボンへ入れたシャツの裾は腰の内側で下地に接触する。
        const layers = tucked && y < 0.07 ? 1 : inner.length;
        for (let j = 0; j < layers; j++) reach = Math.max(reach, inner[j].at(i0, i1, du, dv));
        // 試着用の上着を読み込まなくても、スカートの腰は下衣のゆとりを保つ。
        const clearance = outer && !belted ? 0.005 * (1 + quarter + 0.24 * sideHem) : 0.002;
        const overlap = reach + clearance - r;
        const push = Math.min(polo ? 0.054 : 0.041, Math.max(0, overlap)) * gain;
        const overlapping = push > 0;
        if (overlapping) {
          n.set(x / r, 0, z / r);
          a.addScaledVector(n, push);
          r = Math.sqrt(a.x * a.x + a.z * a.z);
          // 補正を骨盤から型紙の座標へ移す。曲げた胴の回転もここで打ち消す。
          n.transformDirection(this.pose.toPattern(i, palette));
          position.setXYZ(
            i,
            position.getX(i) + n.x * push,
            position.getY(i) + n.y * push,
            position.getZ(i) + n.z * push
          );
          moved = true;
        }
      }
      const support = measure && r < 0.26 && a.z < 0.144;
      if (!support) continue;
      const fold = loose ? smoothstep(a.z, -0.046, 0.005) * (1 - smoothstep(y, 0.002, 0.05)) : 0;
      this.bounds.add(r, u, v, fold);
    }
    if (moved) position.needsUpdate = true;
  }
}

// 胴の前後は腕や脚で隠れる。画面や描画範囲を参照せず、胴の三角形だけで
// 胸の座標系に前面と背面の深度を作る。6 mm 間隔なら姿勢ごとの全頂点対
// 全三角形の判定を避けつつ、細かいしわを布側に残せる。
const shoulderTop = 0.024;
const width = 64,
  torsoRows = 80,
  height = torsoRows + Math.ceil(shoulderTop / step);
const projectX = (x: number) => x / step + width / 2;
const projectY = (y: number) => y / step + torsoRows - 1;
const shirts = new Set(["StudioBlouse", "Blouse", "JacketF", "Shirt", "SuitM", "StaffShirt"]);

function sampleDepth(surface: Float32Array, k: number, u: number, v: number) {
  return (
    (surface[k] * (1 - u) + surface[k + 1] * u) * (1 - v) +
    (surface[k + width] * (1 - u) + surface[k + width + 1] * u) * v
  );
}

function torsoContact(nodes: SkinnedMesh[], hip: Vector3) {
  const inner = nodes.find(mesh => mesh.name === "BaseLayer")!;
  const { position, uv1 } = inner.geometry.attributes;
  const bodyPose = new ContactPose(inner);
  const trunkIds: number[] = [];
  const points = Array.from({ length: position.count }, (_, i) => {
    const trunk = uv1.getX(i) === 0;
    if (!trunk) return null;
    trunkIds.push(i);
    return new Vector3();
  });
  const triangles: Vector3[] = [];
  const index = inner.geometry.index!.array;
  for (let j = 0; j < index.length; j += 3) {
    const a = points[index[j]],
      b = points[index[j + 1]],
      c = points[index[j + 2]];
    const trunk = a && b && c;
    if (trunk) triangles.push(a, b, c);
  }
  const panels = nodes
    .filter(m => shirts.has(m.name))
    .map(mesh => {
      const { restPosition: rest, _cloth: cut } = mesh.geometry.attributes;
      const ids: number[] = [];
      const tucked = mesh.name === "StudioBlouse";
      for (let i = 0; i < rest.count; i++) {
        const sleeve = tucked ? cut.getY(i) !== 0 : isCuff(mesh, i);
        const torso = !sleeve && rest.getY(i) > (tucked ? 0.752 : hip.y + 0.025);
        if (torso) ids.push(i);
      }
      const knit = mesh.name === "StaffShirt" ? cut : undefined;
      return { mesh, ids, tucked, knit, rest, pose: new ContactPose(mesh) };
    });
  const front = new Float32Array(width * height),
    back = new Float32Array(width * height);
  const p = new Vector3();
  return (palette: Matrix4[]) => {
    front.fill(-Infinity);
    back.fill(Infinity);
    for (const i of trunkIds) {
      const v = points[i]!;
      bodyPose.read(v, i, palette);
      v.x = projectX(v.x);
      v.y = projectY(v.y);
    }
    for (let j = 0; j < triangles.length; j += 3) {
      const a = triangles[j],
        b = triangles[j + 1],
        c = triangles[j + 2];
      const bx = b.x - a.x,
        by = b.y - a.y,
        cx = c.x - a.x,
        cy = c.y - a.y;
      const det = bx * cy - by * cx;
      const edgeOn = Math.abs(det) < 1e-8;
      if (edgeOn) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))),
        x1 = Math.min(width - 1, Math.max(a.x, b.x, c.x));
      const noColumn = x0 > x1;
      if (noColumn) continue;
      const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))),
        y1 = Math.min(height - 1, Math.max(a.y, b.y, c.y));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const u = ((x - a.x) * cy - (y - a.y) * cx) / det,
            v = ((y - a.y) * bx - (x - a.x) * by) / det;
          const outside = u < 0 || v < 0 || u + v > 1;
          if (outside) continue;
          const z = a.z + u * (b.z - a.z) + v * (c.z - a.z),
            k = y * width + x;
          front[k] = Math.max(front[k], z);
          back[k] = Math.min(back[k], z);
        }
    }
    for (const { mesh, ids, tucked, knit, rest, pose } of panels) {
      if (!mesh.visible) continue;
      const { position } = mesh.geometry.attributes;
      let moved = false;
      for (const i of ids) {
        pose.read(p, i, palette);
        const x = projectX(p.x),
          y = projectY(p.y);
        const outside = x < 0 || x >= width - 1 || y < 0 || y >= height - 1;
        if (outside) continue;
        const k = Math.floor(y) * width + Math.floor(x),
          u = x - Math.floor(x),
          v = y - Math.floor(y);
        // 6 mm 格子と描画三角形の補間差を吸収する。厚み以上の空隙は残す。
        // Tシャツの胸元は目が粗く、頂点に隙間があっても鎖骨の下で面の中央が沈む。
        // 襟のリブと腕の付け根まで押すと、首紐が埋もれてしまう。
        const chest =
          knit?.getW(i) === 0 && p.z > 0
            ? smoothstep(p.y, -0.124, -0.09) * (1 - smoothstep(Math.abs(p.x), 0.065, 0.09))
            : 0;
        const thickness = 0.0005 + 0.00235 * chest;
        const f = sampleDepth(front, k, u, v);
        const behindFront = p.z < f + thickness;
        if (!behindFront) continue;
        const b = sampleDepth(back, k, u, v);
        const inFrontOfBack = p.z > b - thickness;
        if (!inFrontOfBack) continue;
        // 首周り・腰の屈曲・真横の輪郭へは押し戻しを伝えない。
        const waist = tucked ? smoothstep(rest.getY(i), 0.752, 0.775) : smoothstep(p.y, -0.45, -0.375);
        // 襟ぐりと同じ高さで接触を切ると、挙手で鎖骨、お辞儀で肩甲骨が布を通り抜ける。
        // 袖ぐりは袖側で整えるため、身頃の押し戻しを肩先まで広げない。
        const shoulder = tucked ? 1 - smoothstep(Math.abs(p.x), 0.092, 0.128) : 0;
        const collar = MathUtils.lerp(smoothstep(p.y, -0.085, -0.032), smoothstep(p.y, -0.018, shoulderTop), shoulder);
        const neck = MathUtils.lerp(collar, smoothstep(p.y, -0.019, 0.003), chest);
        const gain = smoothstep(f - b, 0.04, 0.08) * waist * (1 - neck);
        const d = f - p.z < p.z - b ? f + thickness - p.z : b - thickness - p.z;
        const push = Math.sign(d) * Math.min(0.018, Math.abs(d) + 0.0005 * smoothstep(Math.abs(d), 0, 0.001)) * gain;
        if (!push) continue;
        const m = pose.toPattern(i, palette).elements;
        position.setXYZ(
          i,
          position.getX(i) + push * m[8],
          position.getY(i) + push * m[9],
          position.getZ(i) + push * m[10]
        );
        moved = true;
      }
      if (moved) {
        position.needsUpdate = true;
      }
    }
  };
}

// スラックスの腰には立位で平均した法線が既にある。着席姿勢の折れ目で
// 上書きすると、脚を伸ばしても股上に深いV字の陰が残る。裾は毎フレーム更新する。
function fittedNormals(mesh: SkinnedMesh) {
  const update = changedClothNormals(mesh.geometry);
  const { _hip: hip, normal } = mesh.geometry.attributes;
  if (!hip) return update;
  const seat: number[] = [];
  for (let i = 0; i < hip.count; i++) {
    const aligned = hip.getX(i) > 0 || hip.getY(i) > 0;
    if (aligned) seat.push(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  }
  return () => {
    update();
    for (let j = 0; j < seat.length; j += 4) normal.setXYZ(seat[j], seat[j + 1], seat[j + 2], seat[j + 3]);
  };
}

// 型紙を畳んだままの法線は、開脚すると股ぐりの裏を向く。両腿を
// 別々に押し戻すと中央の縫い目が尖るため、左右をまたぐ輪で張りを均す。
function trouserInseam(mesh: SkinnedMesh, hip: Vector3) {
  const { position, normal, restPosition: rest, _cloth: cut } = mesh.geometry.attributes;
  const triangles = mesh.geometry.index!.array;
  const pose = new ContactPose(mesh);
  const suit = mesh.name === "Trousers";
  const gain = new Float32Array(position.count);
  const turn = new Float32Array(position.count);
  for (let i = 0; i < gain.length; i++) {
    // _cloth.w は裁断時の裾からの丈。立位と座位では型紙の高さが違う。
    const length = cut.getW(i);
    // 着席の型紙を伸ばしたとき、畳んだままの膝裏の法線が真下を向く。
    // 股ぐりと同じ面積加重を使うが、膝を股ぐりの張力で引かない。
    turn[i] = (1 - smoothstep(Math.abs(length - 0.344), 0.076, 0.111)) * (1 - smoothstep(cut.getY(i), -0.5, -0.08));
    const side = Math.abs(rest.getX(i) - hip.x);
    gain[i] = suit
      ? (1 - smoothstep(side, 0.055, 0.08)) * smoothstep(length, 0.425, 0.485) * (1 - smoothstep(length, 0.696, 0.76))
      : (1 - smoothstep(side, 0.032, 0.061)) * smoothstep(length, 0.55, 0.594) * (1 - smoothstep(length, 0.68, 0.74));
  }

  const nodes = new Map<number, InseamSample>();
  function vertex(i: number) {
    const existing = nodes.get(i);
    if (existing) return existing;
    const node: InseamSample = { i, point: new Vector3(), sum: new Vector3(), ring: [] };
    nodes.set(i, node);
    return node;
  }

  const faces: InseamSample[] = [];
  for (let j = 0; j < triangles.length; j += 3) {
    const a = triangles[j],
      b = triangles[j + 1],
      c = triangles[j + 2];
    const outside = !gain[a] && !gain[b] && !gain[c] && !turn[a] && !turn[b] && !turn[c];
    if (outside) continue;
    const p = vertex(a),
      q = vertex(b),
      r = vertex(c);
    // 内側の辺は隣の面で逆向きにもたどる。両方向を足すと二重になる。
    p.ring.push(q.point);
    q.ring.push(r.point);
    r.ring.push(p.point);
    faces.push(p, q, r);
  }
  const support = Array.from(nodes.values());
  const moving = support.filter(({ i }) => gain[i] > 0);
  const shaded = support.filter(({ i }) => gain[i] > 0 || turn[i] > 0);
  const edge = new Vector3();
  const area = new Vector3();
  const drape = suit ? suitDrape(mesh, moving, gain) : undefined;
  // 単一ボーンで動く点まで、同じ逆行列を頂点ごとに計算しない。
  const rigid = new Map<number, Matrix4>();
  const { skinWeight, skinIndex } = mesh.geometry.attributes;
  for (const node of shaded) {
    const blended = skinWeight.getY(node.i) !== 0;
    if (blended) continue;
    const bone = skinIndex.getX(node.i);
    const inverse = rigid.get(bone) ?? new Matrix4();
    rigid.set(bone, inverse);
    node.inverse = inverse;
  }
  return (palette: Matrix4[]) => {
    for (const { i, point } of support) pose.read(point, i, palette);
    if (drape) {
      drape();
    } else {
      for (let pass = 0; pass < 6; pass++) {
        for (const { ring, sum } of moving) {
          sum.set(0, 0, 0);
          for (let j = 0; j < ring.length; j++) sum.add(ring[j]);
          sum.multiplyScalar(1 / ring.length);
        }
        for (const { i, point, sum } of moving) point.lerp(sum, gain[i]);
      }
    }
    for (const node of support) node.sum.set(0, 0, 0);
    for (let j = 0; j < faces.length; j += 3) {
      const a = faces[j],
        b = faces[j + 1],
        c = faces[j + 2];
      area.subVectors(b.point, a.point).cross(edge.subVectors(c.point, a.point));
      a.sum.add(area);
      b.sum.add(area);
      c.sum.add(area);
    }
    for (const [bone, matrix] of rigid) matrix.copy(palette[bone]).invert();
    for (const { i, point, sum, inverse: steady } of shaded) {
      const inverse = steady ?? pose.toPattern(i, palette);
      const fitted = gain[i] > 0;
      if (fitted) {
        point.applyMatrix4(inverse);
        position.setXYZ(i, point.x, point.y, point.z);
      }
      // シェーダーは頂点と同じ行列で法線を回す。前もってその分だけ戻す。
      const collapsed = sum.lengthSq() === 0;
      if (collapsed) continue;
      const n = edge
        .fromBufferAttribute(normal, i)
        .lerp(sum.transformDirection(inverse), Math.max(gain[i], turn[i]))
        .normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
  };
}

// 左右の腿を固定した正中面で切ると、一方の膝を上げた時に股下が割れる。
// 大腿骨への垂線で接触面を決め、前後にずれた分は骨盤側の肉付きを残す。
function thighContact(mesh: SkinnedMesh, hip: Vector3, suit?: SkinnedMesh) {
  const { skeleton, geometry } = mesh;
  const { position, normal, uv1 } = geometry.attributes;
  const pose = new ContactPose(mesh);
  const legs = ["R", "L"].map(side => ({
    load: 0,
    bend: 0,
    flex: 0,
    hip: skeleton.getBoneByName("Hip" + side)!,
    knee: skeleton.getBoneByName("Knee" + side)!,
    axis: new Vector3(),
  }));
  const samples: {
    i: number;
    side: number;
    weight: number;
    panel: number;
    rise: number;
    front: number;
    original: Vector3;
    normal: Vector3;
  }[] = [];
  for (let i = 0; i < position.count; ++i) {
    const x = position.getX(i) - hip.x,
      y = position.getY(i) - hip.y,
      z = position.getZ(i);
    // 骨盤より上の体幹は NewsTissue が外部編集の差分も含めて保持している。
    const torso = y > 0 && Math.abs(uv1.getX(i)) < 2;
    if (torso) continue;
    const medial = (0.5 + 0.5 * smoothstep(Math.abs(x), 0, 0.004)) * (1 - smoothstep(Math.abs(x), 0.044, 0.073));
    const along = smoothstep(z, -0.006, 0.035) * (1 - smoothstep(z, 0.194, 0.27));
    const weight = medial * along * smoothstep(y, -0.173, -0.119) * (1 - smoothstep(y, 0.012, 0.063));
    // 大腿を寄せたときに布を膨らませると、左右の筒が再び重なる。縫い代の下だけ肉を逃がす。
    const inner = suit && Math.abs(uv1.getX(i)) === 2;
    const length = uv1.getY(i);
    const panel = inner
      ? (1 - smoothstep(Math.abs(x), 0.032, 0.071)) *
        smoothstep(z + 0.021 * smoothstep(y, -0.005, 0.035), 0.116, 0.138) *
        (1 - smoothstep(length, 0.38, 0.48)) *
        smoothstep(y, -0.116, -0.07) *
        (1 - smoothstep(y, 0.031, 0.066))
      : 0;
    // 踏み込みで内股の前側だけに張力がかかる。股上全体を押すと骨盤との境に溝ができる。
    const rise = inner
      ? (1 - smoothstep(Math.abs(x), 0.05, 0.076)) *
        smoothstep(z + 0.775 * y, 0.116, 0.145) *
        (1 - smoothstep(length, 0.245, 0.345)) *
        smoothstep(y, -0.011, 0.013) *
        (1 - smoothstep(y, 0.049, 0.071))
      : 0;
    const unused = !weight && !panel && !rise;
    if (unused) continue;
    const front = smoothstep(y, -0.052, 0.011) * (1 - smoothstep(length, 0.22, 0.32));
    samples.push({
      i,
      side: Number(x > 0),
      weight,
      panel,
      rise,
      front,
      original: new Vector3(),
      normal: new Vector3(),
    });
  }
  let approach = 0;
  const touched: typeof samples = [];
  const p = new Vector3(),
    a = new Vector3(),
    b = new Vector3(),
    n = new Vector3();
  type Leg = (typeof legs)[number];
  function separate(here: Leg, other: Leg, weight: number) {
    a.subVectors(p, here.hip.position);
    b.subVectors(p, other.hip.position);
    const u = a.dot(here.axis),
      v = b.dot(other.axis);
    const reach = smoothstep(Math.max(u, v), 0.038, 0.099) * (1 - smoothstep(Math.min(u, v), 0.18, 0.245));
    if (!reach) return 0;
    a.addScaledVector(here.axis, -u);
    b.addScaledVector(other.axis, -v);
    const span = n.subVectors(b, a).length();
    const coincident = span < 0.01;
    if (coincident) return 0;
    const padding = (0.17 + 0.18 * smoothstep(-p.y - p.z, -0.04, 0.09)) * (v - u);
    const depth = (a.lengthSq() - b.lengthSq()) / (2 * span) - padding;
    const clear = depth <= -0.021;
    if (clear) return 0;
    const compression = 0.5 * (depth + Math.sqrt(depth * depth + 0.007 ** 2));
    const push = approach * weight * reach * smoothstep(depth, -0.021, -0.0105) * Math.min(0.018, compression);
    p.addScaledVector(n, push / span);
    return push;
  }
  return {
    prepare() {
      // 前の押し込みを座面や衣装に受け渡すと、脚を戻しても凹みが蓄積する。
      for (const { i, original: v, normal: d } of touched) {
        position.setXYZ(i, v.x, v.y, v.z);
        normal.setXYZ(i, d.x, d.y, d.z);
      }
      if (touched.length) position.needsUpdate = normal.needsUpdate = true;
      touched.length = 0;
      for (const leg of legs) leg.axis.copy(leg.knee.position).applyQuaternion(leg.hip.quaternion).normalize();
      approach = smoothstep(Math.max(legs[0].axis.x, -legs[1].axis.x), 0.075, 0.16);
      if (!suit) return approach > 0;
      for (let side = 0; side < legs.length; side++) {
        const leg = legs[side];
        const inward = suit.visible ? (side ? -leg.axis.x : leg.axis.x) : 0;
        leg.load = 0.009 * (smoothstep(inward, 0.075, 0.16) + smoothstep(-inward, 0.35, 0.57));
        leg.bend = 0.009 * smoothstep(inward, 0.215, 0.38);
        // 着席時に両腿を絞らず、内転で既に圧迫されている側には重ねて押し込まない。
        const stride = leg.axis.z - legs[1 - side].axis.z;
        leg.flex = suit.visible
          ? 0.008 *
            smoothstep(leg.axis.z, 0.3, 0.63) *
            smoothstep(stride, 0.025, 0.21) *
            (1 - smoothstep(inward, 0.14, 0.28))
          : 0;
      }
      return approach > 0 || legs.some(leg => leg.load > 0 || leg.flex > 0);
    },
    press(palette: Matrix4[]) {
      for (const sample of samples) {
        const { i, side, weight, original } = sample;
        const here = legs[side],
          other = legs[1 - side];
        const indent = Math.min(0.018, sample.panel * (here.load + sample.front * here.bend) + sample.rise * here.flex);
        const free = !indent && !(approach && weight);
        if (free) continue;
        pose.read(p, i, palette).sub(hip);
        const push = approach && weight ? separate(here, other, weight) : 0;
        const untouched = !push && !indent;
        if (untouched) continue;
        if (indent) {
          a.subVectors(p, here.hip.position);
          a.addScaledVector(here.axis, -a.dot(here.axis));
          p.addScaledVector(a, -indent / Math.max(a.length(), 0.04));
        }
        const inverse = pose.toPattern(i, palette);
        original.fromBufferAttribute(position, i);
        sample.normal.fromBufferAttribute(normal, i);
        touched.push(sample);
        p.add(hip).applyMatrix4(inverse);
        position.setXYZ(i, p.x, p.y, p.z);
        if (!push) continue;
        n.negate()
          .transformDirection(inverse)
          .lerp(sample.normal, 1 - 0.6 * smoothstep(push, 0, 0.011))
          .normalize();
        normal.setXYZ(i, n.x, n.y, n.z);
      }
      if (touched.length) position.needsUpdate = normal.needsUpdate = true;
    },
  };
}

export function layerContact(body: Group, role: Person, pelvis: Bone, hip: Vector3) {
  const nodes = body.children.filter((m): m is SkinnedMesh => m instanceof SkinnedMesh);
  const skeleton = nodes[0].skeleton;
  const palette = skeleton.bones.map(() => new Matrix4());
  const inverse = new Matrix4(),
    root = new Matrix4();
  const center = hip.clone();
  center.z += role === "AD" ? 0.026 : -0.014;
  const layers: Layer[] = [];
  for (const names of [
    ["BaseLayer"],
    ["Skirt", "Trousers", "StaffPants"],
    ["Shirt", "Blouse"],
    ["SuitM", "JacketF", "StaffShirt"],
  ]) {
    const mesh = nodes.find(n => names.includes(n.name));
    if (mesh) layers.push(new Layer(mesh, center));
  }
  const inputs = layers.map((_, i) => layers.slice(0, i).map(layer => layer.bounds));
  const resolveTorso = torsoContact(nodes, hip);
  const collar = role === "AD" ? crewCollar(body) : undefined;
  const knit = role === "AD" ? crewKnit(nodes) : undefined;
  const shoulder = role === "AnchorM" ? jacketFit(nodes) : undefined;
  const garments = nodes.filter(
    mesh =>
      shirts.has(mesh.name) || mesh.name.includes("Sleeve") || ["Skirt", "Trousers", "StaffPants"].includes(mesh.name)
  );
  const finish = garments.map(fittedNormals);
  const torso = skeleton.getBoneByName("Torso")!;
  const pants = garments.find(mesh => mesh.name === "StaffPants" || mesh.name === "Trousers");
  const inseam = pants && trouserInseam(pants, hip);
  const bend = pants && trouserKnees(pants);
  const updateTorsoPalette = () => {
    root.copy(torso.matrixWorld).invert();
    skeleton.bones.forEach((bone, i) =>
      palette[i].multiplyMatrices(root, bone.matrixWorld).multiply(skeleton.boneInverses[i])
    );
  };
  const thighs =
    role === "AD"
      ? undefined
      : thighContact(
          nodes.find(n => n.name === "BaseLayer")!,
          hip,
          role === "AnchorM" ? pants : undefined
        );
  let pressing = false;
  const updateHipPalette = () => {
    pelvis.updateWorldMatrix(true, true);
    root.makeTranslation(hip.x, hip.y, hip.z).multiply(inverse.copy(pelvis.matrixWorld).invert());
    skeleton.bones.forEach((bone, i) => {
      palette[i].multiplyMatrices(root, bone.matrixWorld).multiply(skeleton.boneInverses[i]);
    });
  };
  const solve = clothHistory(garments, () => {
    updateHipPalette();
    layers.forEach((layer, i) => layer.resolve(center, palette, inputs[i], i === layers.length - 1));
    if (pressing) thighs?.press(palette);
    pressing = false;
    updateTorsoPalette();
    resolveTorso(palette);
    shoulder?.curve(palette);
  });
  return (mode: ClothDetail = "full", fit: () => void = () => {}) => {
    pressing = thighs?.prepare() ?? false;
    solve(mode, fit);
    if (pressing) {
      updateHipPalette();
      thighs?.press(palette);
    }
    // 襟・袖山・内股まで前の姿勢で合わせると、首や手足を振ったときに肌が布を突き抜ける。
    const skippedContact = (collar || knit || inseam) && mode === "follow";
    if (skippedContact) {
      pelvis.updateWorldMatrix(true, true);
      updateTorsoPalette();
    }
    collar?.(palette);
    knit?.drape();
    bend?.();
    for (const update of finish) update();
    inseam?.(palette);
    bend?.shade();
    shoulder?.normals();
    knit?.finish();
  };
}
