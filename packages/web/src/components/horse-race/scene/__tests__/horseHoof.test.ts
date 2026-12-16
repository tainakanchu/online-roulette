import { expect, it } from "vitest";
import {
  Color,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  ShaderLib,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from "three";
import { racingCoat } from "../horseCoat";
import { hoof, hoofMaterial } from "../horseHoof";
import { HEEL, SOLE_DEPTH, TOE } from "../hoofSupport";

it("uses a grey's dark lower-leg pigment at the coronet, independently of white stockings", () => {
  const pigment = (seed: number, socks: number) => {
    const material = hoofMaterial(socks, { value: new Vector2() }, { value: 0 }, seed);
    const shader = { ...ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as WebGLRenderer);
    expect(shader.uniforms.uSocks.value).toBe(socks);
    expect(material.transparent).toBe(false);
    expect(shader.fragmentShader).toContain("gl_FragColor.a = 0.0;");
    material.dispose();
    return shader.uniforms.uHair.value as Color;
  };
  for (const seed of [4, 3303216448]) {
    const hair = pigment(seed, 0),
      body = new Color(racingCoat(seed).body);
    expect(hair.g / body.g).toBeGreaterThan(0.15);
    expect(hair.g / body.g).toBeLessThan(0.3);
    expect(pigment(seed, 2)).toEqual(hair);
  }
  expect(pigment(1, 0)).toEqual(new Color(racingCoat(1).body));
});

it("tapers the toe toward the coronet and supports both branches of the plate under the heel", () => {
  const geometry = hoof();
  const position = geometry.getAttribute("position"),
    plate = geometry.getAttribute("plate");
  const toeAt = (depth: number) => {
    let x = -Infinity;
    for (let i = 0; i < position.count; i++) {
      if (!plate.getX(i) && Math.abs(position.getY(i) + depth) < 1e-6) x = Math.max(x, position.getX(i));
    }
    return x;
  };
  const angle = MathUtils.radToDeg(Math.atan2(0.136 - 0.106, toeAt(0.136) - toeAt(0.106)));
  expect(angle).toBeGreaterThan(49);
  expect(angle).toBeLessThan(57);
  for (const side of [-1, 1]) {
    let heel = Infinity;
    for (let i = 0; i < position.count; i++) {
      // The slope into the central cleft lifts the last fraction of a millimetre.
      if (plate.getX(i) || Math.abs(position.getY(i) + 0.164) > 0.0005) continue;
      if (Math.abs(position.getZ(i) - side * 0.032) < 0.006) heel = Math.min(heel, position.getX(i));
    }
    expect(heel).toBeCloseTo(HEEL, 2);
  }
  geometry.dispose();
});

it("rounds both quarters below the coronet and flares out towards the bearing edge", () => {
  const geometry = hoof();
  const p = geometry.getAttribute("position");
  for (const side of [-1, 1]) {
    const breadth = (depth: number) => {
      let width = 0;
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getY(i) + depth) < 1e-6) width = Math.max(width, side * p.getZ(i));
      }
      return width;
    };
    const roll = breadth(0.106);
    expect(roll).toBeGreaterThan(0.5 * (breadth(0.092) + breadth(0.119)) + 0.001);
    expect(breadth(0.119)).toBeGreaterThan(roll);
    expect(breadth(0.155)).toBeGreaterThan(breadth(0.119) + 0.009);
  }
  geometry.dispose();
});

it("exposes paired heel cushions and a bar beyond each collateral groove, tapering to one apex", () => {
  const foot = new Mesh(hoof(), new MeshBasicMaterial());
  // Sample from below so a fold hidden inside the sole cannot satisfy the test.
  const ray = new Raycaster(new Vector3(), new Vector3(0, 1, 0));
  const depth = (x: number, z: number) => {
    ray.ray.origin.set(x, -0.2, z);
    return -ray.intersectObject(foot)[0].point.y;
  };
  for (const side of [-1, 1]) {
    const cushion = depth(0.014, side * 0.01);
    const groove = depth(0.014, side * 0.02);
    const bar = depth(0.014, side * 0.024);
    expect(cushion).toBeGreaterThan(depth(0.014, 0) + 0.005);
    expect(cushion).toBeGreaterThan(groove + 0.005);
    expect(bar).toBeGreaterThan(groove + 0.003);
    expect(bar).toBeLessThan(cushion);
    expect(depth(0.062, 0)).toBeGreaterThan(depth(0.062, side * 0.01) + 0.006);
  }
  foot.geometry.dispose();
  foot.material.dispose();
});

it("sets four nail heads in each recessed channel without moving either bearing strip", () => {
  const geometry = hoof();
  const p = geometry.getAttribute("position"),
    surface = geometry.getAttribute("plate");
  for (const side of [-1, 1]) {
    const heads: number[] = [];
    let recess = 0;
    for (let i = 0; i < p.count; i++) {
      if (!surface.getX(i) || !surface.getZ(i) || side * p.getZ(i) <= 0) continue;
      const lift = SOLE_DEPTH + p.getY(i);
      expect(lift).toBeGreaterThan(0);
      if (lift > 0.002) recess++;
      else if (heads.every(x => Math.abs(x - p.getX(i)) > 0.006)) heads.push(p.getX(i));
    }
    expect(recess).toBeGreaterThan(0);
    expect(heads).toHaveLength(4);
  }
  geometry.dispose();
});

it("closes both heel ends around the groove with outward faces and keeps the bearing strips level", () => {
  const geometry = hoof();
  const index = geometry.getIndex()!,
    position = geometry.getAttribute("position");
  const plate = geometry.getAttribute("plate");
  const bearing = new Set<number>();
  const covered = new Set<number>();
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  for (let i = 0; i < index.count; i += 3) {
    const j = index.getX(i);
    if (!plate.getX(j)) continue;
    a.fromBufferAttribute(position, j);
    b.fromBufferAttribute(position, index.getX(i + 1));
    c.fromBufferAttribute(position, index.getX(i + 2));
    if ([a, b, c].every(v => Math.abs(v.y + SOLE_DEPTH) < 1e-6)) {
      [a, b, c].forEach(v => bearing.add(Math.round(v.x * 1000)));
    }
    if ([a, b, c].every(v => Math.abs(v.x - HEEL) < 1e-6)) {
      covered.add(Math.sign(a.z));
      expect(b.sub(a).cross(c.sub(a)).x).toBeLessThan(0);
    }
  }
  expect(covered.size).toBe(2);
  expect(Math.min(...bearing)).toBe(HEEL * 1000);
  expect(Math.max(...bearing)).toBe(TOE * 1000);
  geometry.dispose();
});
