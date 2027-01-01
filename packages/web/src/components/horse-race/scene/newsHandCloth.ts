import { Float32BufferAttribute, Group, MathUtils, SkinnedMesh } from "three";
import type { NewsPose } from "./newsActions";

const { smoothstep } = MathUtils;

// 着座時の掌、母指と四指の腹から型紙への投影。横は胴周り、縦は
// スカート丈の割合で、左右を揃えると先に接地する人差し指の影がずれる。
function contact(u: number, v: number, side: number) {
  const left = side > 0;
  const pad = (x: number, y: number, rx: number, ry: number) => {
    const d = ((u - x) / rx) ** 2 + ((v - y) / ry) ** 2;
    return 1 - smoothstep(d, 0, 1);
  };
  const palm = 0.78 * pad(0.081, 0.447, 0.062, 0.092);
  const thumb = 0.72 * pad(0.036, left ? 0.509 : 0.496, 0.032, 0.069);
  const index = (left ? 1 : 0.6) * pad(0.045, left ? 0.624 : 0.639, 0.021, 0.071);
  const middle = 0.9 * pad(0.055, 0.674, 0.023, 0.082);
  const ring = 0.88 * pad(0.073, 0.672, 0.021, 0.076);
  const pinky = pad(0.094, left ? 0.633 : 0.647, 0.021, 0.072);
  const hand = 0.36 * pad(0.075, 0.55, 0.079, 0.26);
  return Math.max(hand, palm, thumb, index, middle, ring, pinky);
}

// スカートを押さえる範囲を型紙上で拾う。後段で膝と歩幅に沿わせるので、
// 骨の変換後に指で直接押し戻すと、指と太腿の間へ布が食い込む。
export function handCloth(body: Group) {
  const mesh = body.getObjectByName("Skirt");
  const skirt = mesh instanceof SkinnedMesh;
  if (!skirt) return;
  const { position, restPosition: rest, uv } = mesh.geometry.attributes;
  const pressure =
    mesh.geometry.getAttribute("handPressure") ?? new Float32BufferAttribute(new Float32Array(position.count), 1);
  mesh.geometry.setAttribute("handPressure", pressure);
  function panels() {
    const lap = [],
      sides = [];
    for (let i = 0; i < uv.count; i++) {
      const v = uv.getY(i);
      const reach = smoothstep(v, 0.32, 0.42) * (1 - smoothstep(v, 0.71, 0.8));
      if (!reach) continue;
      const u = 0.5 - Math.abs(uv.getX(i) - 0.5);
      const seat = reach * smoothstep(u, 0, 0.034) * (1 - smoothstep(u, 0.121, 0.166));
      const flank = reach * smoothstep(u, 0.09, 0.135) * (1 - smoothstep(u, 0.368, 0.435));
      const sign = Math.sign(rest.getX(i));
      if (seat) lap.push({ i, weight: seat, sign, contact: contact(u, v, sign) });
      if (flank) sides.push({ i, weight: flank, sign });
    }
    return { lap, sides };
  }
  let pattern: ReturnType<typeof panels> | undefined;
  let previousRight = 0,
    previousLeft = 0;
  return (pose: NewsPose, speed: number) => {
    const absent = pose.stand < 0 || pose.holdCard || pose.dance || pose.tpose;
    const onLap = !absent && !pose.walkOn && pose.stand < 0.18;
    const release = onLap ? 1 - smoothstep(Math.max(pose.raise, pose.reach), 0, 0.12) : 0;
    const right = onLap ? 1 - smoothstep(pose.stand, 0, 0.039) : 0;
    const left = right * release;
    const changed = previousRight !== right || previousLeft !== left;
    if (changed) {
      pattern ??= panels();
      for (const vertex of pattern.lap) {
        pressure.setX(vertex.i, vertex.contact * (vertex.sign > 0 ? left : right));
      }
      pressure.needsUpdate = true;
      previousRight = right;
      previousLeft = left;
    }
    const free = speed <= 0.75 || absent;
    if (free) return;
    const lap = onLap ? 1 - smoothstep(pose.stand, 0.015, 0.18) : 0;
    const side = smoothstep(pose.stand, 0.74, 0.97);
    const weight = smoothstep(speed, 0.75, 1.32) * (lap + side);
    if (!weight) return;
    pattern ??= panels();
    const lift = 1 - smoothstep(Math.max(pose.raise, pose.reach), 0, 0.24);
    const region = lap ? pattern.lap : pattern.sides;
    for (const vertex of region) {
      const { i, sign } = vertex;
      const amount = vertex.weight * weight * (sign > 0 ? lift : 1);
      const x = position.getX(i);
      const dx = x - rest.getX(i);
      if (side) {
        // 歩行中は手へ向かう横方向だけを抑え、裾の上下・前後の揺れを残す。
        // 後段で膝の輪郭へ押し出される幅と、指先の丸みを確保する。
        const over = sign * dx + 0.003;
        const blowingOut = over > 0;
        if (blowingOut) position.setX(i, x - sign * amount * over);
        continue;
      }
      // 膝の上では掌の重みで動きが止まる。風による変位を抑え、
      // 残りの沈み込みは膝に沿わせてから指腹ごとに加える。
      const y = position.getY(i),
        z = position.getZ(i);
      position.setXYZ(i, x - amount * dx, y + amount * (rest.getY(i) - y - 0.0045), z + amount * (rest.getZ(i) - z));
    }
  };
}
