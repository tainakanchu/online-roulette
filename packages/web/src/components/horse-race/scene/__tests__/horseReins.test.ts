import { expect, it } from "vitest";
import * as THREE from "three";
import { NECK_ANGLE, NECK_LENGTH, NECK_ROOT, neckShape } from "../horseAnatomy";
import { addBuildTargets } from "../horseBuild";
import { shapeRacehorse } from "../horseMuscles";
import { Reins } from "../horseReins";
import { CoatShade } from "../coatShade";

function makeRig() {
  const material = new THREE.MeshBasicMaterial();
  const reins = new Reins(material);
  const neck = new THREE.Group(),
    head = new THREE.Group();
  neck.position.set(...NECK_ROOT);
  neck.rotation.z = 0.62;
  head.position.x = NECK_LENGTH;
  head.rotation.z = -1.42;
  const hands = [new THREE.Vector3(0.81, 2, -0.124), new THREE.Vector3(0.81, 2, 0.124)] as const;
  const g = reins.mesh.geometry;
  const p = g.getAttribute("position"),
    uv = g.getAttribute("uv");
  // U measures the length of the strap from the bit. Use the centre of
  // the section to avoid confusing a change in twist with a change in sag.
  const centre = (u: number, side = 0) => {
    const bounds = new THREE.Box3(),
      v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(uv.getX(i) - u) < 0.0001 && (!side || side * p.getZ(i) > 0)) {
        bounds.expandByPoint(v.fromBufferAttribute(p, i));
      }
    }
    expect(bounds.isEmpty()).toBe(false);
    return bounds.getCenter(v);
  };
  const pose = (turnLean = 0, runOut = 0) => {
    reins.pose(neck, head, hands, { phase: 0.57, speed: 17, turnLean, runOut });
    return hands.map((hand, k) => {
      const side = k * 2 - 1;
      return (centre(2, side).y + hand.y) / 2 - centre(2.61, side).y;
    });
  };
  return {
    hands,
    pose,
    centre,
    geometry: g,
    dispose: () => {
      g.dispose();
      material.dispose();
    },
  };
}

it("keeps both rubber sockets wider than the grips and the folded ends inside their keepers", () => {
  const { hands, geometry, pose, centre, dispose } = makeRig();
  const p = geometry.getAttribute("position"),
    uv = geometry.getAttribute("uv");
  const point = new THREE.Vector3();
  const radius = (u: number, side: number) => {
    const c = centre(u, side);
    let r = 0;
    for (let i = 0; i < uv.count; i++) {
      if (Math.abs(uv.getX(i) - u) < 0.0001 && side * p.getZ(i) > 0) {
        r = Math.max(r, point.fromBufferAttribute(p, i).distanceTo(c));
      }
    }
    return r;
  };
  for (const lean of [-0.15, 0.15]) {
    hands[0].x = 0.8 + lean;
    hands[1].x = 0.8 - lean;
    pose(lean);
    for (const side of [-1, 1]) {
      expect(radius(2.61, side)).toBeCloseTo(0.008, 5);
      expect(radius(3.22, side)).toBeCloseTo(0.009, 5);
      expect(radius(2 + 1.22 * (1 - 0.487), side)).toBeGreaterThan(0.0095);
      const keeper = centre(3.6065, side).lerp(centre(3.6135, side), 0.5);
      expect(keeper.distanceTo(centre(2, side))).toBeCloseTo(0.055, 3);
      expect(radius(3.6065, side)).toBeGreaterThan(0.009);
    }
  }
  dispose();
});

it("keeps the drawn rein taut while the opposite hand gives, even on the run-out", () => {
  const {
    hands: [left, right],
    pose,
    dispose,
  } = makeRig();
  left.x = 0.68;
  right.x = 0.85;
  const [drawn, given] = pose();
  expect(drawn).toBeGreaterThan(0);
  expect(drawn).toBeLessThan(0.02);
  expect(given).toBeGreaterThan(drawn + 0.03);
  left.x = 0.85;
  right.x = 0.68;
  const [released, held] = pose(0, 1);
  expect(held).toBeLessThan(0.032);
  expect(released).toBeGreaterThan(held + 0.03);
  dispose();
});

it("takes up the inside rein as the bend reverses", () => {
  const { pose, dispose } = makeRig();
  const [left, right] = pose(0.14);
  expect(left - right).toBeGreaterThan(0.01);
  const [backLeft, backRight] = pose(-0.14);
  expect(backRight - backLeft).toBeGreaterThan(0.01);
  dispose();
});

it("carries the bridge inside both gloves and off the crest as the jockey sits up", () => {
  const {
    hands: [left, right],
    pose,
    centre,
    dispose,
  } = makeRig();
  left.set(0.56, 2.21, -0.175);
  right.set(0.61, 2.23, 0.175);
  pose(0, 0.8);
  const from = centre(3.23),
    mid = centre(3.35),
    to = centre(3.47);
  expect(from.distanceTo(left)).toBeLessThan(0.03);
  expect(to.distanceTo(right)).toBeLessThan(0.03);
  expect(mid.z).toBeCloseTo(0, 4);
  expect(mid.y).toBeLessThan((from.y + to.y) / 2 - 0.01);
  expect(mid.y).toBeGreaterThan(2.2);
  dispose();
});

it("clears the actual jugular ridge of a broad neck on both sides while keeping each grip fixed", () => {
  const shape = neckShape()
    .rotateZ(NECK_ANGLE)
    .translate(...NECK_ROOT);
  const count = shape.getAttribute("position").count;
  shape.setAttribute("skinIndex", new THREE.Uint8BufferAttribute(count * 4, 4));
  shape.setAttribute("skinWeight", new THREE.Float32BufferAttribute(count * 4, 4));
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const skin = new THREE.SkinnedMesh(addBuildTargets(shapeRacehorse(shape)), material);
  const neck = new THREE.Group(),
    head = new THREE.Group();
  neck.position.set(...NECK_ROOT);
  head.position.x = NECK_LENGTH;
  neck.rotation.z = 0.55;
  head.rotation.z = -1.3;
  const hands = [new THREE.Vector3(0.77, 2, -0.12), new THREE.Vector3(0.77, 2, 0.12)] as const;
  const shade = new CoatShade();
  const reins = new Reins(material, skin, shade.uReins.value);
  // Sample the morphed surface independently with lateral rays. The skin
  // above the shoulder turns rigidly about the root of the neck.
  const surface = new THREE.Mesh(shape, material);
  const p = reins.mesh.geometry.getAttribute("position");
  const uv = reins.mesh.geometry.getAttribute("uv");
  const ray = new THREE.Raycaster(),
    point = new THREE.Vector3();
  const atWidth = (width: number, reach = 0) => {
    for (const mesh of [skin, surface]) {
      mesh.morphTargetInfluences![mesh.morphTargetDictionary!.volume] = width;
      mesh.morphTargetInfluences![mesh.morphTargetDictionary!.frame] = -width;
      mesh.morphTargetInfluences![mesh.morphTargetDictionary!.neckReach] = reach;
    }
    reins.pose(neck, head, hands, { phase: 4.3, speed: 17 });
    const shadow = shade.uReins.value;
    for (const [k, hand] of hands.entries()) {
      const run = shadow.slice(k * 6, k * 6 + 6);
      expect(run[0]).toEqual(hand);
      for (let i = 1; i < run.length; i++) {
        expect(run[i].x).toBeGreaterThan(run[i - 1].x);
        expect(Math.sign(run[i].z)).toBe(Math.sign(hand.z));
      }
      // Measure the actual bend over the crest. The broad grip rolls
      // through this region, so either edge alone gives a false kink.
      const centres: THREE.Vector3[] = [];
      for (let i = 0; i < p.count; i += 12) {
        if (uv.getX(i) < 2.47 || uv.getX(i) > 3.11 || hand.z * p.getZ(i) < 0) continue;
        centres.push(new THREE.Vector3().fromBufferAttribute(p, i).lerp(point.fromBufferAttribute(p, i + 6), 0.5));
      }
      expect(centres.length).toBeGreaterThan(14);
      const tangents = centres.slice(1).map((v, i) => v.clone().sub(centres[i]));
      const turns = tangents.slice(1).map((v, i) => THREE.MathUtils.radToDeg(v.angleTo(tangents[i])));
      expect(Math.max(...turns)).toBeLessThan(8);
    }
    let clearance = Infinity,
      extent = 0,
      samples = 0;
    for (let i = 0; i < p.count; i++) {
      if (uv.getX(i) < 2.62 || uv.getX(i) > 3.08) continue;
      point.fromBufferAttribute(p, i);
      const side = Math.sign(point.z);
      ray.ray.origin.set(point.x, point.y, side);
      ray.ray.direction.set(0, 0, -side);
      const hit = ray.intersectObject(surface, false)[0];
      if (!hit) continue;
      clearance = Math.min(clearance, side * (point.z - hit.point.z));
      extent = Math.max(extent, Math.abs(point.z));
      samples++;
    }
    expect(samples).toBeGreaterThan(50);
    expect(clearance).toBeGreaterThan(0);
    return extent;
  };
  for (const yaw of [0, -0.042, 0.042]) {
    neck.rotation.y = yaw;
    surface.rotation.set(0, yaw, neck.rotation.z - NECK_ANGLE);
    surface.position.copy(neck.position).sub(neck.position.clone().applyQuaternion(surface.quaternion));
    surface.updateMatrixWorld();
    const broad = atWidth(0.94);
    expect(broad).toBeGreaterThan(atWidth(-0.94) + 0.004);
    expect(atWidth(0.94, 1)).toBeCloseTo(broad, 6);
  }
  shape.dispose();
  material.dispose();
  reins.mesh.geometry.dispose();
});

it("points every normal of the strap and its keepers out of the leather", () => {
  const { geometry, pose, dispose } = makeRig();
  const { position, normal } = geometry.attributes;
  const centre = new THREE.Vector3(),
    point = new THREE.Vector3(),
    out = new THREE.Vector3();
  let depth = Infinity,
    error = 0;
  pose(0.15);
  // Twelve vertices surround the centre of each section. The lips of the
  // keepers face along the strap, which leaves the least depth there, 0.7 mm.
  for (let ring = 0; ring < position.count; ring += 12) {
    centre.setScalar(0);
    for (let i = ring; i < ring + 12; i++) centre.addScaledVector(point.fromBufferAttribute(position, i), 1 / 12);
    for (let i = ring; i < ring + 12; i++) {
      out.fromBufferAttribute(normal, i);
      error = Math.max(error, Math.abs(out.length() - 1));
      depth = Math.min(depth, point.fromBufferAttribute(position, i).sub(centre).dot(out));
    }
  }
  expect(error).toBeLessThan(0.002);
  expect(depth).toBeGreaterThan(0.0005);
  dispose();
});

it("defers the straps until a camera needs them, then follows the last grip within a fixed bound", () => {
  const material = new THREE.MeshBasicMaterial();
  const reins = new Reins(material),
    direct = new Reins(material);
  const neck = new THREE.Group(),
    head = new THREE.Group();
  neck.position.set(...NECK_ROOT);
  head.position.x = NECK_LENGTH;
  const hands = [new THREE.Vector3(0.81, 2, -0.124), new THREE.Vector3(0.81, 2, 0.124)] as const;
  const motion = { phase: 0, speed: 17 };
  const { position } = reins.mesh.geometry.attributes as Record<string, THREE.BufferAttribute>;
  const { boundingSphere } = reins.mesh.geometry;
  const point = new THREE.Vector3();
  for (let phase = 0; phase < 6.3; phase += 0.7) {
    const { version } = position;
    for (const lag of [0.4, 0]) {
      motion.phase = phase - lag;
      neck.rotation.z = 0.62 + 0.15 * Math.sin(motion.phase);
      head.rotation.z = -1.42 - 0.12 * Math.sin(motion.phase);
      hands[0].x = 0.74 + 0.13 * Math.cos(motion.phase);
      reins.hold(neck, head, hands, motion);
    }
    expect(position.version).toBe(version);
    reins.settle();
    direct.pose(neck, head, hands, motion);
    expect(position.array).toEqual(direct.mesh.geometry.getAttribute("position").array);
    reins.settle();
    expect(position.version).toBe(version + 1);
    for (let i = 0; i < position.count; i++) {
      expect(boundingSphere!.distanceToPoint(point.fromBufferAttribute(position, i))).toBeLessThan(-0.3);
    }
  }
  expect(reins.mesh.frustumCulled).toBe(true);
  for (const { mesh } of [reins, direct]) mesh.geometry.dispose();
  material.dispose();
});
