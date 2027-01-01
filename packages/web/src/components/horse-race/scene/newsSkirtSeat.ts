import { Bone, MathUtils, Quaternion, SkinnedMesh, Vector3 } from "three";

const { clamp, smoothstep } = MathUtils;
type Thigh = { first: Bone; start: Vector3 };

// news_studio.py のクッション中央は床から480mm。荷重で7mm沈み、
// 前端から先は座面の丸みに沿って支持を失う。
function cushion(x: number, z: number, gradient?: Vector3) {
  const u = x / 0.26;
  const v = clamp(z / 0.24, 0, 1);
  const edge = clamp((z - 0.203) / 0.07, 0, 1);
  const u2 = u * u,
    v2 = v * v,
    u4 = u2 * u2;
  if (gradient) {
    const side = ((5 * 0.019) / 0.26) * Math.sign(u) * u4;
    const front = v < 1 ? ((4 * 0.014) / 0.24) * (v2 * v) : 0;
    gradient.set(side, -1, -front - ((6 * 0.075) / 0.07) * edge * (1 - edge));
  }
  return 0.473 + 0.019 * (Math.abs(u) * u4) - 0.014 * (v2 * v2) - 0.075 * edge * edge * (3 - 2 * edge);
}

// 布だけを押し上げると腿の中を横切る。柔らかい組織は座面の高さで
// 切り揃えず、深いところほど大きく縮めて曲率を残す。
export function skirtSeat(skirt: SkinnedMesh, legs: Thigh[], hip: Vector3) {
  const layer = skirt.parent?.getObjectByName("BaseLayer");
  const body = layer instanceof SkinnedMesh;
  if (!body) return;
  const { position, normal, skinIndex, skinWeight } = layer.geometry.attributes;
  const pelvis = skirt.skeleton.getBoneByName("Pelvis")!;
  const thighs = legs.map(leg => ({ ...leg, saved: new Quaternion(), undo: new Quaternion() }));
  const samples: {
    i: number;
    thigh: (typeof thighs)[number];
    weight: number;
    n: Vector3;
    y: number;
    written: number;
  }[] = [];
  for (let i = 0; i < position.count; ++i) {
    const y = position.getY(i);
    const z = position.getZ(i);
    // NewsTissueは腰より上を担当する。重複すると座面の押し込みが
    // インナーへの外部編集扱いになり、起立しても形が戻らない。
    const below = y < hip.y - 0.014 && y > 0.389 && z <= 0.273;
    if (!below) continue;
    const thigh = thighs[Number(position.getX(i) > 0)];
    const first = layer.skeleton.bones[skinIndex.getX(i)];
    const weight = first === pelvis ? skinWeight.getY(i) : 1;
    const n = new Vector3().fromBufferAttribute(normal, i);
    samples.push({ i, thigh, weight, n, y, written: y });
  }
  const point = new Vector3(),
    relative = new Vector3(),
    offset = new Vector3(),
    gradient = new Vector3();
  let load = 0;
  let preview = false;
  const cloth = (p: Vector3) => {
    const z = p.z + offset.z;
    const y = p.y + offset.y;
    const free = y > 0.56 || z > 0.273;
    if (free) return;
    const x = p.x + offset.x;
    // newsSeatView と同じ試着用の前端は 219mm。座面の五次曲線を横方向に、
    // 角の丸みを高さ方向にたどる。真上に押すと腰を浮かせた後も裾が座面に残る。
    const atEdge = preview && z > 0.088 && Math.abs(x) < 0.26 && load < 1;
    if (atEdge) {
      const side = Math.abs(x) / 0.26;
      const side2 = side * side;
      const above = Math.max(0, y - 0.435);
      const limit = 0.2215 - 0.041 * side * side2 * side2 - 8.2 * above * above;
      const depth = limit - z;
      const touch = smoothstep(z, 0.088, 0.152) * (1 - smoothstep(y, 0.48, 0.56)) * (1 - load);
      p.z += touch * 0.5 * (depth + Math.sqrt(depth * depth + 0.009 ** 2));
    }
    const detached = !load || y > 0.514;
    if (detached) return;
    // 背もたれ側は中央のように 7mm 沈まない。織り地の縁ぶんの余裕も残す。
    const rebound = preview ? 0.0006 + 0.007 * (1 - smoothstep(z, -0.135, -0.042)) : 0;
    const gap = cushion(x, z) + rebound - y;
    const release = (1 - smoothstep(z, 0.25, 0.273)) * (1 - smoothstep(y, 0.49, 0.514));
    p.y += load * release * 0.5 * (gap + Math.sqrt(gap * gap + 0.014 ** 2));
  };
  return (angle: number, hasChair = false) => {
    preview = hasChair;
    const delta = relative.subVectors(pelvis.position, hip);
    const weight = smoothstep(angle, 1.005, 1.16) * (1 - smoothstep(delta.y, 0.048, 0.078));
    const inactive = !weight && !load;
    if (inactive) {
      if (!preview) return;
      offset.copy(delta);
      return cloth;
    }
    const still = weight === load && offset.equals(delta) && thighs.every(t => t.saved.equals(t.first.quaternion));
    if (still) return cloth;
    offset.copy(delta);
    load = weight;
    for (const thigh of thighs) {
      thigh.saved.copy(thigh.first.quaternion);
      thigh.undo.copy(thigh.saved).invert();
    }
    for (const sample of samples) {
      const { i, thigh, weight: w, n } = sample;
      const current = position.getY(i);
      const edited = current !== sample.written;
      if (edited) sample.y += current - sample.written;
      point.fromBufferAttribute(position, i);
      point.y = sample.y;
      const rotation = thigh.saved;
      relative.copy(point).sub(thigh.start).applyQuaternion(rotation).add(thigh.start);
      point.lerp(relative, w).add(offset);
      const depth = cushion(point.x, point.z, gradient) + 0.071 - point.y;
      const clear = !load || depth <= 0 || point.z >= 0.273;
      if (clear) {
        position.setY(i, sample.y);
        normal.setXYZ(i, n.x, n.y, n.z);
      } else {
        const t = clamp((point.z - 0.25) / 0.023, 0, 1);
        const release = 1 - t * t * (3 - 2 * t);
        const axis = 1 - 2 * w * (rotation.x ** 2 + rotation.z ** 2);
        const scale = (load * 0.528) / Math.max(axis, 0.72);
        const lift = (scale * depth * depth) / (depth + 0.019);
        position.setY(i, sample.y + release * lift);
        // 高さだけを変えて法線を残すと、座面の平らな部分に立位の陰影が残る。
        gradient.multiplyScalar(scale * release * (1 - (0.019 / (depth + 0.019)) ** 2));
        gradient.z -= (6 / 0.023) * t * (1 - t) * lift;
        gradient.lerp(relative.copy(gradient).applyQuaternion(thigh.undo), w);
        point
          .copy(n)
          .multiplyScalar(1 + gradient.y)
          .addScaledVector(gradient, -n.y)
          .normalize();
        normal.setXYZ(i, point.x, point.y, point.z);
      }
      sample.written = position.getY(i);
    }
    position.needsUpdate = normal.needsUpdate = true;
    return load || preview ? cloth : undefined;
  };
}
