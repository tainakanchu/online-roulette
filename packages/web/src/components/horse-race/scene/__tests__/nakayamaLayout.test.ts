import { nearestCoursePoint } from "../../../../utils/trackPath";
import district from "../nakayama.json";
import { PADDOCK, STANDS, VISION_BASES } from "../nakayamaLayout";

it("パドックの観覧段が本館側、装鞍所の入口が県道側を向く", () => {
  const localZ = (z: number) => PADDOCK.z + z * PADDOCK.scale * Math.cos(PADDOCK.yaw);
  expect(localZ(-34.54)).toBeGreaterThan(PADDOCK.z);
  expect(localZ(-34.54)).toBeLessThan(STANDS.front);
  expect(localZ(45)).toBeLessThan(PADDOCK.z);
  expect(PADDOCK.x - 75 * PADDOCK.scale).toBeGreaterThan(STANDS.start);
  expect(PADDOCK.x + 75 * PADDOCK.scale).toBeLessThan(STANDS.end);
});

it("2面のターフビジョンがダートの内側にあり、走路を塞がない", () => {
  expect(VISION_BASES).toHaveLength(2);
  for (const { x, z } of VISION_BASES) {
    expect(x).toBeGreaterThan(STANDS.start);
    expect(x).toBeLessThan(STANDS.end);
    expect(z).toBeGreaterThan(60);
    expect(nearestCoursePoint(x, z).clearance).toBeGreaterThan(19);
  }
});

it("周辺建物の軒先と道路の端が、引込線を含むどの走路にも入らない", () => {
  expect(district.buildings.length).toBeGreaterThan(2000);
  expect(district.roads.length).toBeGreaterThan(600);
  let clearance = Infinity;
  for (const [x, z, width, depth, degrees] of district.buildings) {
    const angle = degrees * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    for (const sign of [-1, 1]) {
      const u = sign * (width / 2 + 0.5);
      for (const v of [-depth / 2 - 0.5, 0, depth / 2 + 0.5]) {
        const corner = nearestCoursePoint(x + c * u + s * v, z - s * u + c * v);
        clearance = Math.min(clearance, corner.clearance);
      }
    }
  }
  for (const [width, ...points] of district.roads) {
    for (let i = 2; i < points.length; i += 2) {
      const x = points[i - 2], z = points[i - 1];
      const dx = points[i] - x, dz = points[i + 1] - z;
      const steps = Math.ceil(Math.hypot(dx, dz) / 3);
      for (let j = 0; j <= steps; j++) {
        const p = nearestCoursePoint(x + dx * j / steps, z + dz * j / steps);
        clearance = Math.min(clearance, p.clearance - width / 2);
      }
    }
  }
  expect(clearance).toBeGreaterThan(0);
});
