import { Group, MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";
import type { Person } from "./newsHead";
import { scriptTop } from "./newsHandPose";

const { clamp, smoothstep } = MathUtils;

// 奥の曲線と筆記具の位置はスタジオのモデルに合わせる。原稿は4枚重ね、
// 端で段が見えるので、折れ目は紙幅よりわずかに広い範囲へ逃がす。
const top = 0.82;
const radius = 0.0045;
function support(x: number, z: number, seat: number) {
  const u = x - seat;
  const page =
    smoothstep(u, -0.122, -0.083) *
    (1 - smoothstep(u, 0.12, 0.159)) *
    smoothstep(z, -0.296, -0.244) *
    (1 - smoothstep(z, 0.036, 0.068));
  const end = clamp(z, -0.231, -0.06);
  const d = Math.abs(u + 0.145 - 0.1 * Math.max(0, end + 0.21)) + Math.abs(z - end);
  const pen = 1 - smoothstep(d, radius, 0.022);
  return top + Math.max((scriptTop - top) * page, 2 * radius * pen);
}

// シャツの端は0.75mm内側の折り返しまである。楕円に射影する前に
// 短辺の手首に近い方を記録し、表裏が同じ位置に潰れないようにする。
function facing(mesh: SkinnedMesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const rest = mesh.geometry.attributes.restPosition;
  const vertices = mesh.geometry.index!.array;
  const inverse = mesh.bindMatrix.clone().invert();
  const centers = ["R", "L"].map(side => {
    const id = bones.indexOf(mesh.skeleton.getBoneByName("Wrist" + side)!);
    return new Vector3().setFromMatrixPosition(boneInverses[id].clone().invert()).applyMatrix4(inverse);
  });
  const inner = new Uint8Array(rest.count);
  const p = new Vector3(),
    q = new Vector3();
  for (let k = 0; k < vertices.length; k++) {
    const i = vertices[k];
    const onArm = rest.getZ(i) > 0.25;
    if (!onArm) continue;
    const j = vertices[k % 3 === 2 ? k - 2 : k + 1];
    p.fromBufferAttribute(rest, i);
    q.fromBufferAttribute(rest, j);
    const seam = p.distanceToSquared(q) < 0.0012 ** 2;
    if (!seam) continue;
    const center = centers[p.x > 0 ? 1 : 0];
    inner[p.distanceToSquared(center) < q.distanceToSquared(center) ? i : j] = 1;
  }
  return inner;
}

// 机に伏せた前腕は円ではなく左右に広い。握った掌を覆う半径のままだと
// シャツの袖口が手の甲から浮くので、手首の骨軸に沿う楕円に寄せる。
function cuffFit(mesh: SkinnedMesh, side: string) {
  const wrist = mesh.skeleton.getBoneByName("Wrist" + side)!;
  const elbow = mesh.skeleton.getBoneByName("Elbow" + side)!;
  const center = new Vector3(),
    axis = new Vector3(),
    radial = new Vector3();
  const across = new Vector3(),
    up = new Vector3();
  const shirt = mesh.name === "Shirt" || mesh.name === "Blouse";
  const blouse = mesh.name === "StudioBlouse";
  const left = side === "L";
  const cotton = mesh.name === "Shirt";
  const width = blouse ? 0.0257 : cotton ? 0.0328 : shirt ? 0.0315 : 0.0354;
  const height = blouse ? (left ? 0.0218 : 0.0228) : cotton ? 0.0268 : shirt ? 0.0254 : 0.03045;
  const drop = blouse ? (left ? 0.0008 : 0.0016) : 0.002;
  let flat = 0;
  return {
    update() {
      wrist.getWorldPosition(center);
      axis.setFromMatrixPosition(elbow.matrixWorld).sub(center).normalize();
      across.set(axis.z, 0, -axis.x).normalize();
      up.crossVectors(axis, across);
      flat = 1 - smoothstep(Math.abs(axis.y), 0.2, 0.56);
      // 腕を机から離すと、カンペを持つ向きにかかわらず扁平な跡が消える。
      flat *= 1 - smoothstep(center.y - top, 0.046, 0.084);
    },
    fit(p: Vector3, t: number, inner: boolean) {
      const cuff = shirt ? flat : flat * t;
      // 前腕に沿うシャツの縫い代まで楕円に広げると、裏側から奥が透けてしまう。
      const skip = !cuff || (cotton && inner);
      if (skip) return;
      radial.subVectors(p, center);
      const x = radial.dot(across),
        y = radial.dot(up);
      const r = Math.max(0.001, Math.hypot(x, y));
      const turn = inner ? (blouse ? 0.00145 : shirt ? 0.0048 : 0.0016) : 0;
      const taper = blouse ? smoothstep(radial.dot(axis), 0.05, 0.092) * 0.003 : 0;
      p.addScaledVector(across, cuff * x * ((width + taper - turn) / r - 1));
      p.addScaledVector(up, cuff * (y * ((height + taper - turn) / r - 1) - drop));
      if (shirt) p.addScaledVector(axis, cuff * (cotton ? 0.00465 : 0.0036 + 1.5 * turn));
    },
  };
}

// 机へ腕を置く時はまず骨格で肘を支える。ここでは骨より下に垂れた
// 生地だけを寄せる。袖下を一律に切るとお辞儀のたびに折れ線が動く。
function press(mesh: SkinnedMesh, seat: number) {
  const { position, restPosition: rest, skinIndex, _cloth: cut, uv } = mesh.geometry.attributes;
  const { bones, boneInverses } = mesh.skeleton;
  const blouse = mesh.name === "StudioBlouse";
  const shirt = mesh.name === "Shirt" || mesh.name === "Blouse";
  const byBone = new Map<number, number[]>();
  const cuff = new Float32Array(position.count);
  const inner = shirt ? facing(mesh) : new Uint8Array(position.count);
  const sides = [cuffFit(mesh, "R"), cuffFit(mesh, "L")];
  for (let i = 0; i < position.count; i++) {
    const forearm = shirt ? rest.getZ(i) > 0.25 : uv.getY(i) > 0.32 && (!blouse || cut.getY(i) !== 0);
    if (!forearm) continue;
    // 袖は肩、つながったブラウスは胸、シャツの袖口は肘の単一ボーン。
    const key = 2 * skinIndex.getX(i) + (rest.getX(i) > 0 ? 1 : 0);
    const indices = byBone.get(key) ?? [];
    indices.push(i);
    byBone.set(key, indices);
    if (shirt) cuff[i] = 1;
    else {
      const t = uv.getY(i);
      // ブラウスは54列目が表、55列目が裏の端、56列目は肌に沿う返し。
      // 表だけ細くすると55列目が外へ反るため、裏も同じ楕円へ投影する。
      const row = Math.round(56 * t);
      const facing = (blouse && row === 55) || (mesh.name === "SleeveM" && cut.getW(i) < 0);
      if (facing) inner[i] = 1;
      cuff[i] = blouse ? (row < 56 ? smoothstep(t, 0.825, 0.89) : 0) : smoothstep(t, 0.81, 0.98);
    }
  }
  const frame = new Matrix4();
  const inverse = new Matrix4();
  const p = new Vector3();
  return () => {
    if (!mesh.visible) return;
    for (const [key, vertices] of byBone) {
      const fit = sides[key % 2];
      fit.update();
      const id = Math.floor(key / 2);
      const bone = bones[id];
      bone.updateWorldMatrix(true, false);
      frame.multiplyMatrices(bone.matrixWorld, boneInverses[id]).multiply(mesh.bindMatrix);
      const m = frame.elements;
      inverse.copy(frame).invert();
      for (const i of vertices) {
        p.fromBufferAttribute(position, i);
        const cuffWeight = cuff[i];
        const y = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
        const clear = !cuffWeight && y > top + 0.026;
        if (clear) continue;

        p.applyMatrix4(frame);
        if (cuffWeight) fit.fit(p, cuffWeight, !!inner[i]);
        const inset = (p.x < 0 ? 0.088 : 0.043) * Math.max(0, 1 - ((Math.abs(p.x) - 0.85) / 0.42) ** 2) ** 2;
        const back = -0.43 - 0.36 * (p.x / 2.1) ** 2 + inset;
        const under = p.z - back;
        const nearDesk = under >= -0.03 && p.y < top + 0.026;
        if (nearDesk) {
          const pressure = support(p.x, p.z, seat) + 0.00035 - p.y;
          const edge = blouse ? 0.014 : 0.005;
          const compressed = pressure > -edge;
          if (compressed) {
            const fold = pressure < edge ? (pressure + edge) ** 2 / (4 * edge) : pressure;
            p.y += fold * smoothstep(under, -0.03, 0.009);
          }
        }
        p.applyMatrix4(inverse);
        position.setXYZ(i, p.x, p.y, p.z);
      }
    }
  };
}

export function deskContact(body: Group, role: Person) {
  const standing = role === "AD";
  if (standing) return;
  const seat = role === "AnchorM" ? -0.85 : 0.85;
  const tasks = body.children
    .filter(
      (m): m is SkinnedMesh =>
        m instanceof SkinnedMesh && (m.name.includes("Sleeve") || ["Shirt", "Blouse", "StudioBlouse"].includes(m.name))
    )
    .map(mesh => press(mesh, seat));
  return () => {
    for (const update of tasks) update();
  };
}
