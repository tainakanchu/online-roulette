import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { HoofKickback } from "../hoofKickback";

const kickback = () => new HoofKickback(new THREE.Vector3(1, 1, 0));

it("leaves an impression at the kick after the airborne material settles, then recycles it", () => {
  const fx = kickback();
  fx.setStyle("dirt", 0);
  fx.emit(2, 1.9, -4, 17, 0, 1);
  const print = fx.points.getObjectByName("hoof-impressions") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const launch = print.geometry.getAttribute("launch");
  expect(print.geometry.instanceCount).toBe(1);
  expect(launch.getX(0)).toBeCloseTo(2, 1);
  expect(launch.getY(0)).toBeCloseTo(1.9, 1);
  expect(launch.getZ(0)).toBe(-4);
  fx.update(2);
  expect(fx.points.children.filter(mesh => mesh.visible)).toEqual([print]);
  fx.update(2);
  expect(print.visible).toBe(false);
  expect(print.geometry.instanceCount).toBe(0);
  fx.dispose();
});

it("uses the actual surface on a turf start and clears all traces on replays and course changes", () => {
  const fx = kickback();
  fx.setStyle("dirt", 1);
  fx.emit(0, 0, 0, 15, 1, 0, "turf");
  const active = () => fx.points.children.filter(mesh => mesh.visible);
  expect(active()).toHaveLength(2); // grass and a print, no sand plume
  fx.emit(1, 0, 0, 15, 1, 0);
  expect(active()).toHaveLength(3);
  fx.reset();
  expect(active()).toHaveLength(0);
  fx.emit(1, 0, 0, 15, 1, 0);
  fx.setStyle("turf", 0);
  expect(active()).toHaveLength(0);
  fx.dispose();
});

it("芝の踏み切りでは芝片と土煙に同じ風が吹き、蹄跡は土煙が消えた後も残る", () => {
  const fx = kickback();
  const pool = (name: string) =>
    fx.points.getObjectByName(name) as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  const cloud = pool("sand-plume"),
    clods = pool("hoof-fragments");
  const wind = cloud.material.uniforms.turfWind.value as THREE.Vector2;
  fx.setWind({ directionDeg: 90, speedMps: 3 });
  expect(clods.material.uniforms.turfWind.value).toBe(wind);
  expect(wind.x).toBeCloseTo(0);
  expect(wind.y).toBeCloseTo(3);
  fx.emit(2, 0, 7, 17, -0.6, 0.8, "turf", 0.04);
  const { geometry } = cloud;
  const velocity = geometry.getAttribute("velocity");
  expect(geometry.instanceCount).toBe(1);
  expect(geometry.getAttribute("launch").getX(0)).toBe(2);
  expect(geometry.getAttribute("launch").getZ(0)).toBe(7);
  expect(velocity.getX(0)).toBeGreaterThan(0);
  expect(velocity.getZ(0)).toBeLessThan(0);
  expect(geometry.getAttribute("particle").getW(0)).toBeCloseTo((-0.04 * velocity.getX(0)) / 0.6);
  expect(velocity.getW(0)).toBeLessThan(1);
  fx.update(1);
  expect(cloud.visible).toBe(false);
  expect(pool("hoof-impressions").visible).toBe(true);
  fx.dispose();
});

it("湿った芝では土煙が弱まり、重馬場や低速では芝片だけが飛ぶ", () => {
  const fx = kickback();
  const plume = fx.points.getObjectByName("sand-plume") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const random = vi.spyOn(Math, "random").mockReturnValue(0.73);
  const kick = (wet: number, speed = 17) => {
    fx.setStyle("turf", wet);
    random.mockClear();
    fx.emit(1, 0, -1, speed, 1, 0);
    expect(fx.points.getObjectByName("hoof-fragments")!.visible).toBe(true);
    return {
      density: plume.visible ? plume.geometry.getAttribute("particle").getZ(0) : 0,
      randomCalls: random.mock.calls.length,
    };
  };
  try {
    const dry = kick(0),
      damp = kick(0.35),
      wet = kick(0.7);
    expect(dry.density).toBeGreaterThan(damp.density);
    expect(damp.density).toBeGreaterThan(0);
    expect(wet.density).toBe(0);
    expect(kick(0, 2).density).toBe(0);
    expect(dry.randomCalls).toBe(wet.randomCalls);
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("separates suspended dust from the low spray and suppresses the haze on a wet or slow track", () => {
  const fx = kickback();
  const cloud = fx.points.getObjectByName("sand-plume") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const velocity = cloud.geometry.getAttribute("velocity");
  const particle = cloud.geometry.getAttribute("particle");
  fx.setStyle("dirt", 0);
  fx.emit(0, 0, 0, 17, 1, 0);
  expect(cloud.geometry.instanceCount).toBe(2);
  // The broad, thin veil follows the denser spray upward and lasts longer.
  expect(velocity.getW(1)).toBeGreaterThan(1.5);
  expect(velocity.getW(0)).toBeLessThan(0.8);
  expect(velocity.getX(1)).toBeGreaterThan(velocity.getX(0));
  expect(velocity.getX(1)).toBeLessThan(0);
  expect(particle.getY(1)).toBeGreaterThan(particle.getY(0));
  expect(particle.getZ(1)).toBeLessThan(particle.getZ(0));
  fx.setStyle("dirt", 1);
  fx.emit(0, 0, 0, 17, 1, 0);
  expect(cloud.geometry.instanceCount).toBe(1);
  fx.update(0.5);
  expect(cloud.visible).toBe(false);
  fx.setStyle("dirt", 0);
  fx.emit(0, 0, 0, 2, 0, -1);
  expect(cloud.geometry.instanceCount).toBe(1);
  expect(velocity.getZ(0)).toBeGreaterThan(0);
  fx.dispose();
});

it("水膜がある時だけ泥の噴流と水滴の霧を同じ描画で重ね、馬場変更時に戻す", () => {
  const fx = kickback();
  const mesh = (name: string) =>
    fx.points.getObjectByName(name) as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  const cloud = mesh("sand-plume");
  const film = cloud.material.uniforms.waterFilm;
  const geometry = cloud.geometry;
  const layers = geometry.getAttribute("position");
  for (const name of ["hoof-fragments", "hoof-splash", "hoof-impressions"]) {
    expect(mesh(name).material.uniforms.waterFilm).toBe(film);
  }
  for (const wetness of [0, 0.7, 1, 0.35]) {
    fx.setStyle("dirt", wetness);
    fx.emit(0, 0, 0, 17, 1, 0, "turf");
    expect(cloud.visible).toBe(false);
    fx.emit(0, 0, 0, 17, 1, 0);
    const drawn = geometry.getIndex()!.array.slice(0, geometry.drawRange.count);
    const ids = Array.from(drawn, index => layers.getZ(index));
    expect(film.value).toBe(wetness === 1 ? 1 : 0);
    expect(ids.filter(id => id === 0)).toHaveLength(6);
    expect(ids.filter(id => id === 1)).toHaveLength(wetness === 1 ? 6 : 0);
    if (wetness === 1) {
      expect(geometry.instanceCount).toBe(1);
      const duration = geometry.getAttribute("velocity").getW(0);
      expect(duration).toBeGreaterThan(0.42);
      expect(duration).toBeLessThan(0.5);
    }
  }
  fx.dispose();
});

it("着地の水膜と分離する泥粒・微滴を一度に描き、全体の頂点数を増やさない", () => {
  const fx = kickback();
  fx.setStyle("dirt", 1);
  fx.land(1, 0, 2, 17, 1, 0, 0, "dirt");
  const { geometry } = fx.points.getObjectByName("hoof-splash") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const p = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  expect(geometry.instanceCount).toBe(1);
  expect(p.count).toBeLessThanOrEqual(36 * 7);
  expect(uv.count).toBe(p.count);
  const triangles = geometry.getIndex()!;
  const drops: number[] = [];
  let sheet = 0;
  for (let i = 0; i < triangles.count; i += 3) {
    const indices = [0, 1, 2].map(j => triangles.getX(i + j));
    const tag = indices.map(j => p.getZ(j));
    if (tag.every(r => r > 0)) {
      sheet++;
    } else {
      // Each droplet has one trajectory. Only the UV footprint should
      // vary across it, or a corner will stretch back to the ground.
      expect(tag[0]).toBeLessThan(0);
      for (const j of indices.slice(1)) {
        expect(p.getX(j)).toBe(p.getX(indices[0]));
        expect(p.getY(j)).toBe(p.getY(indices[0]));
        expect(p.getZ(j)).toBe(tag[0]);
      }
      const [a, b, c] = indices.map(j => new THREE.Vector2(uv.getX(j), uv.getY(j)));
      expect(Math.abs(b.sub(a).cross(c.sub(a)))).toBeGreaterThan(0);
      drops.push(-tag[0]);
    }
  }
  expect(sheet).toBeGreaterThanOrEqual(36 * 4);
  expect(drops.filter(r => r < 0.003)).toHaveLength(12);
  expect(drops.filter(r => r >= 0.003)).toHaveLength(36);
  expect(Math.max(...drops)).toBeLessThan(0.008);
  fx.dispose();
});

it("presses wet dirt at touchdown, independent of the later kick and of adjacent turf", () => {
  const fx = kickback();
  const wave = fx.points.getObjectByName("hoof-splash") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const land = (surface: "dirt" | "turf", v = 17) => fx.land(4, 1.2, 6, v, 0.6, 0.8, -0.024, surface);
  for (const wetness of [0, 0.35]) {
    fx.setStyle("dirt", wetness);
    land("dirt");
    expect(fx.points.children.some(mesh => mesh.visible)).toBe(false);
  }
  fx.setStyle("dirt", 1);
  land("turf");
  land("dirt", 0);
  expect(wave.visible).toBe(false);
  land("dirt");
  expect(wave.geometry.instanceCount).toBe(1);
  expect(fx.points.getObjectByName("sand-plume")!.visible).toBe(false);
  const launch = wave.geometry.getAttribute("launch"),
    slope = wave.geometry.getAttribute("velocity");
  expect([launch.getX(0), launch.getZ(0)]).toEqual([4, 6]);
  expect(launch.getY(0)).toBeCloseTo(1.2);
  expect(slope.getX(0)).toBeCloseTo(0.6);
  expect(slope.getY(0)).toBeCloseTo(-0.024);
  expect(slope.getZ(0)).toBeCloseTo(0.8);
  const print = fx.points.getObjectByName("hoof-impressions") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  expect(print.geometry.getAttribute("particle").getW(0)).toBeCloseTo(-0.024);
  const strength = wave.geometry.getAttribute("particle").getY(0);
  fx.update(0.4);
  expect(wave.visible).toBe(false);
  expect(fx.points.getObjectByName("hoof-impressions")!.visible).toBe(true);
  fx.setStyle("dirt", 0.7);
  land("dirt");
  expect(wave.visible).toBe(true);
  expect(wave.geometry.getAttribute("particle").getY(0)).toBeLessThan(strength);
  fx.reset();
  expect(wave.geometry.instanceCount).toBe(0);
  expect(fx.points.children.some(mesh => mesh.visible)).toBe(false);
  fx.dispose();
});

it("不良ダートでは着地の水圧と蹴り跡を同じ座標のまま区別し、芝には水膜を残さない", () => {
  const fx = kickback();
  const print = (fx.points.getObjectByName("hoof-impressions") as THREE.Mesh<THREE.InstancedBufferGeometry>).geometry;
  const launch = print.getAttribute("launch");
  const direction = print.getAttribute("velocity");
  const random = vi.spyOn(Math, "random").mockReturnValue(0.6);
  try {
    fx.setStyle("dirt", 0.7);
    fx.land(11, 2, -3, 17, -0.8, 0.6, -0.03, "dirt");
    expect(direction.getY(0)).toBeCloseTo(0);
    fx.setStyle("dirt", 1);
    fx.land(11, 2, -3, 17, -0.8, 0.6, -0.03, "turf");
    expect(print.instanceCount).toBe(0);
    fx.land(11, 2, -3, 3, -0.8, 0.6, -0.03, "dirt");
    fx.land(11, 2, -3, 17, -0.8, 0.6, -0.03, "dirt");
    fx.update(0.08);
    fx.emit(11, 2, -3, 17, -0.8, 0.6, "dirt", -0.03);
    expect(print.instanceCount).toBe(3);
    expect(direction.getY(1)).toBeLessThan(direction.getY(0));
    expect(direction.getY(0)).toBeLessThan(0);
    expect(direction.getY(2)).toBeCloseTo(0.6);
    expect(launch.getW(1)).toBe(0);
    expect(launch.getW(2)).toBeCloseTo(0.08);
    for (let i = 0; i < print.instanceCount; i++) {
      expect([launch.getX(i), launch.getZ(i)]).toEqual([11, -3]);
      expect(direction.getX(i)).toBeCloseTo(-0.8);
      expect(direction.getZ(i)).toBeCloseTo(0.6);
      expect(print.getAttribute("particle").getW(i)).toBeCloseTo(-0.03);
    }
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("不良ダートの高い蹴り上げでは同じ粒子数で泥水の密度が増す", () => {
  const fx = kickback();
  const spray = (fx.points.getObjectByName("sand-plume") as THREE.Mesh<THREE.InstancedBufferGeometry>).geometry;
  const random = vi.spyOn(Math, "random");
  const sample = (wet: number, lift: number) => {
    fx.setStyle("dirt", wet);
    // Same bite into the sand, different launch speeds.
    random.mockReturnValueOnce(0.7).mockReturnValue(lift);
    fx.emit(0, 0, 0, 17, 1, 0);
    expect(spray.instanceCount).toBe(wet === 1 ? 1 : 2);
    return spray.getAttribute("particle").getZ(0);
  };
  try {
    expect(sample(0.7, 0.9)).toBeCloseTo(sample(0.7, 0.1));
    expect(sample(1, 0.9)).toBeGreaterThan(sample(1, 0.1));
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("throws denser, heavier spray on wet sand without a lingering cloud", () => {
  const fx = kickback();
  const particles = (name: string) =>
    (fx.points.getObjectByName(name) as THREE.Mesh<THREE.InstancedBufferGeometry>).geometry;
  const spray = particles("sand-plume");
  const fragments = particles("hoof-fragments");
  const sample = (wetness: number) => {
    fx.setStyle("dirt", wetness);
    fx.emit(0, 0, 0, 17, 1, 0);
    return {
      radius: fragments.getAttribute("particle").getY(0),
      lift: fragments.getAttribute("velocity").getY(0),
      spread: fragments.getAttribute("velocity").getZ(0),
      dropCount: fragments.instanceCount,
      density: spray.getAttribute("particle").getZ(0),
      lifetime: spray.getAttribute("velocity").getW(0),
      layers: spray.instanceCount,
    };
  };
  const random = vi.spyOn(Math, "random").mockReturnValue(0.75);
  try {
    const dry = sample(0);
    const damp = sample(0.7);
    const wet = sample(1);
    expect(damp.spread).toBeCloseTo(dry.spread);
    expect(wet.spread).toBeGreaterThan(damp.spread);
    expect(wet.radius).toBeGreaterThan(dry.radius);
    expect(wet.radius).toBeLessThan(0.015);
    expect(wet.lift).toBeLessThan(dry.lift);
    expect(wet.dropCount).toBe(dry.dropCount);
    expect(wet.density).toBeGreaterThan(dry.density);
    expect(wet.layers).toBe(1);
    expect(wet.lifetime).toBeLessThan(dry.lifetime);
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("湿った砂を深く蹴ったときは、浅く擦ったときより高く狭い範囲に砂が上がる", () => {
  const fx = kickback();
  const cloud = fx.points.getObjectByName("sand-plume") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const kick = (tear: number) => {
    fx.setStyle("dirt", 1);
    random.mockReturnValueOnce(tear);
    fx.emit(0, 0, 0, 17, 1, 0);
    const velocity = cloud.geometry.getAttribute("velocity");
    expect(cloud.geometry.instanceCount).toBe(1);
    return {
      horizontal: -velocity.getX(0),
      lift: velocity.getY(0),
      density: cloud.geometry.getAttribute("particle").getZ(0),
    };
  };
  try {
    const scrape = kick(0.08),
      scoop = kick(0.92);
    expect(scrape.horizontal).toBeGreaterThan(scoop.horizontal);
    expect(scoop.horizontal).toBeGreaterThan(0);
    expect(scoop.lift).toBeGreaterThan(scrape.lift);
    expect(scoop.density).toBeGreaterThan(scrape.density);
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("泥は左右に散り、斜面の高低差は進行方向に飛んだ距離だけに応じる", () => {
  const fx = kickback();
  const { geometry } = fx.points.getObjectByName("sand-plume") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const kick = (wetness: number, tear: number) => {
    fx.setStyle("dirt", wetness);
    random.mockReturnValueOnce(tear);
    fx.emit(0, 0, 0, 17, 0.6, 0.8, "dirt", 0.026);
    const velocity = geometry.getAttribute("velocity");
    const vx = velocity.getX(0),
      vz = velocity.getZ(0);
    const along = 0.6 * vx + 0.8 * vz;
    expect(along).toBeLessThan(0);
    expect(geometry.getAttribute("particle").getW(0)).toBeCloseTo(along * 0.026, 6);
    return -0.8 * vx + 0.6 * vz;
  };
  try {
    expect(kick(0, 0.08)).toBeCloseTo(0, 5);
    expect(kick(1, 0.08) * kick(1, 0.24)).toBeLessThan(0);
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("芝片と砂粒を同じ形状のまま独立した軌道に分け、従来の頂点数を超えない", () => {
  const fx = kickback();
  const { geometry } = fx.points.getObjectByName("hoof-fragments") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const parts = Array.from(geometry.getAttribute("aRoot").array);
  const loose = parts.filter(id => id < 0);
  expect(new Set(loose).size).toBeGreaterThanOrEqual(15);
  for (const id of new Set(loose)) expect(loose.filter(part => part === id)).toHaveLength(3);
  expect(parts).toEqual(expect.arrayContaining([0, 1, 2, 3, 4, 5]));
  expect(geometry.getAttribute("position").count).toBeLessThanOrEqual(194);
  expect(geometry.getIndex()!.count).toBeLessThanOrEqual(145 * 3);
  fx.dispose();
});

it("uses one pool for turf and sand fragments and leaves time for each fragment to settle", () => {
  const fx = kickback();
  const debris = fx.points.getObjectByName("hoof-fragments") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const geometry = debris.geometry;
  fx.setStyle("dirt", 0);
  fx.emit(0, 0, 0, 16, 1, 0, "turf");
  const transition = geometry.instanceCount;
  fx.emit(1, 0, 1, 16, 1, 0, "dirt");
  const velocity = geometry.getAttribute("velocity");
  const particle = geometry.getAttribute("particle");
  expect(transition).toBeGreaterThan(0);
  expect(geometry.instanceCount).toBeGreaterThan(transition);
  expect(geometry.getAttribute("aRoot").count).toBe(geometry.getAttribute("position").count);
  for (let i = 0; i < geometry.instanceCount; i++) {
    expect(velocity.getW(i)).toBeGreaterThan((2 * velocity.getY(i)) / 9.81);
    expect(particle.getZ(i)).toBe(i < transition ? 1 : 0);
  }
  fx.update(1.1);
  expect(debris.visible).toBe(false);
  fx.dispose();
});

it("anchors the grit and plume at the print and throws them behind the horse on bends", () => {
  const fx = kickback();
  fx.setStyle("dirt", 0);
  fx.update(0.125);
  const grade = 0.025;
  fx.emit(1.25, 0.7, -0.375, 17, -0.6, 0.8, "dirt", grade);
  for (const child of fx.points.children) {
    const { geometry } = child as THREE.Mesh<THREE.InstancedBufferGeometry>;
    const origin = geometry.getAttribute("launch");
    const velocity = geometry.getAttribute("velocity");
    for (let i = 0; i < geometry.instanceCount; i++) {
      expect(origin.getX(i)).toBe(1.25);
      expect(origin.getZ(i)).toBe(-0.375);
      expect(origin.getW(i)).toBe(0.125);
      const along = -0.6 * velocity.getX(i) + 0.8 * velocity.getZ(i);
      if (child.name !== "hoof-impressions") expect(along).toBeLessThan(0);
      // Rise per metre along the shoe, or per second of travel for ejecta.
      expect(geometry.getAttribute("particle").getW(i)).toBeCloseTo(grade * along, 6);
    }
  }
  fx.dispose();
});

it("tears a single large divot under load and throws smaller pieces at low speed", () => {
  const fx = kickback();
  const { geometry } = fx.points.getObjectByName("hoof-fragments") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  const size = geometry.getAttribute("particle");
  const velocity = geometry.getAttribute("velocity");
  const random = vi.spyOn(Math, "random").mockReturnValue(0.78);
  try {
    fx.emit(0, 0, 0, 17, 1, 0);
    const count = geometry.instanceCount;
    const sizes = Array.from({ length: count }, (_, i) => size.getY(i));
    expect(sizes.filter(radius => radius > 0.025)).toHaveLength(1);
    fx.emit(0, 0, 0, 3, 1, 0);
    for (let i = 0; i < count; i++) {
      expect(size.getY(i + count)).toBeLessThan(sizes[i]);
      expect(velocity.getY(i + count)).toBeLessThan(velocity.getY(i));
    }
  } finally {
    random.mockRestore();
    fx.dispose();
  }
});

it("recycles expired pieces during a continuous gallop without losing the next kick", () => {
  const fx = kickback();
  const { geometry } = fx.points.getObjectByName("hoof-fragments") as THREE.Mesh<THREE.InstancedBufferGeometry>;
  fx.emit(10, 0, 0, 17, 1, 0);
  const burst = geometry.instanceCount;
  fx.update(0.9);
  fx.emit(20, 0, 0, 17, 1, 0);
  fx.update(0.26);
  const survivors = geometry.instanceCount;
  expect(survivors).toBeGreaterThan(0);
  expect(survivors).toBeLessThanOrEqual(burst);
  fx.emit(30, 0, 0, 17, 1, 0);
  expect(geometry.instanceCount).toBe(survivors + burst);
  const origins = geometry.getAttribute("launch");
  for (let i = 0; i < geometry.instanceCount; i++) {
    expect(origins.getX(i)).toBe(i < survivors ? 20 : 30);
    expect(origins.getW(i)).toBeCloseTo(i < survivors ? 0.9 : 1.16);
  }
  fx.dispose();
});

it("sends every stamp to the GPU, but only the slots that have changed", () => {
  const fx = kickback();
  const pools = fx.points.children as THREE.Mesh<THREE.InstancedBufferGeometry>[];
  const lanes = pools.flatMap(({ geometry }) =>
    ["launch", "velocity", "particle"].map(name => {
      const data = geometry.getAttribute(name) as THREE.InstancedBufferAttribute;
      return { geometry, data, gpu: data.array.slice(), version: data.version };
    })
  );
  let sent = 0;
  // What WebGLAttributes does with an attribute before it is drawn.
  function draw() {
    for (const lane of lanes) {
      const { data, gpu, geometry } = lane;
      if (data.version !== lane.version) {
        expect(data.updateRanges.length).toBeGreaterThan(0);
        for (const { start, count } of data.updateRanges) {
          gpu.set(data.array.subarray(start, start + count), start);
          sent += count;
        }
        data.clearUpdateRanges();
        lane.version = data.version;
      }
      const live = 4 * geometry.instanceCount;
      expect(gpu.subarray(0, live)).toEqual(data.array.subarray(0, live));
    }
  }
  fx.setStyle("dirt", 1);
  let strikes = 0;
  const gallop = (frames: number, drawn: boolean) => {
    for (let i = 0; i < frames; i++) {
      for (let k = 0; k < 1 + (i % 3); k++, strikes++) {
        fx.land(i, 0, k, 17, 1, 0, 0, "dirt");
        fx.emit(i, 0, k, 17, 1, 0, "dirt");
      }
      fx.update(1 / 60);
      if (drawn) draw();
    }
  };
  // Long enough for every pool to wrap round several times.
  gallop(400, true);
  // 18 stamps per strike on wet sand, besides the periodic sweep of the settled grit.
  expect(sent / strikes).toBeLessThan(3 * 4 * 18 * 8);
  expect(sent / strikes).toBeLessThan(0.1 * 3 * 4 * (1152 + 384 + 384 + 80));
  // The race goes on behind the news studio. Nothing is uploaded there, and nothing may pile up.
  gallop(1200, false);
  for (const { data } of lanes) expect(data.updateRanges.length).toBeLessThan(60);
  draw();
  fx.reset();
  gallop(30, true);
  fx.dispose();
});
