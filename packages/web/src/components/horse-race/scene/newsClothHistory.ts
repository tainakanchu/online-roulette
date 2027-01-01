import type { SkinnedMesh } from "three";
import type { ClothDetail } from "./newsMotionBudget";

// 物理を間引いても前フレームの「着せた後」の袖は使い回せない。
// 肘と手首を現在の関節へ合わせ直し、腰・胸の押し戻し量だけを型紙座標で引き継ぐ。
function pattern(mesh: SkinnedMesh) {
  const { position, simulatedPosition } = mesh.geometry.attributes;
  const points = position.array;
  // 裾の加速度を毎回解くスカートは既に新しい格子の位置にある。
  const live = mesh.name === "Skirt";
  const motion = live ? points : simulatedPosition?.array;
  const initial = motion ?? new Float32Array(points.length);
  const offset = new Float32Array(points.length);
  return {
    sample() {
      if (!motion) initial.set(points);
    },
    restore() {
      if (!live) points.set(initial);
      position.needsUpdate = true;
    },
    before() {
      offset.set(points);
    },
    after() {
      for (let i = 0; i < points.length; ++i) offset[i] = points[i] - offset[i];
    },
    follow() {
      for (let i = 0; i < points.length; ++i) points[i] += offset[i];
    },
  };
}

export function clothHistory(meshes: SkinnedMesh[], collide: () => void) {
  let cache: ReturnType<typeof pattern>[] | undefined;
  return (mode: ClothDetail, fit: () => void) => {
    const full = mode === "full";
    if (full) {
      fit();
      collide();
      return;
    }
    // 連続して描画時間を超えた端末だけに退避用の配列を持つ。
    const follow = cache && mode === "follow";
    cache ??= meshes.map(pattern);
    if (follow) {
      for (const part of cache) part.restore();
      fit();
      for (const part of cache) part.follow();
      return;
    }
    for (const part of cache) part.sample();
    fit();
    for (const part of cache) part.before();
    collide();
    for (const part of cache) part.after();
  };
}
