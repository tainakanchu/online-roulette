import * as THREE from "three";

// headset.py で作るチューブは断面ごとに同じ順で8頂点。一本の中で
// 首と胴のスキニングを混ぜると、俯いた側で丸い被覆が扁平に潰れる。
const sides = 8;
const crossSection = Array.from({ length: sides }, (_, i) => {
  const angle = (i * 2 * Math.PI) / sides;
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
});

export function bindHeadsetLead(
  cable: THREE.SkinnedMesh,
  collar: THREE.Object3D,
  rest: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  fitted: THREE.BufferAttribute
) {
  const { bones, boneInverses } = cable.skeleton;
  const id = bones.findIndex(bone => bone.name === "AD_Head");
  const head = bones[id];
  const v = new THREE.Vector3();
  const center = (row: number) => {
    const mid = new THREE.Vector3();
    for (let j = 0; j < sides; j++) mid.add(v.fromBufferAttribute(rest, row * sides + j));
    return mid.divideScalar(sides);
  };
  const last = rest.count / sides - 1;
  // クリップの出口は留め具のアーチ上端より下にある。端子のソケットと
  // 襟のクリップ内の方向を固定し、間の区間だけにたるみを分配する。
  let first = last;
  while (first > 1 && center(first - 1).y > 1.412) first--;
  const start = center(first),
    end = center(last);
  const axis = start
    .clone()
    .sub(center(first - 1))
    .normalize();
  const socket = end
    .clone()
    .sub(center(last - 1))
    .normalize();
  const rim = new THREE.Vector3().fromBufferAttribute(rest, first * sides).sub(start);
  const radius = rim.length();
  const curve = new THREE.CubicBezierCurve3();
  const { v0, v1, v2, v3 } = curve;
  const inverse = new THREE.Matrix4(),
    relative = new THREE.Matrix4();
  const fall = new THREE.Vector3(),
    u = new THREE.Vector3(),
    binormal = new THREE.Vector3(),
    tangent = new THREE.Vector3();
  const path = Array.from({ length: last - first + 1 }, () => new THREE.Vector3());
  function update(tether: THREE.Vector3) {
    head.updateWorldMatrix(true, false);
    inverse.copy(collar.matrixWorld).invert();
    relative.multiplyMatrices(inverse, head.matrixWorld).multiply(boneInverses[id]).multiply(cable.bindMatrix);
    v0.copy(start).add(tether);
    v3.copy(end).applyMatrix4(relative);
    const span = v0.distanceTo(v3);
    v1.copy(v0).addScaledVector(axis, 0.38 * span);
    v2.copy(socket)
      .transformDirection(relative)
      .multiplyScalar(-0.31 * span)
      .add(v3);
    // 腰へ抜ける分があるため、余りを全てうなじに垂らすと肩を突き抜ける。
    const slack = THREE.MathUtils.clamp((0.159 - span) / 0.064, 0.12, 1.23);
    fall.set(0, -1, 0).transformDirection(inverse).multiplyScalar(0.016);
    fall.x += 0.012;
    fall.z -= 0.0085;
    for (let k = 0; k < path.length; k++) {
      const t = k / (path.length - 1);
      curve.getPoint(t, path[k]).addScaledVector(fall, 16 * slack * t * t * (1 - t) * (1 - t));
    }
    // 各断面で上方向を取り直すと直立時にねじれるので、直前の軸を運ぶ。
    u.copy(rim);
    for (let k = 0; k < path.length; k++) {
      tangent.subVectors(path[Math.min(path.length - 1, k + 1)], path[Math.max(0, k - 1)]).normalize();
      u.addScaledVector(tangent, -u.dot(tangent)).setLength(radius);
      binormal.crossVectors(tangent, u);
      for (let j = 0; j < sides; j++) {
        const { cos, sin } = crossSection[j];
        v.copy(path[k]).addScaledVector(u, cos).addScaledVector(binormal, sin);
        fitted.setXYZ((first + k) * sides + j, v.x, v.y, v.z);
      }
    }
  }
  return { startIndex: first * sides, update };
}
