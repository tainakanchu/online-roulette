import { expect, it, vi } from "vitest";
import { planBroadcast } from "../../../../utils/raceCamera";
import { FINISH_S, NAKAYAMA_INNER, racePathFor, tracksideOffset } from "../../../../utils/trackPath";
import { gateTractorParking, horseboxParking, maintenanceParking, needsInnerHedge } from "../courseExtras";
import { serviceSpurs } from "../infieldLayout";

// No texture or GLTF loader is needed to check the fixed parking sites.
vi.mock("../environment", async () => {
  const track = await vi.importActual<typeof import("../../../../utils/trackPath")>("../../../../utils/trackPath");
  return { TRACK_HALF_WIDTH: track.TURF_HALF_WIDTH, FINISH_X: track.FINISH_S };
});
vi.mock("../models", () => ({}));
vi.mock("../courseProps", () => ({}));
vi.mock("../gateCrew", () => ({}));
vi.mock("../horseTransport", () => ({}));
vi.mock("../paddockFlowers", () => ({}));
vi.mock("../coursePlanting", () => ({}));

it("内外の芝が合流する3・4コーナーでは同じカーブに二重の生け垣を置かない", () => {
  const station = (remaining: number) => NAKAYAMA_INNER.circumference + FINISH_S - remaining;
  expect(needsInnerHedge(station(790))).toBe(true);
  // Keep the openings in the tall screen unobstructed along the entire bend.
  for (let remaining = 730; remaining >= 380; remaining -= 6) {
    expect(needsInnerHedge(station(remaining))).toBe(false);
  }
  expect(needsInnerHedge(station(345))).toBe(true);
  expect(needsInnerHedge(480)).toBe(true);
});

const vehicles = maintenanceParking.map(({ node, x, z }) => ({
  ...NAKAYAMA_INNER.pointAt(x, z),
  // Half-diagonal of the bounds in course-extras.glb, including the harrow.
  radius: node === "HarrowTractor" ? Math.hypot(4.55, 3.3) : Math.hypot(4.52, 1.86),
}));

it("芝1200mでは外ラチと生垣の間にゲート車が収まり、発馬機の後ろに映り込まない", () => {
  const start = FINISH_S - 1200,
    path = racePathFor("turf", 1200);
  const site = gateTractorParking(start, path);
  const radius = 3.5; // 牽引部を含む車両の外接円
  const z = tracksideOffset(path, site.x, site.z, radius);
  expect(z - radius).toBeGreaterThan(-23.7 + 1);
  expect(z + radius).toBeLessThan(-13.5);
  const vehicle = path.pointAt(site.x, z);
  const camera = planBroadcast(path, 1200).cuts[0].position;
  const gate = path.pointAt(start);
  const dx = gate.x - camera.x,
    dz = gate.z - camera.z;
  const vx = vehicle.x - camera.x,
    vz = vehicle.z - camera.z;
  const angle = Math.atan2(Math.abs(dx * vz - dz * vx), dx * vx + dz * vz);
  const apparentRadius = Math.asin(radius / Math.hypot(vx, vz));
  expect(angle - apparentRadius).toBeGreaterThan(Math.atan((Math.tan((4 * Math.PI) / 180) * 16) / 9));
});

it("ダートの引込線と他の芝の発走ではゲート車の待機位置を維持する", () => {
  for (const [surface, distance] of [
    ["dirt", 1200],
    ["turf", 2200],
  ] as const) {
    const start = FINISH_S - distance;
    const site = gateTractorParking(start, racePathFor(surface, distance));
    expect(site).toMatchObject({ x: start - 9, z: -17.5, angle: -Math.PI / 2 });
  }
});

it("整備車両が管理道路にはみ出さず、互いに重ならない", () => {
  const [tractor, truck] = vehicles;
  expect(Math.hypot(tractor.x - truck.x, tractor.z - truck.z)).toBeGreaterThan(tractor.radius + truck.radius);
  for (const { x, z } of vehicles) {
    expect(x - serviceSpurs[1]).toBeGreaterThan(2.4 + 3.3);
    expect(117 - z).toBeGreaterThan(2.4 + 4.55);
  }
});

it("馬運車は支線の急坂を上ったところで待機し、車輪が側溝にかからない", () => {
  const { x, z } = horseboxParking;
  // The spur reaches the top of the cutting at the z=78.5 terrain seam.
  expect(z).toBeGreaterThanOrEqual(78.5);
  expect(z + 4).toBeLessThan(117 - 2.4);
  expect(Math.abs(x - serviceSpurs[0]) + 1.08).toBeLessThan(1.93);
});

it.each(["dirt", "turf"] as const)("%sの中継と入線後の追走で待機車両が馬を遮らない", surface => {
  const parked = [...vehicles, { ...horseboxParking, centerY: 1.5, radius: Math.hypot(4.02, 1.42, 2) }];
  for (const meters of [1200, 1800, 2400, 3200]) {
    const path = racePathFor(surface, meters);
    const { cuts, winner } = planBroadcast(path, meters);
    const shots = [...cuts, winner];
    for (const [i, cut] of shots.entries()) {
      const camera = cut.position;
      const end = shots[i + 1]?.from ?? FINISH_S + 72;
      let margin = Infinity;
      for (let s = cut.from - 18; s < end; s += 3) {
        for (const lane of [-9, 0, 10]) {
          const horse = path.pointAt(s, lane);
          const dx = horse.x - camera.x,
            dz = horse.z - camera.z;
          for (const vehicle of parked) {
            const x = vehicle.x - camera.x,
              z = vehicle.z - camera.z;
            // The third-turn sightline passes over the horsebox at 23 m.
            // Account for the roof while keeping the full horizontal
            // clearance test for the tractor and the water truck.
            const y = "centerY" in vehicle ? vehicle.centerY - camera.y : 0;
            const dy = "centerY" in vehicle ? horse.y - camera.y : 0;
            const t = Math.max(0, Math.min(1, (dx * x + dy * y + dz * z) / (dx * dx + dy * dy + dz * dz)));
            margin = Math.min(margin, Math.hypot(x - t * dx, y - t * dy, z - t * dz) - vehicle.radius);
          }
        }
      }
      expect(margin).toBeGreaterThan(0);
    }
  }
});
