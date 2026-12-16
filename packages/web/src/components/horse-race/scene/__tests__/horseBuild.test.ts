import { expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Vector3 } from "three";
import { baseHorseWeight, horseWeight } from "../../../../utils/paddock";
import { NECK_ANGLE, NECK_ROOT } from "../horseAnatomy";
import { addBuildTargets, adjustWithers, horseBuild, neckReach, ribExpansion } from "../horseBuild";

it("keeps the same frame between races while using the current weigh-in for volume", () => {
  const seeds = Array.from({ length: 150 }, (_, seed) => seed);
  const builds = seeds.map(seed => horseBuild(seed, horseWeight(seed, 0)));
  expect(Math.min(...builds.map(b => b.volume))).toBeLessThan(-0.8);
  expect(Math.max(...builds.map(b => b.volume))).toBeGreaterThan(0.8);
  for (const seed of seeds) {
    const initial = builds[seed],
      next = horseBuild(seed, horseWeight(seed, 1));
    expect(next.height).toBe(initial.height);
    expect(next.frame).toBe(initial.frame);
    expect(Math.abs(next.height)).toBeLessThan(0.054);
    const weight = baseHorseWeight(seed);
    expect(horseBuild(seed, weight - 8).volume).toBeLessThan(horseBuild(seed, weight + 8).volume);
  }
});

it.each([-0.15, 0, 0.15])("keeps the solved feet and the finish plane at a bank of %s", bank => {
  for (const height of [-0.053, 0.053]) {
    const body = new Group();
    body.position.set(0.12, -0.06, 0.1);
    body.rotation.set(bank, 0, -0.069);
    const legs = Array.from({ length: 4 }, (_, i) => {
      const upper = new Group(),
        shoulder = new Group();
      upper.position.set(i < 2 ? -0.64 : 0.62, 1.24, (i % 2 ? 1 : -1) * 0.23);
      upper.rotation.set(0.07, 0, i * 0.4);
      shoulder.position.copy(upper.position);
      body.add(upper, shoulder);
      return { upper, shoulder };
    });
    const muzzle = () => body.localToWorld(new Vector3(2.14, 1.67, 0));
    const hooves = () => legs.map(({ upper }) => upper.localToWorld(new Vector3(0.45, -1.2, 0.092)));
    const feet = hooves(),
      nose = muzzle();
    adjustWithers(body, legs, height, new Vector3());
    expect(
      muzzle()
        .sub(nose)
        .distanceTo(new Vector3(0, height, 0))
    ).toBeLessThan(1e-12);
    hooves().forEach((foot, i) => expect(foot.distanceTo(feet[i])).toBeLessThan(1e-12));
  }
});

it("shares the rest skin, shapes both flanks symmetrically and leaves the saddle, poll and hooves in place", () => {
  const p = new Float32BufferAttribute(
    [
      0.14, 0.986, 0, -0.118, 1.079, -0.23, -0.118, 1.079, 0.23, -0.788, 1.321, 0.4, 0.765, 1.344, 0.31, 0.55, 1.3,
      0.34, -0.12, 1.8, 0, 0.62, 0.09, -0.225, 1.42, 2.3, 0.06, -0.64, 0.625, 0.23,
    ],
    3
  );
  const n = new Float32BufferAttribute(p.count * 3, 3);
  for (let i = 0; i < n.count; i++) n.setZ(i, Math.sign(p.getZ(i)) || 1);
  const g = new BufferGeometry().setAttribute("position", p).setAttribute("normal", n);
  g.morphTargetsRelative = true;
  g.morphAttributes.position = [];
  g.morphAttributes.normal = [];
  addBuildTargets(g);
  const horse = new Mesh(g),
    neighbour = new Mesh(g);
  const { volume, breath } = horse.morphTargetDictionary!;
  horse.morphTargetInfluences![volume] = 1;
  expect(horse.getVertexPosition(0, new Vector3()).y).toBeLessThan(0.94);
  expect(neighbour.getVertexPosition(0, new Vector3()).y).toBeCloseTo(0.986);
  for (const i of [3, 4]) expect(g.morphAttributes.position![volume].getZ(i)).toBeGreaterThan(0.024);
  expect(Math.abs(g.morphAttributes.normal![volume].getX(5))).toBeGreaterThan(0.025);
  expect(g.morphAttributes.position![breath].getZ(2)).toBeGreaterThan(0.01);
  for (const move of g.morphAttributes.position!) {
    expect(move.getZ(1)).toBeCloseTo(-move.getZ(2), 7);
    for (let i = 6; i < p.count; i++) expect(new Vector3().fromBufferAttribute(move, i).length()).toBe(0);
  }
  g.dispose();
});

it("首を伸ばすと喉の下だけが締まり、常歩・胸革・手綱・顎の位置は変わらない", () => {
  const c = Math.cos(NECK_ANGLE),
    s = Math.sin(NECK_ANGLE);
  const along = new Vector3(c, s, 0),
    up = new Vector3(-s, c, 0);
  const at = (a: number, h: number, z: number) =>
    new Vector3(...NECK_ROOT).addScaledVector(along, a).addScaledVector(up, h).setZ(z);
  const points = [
    at(0.4, -0.262, -0.12),
    at(0.4, -0.262, 0.12),
    at(0.54, -0.245, 0),
    at(0.13, -0.42, 0.11),
    at(0.36, 0.03, -0.17),
    at(0.89, -0.21, 0.06),
    at(0.385, -0.146, 0.15),
  ];
  const g = new BufferGeometry().setFromPoints(points).setAttribute(
    "normal",
    new Float32BufferAttribute(
      points.flatMap(() => [s, -c, 0]),
      3
    )
  );
  g.morphAttributes.position = [];
  g.morphAttributes.normal = [];
  const index = new Mesh(addBuildTargets(g)).morphTargetDictionary!.neckReach;
  const move = (i: number) => new Vector3().fromBufferAttribute(g.morphAttributes.position![index], i);
  expect(neckReach(0.064, 0.38)).toBe(0);
  expect(neckReach(1, 0.3)).toBeGreaterThan(neckReach(1, 0.69));
  expect(move(0).dot(up)).toBeGreaterThan(0.035);
  expect(move(0).dot(up)).toBeLessThan(0.06);
  expect(move(0).dot(along)).toBeCloseTo(0, 6);
  expect(move(0).z).toBeGreaterThan(0.006);
  expect(move(0).z).toBeCloseTo(-move(1).z, 7);
  expect(Math.abs(move(6).z)).toBeLessThan(0.003);
  const tilt = new Vector3().fromBufferAttribute(g.morphAttributes.normal![index], 2);
  expect(tilt.length()).toBeGreaterThan(0.01);
  expect(tilt.sub(up).length()).toBeCloseTo(1, 6);
  for (const i of [3, 4, 5]) expect(move(i).length()).toBe(0);
  g.dispose();
});

it("compresses the ribs over the leading forefoot and repeats a gallop independently of replay time", () => {
  const fore = Math.PI * 2 * 0.49;
  expect(ribExpansion(fore, 1, 1)).toBeLessThan(-0.9);
  expect(ribExpansion(fore + Math.PI, 1, 1)).toBeGreaterThan(0.9);
  expect(ribExpansion(fore + 2 * Math.PI, 66, 1)).toBeCloseTo(ribExpansion(fore, 1, 1), 10);
  expect(ribExpansion(fore, 1, 0)).toBeCloseTo(ribExpansion(0, 1, 0));
});
