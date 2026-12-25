import * as THREE from "three";
import { pocketPath } from "../chute";
import { BALL_RADIUS, DISH_CENTERS, type Point3, POCKETS } from "../geometry";

// 球を運ぶ透明な樋。球の通り道（chute.ts）と同じ曲線から作る。

const RADIUS = BALL_RADIUS * 1.42;
const WIRE = 0.0008;
/** 皿の中心からこの距離で終わる。縁の切り欠きに差し込み、皿の上を回る球には届かない */
const END_RADIUS = 0.148;

const vector = (point: Point3) => new THREE.Vector3(...point);

/** 道なりに、上の左右へ細い線を沿わせる。透明な筒だけでは暗い盤面で形が見えない */
const edgeCurve = (points: readonly THREE.Vector3[], side: 1 | -1) => {
  const up = new THREE.Vector3(0, 0.35, 1).normalize();
  return new THREE.CatmullRomCurve3(
    points.map((point, i) => {
      const along = points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]);
      const across = along
        .cross(up)
        .normalize()
        .multiplyScalar(RADIUS * side);
      return point.clone().add(across);
    })
  );
};

export const createChute = (path: readonly Point3[], materials: ChuteMaterials): THREE.Group => {
  const group = new THREE.Group();
  const points = path.filter((_, i) => i % 6 === 0 || i === path.length - 1).map(vector);
  const steps = points.length * 2;
  const glass = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, RADIUS, 14),
    materials.glass
  );
  glass.renderOrder = 6;
  group.add(glass);
  for (const side of [1, -1] as const) {
    group.add(new THREE.Mesh(new THREE.TubeGeometry(edgeCurve(points, side), steps, WIRE, 6), materials.wire));
  }
  return group;
};

export const createChuteMaterials = () => ({
  glass: new THREE.MeshStandardMaterial({
    color: "#bfeaff",
    roughness: 0.12,
    metalness: 0,
    envMapIntensity: 1.3,
    transparent: true,
    opacity: 0.17,
    depthWrite: false,
  }),
  wire: new THREE.MeshStandardMaterial({
    color: "#c9f1ff",
    emissive: "#59c8ff",
    emissiveIntensity: 0.55,
    metalness: 0.5,
    roughness: 0.3,
  }),
});
export type ChuteMaterials = ReturnType<typeof createChuteMaterials>;

/** 皿の縁の手前で切る */
export const trimAtDish = (path: readonly Point3[], stage: number): readonly Point3[] => {
  const [cx, , cz] = DISH_CENTERS[stage];
  let end = path.length;
  while (end > 2 && Math.hypot(path[end - 1][0] - cx, path[end - 1][2] - cz) < END_RADIUS) end--;
  return path.slice(0, end);
};

/** 3 つの口から 1 本に合わさって 1 段目の皿まで。重なる区間は 1 本だけ作る */
export const createPocketChutes = (materials: ChuteMaterials): THREE.Group => {
  const group = new THREE.Group();
  const [left, center, right] = POCKETS.map((_, pocket) => trimAtDish(pocketPath(pocket), 0));
  const until = (path: readonly Point3[], trunk: readonly Point3[]) => {
    const joined = path.findIndex(p => trunk.some(q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.0012));
    return joined < 0 ? path : path.slice(0, joined + 1);
  };
  group.add(createChute(right, materials));
  for (const path of [left, center]) group.add(createChute(until(path, right), materials));
  return group;
};
