import * as THREE from "three";
import { headShape, maneLocks, neckShape } from "../horseAnatomy";
import { HorseMane } from "../horseMane";
import { HorseRig } from "../horseRig";

const seed = 47;
const sample = (mesh: THREE.Mesh, i: number) => mesh.getVertexPosition(i, new THREE.Vector3());

function lockCenterline(forelock: boolean) {
  const { strips, geometry } = maneLocks(forelock, forelock ? seed + 1 : seed);
  const layer = strips.filter(s => !s.undercoat && s.side === 1 && s.layer === 2);
  const lock = layer[Math.floor(layer.length / 2)];
  geometry.dispose();
  return Array.from({ length: 5 }, (_, i) => lock.first + 1 + 2 * i * (lock.across + 1));
}

const centerlines = [lockCenterline(false), lockCenterline(true)];

function fixture() {
  const root = new THREE.Group(), rig = new HorseRig(), wind = new THREE.Vector3();
  const materials = [new THREE.MeshStandardMaterial(), new THREE.MeshPhysicalMaterial()];
  const mane = new HorseMane(materials, seed);
  root.add(rig.body);
  rig.neck.add(mane.neck);
  rig.head.add(mane.forelock);
  const update = (dt: number, speed = 0, cut = false) => mane.update(dt, speed, wind, root, cut);
  const step = (frames: number, dt = 1 / 60, speed = 0) => {
    for (let i = 0; i < frames; i++) update(dt, speed);
  };
  const meshes = [mane.neck, mane.forelock];
  const tips = () => meshes.map((mesh, i) => sample(mesh, centerlines[i][4]));
  update(0);
  return { mane, rig, root, wind, update, step, meshes, tips };
}

it("pins the parting and keeps the length of a lock as its tip responds to a gust and settles", () => {
  const f = fixture();
  const anchors = f.meshes.map((mesh, i) => sample(mesh, centerlines[i][0]));
  const arcLengths = () => f.meshes.map((mesh, i) => {
    const points = centerlines[i].map(v => sample(mesh, v));
    return points.slice(1).reduce((sum, p, j) => sum + p.distanceTo(points[j]), 0);
  });
  const lengths = arcLengths();
  f.step(90);
  const still = f.tips();
  f.wind.z = 8;
  f.step(1);
  const first = f.tips();
  f.step(59);
  const blown = f.tips(), stretched = arcLengths();
  f.wind.z = 0;
  f.step(1);
  const released = f.tips();
  f.step(120);
  f.meshes.forEach((mesh, i) => {
    const travel = blown[i].distanceTo(still[i]);
    expect(travel).toBeGreaterThan(0.04);
    expect(first[i].distanceTo(still[i])).toBeLessThan(travel / 4);
    expect(released[i].distanceTo(blown[i])).toBeLessThan(travel / 4);
    expect(f.tips()[i].distanceTo(still[i])).toBeLessThan(travel / 2);
    expect(sample(mesh, centerlines[i][0]).distanceTo(anchors[i])).toBe(0);
    expect(Math.abs(stretched[i] - lengths[i])).toBeLessThan(0.008);
  });
});

it("lags a moving attachment in still air and clears its velocity when seeking in a replay", () => {
  const f = fixture();
  f.step(90);
  const settled = f.tips(), height = 0.07;
  f.rig.body.position.y += height;
  f.step(1);
  const moved = f.tips();
  expect(moved[0].distanceTo(settled[0])).toBeGreaterThan(0.015);
  expect(moved[1].distanceTo(settled[1])).toBeGreaterThan(0.01);
  const fresh = fixture();
  fresh.rig.body.position.y = f.rig.body.position.y;
  fresh.root.rotation.y = 1.1;
  f.root.rotation.y = -1.7;
  f.update(0, 12, true);
  fresh.update(0, 12, true);
  f.step(3, 1 / 60, 12);
  fresh.step(3, 1 / 60, 12);
  f.tips().forEach((p, i) => expect(p.distanceTo(fresh.tips()[i])).toBeLessThan(1e-6));
});

it("keeps hair outside a rider's hand, including the first step after it moves into a lock", () => {
  const f = fixture();
  f.step(90);
  const tip = f.tips()[1], hand = new THREE.Group(), upperBody = new THREE.Group();
  const palm = new THREE.Vector3(0.58, 0.16, 0.19);
  f.rig.head.add(hand);
  hand.position.copy(tip).sub(palm);
  upperBody.position.y = 10;
  f.root.add(upperBody);
  f.mane.bindRider(upperBody, upperBody, hand);
  f.step(1);
  expect(f.tips()[1].distanceTo(tip)).toBeGreaterThanOrEqual(0.05199);
});

it("keeps the simulated spines on the surface of the neck and forehead in an oncoming wind", () => {
  const f = fixture(), ray = new THREE.Raycaster();
  const surfaces = [neckShape(), headShape()].map(g => new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
  f.wind.set(-3, -2, -5);
  let hits = 0;
  for (let frame = 0; frame < 60; frame++) {
    f.rig.pose("gallop", frame / 28);
    f.step(1, 1 / 60, 16);
    if (frame % 6 !== 0) continue;
    f.meshes.forEach((mesh, i) => {
      for (const vertex of centerlines[i].slice(1)) {
        const p = sample(mesh, vertex);
        const axis = new THREE.Vector3(p.x, 0, 0);
        const radial = p.clone().sub(axis).normalize();
        ray.set(axis.clone().add(radial), radial.negate());
        const hit = ray.intersectObject(surfaces[i])[0];
        if (!hit) continue;
        hits++;
        expect(p.distanceTo(axis)).toBeGreaterThan(hit.point.distanceTo(axis) - 0.006);
      }
    });
  }
  expect(hits).toBeGreaterThan(60);
  for (const s of surfaces) { s.geometry.dispose(); s.material.dispose(); }
});

it("integrates the same wind at 30, 60 and 120 display frames per second", () => {
  const results = [30, 60, 120].map(fps => {
    const f = fixture();
    f.wind.set(-2, 0.2, 4);
    f.step(fps / 2, 1 / fps, 0);
    return f.tips();
  });
  results.slice(1).forEach(tips => tips.forEach((p, i) => expect(p.distanceTo(results[0][i])).toBeLessThan(1e-5)));
});

it("keeps the distant guides moving and reconnects the close-up to those guides", () => {
  const f = fixture(), geometry = f.mane.neck.geometry;
  const detailed = geometry.drawRange.count;
  f.mane.setProjectedHeight(200);
  f.wind.z = 9;
  f.step(30);
  expect(geometry.drawRange.start).toBe(detailed);
  expect(geometry.drawRange.count).toBeLessThan(detailed / 2);
  const index = geometry.index!;
  const distant = new Set<number>();
  for (let j = geometry.drawRange.start; j < geometry.drawRange.start + geometry.drawRange.count; j++) distant.add(index.getX(j));
  const i = [...distant].find(v => geometry.getAttribute("uv").getY(v) === 0)!;
  const last = sample(f.mane.neck, i);
  f.mane.setProjectedHeight(650);
  f.update(0);
  expect(geometry.drawRange).toEqual({ start: 0, count: detailed });
  expect(sample(f.mane.neck, i).distanceTo(last)).toBeLessThan(1e-7);
  expect(geometry.groups).toHaveLength(2);
});
