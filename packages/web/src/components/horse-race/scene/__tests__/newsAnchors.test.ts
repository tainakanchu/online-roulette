import { readFileSync } from "node:fs";
import * as THREE from "three";
import { danceOrigin, frameCamera, sampleFrame, type Choreography } from "../newsDance";
import { walkOnPose, walkOnSeconds } from "../newsWalkOn";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { Octree } from "three/examples/jsm/math/Octree.js";
import { expect, it } from "vitest";
import { cycleSeconds, sampleAction, stride } from "../newsActions";
import { fibers } from "../newsFibers";
import { HairContact } from "../newsHairContact";
import { blinkWeight, NewsHead } from "../newsHead";
import { reelSeconds, sampleExpression } from "../../../../../tools/newsExpressions";
import { NewsAnchor } from "../newsAnchors";
import { studioAir } from "../newsWind";
import { NewsCrew } from "../newsCrew";
import { NewsDynamics } from "../newsDynamics";
import { expandNormals } from "../models";
import { turntableAngle, turntableHead, turntableTime } from "../../../../../tools/newsTurntable";

import { modelBytes } from "./modelBytes";

async function read(file: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const data = await modelBytes(`${file}.glb`);
  return expandNormals(await loader.parseAsync(data, ""));
}
const cast = ["main", "sub", "AD"] as const;
const models = new Map<string, ReturnType<typeof read>>();
function asset(file: string) {
  const pending = models.get(file) ?? read(file);
  models.set(file, pending);
  return pending;
}
async function buildActor(role: (typeof cast)[number], fittingRoom = true) {
  const [human, wardrobe, equipment, fitting] = await Promise.all([
    asset(role === "AD" ? "news-ad" : "news-anchors"),
    asset("news-wardrobe"),
    asset("news-equipment"),
    fittingRoom && role !== "AD" ? asset("news-fitting") : undefined,
  ]);
  const files = { human, wardrobe, equipment, fitting };
  return role === "AD" ? new NewsCrew(files, shader) : new NewsAnchor(files, role, shader);
}

const shader = () => new THREE.MeshStandardMaterial();
const mesh = (group: THREE.Group, name: string) => group.getObjectByName(name) as THREE.Mesh;

it("keeps head and gaze continuous when resuming a turn or looping the reference movie", () => {
  const loop = 477 / 24;
  const start = turntableHead(0);
  expect(turntableHead(476 / 24)).toEqual(start);
  expect(turntableHead(loop)).toEqual(start);
  expect(turntableAngle(476.5 / 24)).toBe(360);
  expect(turntableAngle(loop)).toBe(0);
  expect(turntableHead(216 / 24)).toMatchObject({ yaw: 0, pitch: 0, gazeX: 0, gazeDown: 0 });
  expect(turntableHead(75 / 24).yaw).toBeGreaterThan(0.04);
  expect(turntableHead(324 / 24)).toMatchObject({ gazeX: 0, gazeDown: 0 });
  expect(turntableHead(324 / 24).pitch).toBeGreaterThan(0.01);
  expect(turntableHead(36 / 24).gazeX).toBeLessThan(-0.8);
  let previous = start;
  for (let frame = 1; frame <= 476; frame++) {
    const seconds = frame / 24;
    const pose = turntableHead(seconds);
    expect(turntableTime(turntableAngle(seconds))).toBeCloseTo(seconds, 6);
    for (const axis of ["yaw", "pitch", "roll"] as const) {
      expect(Math.abs(pose[axis] - previous[axis])).toBeLessThan(0.005);
    }
    for (const axis of ["gazeX", "gazeDown"] as const) {
      expect(Math.abs(pose[axis] - previous[axis])).toBeLessThan(0.08);
    }
    previous = pose;
  }
});

it.each(["main", "sub"] as const)("%sは試着用の型紙を省いても放送衣装の皺とマイクの位置が変わらない", async role => {
  const room = await buildActor(role);
  const studio = await buildActor(role, false);
  const hidden = role === "sub" ? ["JacketF", "Blouse", "BlouseSleeve", "SleeveF"] : ["ShirtSleeve"];
  for (const layer of hidden) {
    expect(mesh(room.group, layer).visible).toBe(false);
    expect(studio.group.getObjectByName(layer)).toBeUndefined();
  }
  const worn = role === "sub" ? ["StudioBlouse", "Skirt"] : ["SuitM", "SleeveM", "Shirt", "Trousers"];
  for (const action of ["stand", "sit", "raise"] as const) {
    const pose = sampleAction(action, 1.92);
    for (const actor of [room, studio]) actor.update(1 / 30, pose);
    for (const name of worn) {
      const live = mesh(studio.group, name).geometry;
      const expected = mesh(room.group, name).geometry;
      for (const attribute of ["position", "normal"]) {
        const a = live.getAttribute(attribute).array;
        const b = expected.getAttribute(attribute).array;
        expect(a.length).toBe(b.length);
        expect(
          a.every((v, i) => v === b[i]),
          `${role} ${action} ${name} ${attribute}`
        ).toBe(true);
      }
    }
    for (const name of ["Mic", "Clip"]) {
      const p = mesh(studio.group, name).getWorldPosition(new THREE.Vector3());
      const q = mesh(room.group, name).getWorldPosition(new THREE.Vector3());
      expect(p.distanceTo(q), name).toBeLessThan(0.00001);
    }
  }
  room.dispose();
  studio.dispose();
});

it("preserves lip contact and separate skin and hair occlusion after compression", async () => {
  const actor = await buildActor("sub");
  const { position, uv1, uv2 } = mesh(actor.group, "Face").geometry.attributes;
  expect(uv2.count).toBe(position.count);
  const lips = Array.from({ length: uv1.count }, (_, i) => uv1.getX(i));
  expect(lips.some(value => value > 1.2)).toBe(true);
  expect(lips.every(value => value <= 2.001)).toBe(true);
  const probes = Array.from({ length: uv2.count }, (_, i) => [uv2.getX(i), uv2.getY(i)]);
  expect(probes.every(pair => pair.every(value => value >= 0 && value <= 1))).toBe(true);
  expect(probes.every(([skin, combined]) => skin <= combined + 0.0001)).toBe(true);
  expect(probes.some(([skin]) => skin > 0.1)).toBe(true);
  expect(probes.some(([skin, combined]) => combined > skin + 0.1)).toBe(true);
  actor.dispose();
});

// Two tubes touching at the waist still count as two surfaces.
function connected(geometry: THREE.BufferGeometry) {
  const parent = Uint32Array.from({ length: geometry.getAttribute("position").count }, (_, i) => i);
  const root = (index: number) => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  const triangles = geometry.index!.array;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = root(triangles[i]);
    parent[root(triangles[i + 1])] = a;
    parent[root(triangles[i + 2])] = a;
  }
  const first = root(0);
  return parent.every(id => root(id) === first);
}

function checkRig(group: THREE.Group, role: (typeof cast)[number]) {
  const skin = mesh(group, "Skin") as THREE.SkinnedMesh;
  const skeleton = skin.skeleton;
  const card = group.getObjectByName("AD_Card");
  const joint = (name: string) => skeleton.getBoneByName(name)!.getWorldPosition(new THREE.Vector3());
  const grip = (side: string) => (card ?? group).worldToLocal(joint("Wrist" + side));
  const limits = ["R", "L"].map(side => ({
    side,
    grip: grip(side),
    humerus: joint("Shoulder" + side).distanceTo(joint("Elbow" + side)),
    forearm: joint("Elbow" + side).distanceTo(joint("Wrist" + side)),
  }));
  expect(skeleton.bones).toHaveLength(role === "sub" ? 53 : 54);
  expect(!!skeleton.getBoneByName("Waist")).toBe(role === "sub");
  expect(mesh(group, "BaseLayer").userData.layer).toBe("body");
  expect(connected(mesh(group, "BaseLayer").geometry)).toBe(true);
  expect(mesh(group, "Mic").userData.layer).toBe("mic");
  group.traverse(node => {
    if (!(node instanceof THREE.SkinnedMesh)) return;
    expect(node.skeleton).toBe(skeleton);
    const { skinIndex, skinWeight } = node.geometry.attributes;
    // 男性の首だけは3骨でつなぐ。衣装などの接触計算は引き続き上位2骨を前提にする。
    const influences = node.name === "Face" && role !== "sub" ? 3 : 2;
    let error = 0;
    for (let i = 0; i < skinWeight.count; i++) {
      let total = 0;
      for (let slot = 0; slot < skinWeight.itemSize; slot++) {
        const weight = skinWeight.getComponent(i, slot);
        const joint = skinIndex.getComponent(i, slot);
        const invalid = joint >= skeleton.bones.length || weight < 0 || (slot >= influences && weight !== 0);
        if (invalid) error = Infinity;
        total += weight;
      }
      error = Math.max(error, Math.abs(1 - total));
    }
    expect(error).toBeLessThan(1e-6);
  });
  return () => {
    for (const limit of limits) {
      const { side } = limit;
      expect(joint("Shoulder" + side).distanceTo(joint("Elbow" + side))).toBeCloseTo(limit.humerus, 6);
      expect(joint("Elbow" + side).distanceTo(joint("Wrist" + side))).toBeCloseTo(limit.forearm, 6);
      expect(grip(side).distanceTo(limit.grip)).toBeLessThan(0.00001);
    }
  };
}

function checkSuitPatterns(jacket: THREE.Mesh, sleeve: THREE.Mesh) {
  const { _cloth: cut, restPosition } = jacket.geometry.attributes;
  const arm = sleeve.geometry.getAttribute("_cloth");
  expect(cut.itemSize).toBe(4);
  expect(arm.itemSize).toBe(4);
  const lapels = [0, 0];
  let back = 0;
  for (let i = 0; i < cut.count; i++) {
    const isLapel = cut.getZ(i) === 1;
    if (isLapel) {
      const side = restPosition.getX(i) > 0 ? 1 : 0;
      lapels[side] = Math.max(lapels[side], cut.getW(i));
    } else back = Math.max(back, Math.abs(cut.getX(i)));
  }
  // 生地の座標はメートル単位。左右の襟幅、背中心からの距離、袖丈を確認する。
  expect(Math.min(...lapels)).toBeGreaterThan(0.05);
  expect(back).toBeGreaterThan(0.3);
  let length = 0;
  for (let i = 0; i < arm.count; i++) {
    const isSleeve = arm.getZ(i) === 2;
    if (isSleeve) length = Math.max(length, arm.getW(i));
  }
  expect(length).toBeGreaterThan(0.42);
}

function verifyActions(actor: NewsAnchor | NewsCrew) {
  const crew = actor instanceof NewsCrew;
  const { group } = actor;
  const at = (name: string) => group.worldToLocal(group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()));
  const directions = ["R", "L"];
  const distance = (a: string, b: string) => at(a).distanceTo(at(b));
  const fingers = directions.flatMap(side =>
    ["Thumb", "Index", "Middle", "Ring", "Little"].flatMap(name =>
      [1, 2].map(i => {
        const first = name + i + side;
        const next = name + (i + 1) + side;
        return { first, next, length: distance(first, next) };
      })
    )
  );
  const card = group.getObjectByName("AD_Card");
  const grip = () => card?.worldToLocal(group.getObjectByName("WristR")!.getWorldPosition(new THREE.Vector3()));
  const start = grip();
  const bend = () => distance("Index1L", "Index3L");
  // 呼吸の位相を固定して、指の伸展と元の握りへの復帰を比較する。
  actor.update(0);
  const folded = bend();
  const height = at("Pelvis").y;
  expect(distance("ShoulderL", "ElbowL")).toBeGreaterThan(0.252);
  expect(distance("ElbowL", "WristL")).toBeGreaterThan(0.21);
  expect(distance("ShoulderL", "ShoulderR")).toBeGreaterThan(0.307);
  for (const t of [0, 0.5, 0.75, 1.3, 2, 2.6, 2.95]) {
    actor.update(0, sampleAction("raise", t, crew));
    for (const link of fingers) expect(distance(link.first, link.next)).toBeCloseTo(link.length, 6);
    if (start) expect(grip()!.distanceTo(start)).toBeLessThan(0.0001);
    if (t === 1.3) {
      expect(at("WristL").y - at("ShoulderL").y).toBeGreaterThan(0.235);
      expect(bend()).toBeGreaterThan(folded + 0.0003);
    }
  }
  expect(bend()).toBeCloseTo(folded, 5);
  const pelvis = (time: number) => {
    actor.update(1 / 30, sampleAction("sit", time, crew));
    return at("Pelvis");
  };
  const standing = pelvis(0);
  const seated = pelvis(3);
  expect(standing.y - seated.y).toBeGreaterThan(0.24);
  expect(seated.y).toBeCloseTo(crew ? 0.562 : height, 3);
  expect(pelvis(5.62).distanceTo(standing)).toBeLessThan(0.0001);
  for (const side of directions) {
    const thigh = distance("Hip" + side, "Knee" + side);
    const shank = distance("Knee" + side, "Ankle" + side);
    const foot = (phase: number) => {
      const cycles = 5 + (side === "L" ? 0 : 0.5) + phase;
      actor.update(1 / 30, sampleAction("walk", cycles * cycleSeconds, crew));
      expect(distance("Hip" + side, "Knee" + side)).toBeCloseTo(thigh, 6);
      expect(distance("Knee" + side, "Ankle" + side)).toBeCloseTo(shank, 6);
      const p = at("Ankle" + side);
      p.z += stride * cycles;
      return p;
    };
    const support = foot(0.02);
    for (const t of [0.1, 0.22, 0.36, 0.47, 0.54]) expect(foot(t).distanceTo(support)).toBeLessThan(0.001);
    expect(foot(0.73).y - support.y).toBeGreaterThan(0.05);
    expect(foot(1.02).z - support.z).toBeCloseTo(stride, 4);
  }
  actor.update(1 / 30);
}

it("藤沢の足首が左右ともパンプスの履き口を満たし、甲が前縁を突き抜けない", async () => {
  const actor = await buildActor("sub");
  const skin = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  const pump = mesh(actor.group, "Shoes") as THREE.SkinnedMesh;
  const ray = new THREE.Raycaster();
  // 本番と同じ両面の革で、縁のすぐ内側を測る。
  (pump.material as THREE.Material).side = THREE.DoubleSide;
  for (const frame of [74, 174]) {
    actor.update(1 / dance.fps, sampleFrame(dance, frame).actors[1]);
    actor.group.updateMatrixWorld(true);
    for (const sign of [-1, 1]) {
      const joint = skin.skeleton.getBoneByName(sign < 0 ? "AnkleR" : "AnkleL")!.matrixWorld;
      const depth = (target: THREE.Mesh, start: THREE.Vector3Tuple, axis: THREE.Vector3Tuple) => {
        ray.ray.origin.set(...start).applyMatrix4(joint);
        ray.ray.direction.set(...axis).transformDirection(joint);
        return ray.intersectObject(target, false)[0].distance;
      };
      const width = 0.14 - depth(skin, [0.07, 0.035, 0], [-1, 0, 0]) - depth(skin, [-0.07, 0.035, 0], [1, 0, 0]);
      expect(width).toBeGreaterThan(0.052);
      expect(width).toBeLessThan(0.058);
      const heel = depth(skin, [0, 0.034, -0.07], [0, 0, 1]);
      expect(heel).toBeGreaterThan(0.019);
      expect(heel).toBeLessThan(0.027);
      const rim: THREE.Vector3Tuple = [-sign * 0.018, 0.02, 0.077];
      const instep = depth(skin, rim, [0, -1, 0]);
      const leather = depth(pump, rim, [0, -1, 0]);
      expect(instep - leather).toBeGreaterThan(0.0005);
      expect(instep - leather).toBeLessThan(0.004);
    }
  }
  actor.dispose();
});

it("藤沢のTポーズでパンプスのかかとが寄り、つま先と靴底が重ならない", async () => {
  const actor = await buildActor("sub");
  actor.update(0, sampleAction("tpose", 0));
  actor.group.updateMatrixWorld(true);
  const outsole = mesh(actor.group, "Outsole") as THREE.SkinnedMesh;
  const skeleton = outsole.skeleton;
  const left = skeleton.getBoneByName("AnkleL")!.getWorldPosition(new THREE.Vector3());
  const right = skeleton.getBoneByName("AnkleR")!.getWorldPosition(new THREE.Vector3());
  const center = left.clone().lerp(right, 0.5);
  const offset = new THREE.Vector3();
  const positions = outsole.geometry.getAttribute("position");
  let closest = Infinity,
    heel = Infinity,
    toe = Infinity;
  for (let i = 0; i < positions.count; i++) {
    outsole.getVertexPosition(i, offset).applyMatrix4(outsole.matrixWorld).sub(center);
    const gap = offset.x * Math.sign(positions.getX(i)) * 2;
    closest = Math.min(closest, gap);
    const atHeel = offset.z < -0.02;
    if (atHeel) heel = Math.min(heel, gap);
    const atToe = offset.z > 0.075;
    if (atToe) toe = Math.min(toe, gap);
  }
  expect(closest).toBeGreaterThan(0.001);
  expect(heel).toBeLessThan(0.01);
  expect(toe).toBeGreaterThan(heel);
  expect(toe).toBeLessThan(0.016);
  actor.dispose();
});

it("藤沢の直立姿勢で腰帯が水平に保たれ、膝は腰と踵の間でわずかに曲がる", async () => {
  const actor = await buildActor("sub");
  actor.update(0, sampleAction("tpose", 0));
  actor.group.updateMatrixWorld(true);
  const skirt = mesh(actor.group, "Skirt") as THREE.SkinnedMesh;
  const at = (name: string) => skirt.skeleton.getBoneByName(name)!.getWorldPosition(new THREE.Vector3());
  const { uv } = skirt.geometry.attributes;
  const ring = new THREE.Box3();
  for (let i = 0; i < uv.count; ++i) {
    const top = uv.getY(i) < 0.001;
    if (top) ring.expandByPoint(skirt.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(skirt.matrixWorld));
  }
  const belt = ring.getCenter(new THREE.Vector3());
  expect(ring.max.y - ring.min.y).toBeLessThan(0.004);
  expect(belt.z - at("Pelvis").z).toBeGreaterThan(0.001);
  for (const side of ["L", "R"]) {
    const knee = at("Knee" + side);
    const ankle = at("Ankle" + side);
    const hip = at("Hip" + side);
    expect(hip.z - ankle.z).toBeGreaterThan(0.015);
    const flexion = knee.z - 0.5 * (ankle.z + hip.z);
    expect(flexion).toBeGreaterThan(0.001);
    expect(flexion).toBeLessThan(0.016);
  }
  actor.dispose();
});

function minimumClearance(garment: THREE.Mesh) {
  // 縫い合わせによる座標系の変更前に、布の接触拘束を検証する。
  const { simulatedPosition, restPosition, _contact: contact } = garment.geometry.attributes;
  const position = simulatedPosition ?? garment.geometry.attributes.position;
  let min = Infinity;
  for (let i = 0; i < position.count; i++) {
    const gap =
      contact.getW(i) +
      contact.getX(i) * (position.getX(i) - restPosition.getX(i)) +
      contact.getY(i) * (position.getY(i) - restPosition.getY(i)) +
      contact.getZ(i) * (position.getZ(i) - restPosition.getZ(i));
    min = Math.min(min, gap);
  }
  return min;
}

it.each(cast)(
  "keeps the %s fingers articulated, planted foot stationary and hips on the seat",
  { timeout: 15_000 },
  async role => {
    const actor = await buildActor(role);
    verifyActions(actor);
    actor.dispose();
  }
);

it.each(cast)(
  "keeps the %s head volumetric, upright and animatable across delayed frames",
  { timeout: 15_000 },
  async role => {
    const actor = await buildActor(role);
    const face = mesh(actor.group, "Face");
    const verifyPose = checkRig(actor.group, role);
    const head = face.parent!;
    const weights = face.morphTargetInfluences!;
    face.geometry.computeBoundingBox();
    const size = face.geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThan(0.15);
    expect(size.x).toBeGreaterThan(0.12);
    expect(face.geometry.hasAttribute("uv1")).toBe(true);
    const material = role === "AD" ? "StaffShirt" : role === "main" ? "SleeveM" : "SleeveF";
    const garment = mesh(actor.group, material);
    const sleeve = mesh(actor.group, role === "AD" ? "StaffSleeve" : material);
    const trousers = mesh(actor.group, role === "AD" ? "StaffPants" : role === "main" ? "Trousers" : "Skirt");
    expect(connected(trousers.geometry)).toBe(true);
    if (role !== "AD") {
      const shirt = mesh(actor.group, role === "main" ? "ShirtSleeve" : "BlouseSleeve");
      checkSuitPatterns(mesh(actor.group, role === "main" ? "SuitM" : "JacketF"), sleeve);
      expect(shirt.userData.underJacket).toBe(true);
      expect(shirt.geometry).not.toBe(sleeve.geometry);
    }
    expect(sleeve.userData.layer).toBe("clothes");
    expect(sleeve).toBeInstanceOf(THREE.SkinnedMesh);
    const hair = mesh(actor.group, role === "sub" ? "HairF" : "HairM");
    const anchor = actor instanceof NewsAnchor ? actor : null;
    anchor?.setSpeaking(true);
    let opening = 0,
      blink = 0,
      pitch = 0;
    for (let frame = 0; frame < 120; frame++) {
      if (frame === 57) anchor?.setSpeaking(false);
      actor.update(1 / 30);
      if (frame % 10 === 0) {
        verifyPose();
        expect(minimumClearance(sleeve)).toBeGreaterThan(-1e-6);
      }
      opening = Math.max(opening, weights[1]);
      blink = Math.max(blink, weights[0]);
      pitch = Math.max(pitch, Math.abs(head.rotation.x));
    }
    if (anchor) expect(opening).toBeGreaterThan(0.4);
    expect(blink).toBeGreaterThan(0.9);
    expect(pitch).toBeLessThan(THREE.MathUtils.degToRad(anchor ? 1.5 : 2));
    expect(weights[1]).toBeLessThan(0.001);

    anchor?.setSpeaking(true);
    anchor?.setLook(-0.42);
    for (const dt of [0.04, 3.25, 0.44, 6.7, 0.04, 0.032]) {
      actor.update(dt);
      verifyPose();
      expect(weights.every(w => w >= 0 && w <= 1)).toBe(true);
      expect(head.quaternion.length()).toBeCloseTo(1);
    }
    for (const surface of [hair, garment]) {
      const { simulatedPosition, position: fitted, restPosition } = surface.geometry.attributes;
      const position = simulatedPosition ?? fitted;
      let moved = 0;
      for (let i = 0; i < position.count; i++) {
        const delta = new THREE.Vector3()
          .fromBufferAttribute(position, i)
          .distanceTo(new THREE.Vector3().fromBufferAttribute(restPosition, i));
        moved = Math.max(moved, delta);
      }
      expect(moved).toBeGreaterThan(0.0001);
      expect(moved).toBeLessThan(0.025);
    }
    actor.dispose();
  }
);

it.each(["main", "sub"] as const)("%sが腕を下ろしても袖口がジャケットの裾を押し広げない", async role => {
  const actor = await buildActor(role);
  const { group } = actor;
  const coat = mesh(group, role === "main" ? "SuitM" : "JacketF") as THREE.SkinnedMesh;
  const bottoms = mesh(group, role === "main" ? "Trousers" : "Skirt");
  const rest = coat.geometry.getAttribute("restPosition");
  const point = new THREE.Vector3();
  // 同じ立位で腕の高さだけを変え、左右の脇裾を骨盤基準で比較する。
  const hem = Array.from({ length: rest.count }, (_, i) => i).filter(
    i => rest.getY(i) < 0.59 && Math.abs(rest.getX(i)) > 0.13
  );
  expect(hem.length).toBeGreaterThan(100);
  function measure(action: "tpose" | "stand") {
    actor.update(0, sampleAction(action, 1.3));
    group.updateMatrixWorld(true);
    const pelvis = group.getObjectByName("Pelvis")!;
    return hem.map(i => pelvis.worldToLocal(coat.localToWorld(coat.getVertexPosition(i, point))).x);
  }
  const raised = measure("tpose");
  const lowered = measure("stand");
  const spread = lowered.map((x, i) => Math.abs(x) - Math.abs(raised[i]));
  expect(Math.max(...spread)).toBeLessThan(0.006);
  const hip = group.worldToLocal(group.getObjectByName("Pelvis")!.getWorldPosition(point));
  const ray = new THREE.Raycaster();
  for (const m of [coat, bottoms]) (m.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  for (const side of [-1, 1]) {
    for (const y of [-0.046, -0.026, -0.006]) {
      const origin = group.localToWorld(hip.clone().add(new THREE.Vector3(side * 0.34, y, -0.03)));
      ray.set(origin, new THREE.Vector3(-side, 0, 0).transformDirection(group.matrixWorld));
      const gap = ray.intersectObject(bottoms, false)[0]?.distance - ray.intersectObject(coat, false)[0]?.distance;
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(0.035);
    }
  }
  actor.dispose();
});

it.each(cast)("%sのインナーは立位・Tポーズ・挙手で両脇がつながり、襟ぐりは首に沿う", async role => {
  const actor = await buildActor(role);
  const layer = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  const { uv1 } = layer.geometry.attributes;
  const faces = layer.geometry.index!.array;
  const boundary = new Map<number, [number, number]>();
  const joints: [number, number][] = [];
  // 上着の下で描画を省く三角形も含め、胴の開口は首だけで両腕まで一枚につながる。
  for (let k = 0; k < faces.length; k++) {
    const a = faces[k],
      b = faces[k % 3 === 2 ? k - 2 : k + 1];
    const from = uv1.getX(a),
      to = uv1.getX(b);
    const outside = uv1.getY(a) > 0.2 && uv1.getY(b) > 0.2;
    if (outside) continue;
    const paired = boundary.delete(b * uv1.count + a);
    if (!paired) boundary.set(a * uv1.count + b, [a, b]);
    const joinsArm = from === 0 && Math.abs(to) === 1;
    if (joinsArm) joints.push([a, b]);
  }
  const collar = [...boundary.values()];
  expect(collar.length).toBeGreaterThan(40);
  for (const side of [-1, 1]) expect(joints.filter(([, b]) => uv1.getX(b) === side).length).toBeGreaterThan(40);

  const chest = layer.skeleton.getBoneByName("Torso")!;
  const neck = layer.skeleton.getBoneByName("Neck")!;
  for (const action of ["stand", "tpose", "raise"] as const) {
    actor.update(0, sampleAction(action, 1.3, role === "AD"));
    actor.group.updateMatrixWorld(true);
    const point = (i: number) =>
      chest.worldToLocal(layer.localToWorld(layer.getVertexPosition(i, new THREE.Vector3())));
    const root = chest.worldToLocal(neck.getWorldPosition(new THREE.Vector3()));
    const gap = ([a, b]: [number, number]) => point(a).distanceTo(point(b));
    expect(Math.max(...collar.map(([a]) => point(a).distanceTo(root))), action).toBeLessThan(0.07);
    expect(Math.max(...collar.map(gap)), action).toBeLessThan(0.006);
    expect(Math.max(...joints.map(gap)), action).toBeLessThan(0.036);
    expect(Math.max(...joints.map(([a, b]) => Math.abs(point(a).y - point(b).y))), action).toBeLessThan(0.027);
  }
  actor.dispose();
});

it.each(cast)("%sのお辞儀でインナーの胸と背中の辺が急に伸び縮みしない", async role => {
  const actor = await buildActor(role);
  const layer = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  const { position, uv1 } = layer.geometry.attributes;
  const faces = layer.geometry.index!.array;
  const hip = layer.skeleton.getBoneByName("Pelvis")!.position.y;
  const height = layer.skeleton.getBoneByName("Torso")!.position.y;
  const trunk = Array.from({ length: position.count }, (_, i) => {
    const along = (position.getY(i) - hip) / height;
    return uv1.getX(i) === 0 && Math.abs(position.getX(i)) < 0.105 && along > 0.18 && along < 0.9;
  });
  const sample = (time: number) => {
    actor.update(0, sampleAction("bow", time, role === "AD"));
    actor.group.updateMatrixWorld(true);
    return trunk.map((include, i) => (include ? layer.getVertexPosition(i, new THREE.Vector3()) : null));
  };
  const rest = sample(0);
  const bow = sample(1.3);
  const ratios: number[] = [];
  for (let k = 0; k < faces.length; k++) {
    const a = faces[k],
      b = faces[k % 3 === 2 ? k - 2 : k + 1];
    const inside = trunk[a] && trunk[b] && a < b;
    if (inside) ratios.push(bow[a]!.distanceTo(bow[b]!) / rest[a]!.distanceTo(rest[b]!));
  }
  expect(ratios.length).toBeGreaterThan(500);
  expect(Math.max(...ratios)).toBeLessThan(1.35);
  expect(Math.min(...ratios)).toBeGreaterThan(0.7);
  actor.dispose();
});

it("杉浦の袖を横や上に開いても脇身頃は胸に沿い、下のシャツを覆う", async () => {
  const actor = await buildActor("main");
  const { group } = actor;
  const torso = group.getObjectByName("Torso")!;
  const coat = mesh(group, "SuitM"),
    shirt = mesh(group, "Shirt");
  for (const cloth of [coat, shirt]) (cloth.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const width = (pose: "stand" | "tpose" | "raise") => {
    actor.update(1 / 30, sampleAction(pose, 1.3));
    group.updateMatrixWorld(true);
    const inward = new THREE.Vector3(-1, 0, 0).transformDirection(torso.matrixWorld);
    return [-0.135, -0.085, -0.034].map(y => {
      const from = torso.localToWorld(new THREE.Vector3(0.33, y, -0.02));
      const ray = new THREE.Raycaster(from, inward);
      const wool = ray.intersectObject(coat, false)[0].distance;
      const cotton = ray.intersectObject(shirt, false)[0].distance;
      expect(cotton - wool).toBeGreaterThan(0.0015);
      return 0.33 - wool;
    });
  };
  const rest = width("stand");
  for (const pose of ["tpose", "raise"] as const) {
    const change = width(pose).map((x, i) => x - rest[i]);
    expect(Math.min(...change)).toBeGreaterThan(-0.008);
    expect(Math.max(...change)).toBeLessThan(0.021);
  }
  actor.dispose();
});

it("杉浦の袖下から肩甲骨へ伸びる引きじわは腕を下ろすと消え、袖口の陰影に影響しない", async () => {
  const actor = await buildActor("main");
  const { sleeveFold, uv } = mesh(actor.group, "SleeveM").geometry.attributes;
  const { sleeveFold: back, restPosition } = mesh(actor.group, "SuitM").geometry.attributes;
  const shade = (action: "raise" | "program") => {
    actor.update(1 / 30, sampleAction(action, 1.3));
    let ridge = 0,
      valley = 0,
      shoulder = 0,
      cuff = 0;
    for (let i = 0; i < sleeveFold.count; i++) {
      const depth = sleeveFold.getX(i);
      ridge = Math.max(ridge, depth);
      valley = Math.min(valley, depth);
      const forearm = uv.getY(i) > 0.38;
      if (forearm) cuff = Math.max(cuff, Math.abs(depth));
    }
    for (let i = 0; i < back.count; i++) {
      const scapula = restPosition.getZ(i) < -0.06 && Math.abs(restPosition.getX(i)) < 0.11;
      if (scapula) shoulder = Math.max(shoulder, Math.abs(back.getX(i)));
    }
    return { ridge, valley, shoulder, cuff };
  };
  const up = shade("raise");
  expect(up.valley).toBeLessThan(-0.2);
  expect(up.ridge).toBeGreaterThan(0.2);
  expect(up.shoulder).toBeGreaterThan(0.2);
  expect(up.cuff).toBe(0);
  expect(shade("program")).toEqual({ ridge: 0, valley: 0, shoulder: 0, cuff: 0 });
  actor.dispose();
});

it("杉浦が腕を横や上に開くと、脇の隣り合う袖と身頃で照明を受ける向きが連続する", async () => {
  const actor = await buildActor("main");
  const torso = actor.group.getObjectByName("Torso")!;
  const patch = (name: string) => {
    const garment = mesh(actor.group, name) as THREE.SkinnedMesh;
    const { position, normal, skinIndex, skinWeight } = garment.geometry.attributes;
    const { bones, boneInverses } = garment.skeleton;
    const inverse = torso.matrixWorld.clone().invert();
    const local = inverse.clone().multiply(garment.matrixWorld);
    const rotation = bones.map((b, i) =>
      new THREE.Matrix3().setFromMatrix4(inverse.clone().multiply(b.matrixWorld).multiply(boneInverses[i]))
    );
    const pts = [];
    const p = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      garment.getVertexPosition(i, p).applyMatrix4(local);
      const seam = p.x > 0.155 && p.x < 0.231 && p.y > -0.094 && p.y < 0.011 && Math.abs(p.z) < 0.044;
      if (!seam) continue;
      const n = new THREE.Vector3().fromBufferAttribute(normal, i);
      const direction = n
        .clone()
        .applyMatrix3(rotation[skinIndex.getX(i)])
        .multiplyScalar(skinWeight.getX(i))
        .addScaledVector(n.applyMatrix3(rotation[skinIndex.getY(i)]), skinWeight.getY(i))
        .normalize();
      pts.push({ p: p.clone(), direction });
    }
    return pts;
  };
  for (const action of ["raise", "tpose"] as const) {
    actor.update(1 / 30, sampleAction(action, 1.3));
    actor.group.updateMatrixWorld(true);
    const coat = patch("SuitM"),
      arm = patch("SleeveM");
    let near = 0,
      aligned = 0;
    for (const a of arm)
      for (const b of coat) {
        const neighbours = a.p.distanceToSquared(b.p) < 0.007 ** 2;
        if (!neighbours) continue;
        ++near;
        const smooth = Math.abs(a.direction.dot(b.direction)) > Math.cos(Math.PI / 12);
        if (smooth) ++aligned;
      }
    expect(near, action).toBeGreaterThan(12);
    expect(aligned / near, action).toBeGreaterThan(0.8);
  }
  actor.dispose();
});

it("杉浦のラペルは挙手中も胸に沿い、刻みの両側が膨らまない", async () => {
  const actor = await buildActor("main");
  const torso = actor.group.getObjectByName("Torso")!;
  const jacket = mesh(actor.group, "SuitM");
  const cut = jacket.geometry.attributes._cloth;
  (jacket.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  for (const pose of ["program", "raise"] as const) {
    actor.update(1 / 30, sampleAction(pose, 1.3));
    actor.group.updateMatrixWorld(true);
    const toward = new THREE.Vector3(0, 0, -1).transformDirection(torso.matrixWorld);
    for (const x of [-0.074, 0.074]) {
      for (const y of [0.018, 0.056]) {
        const from = torso.localToWorld(new THREE.Vector3(x, y, 0.18));
        const hits = new THREE.Raycaster(from, toward).intersectObject(jacket, false);
        const panel = (part: number) => hits.find(hit => cut.getZ(hit.face!.a) === part)!.distance;
        const roll = panel(0) - panel(1);
        expect(roll).toBeGreaterThan(0.0025);
        expect(roll).toBeLessThan(0.0083);
      }
    }
  }
  actor.dispose();
});

it("杉浦の台襟は前下がりで両方の襟先が胸に沿い、ネクタイの結び目が大剣を覆う", async () => {
  const actor = await buildActor("main");
  const bounds = (name: string, panel: number, select: (v: THREE.Vector3) => boolean) => {
    const { restPosition, _cloth } = mesh(actor.group, name).geometry.attributes;
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (let i = 0; i < restPosition.count; i++) {
      point.fromBufferAttribute(restPosition, i);
      const inside = _cloth.getZ(i) === panel && select(point);
      if (inside) box.expandByPoint(point);
    }
    expect(box.isEmpty()).toBe(false);
    return box;
  };
  const front = bounds("Shirt", 1, v => Math.abs(v.x) < 0.002 && v.z > 0);
  for (const side of [-1, 1]) {
    const stand = bounds("Shirt", 1, v => side * v.x > 0.04 && v.z > 0);
    const wing = bounds("Shirt", 2, v => side * v.x > 0.03 && v.z > 0.04);
    expect(stand.max.y - front.max.y).toBeGreaterThan(0.032);
    expect(front.max.y - wing.min.y).toBeGreaterThan(0.04);
  }
  const knot = bounds("Tie", 1, () => true);
  const blade = bounds("Tie", 0, () => true);
  expect(knot.max.y).toBeCloseTo(front.max.y, 2);
  expect(knot.max.x - knot.min.x).toBeGreaterThan(0.03);
  expect(blade.max.y - knot.min.y).toBeGreaterThan(0.004);
  // 外接箱が重なるだけでは、ディンプルの片側を大剣が突き抜ける。
  const { index, attributes } = mesh(actor.group, "Tie").geometry;
  const surface = new THREE.BufferGeometry();
  surface.setIndex(index);
  surface.setAttribute("position", attributes.restPosition);
  const tie = new THREE.Mesh(surface, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  for (const x of [-0.004, 0, 0.004]) {
    const start = new THREE.Vector3(x, (knot.min.y + blade.max.y) / 2, 0.18);
    const ray = new THREE.Raycaster(start, new THREE.Vector3(0, 0, -1));
    const hits = ray.intersectObject(tie, false);
    const depth = (layer: number) => hits.find(hit => attributes._cloth.getZ(hit.face!.a) === layer)!.distance;
    expect(depth(0) - depth(1)).toBeGreaterThan(0.001);
  }
  // 襟羽に入った絹の両端は綿の裏、結び目の中央は台襟の表にある。
  const shirt = mesh(actor.group, "Shirt").geometry;
  const collar = new THREE.BufferGeometry();
  collar.setIndex(shirt.index);
  collar.setAttribute("position", shirt.attributes.restPosition);
  const cotton = new THREE.Mesh(collar, tie.material);
  for (const x of [-0.0166, 0, 0.0166]) {
    const start = new THREE.Vector3(x, knot.max.y - 0.01, 0.18);
    const ray = new THREE.Raycaster(start, new THREE.Vector3(0, 0, -1));
    const silk = ray.intersectObject(tie, false)[0].distance;
    const gap = ray.intersectObject(cotton, false)[0].distance - silk;
    const center = x === 0;
    if (center) {
      expect(gap).toBeGreaterThan(0.02);
      expect(gap).toBeLessThan(0.026);
    } else expect(gap).toBeLessThan(-0.0007);
  }
  collar.dispose();
  surface.dispose();
  tie.material.dispose();
  actor.dispose();
});

it("杉浦の下ボタンは挙手しても糸足だけ浮き、前合わせはその下で開く", async () => {
  const actor = await buildActor("main");
  const coat = mesh(actor.group, "SuitM");
  const torso = actor.group.getObjectByName("Torso")!;
  (coat.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const { restPosition: rest, _cloth: cut } = coat.geometry.attributes;
  const button: number[] = [];
  for (let i = 0; i < rest.count; i++) {
    const lower = cut.getZ(i) < -0.5 && rest.getY(i) < 0.79;
    if (lower) button.push(i);
  }
  expect(button.length).toBeGreaterThan(0);
  const check = () => {
    actor.group.updateMatrixWorld(true);
    const local = torso.matrixWorld.clone().invert().multiply(coat.matrixWorld);
    const bounds = new THREE.Box3();
    const p = new THREE.Vector3();
    for (const i of button) bounds.expandByPoint(coat.getVertexPosition(i, p).applyMatrix4(local));
    const center = bounds.getCenter(p);
    const direction = new THREE.Vector3(0, 0, -1).transformDirection(torso.matrixWorld);
    const front = (x: number, y: number) => {
      const origin = torso.localToWorld(new THREE.Vector3(x, y, 0.18));
      return new THREE.Raycaster(origin, direction, 0, 0.18).intersectObject(coat, false);
    };
    for (const dx of [-0.003, 0.003]) {
      const hits = front(center.x + dx, center.y);
      const underside = hits.filter(hit => cut.getZ(hit.face!.a) < -0.5).at(-1)!;
      const wool = hits.find(hit => cut.getZ(hit.face!.a) === 0)!;
      const shank = wool.distance - underside.distance;
      expect(shank).toBeGreaterThan(0.0002);
      expect(shank).toBeLessThan(0.0018);
    }
    expect(front(0, center.y)).not.toHaveLength(0);
    expect(front(0, center.y - 0.095)).toHaveLength(0);
  };
  actor.update(1 / 30, sampleAction("stand", 1.3));
  check();
  for (let i = 0; i < 40; i++) actor.update(1 / 30, sampleAction("raise", i / 30));
  check();
  actor.dispose();
});

it("杉浦のシャツ裾とベルトは立位・交差時に正しい順で重なり、股上が引き伸ばされない", async () => {
  const actor = await buildActor("main");
  const trousers = mesh(actor.group, "Trousers");
  const shirt = mesh(actor.group, "Shirt");
  const jacket = mesh(actor.group, "SuitM");
  const belt = mesh(actor.group, "Belt");
  const buckle = mesh(actor.group, "Buckle");
  const pelvis = actor.group.getObjectByName("Pelvis")!;
  const { _cloth } = trousers.geometry.attributes;
  const triangles = trousers.geometry.index!.array;
  for (const cloth of [trousers, shirt, belt, buckle, jacket])
    (cloth.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  for (const pose of [sampleAction("stand", 1.3), sampleFrame(dance, 192).actors[0]]) {
    actor.update(0, pose);
    actor.group.updateMatrixWorld(true);
    const direction = new THREE.Vector3(0, 0, -1).transformDirection(pelvis.matrixWorld);
    const waist = new THREE.Raycaster(pelvis.localToWorld(new THREE.Vector3(0, 0.039, 0.3)), direction);
    const lap = new THREE.Raycaster(pelvis.localToWorld(new THREE.Vector3(0.091, -0.03, 0.3)), direction);
    const depth = (ray: THREE.Raycaster, layer: THREE.Mesh) => ray.intersectObject(layer, false)[0]?.distance;
    expect(depth(waist, shirt) - depth(waist, trousers)).toBeGreaterThan(0.001);
    expect(depth(lap, trousers) - depth(lap, jacket)).toBeGreaterThan(0.001);
    for (const x of [-0.018, 0.022]) {
      const ray = new THREE.Raycaster(pelvis.localToWorld(new THREE.Vector3(x, 0.048, 0.3)), direction);
      expect(depth(ray, trousers) - depth(ray, belt)).toBeGreaterThan(0.001);
      expect(depth(ray, belt) - depth(ray, buckle)).toBeGreaterThan(0.001);
      expect(depth(ray, buckle) - depth(ray, jacket)).toBeGreaterThan(0.001);
    }

    const points = Array.from({ length: _cloth.count }, (_, i) =>
      _cloth.getW(i) > 0.6 && _cloth.getW(i) < 0.82 ? trousers.getVertexPosition(i, new THREE.Vector3()) : null
    );
    let longest = 0;
    for (let i = 0; i < triangles.length; i++) {
      const a = points[triangles[i]],
        b = points[triangles[i % 3 === 2 ? i - 2 : i + 1]];
      const atRise = a && b;
      if (atRise) longest = Math.max(longest, a.distanceTo(b));
    }
    expect(longest).toBeGreaterThan(0);
    expect(longest).toBeLessThan(0.033);
  }
  actor.dispose();
});

it("杉浦の上腿のインナーは着衣時のみ隠れ、膝から靴下までズボンと同じ脚の骨で曲がる", async () => {
  const actor = await buildActor("main");
  const layer = mesh(actor.group, "BaseLayer");
  const { index, drawRange, attributes } = layer.geometry;
  const { uv1, skinIndex, skinWeight } = attributes;
  const visible = new Set(index!.array.subarray(0, drawRange.count));
  const all = new Set(index!.array);
  const trousers = mesh(actor.group, "Trousers").geometry.attributes;
  expect(drawRange.count).toBe(layer.userData.dressed);
  expect(connected(layer.geometry)).toBe(true);
  for (const side of [-2, 2]) {
    const leg = [...all].filter(i => uv1.getX(i) === side);
    const thigh = leg.filter(i => uv1.getY(i) < 0.48);
    const lower = leg.filter(i => uv1.getY(i) > 0.62);
    expect(thigh.length).toBeGreaterThan(0);
    expect(thigh.some(i => visible.has(i))).toBe(false);
    expect(lower.some(i => uv1.getY(i) > 0.92)).toBe(true);
    expect(lower.every(i => visible.has(i))).toBe(true);

    // ズボンの型紙はインナーと同じ脚の頂点に、辺の中点を加えて作られる。
    const byLength = new Map<number, number>();
    for (let i = 0; i < trousers.uv1.count; i++) {
      const sameLeg = trousers.uv1.getX(i) === side;
      if (sameLeg) byLength.set(trousers.uv1.getY(i), i);
    }
    const shared = lower.filter(i => byLength.has(uv1.getY(i)));
    expect(shared.length).toBeGreaterThan(100);
    for (const i of shared) {
      const j = byLength.get(uv1.getY(i))!;
      expect(skinIndex.getX(i)).toBe(trousers.skinIndex.getX(j));
      expect(skinIndex.getY(i)).toBe(trousers.skinIndex.getY(j));
      expect(skinWeight.getY(i)).toBeCloseTo(trousers.skinWeight.getY(j), 5);
    }
  }
  actor.dispose();
});

it.each(["main", "AD"] as const)("%sのスラックスが屈伸でも膝の前後の厚みを保つ", async role => {
  const actor = await buildActor(role);
  const crew = role === "AD";
  const pants = mesh(actor.group, crew ? "StaffPants" : "Trousers") as THREE.SkinnedMesh;
  (pants.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const joint = (name: string) => actor.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
  const poses = [
    sampleAction("stand", 1.3, crew),
    sampleAction("sit", 2.6, crew),
    sampleFrame(dance, 365).actors[crew ? 2 : 0],
  ];
  for (const pose of poses) {
    actor.update(1 / 30, pose);
    actor.group.updateMatrixWorld(true);
    const across = new THREE.Vector3(1, 0, 0).transformDirection(actor.group.matrixWorld);
    const knee = joint("KneeL");
    const axis = knee.clone().sub(joint("HipL")).normalize().add(joint("AnkleL").sub(knee).normalize());
    const front = new THREE.Vector3().crossVectors(axis, across).normalize();
    // 膝中心を挟む前後の布を測る。断面積だけでは細い横溝を見逃す。
    const radius = (sign: number) =>
      new THREE.Raycaster(knee, front.clone().multiplyScalar(sign)).intersectObject(pants, false)[0].distance;
    const patella = radius(1);
    const thickness = patella + radius(-1);
    expect(patella).toBeGreaterThan(0.05);
    expect(thickness).toBeGreaterThan(0.115);
    expect(thickness).toBeLessThan(0.169);
  }
  actor.dispose();
});

it("杉浦のスラックスは着座から伸ばした膝の皺に裏面まで照明が追従する", async () => {
  const actor = await buildActor("main");
  const pants = mesh(actor.group, "Trousers") as THREE.SkinnedMesh;
  const { _cloth: cut, normal } = pants.geometry.attributes;
  const triangles = pants.geometry.index!.array;
  for (const pose of [sampleAction("stand", 0), sampleFrame(dance, 410).actors[0]]) {
    actor.update(1 / 30, pose, studioAir);
    actor.group.updateMatrixWorld(true);
    const knee = Array.from({ length: cut.count }, (_, i) => {
      const near = Math.abs(cut.getW(i) - 0.344) < 0.11 && cut.getY(i) < -0.2;
      if (!near) return;
      return { p: pants.getVertexPosition(i, new THREE.Vector3()), sum: new THREE.Vector3() };
    });
    const face = new THREE.Vector3(),
      edge = new THREE.Vector3();
    for (let j = 0; j < triangles.length; j += 3) {
      const a = knee[triangles[j]],
        b = knee[triangles[j + 1]],
        c = knee[triangles[j + 2]];
      const rear = a && b && c;
      if (!rear) continue;
      face.subVectors(b.p, a.p).cross(edge.subVectors(c.p, a.p));
      for (const vertex of [a, b, c]) vertex.sum.add(face);
    }
    let worst = 0,
      samples = 0;
    knee.forEach((v, i) => {
      const rear = v && Math.abs(cut.getW(i) - 0.344) < 0.06 && cut.getY(i) < -0.65;
      if (!rear) return;
      const n = pants.applyBoneTransform(i, new THREE.Vector4(normal.getX(i), normal.getY(i), normal.getZ(i), 0));
      worst = Math.max(worst, v.sum.angleTo(edge.set(n.x, n.y, n.z)));
      samples++;
    });
    expect(samples).toBeGreaterThan(20);
    expect(worst).toBeLessThan(THREE.MathUtils.degToRad(8));
  }
  actor.dispose();
});

it.each(["main", "AD"] as const)("%sのズボンは曲げた膝の皺が左右で入れ替わり、着座で膝裏が潰れない", async role => {
  const actor = await buildActor(role);
  const crew = role === "AD";
  const pants = mesh(actor.group, crew ? "StaffPants" : "Trousers") as THREE.SkinnedMesh;
  const { position, restPosition: rest, _cloth: cut, uv1 } = pants.geometry.attributes;
  // 開脚で動く内側の縫い代を皺と数えず、前外側の引き皺を立位と比べる。
  actor.update(1 / 30, sampleAction("stand", 0, crew), studioAir);
  const standing = position.array.slice();
  const fold = (side: number) => {
    let peak = 0;
    for (let i = 0; i < cut.count; i++) {
      const crease =
        uv1.getX(i) === side && cut.getX(i) * side > 0 && cut.getY(i) > 0.3 && cut.getW(i) > 0.35 && cut.getW(i) < 0.42;
      if (!crease) continue;
      const dx = position.getX(i) - standing[3 * i];
      const dz = position.getZ(i) - standing[3 * i + 2];
      peak = Math.max(peak, dx * cut.getX(i) + dz * cut.getY(i));
    }
    return peak;
  };
  actor.clothClock.requested = "sample";
  actor.update(1 / 30, sampleFrame(dance, 375).actors[crew ? 2 : 0], studioAir);
  expect(fold(-2)).toBeGreaterThan(0.002);
  expect(fold(2)).toBeLessThan(0.0001);
  actor.clothClock.requested = "follow";
  actor.update(1 / 30, sampleFrame(dance, 388).actors[crew ? 2 : 0], studioAir);
  expect(fold(-2)).toBeLessThan(0.0001);
  expect(fold(2)).toBeGreaterThan(0.0005);

  actor.clothClock.requested = "full";
  actor.update(1 / 30, sampleAction("sit", 2.8, crew), studioAir);
  actor.group.updateMatrixWorld(true);
  for (const side of [-2, 2]) {
    const joint = pants.skeleton.getBoneByName(side < 0 ? "KneeR" : "KneeL")!.getWorldPosition(new THREE.Vector3());
    let rear = Infinity,
      palm = 0;
    for (let i = 0; i < cut.count; i++) {
      const near = uv1.getX(i) === side && Math.abs(cut.getW(i) - 0.355) < 0.014;
      if (!near) continue;
      const back = cut.getY(i) < -0.985;
      if (back) {
        const p = pants.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(pants.matrixWorld);
        rear = Math.min(rear, p.distanceTo(joint));
      }
      const front = cut.getY(i) > 0.7;
      if (front)
        palm = Math.max(palm, Math.abs(position.getY(i) - rest.getY(i)), Math.abs(position.getZ(i) - rest.getZ(i)));
    }
    expect(rear).toBeGreaterThan(0.082);
    expect(rear).toBeLessThan(0.105);
    expect(palm).toBeLessThan(0.0001);
  }
  actor.dispose();
});

it("ADは踏み込んだ脚の膝裏とすねにズボンのゆとりが残る", async () => {
  const actor = await buildActor("AD");
  const pants = mesh(actor.group, "StaffPants") as THREE.SkinnedMesh;
  (pants.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const joint = (name: string) => actor.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
  for (const [frame, side] of [
    [375, "R"],
    [410, "L"],
    [513, "L"],
  ] as const) {
    actor.update(1 / 30, sampleFrame(dance, frame).actors[2], studioAir);
    actor.group.updateMatrixWorld(true);
    const knee = joint("Knee" + side);
    const thigh = knee
      .clone()
      .sub(joint("Hip" + side))
      .normalize();
    const calf = joint("Ankle" + side)
      .sub(knee)
      .normalize();
    const front = thigh.sub(calf).normalize();
    const shin = front.clone().addScaledVector(calf, -front.dot(calf)).normalize();
    const below = knee.clone().addScaledVector(calf, 0.085);
    const back = new THREE.Raycaster(knee, front.negate()).intersectObject(pants, false)[0];
    const lower = new THREE.Raycaster(below, shin).intersectObject(pants, false)[0];
    expect(back.distance, String(frame)).toBeGreaterThan(0.081);
    expect(back.distance, String(frame)).toBeLessThan(0.094);
    expect(lower.distance, String(frame)).toBeGreaterThan(0.0615);
    expect(lower.distance, String(frame)).toBeLessThan(0.07);
  }
  actor.dispose();
});

it.each(["main", "AD"] as const)("%sの開脚で股ぐりの陰影が裏返らない", async role => {
  const actor = await buildActor(role);
  const crew = role === "AD";
  const pants = mesh(actor.group, crew ? "StaffPants" : "Trousers") as THREE.SkinnedMesh;
  const { _cloth: cut, normal } = pants.geometry.attributes;
  const triangles = pants.geometry.index!.array;
  for (const frame of [388, 414, 513, 557, 598]) {
    actor.clothClock.requested = frame === 513 ? "sample" : frame === 557 ? "follow" : "full";
    actor.update(1 / 30, sampleFrame(dance, frame).actors[crew ? 2 : 0]);
    actor.group.updateMatrixWorld(true);
    const seam = Array.from({ length: cut.count }, (_, i) => {
      const near = cut.getW(i) > 0.615 && cut.getW(i) < 0.67 && Math.abs(cut.getX(i)) > 0.68;
      if (!near) return;
      const p = pants.getVertexPosition(i, new THREE.Vector3());
      const n = pants.applyBoneTransform(i, new THREE.Vector4(normal.getX(i), normal.getY(i), normal.getZ(i), 0));
      return { p, n: new THREE.Vector3(n.x, n.y, n.z).normalize() };
    });
    let total = 0,
      reversed = 0;
    const face = new THREE.Vector3(),
      edge = new THREE.Vector3(),
      average = new THREE.Vector3();
    for (let j = 0; j < triangles.length; j += 3) {
      const a = seam[triangles[j]],
        b = seam[triangles[j + 1]],
        c = seam[triangles[j + 2]];
      const onSeam = a && b && c;
      if (!onSeam) continue;
      face.subVectors(b.p, a.p).cross(edge.subVectors(c.p, a.p));
      const area = face.length() * 0.5;
      total += area;
      const flipped = average.copy(a.n).add(b.n).add(c.n).dot(face) < 0;
      if (flipped) reversed += area;
    }
    expect(total).toBeGreaterThan(0.001);
    expect(reversed / total).toBeLessThan(0.001);
  }
  actor.dispose();
});

it("ADの座位で股下中央だけが両腿より垂れ下がらない", async () => {
  const actor = await buildActor("AD");
  const pants = mesh(actor.group, "StaffPants") as THREE.SkinnedMesh;
  const pelvis = actor.group.getObjectByName("Pelvis")!;
  const cut = pants.geometry.attributes._cloth;
  for (const frame of [76, 120]) {
    actor.update(1 / 30, sampleAction("sit", frame / 30, true));
    actor.group.updateMatrixWorld(true);
    const local = actor.group.matrixWorld.clone().invert().multiply(pants.matrixWorld);
    const hip = actor.group.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3()));
    const point = new THREE.Vector3();
    let bottom = Infinity;
    for (let i = 0; i < cut.count; i++) {
      const seat = cut.getW(i) > 0.61 && cut.getW(i) < 0.715;
      if (!seat) continue;
      pants.getVertexPosition(i, point).applyMatrix4(local).sub(hip);
      const bridge = Math.abs(point.x) < 0.046 && Math.abs(point.z) < 0.085;
      if (bridge) bottom = Math.min(bottom, point.y);
    }
    expect(bottom).toBeGreaterThan(-0.126);
    expect(bottom).toBeLessThan(-0.095);
  }
  actor.dispose();
});

it("ADが踏み込んで腰をひねるとき、ズボンが左右の腿に沿ってインナーの後ろまで回る", async () => {
  const actor = await buildActor("AD");
  const layer = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  const trousers = mesh(actor.group, "StaffPants") as THREE.SkinnedMesh;
  const pelvis = actor.group.getObjectByName("Pelvis")!;
  const { attributes, index, drawRange } = layer.geometry;
  const visible = new Set(index!.array.subarray(0, drawRange.count));
  const innerLeg = [...visible].some(i => Math.abs(attributes.uv1.getX(i)) === 2 && attributes.uv1.getY(i) < 0.19);
  expect(innerLeg).toBe(false);
  // 着衣中に省く内側の三角形も戻し、描画範囲とは独立に重なり順を検証する。
  layer.geometry.setDrawRange(0, Infinity);
  for (const cloth of [layer, trousers]) (cloth.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  for (const [frame, x, y] of [
    [365, -0.056, -0.117],
    // 股下を持ち上げた後も両方の面を通るよう、腿の内縁の接線を避ける。
    [455, -0.046, -0.142],
    [455, -0.043, -0.142],
  ]) {
    actor.update(1 / 30, sampleFrame(dance, frame).actors[2]);
    actor.group.updateMatrixWorld(true);
    const from = pelvis.localToWorld(new THREE.Vector3(x, y, -0.42));
    const direction = new THREE.Vector3(0, 0, 1).transformDirection(pelvis.matrixWorld);
    const ray = new THREE.Raycaster(from, direction);
    const outside = ray.intersectObject(trousers, false)[0].distance;
    const inside = ray.intersectObject(layer, false)[0].distance;
    expect(inside - outside).toBeGreaterThan(0.005);
    expect(inside - outside).toBeLessThan(0.047);
  }
  layer.geometry.setDrawRange(0, layer.userData.dressed);
  actor.dispose();
});

it("ADの深い踏み込みで、ベルト下のポロシャツがズボンの脇から前まで覆う", async () => {
  const actor = await buildActor("AD");
  const pelvis = actor.group.getObjectByName("Pelvis")!;
  const shirt = mesh(actor.group, "StaffShirt"),
    pants = mesh(actor.group, "StaffPants");
  for (const cloth of [shirt, pants]) (cloth.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  for (const [frame, angle, y] of [
    [189, 61, -0.039],
    [364, 74, -0.027],
    [379, 42, -0.03],
  ]) {
    actor.update(1 / 30, sampleFrame(dance, frame).actors[2]);
    actor.group.updateMatrixWorld(true);
    const theta = THREE.MathUtils.degToRad(angle);
    const outward = new THREE.Vector3(Math.sin(theta), 0, Math.cos(theta));
    const point = new THREE.Vector3(0, y, 0.026).addScaledVector(outward, 0.32);
    const ray = new THREE.Raycaster(
      pelvis.localToWorld(point),
      outward.negate().transformDirection(pelvis.matrixWorld)
    );
    const gap = ray.intersectObject(pants, false)[0].distance - ray.intersectObject(shirt, false)[0].distance;
    expect(gap).toBeGreaterThan(0.002);
    expect(gap).toBeLessThan(0.024);
  }
  actor.dispose();
});

it.each(cast)("keeps both sides of the %s hem over the clothed lap", async role => {
  const actor = await buildActor(role);
  const { group } = actor;
  const crew = role === "AD";
  const jacket = mesh(group, crew ? "StaffShirt" : role === "main" ? "SuitM" : "JacketF");
  const trousers = mesh(group, crew ? "StaffPants" : role === "main" ? "Trousers" : "Skirt");
  const at = (name: string) => group.worldToLocal(group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()));
  const ray = new THREE.Raycaster();
  const below = (point: THREE.Vector3) =>
    ray.set(group.localToWorld(point), new THREE.Vector3(0, -1, 0).transformDirection(group.matrixWorld));
  const hit = (cloth: THREE.Mesh) => {
    (cloth.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    const first = ray.intersectObject(cloth, false)[0];
    return first ? group.worldToLocal(first.point).y : NaN;
  };
  expect(trousers.geometry.hasAttribute("_cloth")).toBe(true);
  const sit = sampleAction("sit", 2.8, crew);
  const air = { speed: 10, direction: 225, gusts: true };
  const probe = () => {
    group.updateMatrixWorld(true);
    const hip = at("Pelvis");
    const gaps: number[] = [];
    // 上から胸に当たると裾の貫通を見逃すので、始点は腰の高さに置く。
    for (const side of [-1, 1]) {
      for (const x of [0.068, 0.094]) {
        for (const z of crew ? [0.178, 0.195] : [0.148, 0.174]) {
          const point = hip.clone().add(new THREE.Vector3(side * x, 0.126, z));
          below(point);
          gaps.push(hit(jacket) - hit(trousers));
        }
      }
    }
    // 肘掛けは座面中心から左右251 mmより外側。横から腰を貫く
    // レイの最初の交点はスカートやズボンよりも外にある。
    for (const side of [-1, 1]) {
      for (const y of [0.018, 0.05, 0.076]) {
        const point = hip.clone().add(new THREE.Vector3(0.34 * side, y, crew ? 0.014 : -0.03));
        ray.set(group.localToWorld(point), new THREE.Vector3(-side, 0, 0).transformDirection(group.matrixWorld));
        const hem = ray.intersectObject(jacket, false)[0];
        const inner = ray.intersectObject(trousers, false)[0];
        expect(hem).toBeDefined();
        const x = group.worldToLocal(hem.point).x;
        expect(Math.abs(x)).toBeLessThan(0.251);
        if (inner) expect(inner.distance - hem.distance).toBeGreaterThan(0.0001);
      }
    }
    expect(Math.min(...gaps)).toBeGreaterThan(0.001);
    expect(Math.max(...gaps)).toBeLessThan(0.023);
    return gaps;
  };
  actor.update(0, sit);
  const still = probe();
  actor.update(0, sit);
  expect(probe()).toEqual(still);
  for (let i = 0; i < 15; i++) actor.update(1 / 30, sit, air);
  probe();
  if (!crew) {
    // 着席中の親指と、手を膝に下ろす途中の指がボトムスを突き抜けない。
    for (const time of [2.8, 1.51, 4.28]) {
      actor.update(0, sampleAction("sit", time));
      group.updateMatrixWorld(true);
      for (const side of ["L", "R"]) {
        for (const finger of ["Thumb3", "Middle3"]) {
          const point = at(finger + side);
          const from = point.clone().add(new THREE.Vector3(0, 0.32, 0));
          below(from);
          const surface = hit(trousers);
          const overLeg = Number.isFinite(surface);
          if (overLeg || time === 2.8) expect(point.y - surface).toBeGreaterThan(0.008);
        }
      }
    }
  }
  actor.dispose();
});

const dance: Choreography = JSON.parse(
  readFileSync(new URL("../../../../../public/models/news/dance.json", import.meta.url), "utf8")
);

it.each(["main", "sub"] as const)("%sが立ち上がるときに靴と椅子の前輪が重ならない", async role => {
  const actor = await buildActor(role, false);
  const studio = (await asset("news-studio")).scene;
  const index = role === "main" ? 0 : 1;
  const chair = studio.getObjectByName(index === 0 ? "ChairL" : "ChairR")!;
  const front = new THREE.Box3().setFromObject(chair, true).max.z - chair.position.z;
  const shoes = ["Outsole", "Welt", "Shoes"].map(name => mesh(actor.group, name));
  const bounds = new THREE.Box3();
  for (let frame = 18; frame <= 48; frame += 3) {
    const { position, yaw, chairZ, pose } = walkOnPose(index, frame / 30);
    actor.group.position.copy(position);
    actor.group.rotation.y = yaw;
    actor.update(1 / 30, pose);
    actor.group.updateMatrixWorld(true);
    bounds.makeEmpty();
    for (const shoe of shoes) bounds.expandByObject(shoe, true);
    expect(bounds.min.z - chairZ, `frame ${frame}`).toBeGreaterThan(front);
  }
  actor.dispose();
});

it.each(["main", "sub"] as const)("%sの歩行から踊りの最初のコマへ、両手首と足首が飛ばずにつながる", async role => {
  const actor = await buildActor(role);
  const i = role === "main" ? 0 : 1;
  const first = sampleFrame(dance, 0).actors[i];
  const previous = walkOnPose(i, walkOnSeconds - 1 / dance.fps, first);
  const { group } = actor;
  const joints = ["WristL", "WristR", "AnkleL", "AnkleR"].map(key => group.getObjectByName(key)!);
  group.position.copy(previous.position);
  group.rotation.y = previous.yaw;
  actor.update(1 / dance.fps, previous.pose);
  const from = joints.map(joint => joint.getWorldPosition(new THREE.Vector3()));
  group.position.copy(danceOrigin(i, first.dance!.entry));
  group.rotation.y = 0;
  actor.update(1 / dance.fps, first);
  for (const [j, joint] of joints.entries()) {
    const gap = joint.getWorldPosition(new THREE.Vector3()).distanceTo(from[j]);
    expect(gap, joint.name).toBeLessThan(0.012);
  }
  actor.dispose();
});

it("軽量再生でもダンスの指先、両袖口、スカートの裾は現在の関節と膝を追う", async () => {
  const full = await buildActor("sub");
  const live = await buildActor("sub");
  const pairs = ["StudioBlouse", "Skirt", "Skin"].map(name => {
    const a = mesh(full.group, name) as THREE.SkinnedMesh;
    const b = mesh(live.group, name) as THREE.SkinnedMesh;
    const { uv, _cloth: cut, position } = a.geometry.attributes;
    const indices = [];
    for (let i = 0; i < position.count; ++i) {
      const tip = name === "Skin" || (uv.getY(i) > 0.95 && (name === "Skirt" || cut.getY(i) !== 0));
      if (tip) indices.push(i);
    }
    expect(indices.length).toBeGreaterThan(50);
    return { a, b, indices };
  });
  const p = new THREE.Vector3(),
    q = new THREE.Vector3();
  for (let frame = 363; frame <= 372; ++frame) {
    const pose = sampleFrame(dance, frame).actors[1];
    live.clothClock.requested = frame % 2 ? "sample" : "follow";
    full.update(1 / 30, pose);
    live.update(1 / 30, pose);
    full.group.updateMatrixWorld(true);
    live.group.updateMatrixWorld(true);
    for (const { a, b, indices } of pairs) {
      let max = 0;
      for (const i of indices) {
        a.localToWorld(a.getVertexPosition(i, p));
        b.localToWorld(b.getVertexPosition(i, q));
        max = Math.max(max, p.distanceTo(q));
      }
      expect(max, a.name).toBeLessThan(0.0001);
    }
  }
  expect(live.clothClock.detail).toBe("follow");
  full.dispose();
  live.dispose();
});

it.each(["main", "sub"] as const)("%sの長袖は挙手時も二の腕の太さが急変せず、手首を覆う", async role => {
  const actor = await buildActor(role);
  const sleeve = mesh(actor.group, role === "sub" ? "SleeveF" : "SleeveM") as THREE.SkinnedMesh;
  const { uv, restPosition } = sleeve.geometry.attributes;
  const poseList = [
    sampleAction("stand", 0),
    sampleAction("raise", 1.4),
    sampleAction("sit", 2.8),
    sampleFrame(dance, 526).actors[role === "main" ? 0 : 1],
  ];
  for (const pose of poseList) {
    actor.update(1 / 30, pose);
    actor.group.updateMatrixWorld(true);
    for (const side of ["L", "R"]) {
      const sign = side === "L" ? 1 : -1;
      const rings = Array.from({ length: 57 }, () => [] as THREE.Vector3[]);
      for (let i = 0; i < uv.count; i++) {
        const sameArm = sign * restPosition.getX(i) > 0;
        if (!sameArm) continue;
        rings[Math.round(uv.getY(i) * 56)].push(sleeve.getVertexPosition(i, new THREE.Vector3()));
      }
      const center = (points: THREE.Vector3[]) =>
        points.reduce((v, p) => v.add(p), new THREE.Vector3()).divideScalar(points.length);
      const widths = rings.slice(10, 23).map(points => {
        const c = center(points);
        return Math.max(...points.map(p => p.distanceTo(c)));
      });
      const steps = widths.slice(2).map((r, i) => Math.abs(r - widths[i]));
      expect(Math.max(...steps)).toBeLessThan(0.0075);
      const at = (name: string) =>
        sleeve.worldToLocal(sleeve.skeleton.getBoneByName(name + side)!.getWorldPosition(new THREE.Vector3()));
      const wrist = at("Wrist");
      const axis = at("Elbow").sub(wrist).normalize();
      const cuff = center(rings[56]).sub(wrist);
      const depth = cuff.dot(axis);
      expect(depth).toBeGreaterThan(0.009);
      expect(depth).toBeLessThan(0.036);
      expect(cuff.addScaledVector(axis, -depth).length()).toBeLessThan(0.004);
    }
  }
  actor.dispose();
});

it("601コマの観測と推定を区別し、寄り引きと固定カメラを切り替えられる", () => {
  expect(dance.tracks).toHaveLength(601);
  expect(dance.fps).toBe(30);
  expect(dance.name).toEqual(["AnchorM", "AnchorF", "AD"]);
  expect(dance.details).toHaveLength(dance.tracks.length);
  for (const [i, counts] of [
    [601, 567, 503],
    [506, 490, 361],
    [159, 149, 108],
  ].entries()) {
    const rows = dance.details.map(frame => frame[i]);
    expect(rows.every(row => row.length === 24 && row.every(Number.isFinite))).toBe(true);
    expect(counts).toEqual([1, 2, 4].map(bit => rows.filter(r => (r[0] & bit) !== 0).length));
  }
  // 右腕と重なる点と脚の破線は実測に数えず、手の推定は映像と整合する場合だけ残す。
  for (const frame of [513, 524, 553, 554, 556, 598, 599, 600]) {
    const [markers] = dance.tracks[frame][3];
    expect(markers & (1 << 7), String(frame)).toBe(0);
  }
  expect(dance.details[514][2][0] & 4).toBe(0);
  for (const frame of [523, 553, 554, 555]) expect(dance.details[frame][2][0] & 4, String(frame)).toBe(4);
  const observed = [0, 0, 0];
  const camera = new THREE.PerspectiveCamera(30, 8 / 9, 0.05, 60);
  const fovs = dance.tracks.map(([optics, ...people]) => {
    people.forEach((person, index) => {
      const allFinite = person.length === 30 && person.every(Number.isFinite);
      expect(allFinite).toBe(true);
      expect(person[0] & person[29]).toBe(0);
      if (person[0]) observed[index]++;
    });
    frameCamera(camera, optics, false);
    return camera.fov;
  });
  expect(observed).toEqual([601, 536, 176]);
  expect(Math.max(...fovs) / Math.min(...fovs)).toBeGreaterThan(1.8);
  frameCamera(camera, dance.tracks[0][0], true);
  const fixed = camera.projectionMatrix.clone();
  frameCamera(camera, dance.tracks[105][0], true);
  expect(camera.projectionMatrix.equals(fixed)).toBe(true);
  const halfway = sampleFrame(dance, 217.5);
  expect(halfway.camera[2]).toBeCloseTo((dance.tracks[217][0][2] + dance.tracks[218][0][2]) / 2, 6);
  expect(sampleFrame(dance, 601)).toEqual(sampleFrame(dance, 600));
});

it("藤沢の鼻筋は目の間から前にせり出し、中ほどでも両側の斜面より高い", async () => {
  const actor = await buildActor("sub");
  // 頂点の間隔は鼻先ほど狭い。頂点数に依存しないよう圧縮後の面に直接当てる。
  const face = new THREE.Mesh(mesh(actor.group, "Face").geometry, mesh(actor.group, "Face").material);
  const ray = new THREE.Raycaster();
  const depthMm = (x: number, belowEyes: number) => {
    ray.ray.origin.set(x / 1000, (95 - belowEyes) / 1000, 0.2);
    ray.ray.direction.set(0, 0, -1);
    return ray.intersectObject(face, false)[0]!.point.z * 1000;
  };
  const root = depthMm(-1.3, 0);
  const start = depthMm(-1.5, 6);
  const end = depthMm(-2.5, 22);
  expect(end - root).toBeGreaterThan(10.5);
  expect(end - root).toBeLessThan(13);
  for (const height of [10, 14, 18]) {
    const axis = -1.35 - 0.041 * height;
    const center = depthMm(axis, height);
    const chord = THREE.MathUtils.lerp(start, end, (height - 6) / 16);
    expect(Math.abs(center - chord)).toBeLessThan(1.2);
    for (const side of [-6, 6]) {
      const relief = center - depthMm(axis + side, height);
      expect(relief).toBeGreaterThan(1.85);
      expect(relief).toBeLessThan(3.6);
    }
  }
  actor.dispose();
});

it("藤沢の鼻先は側面の突出量を保ち、正面では鼻筋から先にかけて細く絞られる", async () => {
  const actor = await buildActor("sub");
  const skin = mesh(actor.group, "Face").geometry.getAttribute("position");
  // 先端の高さだけでは、幅の広い丸い鼻と細くなった鼻を区別できない。
  const tip = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < skin.count; i++) {
    p.fromBufferAttribute(skin, i).multiplyScalar(1000);
    const nearApex = p.z > 112;
    if (nearApex) tip.expandByPoint(p);
  }
  expect(tip.max.z).toBeGreaterThan(114.5);
  expect(tip.max.z).toBeLessThan(116);
  expect(tip.max.x - tip.min.x).toBeGreaterThan(9);
  expect(tip.max.x - tip.min.x).toBeLessThan(12.5);
  actor.dispose();
});

it("藤沢の鼻下からあご先までの長さを保ち、あご裏が喉に向かって上がる", async () => {
  const actor = await buildActor("sub");
  const skin = mesh(actor.group, "Face").geometry.getAttribute("position");
  // 圧縮時に頂点順が変わるため、頭部の正中から左右8mm以内を奥行きごとに測る。
  const bottomMm = (near: number, far: number) => {
    let bottom = Infinity;
    for (let i = 0; i < skin.count; i++) {
      const depth = skin.getZ(i) * 1000;
      const inSection = Math.abs(skin.getX(i)) < 0.008 && depth >= near && depth <= far;
      if (inSection) bottom = Math.min(bottom, skin.getY(i) * 1000);
    }
    return bottom;
  };
  const noseBase = bottomMm(108, 125);
  const chin = bottomMm(76, 96);
  const throat = bottomMm(54, 64);
  expect(noseBase - chin).toBeGreaterThan(56);
  expect(noseBase - chin).toBeLessThan(67);
  expect(throat - chin).toBeGreaterThan(0.5);
  expect(throat - chin).toBeLessThan(10);
  actor.dispose();
});

it("藤沢が唇をすぼめたとき口角と頬の間に急な段差を作らない", async () => {
  const actor = await buildActor("sub");
  const face = mesh(actor.group, "Face");
  const { index, attributes, morphAttributes } = face.geometry;
  const rest = attributes.position;
  const round = morphAttributes.position![face.morphTargetDictionary!.Round];
  const triangles = index!;
  const center = new THREE.Vector3();
  const stepMm: number[] = [];
  // 口角の色は照明に依存するため、黒い点を作っていた三角形内の変位差を検査する。
  for (let i = 0; i < triangles.count; i += 3) {
    const vertices = [triangles.getX(i), triangles.getX(i + 1), triangles.getX(i + 2)];
    center.set(0, 0, 0);
    for (const id of vertices) {
      center.x += rest.getX(id);
      center.y += rest.getY(id);
      center.z += rest.getZ(id);
    }
    center.multiplyScalar(1000 / 3);
    const atCorner = Math.abs(Math.abs(center.x) - 22) < 7 && Math.abs(center.y - 35) < 7 && center.z > 85;
    if (!atCorner) continue;
    const depth = vertices.map(id => round.getZ(id));
    stepMm.push((Math.max(...depth) - Math.min(...depth)) * 1000);
  }
  expect(stepMm.length).toBeGreaterThan(100);
  expect(Math.max(...stepMm)).toBeLessThan(3);
  actor.dispose();
});

it("藤沢が笑っても下の歯茎が頬を突き抜けず、口形と眉を独立して切り替えられる", async () => {
  const actor = await buildActor("sub");
  actor.update(0, sampleAction("tpose", 0));
  const { group } = actor;
  const head = group.getObjectByName("AnchorF_Head") as NewsHead;
  const face = mesh(group, "Face");
  const teeth = mesh(group, "MouthInner");
  const targets = face.morphTargetDictionary!;
  const weights = face.morphTargetInfluences!;
  head.setExpression(0.26, 0, 0, { lips: 0.9, brows: -0.7 });
  expect(weights[targets.Round]).toBeCloseTo(0.9);
  expect(weights[targets.Focus]).toBeCloseTo(0.7);
  head.setExpression(0.31, 0.5, 0, { lips: -0.82, brows: 0.57 });
  expect(weights[targets.Round]).toBe(0);
  expect(weights[targets.Wide]).toBeCloseTo(0.82);
  expect(weights[targets.Focus]).toBe(0);
  expect(weights[targets.Brow]).toBeCloseTo(0.57);
  head.setExpression(0.12, 0, 0.92);
  group.updateMatrixWorld(true);
  const direction = new THREE.Vector3(0, 0, -1).transformDirection(head.matrixWorld);
  for (const x of [-0.025, -0.021, 0.021, 0.025]) {
    for (const y of [0.011, 0.013, 0.015, 0.018]) {
      const origin = head.localToWorld(new THREE.Vector3(x, y, 0.18));
      const ray = new THREE.Raycaster(origin, direction);
      const hits = ray.intersectObjects([face, teeth], false);
      expect(hits[0]?.object === face).toBe(true);
    }
  }
  head.setExpression(0, 0);
  expect(weights.every(w => w === 0)).toBe(true);
  actor.dispose();
});

it("まばたきは速く閉じてゆっくり開き、表情のループ境界で口と眉が跳ねない", () => {
  expect(blinkWeight(0.07)).toBe(1);
  expect(blinkWeight(0.11)).toBeGreaterThan(blinkWeight(0.03));
  expect(blinkWeight(0.224)).toBe(0);
  expect(sampleExpression("reel", reelSeconds)).toEqual(sampleExpression("reel", 0));
  expect(sampleExpression("reel", 0.31).articulation.cheek).toBeGreaterThan(0);
  expect(sampleExpression("reel", 0.31).smile).toBe(0);
  const smile = sampleExpression("smile", 0);
  expect(sampleExpression("smile", 0, 0.5).smile).toBeCloseTo(smile.smile / 2);
  expect(sampleExpression("soft", 0).jaw).toBe(0);
  expect(sampleExpression("laugh", 0).jaw).toBeGreaterThan(smile.jaw);
});

it.for(cast)("%sの同じダンスのコマに放送中のまばたきを重ねない", async (role, { onTestFinished }) => {
  const actor = await buildActor(role);
  onTestFinished(() => actor.dispose());
  const actorIndex = cast.indexOf(role);
  const face = mesh(actor.group, "Face");
  const blink = face.morphTargetDictionary!.Blink;
  const lid = () => face.morphTargetInfluences![blink];
  const pose = sampleFrame(dance, 513).actors[actorIndex];
  const recorded = pose.dance!.expression[1];
  actor.update(0, pose);
  expect(lid()).toBeCloseTo(recorded);
  const firstBlink = { main: 1.51, sub: 2.67, AD: 2.95 };
  actor.update(firstBlink[role], sampleAction("stand", 0));
  actor.update(0.07, pose);
  expect(lid()).toBeCloseTo(recorded);
  actor.update(0, sampleAction("stand", 0));
  expect(lid()).toBeCloseTo(1);
});

it.each(cast)("%sの笑顔は瞬きでも口角と歯列を保ち、閉口と閉眼の指定を優先する", async role => {
  const actor = await buildActor(role);
  const index = cast.indexOf(role);
  const head = actor.group.getObjectByName(dance.name[index] + "_Head") as NewsHead;
  const face = mesh(actor.group, "Face");
  const targets = face.morphTargetDictionary!;
  const weights = face.morphTargetInfluences!;
  const { jaw, smile, articulation } = sampleExpression("laugh", 0);
  head.setExpression(jaw, 0, smile, articulation);
  const cheek = weights[targets.Cheek];
  expect(cheek).toBeGreaterThan(0.8);
  for (const closure of [0.25, 0.5, 0.75, 1]) {
    head.setExpression(jaw, closure, smile, articulation);
    head.setGaze(0, -1.4);
    expect(weights[targets.Blink]).toBeCloseTo(closure);
    expect(weights[targets.Alert] + weights[targets.Blink]).toBeLessThanOrEqual(1);
    expect(weights[targets.Cheek]).toBeGreaterThan(0.9 * cheek);
    expect(weights[targets.Smile]).toBe(smile);
    expect(weights[targets.Speech]).toBe(jaw);
    for (const part of ["MouthInner", "Teeth", "Cornea"]) {
      expect(mesh(actor.group, part).morphTargetInfluences).toEqual(weights);
    }
  }
  expect(weights[targets.Alert]).toBe(0);
  expect(weights[targets.Tighten]).toBe(0);
  head.setGaze(0, 1.4);
  head.setExpression(0, 0, 0, { reveal: 1, alert: 1 });
  expect(weights[targets.Reveal]).toBe(0);
  expect(weights[targets.Blink]).toBeGreaterThan(0);
  const down = weights.slice();
  head.setGaze(0, 1.4);
  expect(weights).toEqual(down);
  head.setGaze(0, 0);
  head.setExpression(0, 0);
  expect(weights.every(w => w === 0)).toBe(true);
  actor.dispose();
});

it("杉浦のスーツとシャツは挙手・着席・ダンスでも袖口の返しが潰れず、末端まで地の目が続く", async () => {
  const actor = await buildActor("main");
  const jacket = mesh(actor.group, "SleeveM") as THREE.SkinnedMesh;
  const cuff = mesh(actor.group, "Shirt") as THREE.SkinnedMesh;
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const opening = (garment: THREE.SkinnedMesh, side: number) => {
    const { _cloth: cut, restPosition: rest } = garment.geometry.attributes;
    const ids = Array.from({ length: cut.count }, (_, i) => i).filter(i => {
      const outside = rest.getX(i) * side < 0 || Math.abs(cut.getX(i)) > 0.0001;
      if (outside) return false;
      return garment === cuff ? cut.getZ(i) === 4 && cut.getY(i) > 0.99 : cut.getW(i) < 0.018;
    });
    return ids.sort((a, b) => cut.getW(b) - cut.getW(a));
  };
  const distance = (garment: THREE.SkinnedMesh, a: number, b: number) =>
    garment.getVertexPosition(a, p).distanceTo(garment.getVertexPosition(b, q));
  for (const side of [-1, 1]) {
    const [previous, edge, lining] = opening(jacket, side);
    const [, , cotton, fold] = opening(cuff, side);
    const cut = jacket.geometry.attributes._cloth;
    const warp = cut.getY(edge) - cut.getY(previous);
    expect(warp).toBeGreaterThan(0.008);
    expect(warp).toBeLessThan(0.012);
    for (const pose of [
      sampleAction("stand", 1.3),
      sampleAction("sit", 2.8),
      sampleAction("raise", 1.35),
      sampleFrame(dance, 260).actors[0],
    ]) {
      actor.update(0, pose);
      actor.group.updateMatrixWorld(true);
      const lip = distance(jacket, edge, lining);
      expect(lip).toBeGreaterThan(0.001);
      expect(lip).toBeLessThan(0.003);
      const depth = distance(cuff, cotton, fold);
      expect(depth).toBeGreaterThan(0.003);
      expect(depth).toBeLessThan(0.016);
    }
  }
  actor.dispose();
});

it("杉浦の肩山が立位と着席でインナーを覆い、上腕から盛り上がりすぎない", async () => {
  const actor = await buildActor("main");
  const sleeve = mesh(actor.group, "SleeveM") as THREE.SkinnedMesh;
  const jacket = mesh(actor.group, "SuitM") as THREE.SkinnedMesh;
  const layer = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  const torso = sleeve.skeleton.getBoneByName("Torso")!;
  const p = new THREE.Vector3();
  function peak(part: THREE.SkinnedMesh, side: number, start = 0.164, end = 0.198) {
    const local = torso.matrixWorld.clone().invert().multiply(part.matrixWorld);
    let highest = -Infinity;
    for (let i = 0; i < part.geometry.attributes.position.count; i++) {
      part.getVertexPosition(i, p).applyMatrix4(local);
      const overArm = side * p.x > start && side * p.x < end;
      if (overArm) highest = Math.max(highest, p.y);
    }
    return highest;
  }
  for (const action of ["stand", "sit"] as const) {
    actor.update(0, sampleAction(action, 2.8));
    actor.group.updateMatrixWorld(true);
    for (const side of [-1, 1]) {
      const join = peak(sleeve, side, 0.115, 0.133) - peak(jacket, side, 0.115, 0.133);
      expect(Math.abs(join)).toBeLessThan(0.0038);
      const rise = peak(sleeve, side) - peak(layer, side);
      expect(rise).toBeGreaterThan(0.001);
      expect(rise).toBeLessThan(0.018);
    }
  }
  actor.dispose();
});

it.each(["main", "AD"] as const)("%sの水平挙上で鎖骨から袖山に向かう両肩の輪郭に谷ができない", async role => {
  const actor = await buildActor(role);
  const crew = role === "AD";
  actor.update(1 / 30, sampleAction("tpose", 0, crew));
  actor.group.updateMatrixWorld(true);
  const sleeve = mesh(actor.group, crew ? "StaffSleeve" : "SleeveM") as THREE.SkinnedMesh;
  const torso = sleeve.skeleton.getBoneByName("Torso")!;
  const local = torso.matrixWorld.clone().invert().multiply(sleeve.matrixWorld);
  const { uv, restPosition } = sleeve.geometry.attributes;
  const point = new THREE.Vector3();
  for (const side of [-1, 1]) {
    const heights = new Array<number>(12).fill(-Infinity);
    for (let i = 0; i < uv.count; i++) {
      const ring = Math.round(uv.getY(i) * (crew ? 21 : 56));
      const outside = side * restPosition.getX(i) < 0 || ring >= heights.length;
      if (outside) continue;
      sleeve.getVertexPosition(i, point).applyMatrix4(local);
      heights[ring] = Math.max(heights[ring], point.y);
    }
    const exposed = heights.slice(2);
    expect(Math.min(...exposed)).toBeGreaterThan(0.054);
    expect(Math.max(...exposed) - Math.min(...exposed)).toBeLessThan(0.009);
  }
  actor.dispose();
});

it.each(["main", "sub"] as const)("%sはカンペを両側から挟み、離した後に元の手の動きへ戻る", async role => {
  const actor = await buildActor(role);
  const group = actor.group;
  const card = group.getObjectByName(group.name + "_Card")!;
  const skin = mesh(group, "Skin") as THREE.SkinnedMesh;
  const binding = skin.geometry.attributes.uv1;
  const hand = Array.from({ length: binding.count }, (_, i) => i).filter(i => binding.getX(i) !== 0);
  const raised = sampleAction("raise", 1.35);
  actor.update(0, raised);
  group.updateMatrixWorld(true);
  const wrist = group.getObjectByName("WristL")!;
  const start = wrist.matrixWorld.clone();
  expect(card.visible).toBe(false);
  const point = new THREE.Vector3();
  for (const t of [0, 0.54, 1.36, 2.44, 2.99]) {
    actor.update(0, sampleAction("cue", t));
    group.updateMatrixWorld(true);
    expect(card.visible).toBe(true);
    const local = card.matrixWorld.clone().invert().multiply(skin.matrixWorld);
    const gaps = new Array<number>(10).fill(Infinity);
    for (const i of hand) {
      skin.getVertexPosition(i, point).applyMatrix4(local);
      const outside = Math.abs(point.x) > 0.2 || Math.abs(point.y) > 0.15;
      if (outside) continue;
      const id = Math.round(binding.getX(i));
      const finger = Math.floor((Math.abs(id) - 1) / 3);
      const index = (id > 0 ? 5 : 0) + finger;
      const gap = finger === 0 ? -0.0155 - point.z : point.z;
      gaps[index] = Math.min(gaps[index], gap);
    }
    expect(Math.min(...gaps)).toBeGreaterThan(-0.0003);
    expect(Math.max(...gaps)).toBeLessThan(0.001);
  }
  actor.update(0, raised);
  group.updateMatrixWorld(true);
  expect(card.visible).toBe(false);
  expect(wrist.matrixWorld.elements).toEqual(start.elements);
  actor.dispose();
});

it("藤沢が原稿に手を置くと、肩線が下がり、肘まわりの余った布が寄る", async () => {
  const actor = await buildActor("sub");
  const blouse = mesh(actor.group, "StudioBlouse") as THREE.SkinnedMesh;
  const { _cloth: cut, uv } = blouse.geometry.attributes;
  const torso = blouse.skeleton.getBoneByName("Torso")!;
  const p = new THREE.Vector3();
  for (const action of ["program", "read", "turn"] as const) {
    actor.update(1 / 30, sampleAction(action, 1.4));
    actor.group.updateMatrixWorld(true);
    const local = torso.matrixWorld.clone().invert().multiply(blouse.matrixWorld);
    for (const side of [-1, 1]) {
      const ring: THREE.Vector3[] = [];
      const center = new THREE.Vector3();
      let neck = -Infinity;
      let shoulder = -Infinity;
      for (let i = 0; i < cut.count; i++) {
        const row = Math.round(uv.getY(i) * 56);
        const cap = cut.getY(i) === side && cut.getW(i) < -0.995 && row >= 4 && row <= 8;
        const elbow = cut.getY(i) === side && row === 32;
        const panel = cut.getY(i) === 0;
        const outside = !cap && !panel && !elbow;
        if (outside) continue;
        blouse.getVertexPosition(i, p).applyMatrix4(local);
        const inside = panel && p.x * side >= 0.08 && p.x * side < 0.09;
        if (inside) neck = Math.max(neck, p.y);
        if (cap) shoulder = Math.max(shoulder, p.y);
        if (elbow) {
          ring.push(p.clone());
          center.add(p);
        }
      }
      const fall = neck - shoulder;
      expect(fall).toBeGreaterThan(0.008);
      expect(fall).toBeLessThan(0.022);
      center.divideScalar(ring.length);
      const radius = ring.reduce((sum, point) => sum + point.distanceTo(center), 0) / ring.length;
      expect(radius).toBeGreaterThan(0.046);
      expect(radius).toBeLessThan(0.0545);
    }
  }
  actor.dispose();
});

it("藤沢の袖山は着席しても小さなひだが残り、水平に伸ばしても先が尖らない", async () => {
  const actor = await buildActor("sub");
  const { position, _cloth: cut, uv } = mesh(actor.group, "StudioBlouse").geometry.attributes;
  for (const pose of ["program", "tpose"] as const) {
    actor.update(1 / 30, sampleAction(pose, 1.24));
    for (const side of [-1, 1]) {
      const heights: number[] = [];
      for (let i = 0; i < cut.count; ++i) {
        // 腕の真上を通る地の目に沿って、身頃から袖への折り返しを測る。
        const crown = cut.getY(i) === side && cut.getW(i) < -0.9995;
        if (!crown) continue;
        heights[Math.round(uv.getY(i) * 56)] = position.getY(i);
      }
      const rise = Math.max(...heights.slice(4, 9)) - heights[3];
      const extended = pose === "tpose";
      expect(rise).toBeGreaterThan(extended ? 0.006 : 0.0015);
      expect(rise).toBeLessThan(extended ? 0.016 : 0.0065);
      for (let i = 4; i <= 9; ++i) expect(heights[i] - heights[i - 1]).toBeLessThan(0.008);
    }
  }
});

it("藤沢が腕を水平に張ると袖山の端が薄い弧を描いて地布の上に返る", async () => {
  const actor = await buildActor("sub");
  const blouse = mesh(actor.group, "StudioBlouse") as THREE.SkinnedMesh;
  const { _cloth: cut, uv } = blouse.geometry.attributes;
  actor.update(1 / 30, sampleAction("tpose", 1.24));
  actor.group.updateMatrixWorld(true);
  for (const side of [-1, 1]) {
    const arc = new Map<number, THREE.Vector3[]>();
    for (let i = 0; i < cut.count; ++i) {
      const crown = cut.getY(i) === side && cut.getW(i) < -0.87;
      if (!crown) continue;
      const angle = Math.round(uv.getX(i) * 72);
      const row = Math.round(uv.getY(i) * 56);
      const points: THREE.Vector3[] = arc.get(angle) ?? [];
      points[row] = blouse.getVertexPosition(i, new THREE.Vector3());
      arc.set(angle, points);
    }
    // 上からの高さだけでは、身頃から上腕までを丸く膨らませた形も合格する。
    const returns: number[] = [];
    for (const p of arc.values()) {
      const rise = p[7].y - p[10].y;
      expect(rise).toBeGreaterThan(0.003);
      expect(rise).toBeLessThan(0.0105);
      returns.push(side * (p[9].x - p[10].x));
    }
    expect(arc.size).toBeGreaterThan(9);
    const mean = returns.reduce((sum, dx) => sum + dx, 0) / returns.length;
    expect(mean).toBeGreaterThan(0.0004);
    expect(mean).toBeLessThan(0.0038);
  }
  actor.dispose();
});

it("藤沢のブラウスは腕を上げた側の袖ぐりにだけ張りじわが出て、下ろすと元に戻る", async () => {
  const actor = await buildActor("sub");
  const { sleeveFold, uv, _cloth: cut } = mesh(actor.group, "StudioBlouse").geometry.attributes;
  const shade = (action: "raise" | "tpose" | "program") => {
    actor.update(1 / 30, sampleAction(action, 1.3));
    const depth = [0, 0];
    let outside = 0;
    for (let i = 0; i < sleeveFold.count; i++) {
      const row = Math.round(uv.getY(i) * 56);
      const side = cut.getY(i);
      const crease = Math.abs(sleeveFold.getX(i));
      const underarm = side !== 0 && row > 2 && row < 14;
      if (!underarm) {
        outside = Math.max(outside, crease);
        continue;
      }
      const arm = side < 0 ? 0 : 1;
      depth[arm] = Math.max(depth[arm], crease);
    }
    expect(outside).toBe(0);
    return depth;
  };
  const seated = shade("program");
  const raised = shade("raise");
  expect(Math.max(...raised)).toBeGreaterThan(0.5);
  expect(Math.min(...raised)).toBeLessThan(0.12);
  expect(Math.min(...shade("tpose"))).toBeGreaterThan(0.4);
  expect(shade("program")).toEqual(seated);
  actor.dispose();
});

it("藤沢が片肩をすくめると袖山が鎖骨を追い、落ちた肩との間で布にゆとりが残る", async () => {
  const actor = await buildActor("sub");
  const blouse = mesh(actor.group, "StudioBlouse") as THREE.SkinnedMesh;
  const { uv, _cloth: cut } = blouse.geometry.attributes;
  const torso = blouse.skeleton.getBoneByName("Torso")!;
  const pose = sampleFrame(dance, 427).actors[1];
  const movement = pose.dance!;
  const point = new THREE.Vector3();
  for (const side of [-1, 1]) {
    const joint = blouse.skeleton.getBoneByName(side > 0 ? "ShoulderL" : "ShoulderR")!;
    // 体幹ごとの回転を除き、腕の目標を同じにして鎖骨の傾きを反転する。
    const measure = (tilt: number) => {
      actor.update(0, { ...pose, dance: { ...movement, shoulders: movement.sway + side * tilt } });
      actor.group.updateMatrixWorld(true);
      const local = torso.matrixWorld.clone().invert().multiply(blouse.matrixWorld);
      const heights: number[] = [];
      for (let i = 0; i < cut.count; ++i) {
        const row = Math.round(uv.getY(i) * 56);
        const crown = cut.getY(i) === side && cut.getW(i) < -0.91 && row >= 3 && row <= 7;
        if (!crown) continue;
        heights.push(blouse.getVertexPosition(i, point).applyMatrix4(local).y);
      }
      const shoulder = torso.worldToLocal(joint.getWorldPosition(point)).y;
      const sleeve = heights.reduce((sum, y) => sum + y, 0) / heights.length;
      return { shoulder, sleeve };
    };
    const low = measure(-0.225),
      high = measure(0.225);
    const travel = (high.sleeve - low.sleeve) / (high.shoulder - low.shoulder);
    expect(travel).toBeGreaterThan(0.37);
    expect(travel).toBeLessThan(0.72);
  }
  actor.dispose();
});

it("藤沢のTポーズでは袖口を手首に合わせ、後ろ中心の裾だけを開ける", async () => {
  const actor = await buildActor("sub");
  const { group } = actor;
  actor.update(1 / 30, sampleAction("tpose", 0));
  group.updateMatrixWorld(true);
  const joint = (name: string) =>
    group.worldToLocal(group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()));
  const sleeve = mesh(group, "StudioBlouse") as THREE.SkinnedMesh;
  const top = sleeve.parent!.children.filter(m => m.userData.garment === "StudioTop");
  expect(top).toHaveLength(1);
  expect(top[0]).toBe(sleeve);
  expect(sleeve).toBeInstanceOf(THREE.SkinnedMesh);
  expect(connected(sleeve.geometry)).toBe(true);
  expect(mesh(group, "JacketF").visible).toBe(false);
  expect(mesh(group, "Blouse").visible).toBe(false);
  expect(sleeve.visible).toBe(true);
  const { uv, _cloth: cut } = sleeve.geometry.attributes;
  for (const side of ["R", "L"]) {
    const wrist = joint("Wrist" + side);
    expect(Math.abs(wrist.y - joint("Shoulder" + side).y)).toBeLessThan(0.01);
    expect(Math.abs(joint("Middle3" + side).x)).toBeGreaterThan(0.73);
    const elbow = new THREE.Box3();
    const forearm = new THREE.Box3();
    let radius = 0;
    for (let i = 0; i < uv.count; i++) {
      const row = Math.round(uv.getY(i) * 56);
      const sample = (row === 32 || row === 44 || row === 54) && cut.getY(i) * wrist.x > 0;
      if (!sample) continue;
      const point = group.worldToLocal(sleeve.localToWorld(sleeve.getVertexPosition(i, new THREE.Vector3())));
      const atElbow = row === 32;
      const atForearm = row === 44;
      if (atElbow) elbow.expandByPoint(point);
      else if (atForearm) forearm.expandByPoint(point);
      else radius = Math.max(radius, point.distanceTo(wrist));
    }
    // 水平な腕では肘下に布がたわみ、袖口へ向かって下辺が上がる。
    const span = elbow.getSize(new THREE.Vector3());
    expect(span.y).toBeGreaterThan(1.18 * span.z);
    expect(forearm.min.y - elbow.min.y).toBeGreaterThan(0.025);
    expect(Math.abs(forearm.max.y - elbow.max.y)).toBeLessThan(0.012);
    expect(radius).toBeGreaterThan(0.031);
    expect(radius).toBeLessThan(0.068);
  }
  const skirt = mesh(group, "Skirt");
  const seam = skirt.geometry.attributes.uv;
  const back = Array.from({ length: seam.count }, (_, i) => i).filter(i => Math.abs(seam.getX(i) - 0.5) < 0.0001);
  const hem = back.filter(i => seam.getY(i) > 0.999).map(i => skirt.geometry.attributes.position.getX(i));
  expect(connected(skirt.geometry)).toBe(true);
  expect(back.filter(i => seam.getY(i) < 0.001)).toHaveLength(1);
  expect(Math.max(...hem) - Math.min(...hem)).toBeGreaterThan(0.02);
  expect(minimumClearance(sleeve)).toBeGreaterThan(-0.00001);
  actor.dispose();
});

it("藤沢の身頃と両袖が世界座標で下がり、腕から身頃に張力が伝わる", async () => {
  const actor = await buildActor("sub");
  const top = mesh(actor.group, "StudioBlouse");
  const { uv, _cloth: cut, restPosition: rest, _contact: contact } = top.geometry.attributes;
  // 呼吸と挙手のポーズ補正を除外し、圧縮後の同じ型紙で重力の向きだけ変える。
  function sag(angle: number, armAngle = 0) {
    const body = new THREE.Group();
    body.rotation.z = angle;
    const shoulder = new THREE.Bone();
    shoulder.name = "ShoulderL";
    shoulder.rotation.z = armAngle;
    const geometry = new THREE.BufferGeometry();
    geometry
      .setAttribute("position", rest)
      .setAttribute("uv", uv)
      .setAttribute("_cloth", cut)
      .setAttribute("_contact", contact);
    const panel = new THREE.Mesh(geometry, shader());
    panel.name = "StudioBlouse";
    body.add(shoulder, panel);
    const dynamics = new NewsDynamics("AnchorF", body, new THREE.Group());
    for (let i = 0; i < 12; i++) dynamics.update(1 / 30, 0);
    expect(minimumClearance(panel)).toBeGreaterThan(-0.000001);
    const { position } = geometry.attributes;
    const dy = Array.from({ length: cut.count }, (_, i) => (position.getY(i) - rest.getY(i)) * Math.cos(angle));
    geometry.dispose();
    panel.material.dispose();
    return dy;
  }
  const down = sag(0),
    up = sag(Math.PI),
    tilted = sag(0, 1.2);
  const ids = Array.from({ length: cut.count }, (_, i) => i);
  for (const side of [-1, 0, 1]) {
    const free = ids.filter(
      i =>
        cut.getY(i) === side &&
        (side === 0 ? rest.getY(i) > 0.815 && rest.getY(i) < 0.96 : uv.getY(i) > 0.28 && uv.getY(i) < 0.75)
    );
    expect(free.length).toBeGreaterThan(500);
    for (const samples of [down, up]) {
      const mean = free.reduce((sum, i) => sum + samples[i], 0) / free.length;
      expect(mean).toBeLessThan(-0.001);
    }
  }
  const flank = ids.filter(i => cut.getY(i) === 0 && rest.getX(i) > 0.1 && rest.getY(i) > 0.88);
  expect(Math.max(...flank.map(i => Math.abs(down[i] - tilted[i])))).toBeGreaterThan(0.0001);
  actor.dispose();
});

it("藤沢の身頃は10 m/sの横風で胸・背中が浮き、突風に応じて脇と腰上のひだが動く", { timeout: 15000 }, async () => {
  // 同じ時刻の無風時との差を測る。呼吸や肩の上げ下げによる変位を含めない。
  const calm = await buildActor("sub");
  const actor = await buildActor("sub");
  const top = mesh(actor.group, "StudioBlouse") as THREE.SkinnedMesh;
  const { position, _cloth: cut, restPosition: rest } = top.geometry.attributes;
  const neutral = mesh(calm.group, "StudioBlouse").geometry.getAttribute("position");
  const pose = sampleAction("tpose", 0);
  const panel = Array.from({ length: rest.count }, (_, i) => i).filter(i => cut.getY(i) === 0);
  const fixed = panel.filter(i => rest.getY(i) > 1.05 || rest.getY(i) < 0.75);
  const loose = panel.filter(i => rest.getY(i) > 0.85 && rest.getY(i) < 0.98 && Math.abs(rest.getX(i)) < 0.09);
  const regions = [
    loose.filter(i => rest.getZ(i) > 0),
    loose.filter(i => rest.getZ(i) < 0),
    panel.filter(i => rest.getX(i) > 0.11 && rest.getY(i) > 0.84 && rest.getY(i) < 0.96),
    panel.filter(i => rest.getX(i) > 0.06 && rest.getY(i) > 0.79 && rest.getY(i) < 0.83),
  ];
  const extent = (i: number, j: number) => {
    const dx = position.getX(i) - neutral.getX(i);
    const dz = position.getZ(i) - neutral.getZ(i);
    return j === 0 ? dz : j === 1 ? -dz : dx;
  };
  function advance(gusts: boolean) {
    actor.update(1 / 15, pose, { speed: 10, direction: 0, gusts });
    calm.update(1 / 15, pose);
    expect(minimumClearance(top)).toBeGreaterThan(-1e-6);
    const delta = (i: number) =>
      new THREE.Vector3()
        .fromBufferAttribute(position, i)
        .distanceTo(new THREE.Vector3().fromBufferAttribute(neutral, i));
    expect(Math.max(...fixed.map(delta))).toBeLessThan(1e-6);
    expect(Math.max(...panel.map(delta))).toBeLessThan(0.04);
    return regions.map((ids, j) => ids.reduce((sum, i) => sum + extent(i, j), 0) / ids.length);
  }
  const steady = Array.from({ length: 6 }, () => advance(false)).at(-1)!;
  const gusts = Array.from({ length: 10 }, () => advance(true));
  const body = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  actor.group.updateMatrixWorld(true);
  checkTorsoClearance(body, top);
  for (const [j, mean] of steady.entries()) {
    expect(mean).toBeGreaterThan(0.002);
    const displacement = gusts.map(values => values[j]);
    expect(Math.max(...displacement) - Math.min(...displacement)).toBeGreaterThan(0.001);
  }
  for (const direction of [90, 180, 270]) {
    for (let i = 0; i < 6; i++) actor.update(1 / 15, pose, { speed: 10, direction, gusts: true });
    actor.group.updateMatrixWorld(true);
    checkTorsoClearance(body, top);
  }
  actor.dispose();
  calm.dispose();
});

it("藤沢の身頃と両袖が風下へ動き、袖口と腰は固定される", { timeout: 15000 }, async () => {
  const actor = await buildActor("sub");
  const top = mesh(actor.group, "StudioBlouse") as THREE.SkinnedMesh;
  const { uv, _cloth: cut, position, restPosition: rest, simulatedPosition: cloth } = top.geometry.attributes;
  const pose = sampleAction("tpose", 0);
  const regions = [0, -1, 1].map(side => {
    const ids = Array.from({ length: cut.count }, (_, i) => i).filter(i => cut.getY(i) === side);
    const loose = ids.filter(i =>
      side === 0 ? rest.getY(i) > 0.815 && rest.getY(i) < 0.96 : uv.getY(i) > 0.28 && uv.getY(i) < 0.75
    );
    const pinned = ids.filter(i => (side === 0 ? rest.getY(i) < 0.74 : uv.getY(i) > 0.999));
    expect(pinned.length).toBeGreaterThan(50);
    return { loose, pinned };
  });
  function sample(speed: number, direction: number) {
    for (let i = 0; i < 10; i++) actor.update(1 / 30, pose, { speed, direction, gusts: false });
    actor.group.updateMatrixWorld(true);
    expect(minimumClearance(top)).toBeGreaterThan(-0.000001);
    return regions.map(({ loose, pinned }) => {
      const delta = (i: number) =>
        new THREE.Vector3().fromBufferAttribute(cloth, i).distanceTo(new THREE.Vector3().fromBufferAttribute(rest, i));
      expect(Math.max(...pinned.map(delta))).toBeLessThan(1e-6);
      const center = new THREE.Vector3();
      for (const i of loose) center.add(new THREE.Vector3().fromBufferAttribute(position, i));
      return top.localToWorld(center.divideScalar(loose.length)).z;
    });
  }
  const calm = sample(0, 0);
  const windy = sample(9, 270);
  const reverse = sample(9, 90);
  for (const [j, z] of calm.entries()) {
    expect(windy[j] - z).toBeGreaterThan(0.002);
    expect(reverse[j] - z).toBeLessThan(-0.002);
  }
  actor.dispose();
});

it("藤沢の袖付けは挙手や着席で隙間が生じず腕と手首を包む", async () => {
  const actor = await buildActor("sub");
  const top = mesh(actor.group, "StudioBlouse") as THREE.SkinnedMesh;
  const skin = mesh(actor.group, "Skin");
  (skin.material as THREE.Material).side = THREE.DoubleSide;
  // 同じ姿勢で手首を一周するレイを通すので、変形済みの肌を一度だけ評価する。
  const surface = new THREE.Mesh(skin.geometry.clone(), skin.material);
  const pointsOnSkin = surface.geometry.attributes.position;
  const sample = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const { uv, _cloth: cut } = top.geometry.attributes;
  for (const pose of [
    sampleAction("tpose", 0),
    sampleAction("raise", 1.4),
    sampleAction("sit", 2.8),
    sampleFrame(dance, 526).actors[1],
    sampleFrame(dance, 600).actors[1],
  ]) {
    actor.update(1 / 30, pose);
    actor.group.updateMatrixWorld(true);
    for (let i = 0; i < pointsOnSkin.count; i++) {
      skin.localToWorld(skin.getVertexPosition(i, sample));
      pointsOnSkin.setXYZ(i, sample.x, sample.y, sample.z);
    }
    surface.geometry.computeBoundingSphere();
    surface.geometry.computeBoundingBox();
    for (const side of ["L", "R"]) {
      const sign = side === "L" ? 1 : -1;
      const points = Array.from({ length: 57 }, () => [] as THREE.Vector3[]);
      for (let i = 0; i < cut.count; i++) {
        const other = cut.getY(i) !== sign;
        if (other) continue;
        points[Math.round(uv.getY(i) * 56)][Math.round(uv.getX(i) * 72)] = top.getVertexPosition(
          i,
          new THREE.Vector3()
        );
      }
      const joint = (name: string) =>
        top.worldToLocal(top.skeleton.getBoneByName(name + side)!.getWorldPosition(new THREE.Vector3()));
      const wrist = joint("Wrist"),
        elbow = joint("Elbow"),
        shoulder = joint("Shoulder");
      const axis = elbow.clone().sub(wrist).normalize();
      const center = (i: number) => points[i].reduce((v, p) => v.add(p), new THREE.Vector3()).divideScalar(72);
      const cuff = center(54).sub(wrist);
      const depth = cuff.dot(axis);
      expect(points.every(ring => ring.length === 72)).toBe(true);
      expect(depth).toBeGreaterThan(0.042);
      expect(depth).toBeLessThan(0.066);
      expect(cuff.addScaledVector(axis, -depth).length()).toBeLessThan(0.004);
      // 袖口をのぞき込んでも首の切れ端が見えないよう、返しの奥は前腕に接する。
      const facing = top.localToWorld(center(56));
      for (let j = 0; j < 72; j += 6) {
        const edge = top.localToWorld(points[56][j].clone());
        ray.set(facing, edge.clone().sub(facing).normalize());
        const skinRadius = ray.intersectObject(surface, false)[0]?.distance ?? NaN;
        const overlap = skinRadius - edge.distanceTo(facing);
        expect(overlap).toBeGreaterThanOrEqual(0);
        expect(overlap).toBeLessThan(0.005);
      }
      let longest = 0;
      for (let i = 0; i < 14; i++)
        for (const [j, p] of points[i].entries()) longest = Math.max(longest, p.distanceTo(points[i + 1][j]));
      expect(longest).toBeLessThan(0.022);
      for (const i of [18, 24, 32, 40, 46]) {
        const line = i < 32 ? new THREE.Line3(shoulder, elbow) : new THREE.Line3(elbow, wrist);
        const distances = points[i].map(p => line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p));
        expect(Math.min(...distances), side + " ring " + i).toBeGreaterThan(0.034);
      }
    }
  }
  surface.geometry.dispose();
  actor.dispose();
});

function checkTorsoClearance(body: THREE.SkinnedMesh, top: THREE.SkinnedMesh) {
  const { uv1 } = body.geometry.attributes;
  const { _cloth: cut } = top.geometry.attributes;
  const chest = body.skeleton.getBoneByName("Torso")!;
  const ray = new THREE.Raycaster();
  for (const m of [body, top]) (m.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const depth = (m: THREE.Mesh) => {
    const hit = ray.intersectObject(m, false).find(h => {
      const f = h.face!;
      return [f.a, f.b, f.c].every(i =>
        m === body ? uv1.getX(i) === 0 : top.name !== "StudioBlouse" || cut.getY(i) === 0
      );
    });
    return hit?.distance ?? NaN;
  };
  // 着衣時に描画しない三角形も、この検査だけは実際のレイで計測する。
  body.geometry.setDrawRange(0, Infinity);
  for (const x of [-0.067, 0.054])
    for (const y of [-0.113, -0.176, -0.217])
      for (const side of [1, -1]) {
        const start = chest.localToWorld(new THREE.Vector3(x, y, side * 0.39));
        ray.set(start, new THREE.Vector3(0, 0, -side).transformDirection(chest.matrixWorld));
        expect(depth(body) - depth(top), `x=${x} y=${y} side=${side}`).toBeGreaterThan(0);
      }
  body.geometry.setDrawRange(0, body.userData.dressed);
}

it.each(cast)("%sの衣装は非表示のインナーの胸と腹に接触し、腕を胴に含めない", { timeout: 15000 }, async role => {
  const actor = await buildActor(role);
  const body = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  const top = mesh(
    actor.group,
    role === "sub" ? "StudioBlouse" : role === "main" ? "Shirt" : "StaffShirt"
  ) as THREE.SkinnedMesh;
  const { position, uv1 } = body.geometry.attributes;
  const { position: out } = top.geometry.attributes;
  const pose = sampleAction("tpose", 0, role === "AD");
  body.visible = false;
  for (const action of [
    pose,
    sampleAction("bow", 1.3, role === "AD"),
    sampleAction("sit", 2.8, role === "AD"),
    sampleAction("raise", 1.4, role === "AD"),
    sampleFrame(dance, 526).actors[cast.indexOf(role)],
  ]) {
    actor.update(0, action);
    actor.group.updateMatrixWorld(true);
    checkTorsoClearance(body, top);
  }
  actor.update(0, pose);
  const original = out.array.slice();
  const saved = position.array.slice();
  // 腕を胸の前に動かした場合と、胴そのものが布に食い込む場合を区別する。
  for (let i = 0; i < position.count; i++) {
    const arm = Math.abs(uv1.getX(i)) === 1;
    if (arm) position.setXYZ(i, position.getX(i) * 0.4, position.getY(i), position.getZ(i) + 0.15);
  }
  actor.update(0, pose);
  expect(out.array.every((x, i) => Math.abs(x - original[i]) < 1e-6)).toBe(true);
  position.array.set(saved);
  for (let i = 0; i < position.count; i++) {
    const chestFront =
      uv1.getX(i) === 0 && position.getZ(i) > (role === "AD" ? 0.12 : 0.03) && Math.abs(position.getX(i)) < 0.109;
    if (chestFront) position.setZ(i, position.getZ(i) + 0.031);
  }
  actor.update(0, pose);
  let peak = 0;
  for (let i = 0; i < out.count; i++) peak = Math.max(peak, out.getZ(i) - original[3 * i + 2]);
  expect(peak).toBeGreaterThan(0.001);
  expect(peak).toBeLessThan(0.019);
  position.array.set(saved);
  actor.dispose();
});

it("着座と起立の途中でもスカートが両膝を覆う", { timeout: 15000 }, async () => {
  const actor = await buildActor("sub");
  const skirt = mesh(actor.group, "Skirt"),
    legs = mesh(actor.group, "BaseLayer");
  for (const part of [skirt, legs]) (part.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const ray = new THREE.Raycaster();
  const forward = new THREE.Vector3(0, 0, -1);
  const hit = (part: THREE.Mesh) => ray.intersectObject(part, false)[0]?.distance;
  for (const frame of [34, 37, 39, 41, 43, 45, 48, 55, 71, 123, 127, 131, 134, 137, 140]) {
    actor.update(1 / 30, sampleAction("sit", frame / 30));
    actor.group.updateMatrixWorld(true);
    for (const joint of ["KneeL", "KneeR"]) {
      const knee = actor.group.getObjectByName(joint)!.getWorldPosition(new THREE.Vector3());

      for (const x of [-0.023, 0, 0.023]) {
        for (const y of [0.022, 0.006, -0.01, -0.026]) {
          ray.set(knee.clone().add(new THREE.Vector3(x, y, 0.28)), forward);
          const cloth = hit(skirt),
            skin = hit(legs);
          const sample = `${joint} frame ${frame} (${x}, ${y})`;
          expect(skin, sample).toBeDefined();
          expect(cloth, sample).toBeDefined();
          expect(skin! - cloth!, sample).toBeGreaterThan(0.002);
        }
      }
    }
  }
  actor.dispose();
});

it("腰を固定した一枚のスカートが両膝の前を覆い、裾だけが風を受けて動く", async () => {
  const actor = await buildActor("sub");
  const garment = mesh(actor.group, "Skirt") as THREE.SkinnedMesh;
  const { uv, restPosition: rest, position } = garment.geometry.attributes;
  const check = (t: number) =>
    Array.from({ length: uv.count }, (_, i) => i).filter(i => Math.abs(uv.getY(i) - t) < 0.0001);
  const hem = check(1),
    seam = check(0);
  const pose = sampleFrame(dance, 426).actors[1];
  actor.update(0, pose);
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(position, i);
  const calm = hem.map(at);
  for (let i = 0; i < 18; i++) actor.update(1 / 30, pose, { speed: 7, direction: 270, gusts: true });
  expect(hem.length).toBeGreaterThan(90);
  expect(Math.max(...hem.map((i, j) => at(i).distanceTo(calm[j])))).toBeGreaterThan(0.002);
  expect(Math.max(...seam.map(i => at(i).distanceTo(new THREE.Vector3().fromBufferAttribute(rest, i))))).toBeLessThan(
    0.0001
  );
  const under = mesh(actor.group, "BaseLayer") as THREE.SkinnedMesh;
  (garment.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  (under.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const ray = new THREE.Raycaster();
  const hit = (m: THREE.Mesh) => ray.intersectObject(m, false)[0]?.distance;
  for (const frame of [188, 235, 426, 440, 461, 493, 526, 600]) {
    actor.update(1 / 30, sampleFrame(dance, frame).actors[1]);
    actor.group.updateMatrixWorld(true);
    for (const id of ["KneeL", "KneeR"]) {
      const knee = actor.group.getObjectByName(id)!.getWorldPosition(new THREE.Vector3());
      for (const x of [-0.018, 0.018]) {
        ray.set(knee.clone().add(new THREE.Vector3(x, -0.023, 0.28)), new THREE.Vector3(0, 0, -1));
        const fabric = hit(garment),
          skin = hit(under);
        expect(fabric).toBeGreaterThan(0.02);
        if (skin) expect(skin - fabric).toBeGreaterThan(0.002);
      }
    }
  }
  actor.dispose();
});

it.each(["main", "sub"] as const)("上着の左右の裾がボタンから下で開く %s", async role => {
  const actor = await buildActor(role);
  const coat = mesh(actor.group, role === "sub" ? "JacketF" : "SuitM");
  const { restPosition: rest, _cloth: cut } = coat.geometry.attributes;
  const opening: number[] = [];
  let buttons = 0;
  for (let i = 0; i < rest.count; i++) {
    const front = rest.getZ(i) > 0.037 && rest.getY(i) < 0.538;
    if (front) opening.push(Math.abs(rest.getX(i)));
    if (cut.getZ(i) < -0.5) buttons++;
  }
  expect(opening.length).toBeGreaterThan(10);
  expect(Math.min(...opening)).toBeGreaterThan(0.016);
  expect(buttons).toBeGreaterThan(80);
  actor.dispose();
});

it.each([
  ["sub", 82],
  ["AD", 410],
] as const)("%sの入場が終わるときに左足と膝が跳ばず、元映像の足運びにつながる", async (role, end) => {
  const actor = await buildActor(role);
  const index = cast.indexOf(role);
  const at = (f: number) => {
    const pose = sampleFrame(dance, f).actors[index];
    actor.update(0, pose);
    const ankle = actor.group.getObjectByName("AnkleL")!.getWorldPosition(new THREE.Vector3());
    const knee = actor.group.getObjectByName("KneeL")!.getWorldPosition(new THREE.Vector3());
    return { ankle, knee, entry: pose.dance!.entry };
  };
  const before = at(end - 1);
  const near = at(end - 0.01);
  const arrival = at(end);
  expect(before.entry).toBeGreaterThan(0);
  expect(arrival.entry).toBe(0);
  expect(near.ankle.distanceTo(arrival.ankle)).toBeLessThan(0.001);
  expect(near.knee.distanceTo(arrival.knee)).toBeLessThan(0.001);
  // 藤沢の足首は映像の最後の一歩でも上昇中。森下の登場時点では両足が固定されている。
  const lifting = role === "sub";
  if (lifting) {
    expect(arrival.ankle.y - before.ankle.y).toBeGreaterThan(0.015);
    // すでに左足を浮かせている区間では、収録した高さに歩行の振り上げが重ならない。
    const length = arrival.knee.distanceTo(arrival.ankle) + actor.group.getObjectByName("KneeL")!.position.length();
    for (const frame of [76, 78, 80]) {
      const height = ((dance.tracks[end][2][28] - dance.tracks[frame][2][28]) * length) / 121;
      expect(Math.abs(at(frame).ankle.y - arrival.ankle.y - height), String(frame)).toBeLessThan(0.003);
    }
  } else expect(arrival.ankle.y).toBeCloseTo(before.ankle.y, 3);
  actor.dispose();
});

it("藤沢は登場を待つ間に横歩きせず、踏み替えでもパンプスと両膝が交差しない", async () => {
  const actor = await buildActor("sub");
  const sole = mesh(actor.group, "Outsole") as THREE.SkinnedMesh;
  const joint = (name: string) => sole.skeleton.getBoneByName(name)!.getWorldPosition(new THREE.Vector3());
  const { position } = sole.geometry.attributes;
  const point = new THREE.Vector3();
  for (const frame of [0, 6, 27, 38, 52, 60.75, 62, 68, 69.5, 70, 71]) {
    const pose = sampleFrame(dance, frame).actors[1];
    actor.update(1 / dance.fps, pose);
    actor.group.updateMatrixWorld(true);
    const left = joint("AnkleL");
    const right = joint("AnkleR");
    const label = String(frame);
    const waiting = frame <= 38;
    if (waiting) {
      const length = left.distanceTo(joint("KneeL")) + joint("KneeL").distanceTo(joint("HipL"));
      const p = pose.dance!.joints;
      expect(left.x - right.x, label).toBeCloseTo(((p[26] - p[24]) * length) / 121, 5);
    }
    let innerL = Infinity,
      innerR = -Infinity;
    for (let i = 0; i < position.count; i++) {
      sole.getVertexPosition(i, point).applyMatrix4(sole.matrixWorld);
      const onLeft = position.getX(i) > 0;
      if (onLeft) innerL = Math.min(innerL, point.x);
      else innerR = Math.max(innerR, point.x);
    }
    expect(innerL - innerR, label).toBeGreaterThan(0.018);
    expect(joint("KneeL").distanceTo(joint("KneeR")), label).toBeGreaterThan(0.135);
  }
  actor.dispose();
});

it("藤沢の入場最後のジャンプは両足とも映像の高さを保ち、パンプスの幅を確保する", async () => {
  const actor = await buildActor("sub");
  const joint = (name: string) => actor.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
  actor.update(0, sampleFrame(dance, 174).actors[1]);
  const floor = joint("AnkleL").y;
  const unit = (joint("HipL").distanceTo(joint("KneeL")) + joint("KneeL").distanceTo(joint("AnkleL"))) / 121;
  for (const frame of [74, 75, 76, 77, 77.75, 78, 78.5, 79, 80, 81]) {
    const pose = sampleFrame(dance, frame).actors[1];
    actor.update(1 / dance.fps, pose);
    const p = pose.dance!.joints;
    const left = joint("AnkleL");
    const right = joint("AnkleR");
    const label = String(frame);
    expect(right.y - floor, label).toBeCloseTo((275 - p[25]) * unit, 5);
    expect(left.y - floor, label).toBeCloseTo((275 - p[27]) * unit, 5);
    const width = (p[26] - p[24]) * unit;
    expect(left.x - right.x, label).toBeGreaterThan(0.085);
    expect(left.x - right.x, label).toBeLessThan(Math.max(width, 0.09) + 0.005);
  }
  actor.dispose();
});

it.each([
  ["main", 13, "R"],
  ["sub", 85, "L"],
  ["AD", 397, "R"],
] as const)("%s の踊りで浮かせたつま先は下を向き、着地すると靴底が水平に戻る", async (role, frame, side) => {
  const actor = await buildActor(role);
  const shoe = mesh(actor.group, role === "AD" ? "Rubber" : "Outsole") as THREE.SkinnedMesh;
  const parts = role === "sub" ? [shoe, mesh(actor.group, "Shoes") as THREE.SkinnedMesh] : [shoe];
  const ankle = shoe.skeleton.getBoneByName("Ankle" + side)!;
  const sign = side === "L" ? 1 : -1;
  const point = new THREE.Vector3();
  const clearance = (f: number) => {
    actor.update(1 / dance.fps, sampleFrame(dance, f).actors[cast.indexOf(role)]);
    actor.group.updateMatrixWorld(true);
    const origin = ankle.getWorldPosition(new THREE.Vector3());
    let heel = Infinity,
      toe = Infinity,
      floor = Infinity;
    for (const part of parts) {
      const { position } = part.geometry.attributes;
      for (let i = 0; i < position.count; ++i) {
        const other = sign * position.getX(i) <= 0;
        if (other) continue;
        part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld);
        floor = Math.min(floor, point.y);
        const back = point.z < origin.z + 0.005;
        const front = point.z > origin.z + 0.045;
        if (back) heel = Math.min(heel, point.y);
        if (front) toe = Math.min(toe, point.y);
      }
    }
    return { floor: floor - actor.group.position.y, heel, toe };
  };
  const up = clearance(frame);
  expect(up.floor).toBeGreaterThan(0.02);
  expect(up.heel - up.toe).toBeGreaterThan(0.006);
  const step = role === "AD";
  expect(up.heel - up.toe).toBeLessThan(step ? 0.023 : 0.065);
  const down = clearance(410);
  expect(down.floor).toBeCloseTo(0, 5);
  expect(down.heel).toBeCloseTo(down.toe, 5);
  actor.dispose();
});

it.each(cast)("ダンス中に%sの足が滑らず、腰と両手が独立して動く", async role => {
  const actor = await buildActor(role);
  const index = cast.indexOf(role);
  const at = (name: string) => actor.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
  const positions: THREE.Vector3[][] = [];
  for (const f of [410, 426, 441, 468, 498, 532, 587, 600]) {
    const pose = sampleFrame(dance, f).actors[index];
    actor.update(1 / 30, pose);
    const [yaw, pitch, roll] = pose.dance!.face;
    const face = mesh(actor.group, "Face");
    const smile = face.morphTargetInfluences![face.morphTargetDictionary!.Smile];
    expect(smile).toBeGreaterThanOrEqual(0);
    expect(smile).toBeLessThanOrEqual(1);
    const [, , lift] = pose.dance!.expression;
    expect(smile).toBeCloseTo(lift, 5);
    const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, "ZXY"));
    const head = actor.group.getObjectByName(dance.name[index] + "_Head")!;
    expect(head.getWorldQuaternion(new THREE.Quaternion()).angleTo(expected)).toBeLessThan(0.00001);
    const points = ["AnkleL", "AnkleR", "Pelvis", "WristL", "WristR"].map(at);
    positions.push(points);
    for (const p of points) expect(p.toArray().every(Number.isFinite)).toBe(true);
    if (role === "AD") expect(actor.group.getObjectByName("AD_Card")!.visible).toBe(false);
  }
  for (const foot of [0, 1]) {
    for (const p of positions) expect(p[foot].distanceTo(positions[0][foot])).toBeLessThan(1e-5);
  }
  for (const part of [2, 3, 4]) {
    const bounds = new THREE.Box3().setFromPoints(positions.map(p => p[part]));
    expect(bounds.getSize(new THREE.Vector3()).length()).toBeGreaterThan(0.1);
  }
  const pose = sampleFrame(dance, 426).actors[index];
  const hand = pose.dance!.hands[0];
  const angle = (name: string) => actor.group.getObjectByName(name)!.quaternion.clone();
  actor.update(0, pose);
  const wrist = angle("WristR"),
    other = angle("Index2L");
  hand[0] += 0.4;
  hand.fill(0, 3);
  actor.update(0, pose);
  const opened = angle("Index2R");
  // 一度強く握って離しても、指の形状と法線に握りの補正が残らない。
  const { position, normal } = mesh(actor.group, "Skin").geometry.attributes;
  const matchesOpen = [position, normal].map(attribute => {
    const initial = attribute.array.slice();
    return () => attribute.array.every((value, i) => value === initial[i]);
  });
  expect(wrist.angleTo(angle("WristR"))).toBeGreaterThan(0.1);
  hand[4] = 1;
  actor.update(0, pose);
  expect(opened.angleTo(angle("Index2R"))).toBeGreaterThan(0.5);
  expect(other.angleTo(angle("Index2L"))).toBeLessThan(0.00001);
  for (const matches of matchesOpen) expect(matches()).toBe(false);
  hand[4] = 0;
  actor.update(0, pose);
  for (const matches of matchesOpen) expect(matches()).toBe(true);
  actor.update(0);
  if (role === "AD") expect(actor.group.getObjectByName("AD_Card")!.visible).toBe(true);
  actor.dispose();
});

function headSurface(group: THREE.Group, name = "Face") {
  const face = mesh(group, name).geometry;
  const skin = face.getAttribute("position");
  const indices = face.index!.array;
  const scalp = new Octree();
  scalp.maxLevel = 6;
  for (let i = 0; i < indices.length; i += 3) {
    scalp.addTriangle(
      new THREE.Triangle().setFromAttributeAndIndices(skin, indices[i], indices[i + 1], indices[i + 2])
    );
  }
  scalp.build();
  return scalp;
}

it("キャスターの髪では毛の両端に同じ変位を与え、首の回転で変わるのは格子の値だけ", async () => {
  const [human, wardrobe, equipment] = await Promise.all([
    asset("news-anchors"),
    asset("news-wardrobe"),
    asset("news-equipment"),
  ]);
  const hair = fibers("AnchorF");
  const actor = new NewsAnchor({ human, wardrobe, equipment }, "sub", part =>
    part.materialName === "Fibers" ? hair : shader()
  );
  const { position, hairWeights, hairIndices, uv } = mesh(actor.group, "Fibers").geometry.attributes;
  const offsets = hair.uniforms.guideOffset.value as THREE.Vector3[];
  expect(hair.defines.HAIR_PARTICLES).toBe(offsets.length);
  expect(hairIndices.count).toBe(position.count);
  expect(hairWeights.count).toBe(position.count);
  let mismatch = 0;
  for (let i = 0; i < position.count; i++) {
    for (let j = 0; j < 4; j++) {
      const index = i * 4 + j;
      const other = (i ^ 1) * 4 + j;
      const drift =
        hairIndices.array[index] >= offsets.length ||
        hairIndices.array[index] !== hairIndices.array[other] ||
        hairWeights.array[index] !== hairWeights.array[other] ||
        (uv.getY(i) === 0 && hairWeights.array[index] !== 0);
      if (drift) mismatch++;
    }
  }
  expect(mismatch).toBe(0);
  const version = (position as THREE.BufferAttribute).version;
  actor.update(1 / 30, sampleAction("turn", 1));
  expect(offsets.some(v => v.lengthSq() > 0)).toBe(true);
  expect((position as THREE.BufferAttribute).version).toBe(version);
  actor.dispose();
  hair.dispose();
});

it.each(cast)("%sの髪の全レイヤーで毛根が頭皮の三角形から0.10mm以内にある", async role => {
  const actor = await buildActor(role);
  const scalp = headSurface(actor.group);
  // 頂点間に生える毛も、圧縮済みGLBの実際の面からの距離で検査する。
  const root = new THREE.Sphere(new THREE.Vector3(), 0.0001);
  const closest = new THREE.Vector3();
  const nearby: THREE.Triangle[] = [];
  for (const name of [role === "sub" ? "HairF" : "HairM", "HairLocks", "Fibers"]) {
    const { uv, restPosition } = mesh(actor.group, name).geometry.attributes;
    let roots = 0;
    let detached = 0;
    for (let i = 0; i < uv.count; i++) {
      const isRoot = uv.getY(i) === 0;
      if (!isRoot) continue;
      roots++;
      root.center.fromBufferAttribute(restPosition, i);
      nearby.length = 0;
      scalp.getSphereTriangles(root, nearby);
      const touchesSkin = nearby.some(triangle =>
        root.containsPoint(triangle.closestPointToPoint(root.center, closest))
      );
      if (!touchesSkin) detached++;
    }
    expect(roots, name).toBeGreaterThan(0);
    expect.soft(detached, `${name} の毛根 ${roots} 頂点中の浮き・埋まり`).toBe(0);
  }
  actor.dispose();
});

it("男性キャスターの後頭部は斜め後ろから見ても頭皮より先に髪の下地に当たる", async () => {
  const actor = await buildActor("main");
  const scalp = headSurface(actor.group);
  const hair = headSurface(actor.group, "HairM");
  // 頭皮から毛先までの距離は、頭皮が毛を突き抜けても正の値になる。
  // 後頭部の左右を外側から横切り、肌と髪のどちらが手前にあるかを比べる。
  const ray = new THREE.Ray();
  let clearance = Infinity;
  for (let angle = -60; angle <= 60; angle += 2) {
    const rad = THREE.MathUtils.degToRad(angle);
    ray.direction.set(Math.sin(rad), 0, Math.cos(rad));
    for (let up = 10; up <= 62; up += 2) {
      ray.origin.set(0, 0.092 + up / 1000, -0.008).addScaledVector(ray.direction, -0.15);
      const face = scalp.rayIntersect(ray);
      const cap = hair.rayIntersect(ray);
      if (!face || !cap) throw new Error(`後頭部の面が欠けています ${angle}° ${up}mm`);
      clearance = Math.min(clearance, face.distance - cap.distance);
    }
  }
  expect(clearance).toBeGreaterThan(0.0005);
  actor.dispose();
});

it.each(["main", "AD"] as const)("%sの左右のもみあげと耳上の生え際が強風でも肌から2.5mm以内に留まる", async role => {
  const actor = await buildActor(role);
  const eyeHeight = role === "AD" ? 0.123 : 0.092;
  const scalp = headSurface(actor.group);
  const probe = new THREE.Sphere(new THREE.Vector3(), 0.0025);
  const closest = new THREE.Vector3();
  const nearby: THREE.Triangle[] = [];
  const layers = ["HairM", "HairLocks", "Fibers"].map(name => {
    const { position, restPosition, uv } = mesh(actor.group, name).geometry.attributes;
    const indices: number[] = [];
    const sides = new Set<number>();
    const rim = new Set<number>();
    for (let i = 0; i < restPosition.count; i++) {
      const { x, y, z } = probe.center.fromBufferAttribute(restPosition, i);
      const belowTemple = Math.abs(x) > 0.059 && y < eyeHeight && z > 0.016 && z < 0.054;
      const aboveEar = name === "HairM" && uv.getY(i) === 1 && Math.abs(z) < 0.016 && Math.abs(x) > 0.059;
      if (aboveEar) rim.add(Math.sign(x));
      if (belowTemple) sides.add(Math.sign(x));
      if (aboveEar || belowTemple) indices.push(i);
    }
    expect(sides.size, name).toBe(2);
    expect(rim.size, name).toBe(name === "HairM" ? 2 : 0);
    return { name, position, indices };
  });
  for (const direction of [0, 90, 270]) {
    for (let frame = 0; direction && frame < 8; frame++) {
      actor.update(1 / 30, sampleAction("turn", frame * 0.26, role === "AD"), { speed: 12, direction, gusts: true });
    }
    for (const { name, position, indices } of layers) {
      let detached = 0;
      for (const i of indices) {
        probe.center.fromBufferAttribute(position, i);
        nearby.length = 0;
        scalp.getSphereTriangles(probe, nearby);
        const onTemple = nearby.some(triangle =>
          probe.containsPoint(triangle.closestPointToPoint(probe.center, closest))
        );
        if (!onTemple) detached++;
      }
      expect(detached, `${name} 風向${direction}°`).toBe(0);
    }
  }
  actor.dispose();
});

it.each(cast)("%sの髪は強風と首振りでも根元を固定し、耳と顔の接触面を越えない", { timeout: 15000 }, async role => {
  const actor = await buildActor(role);
  const group = actor.group;
  const meshNames = [role === "sub" ? "HairF" : "HairM", "HairLocks", "Fibers"];
  const layers = meshNames.map(name => mesh(group, name));
  const roots = layers.map(layer => {
    const { uv } = layer.geometry.attributes;
    return Array.from({ length: uv.count }, (_, i) => i).filter(i => uv.getY(i) === 0);
  });
  expect(roots[1].length).toBe((role === "sub" ? 168 : 108) * 5);
  const crownHeight = (role === "AD" ? 0.123 : role === "sub" ? 0.095 : 0.092) + 0.088;
  const guideRest = layers[2].geometry.attributes.restPosition;
  const shortTips = Array.from({ length: guideRest.count }, (_, i) => i).filter(
    i => guideRest.getY(i) >= crownHeight && layers[2].geometry.attributes.uv.getY(i) === 1
  );
  expect(shortTips.length).toBeGreaterThan(0);
  const now = new THREE.Vector3();
  const start = new THREE.Vector3();
  let crownMotion = 0;
  let drift = 0;
  for (let frame = 0; frame < 18; frame++) {
    const action = frame < 9 ? "turn" : "bow";
    actor.update(1 / 30, sampleAction(action, (frame % 9) * 0.26, role === "AD"), {
      speed: 12,
      direction: frame < 9 ? 90 : 270,
      gusts: true,
    });
    for (const i of shortTips) {
      now.fromBufferAttribute(layers[2].geometry.attributes.position, i);
      start.fromBufferAttribute(guideRest, i);
      crownMotion = Math.max(crownMotion, now.distanceTo(start));
    }
    for (const [index, layer] of layers.entries()) {
      expect(layer.geometry.hasAttribute("_contact")).toBe(true);
      const gap = minimumClearance(layer);
      expect(gap, layer.name).toBeGreaterThan(-0.000001);
      const { position, restPosition } = layer.geometry.attributes;
      for (const i of roots[index]) {
        now.fromBufferAttribute(position, i);
        start.fromBufferAttribute(restPosition, i);
        drift = Math.max(drift, now.distanceTo(start));
      }
    }
  }
  expect(drift).toBeLessThan(0.000001);
  expect(crownMotion).toBeLessThan(0.001);
  actor.dispose();
});

it("毛先が肩と襟の外に戻り、首を振っても接触面は胴に留まる", () => {
  const body = new THREE.Group(),
    torso = new THREE.Bone(),
    head = new THREE.Bone(),
    collar = new THREE.Mesh();
  torso.name = "Torso";
  collar.name = "StudioBlouse";
  collar.userData.layer = "clothes";
  body.add(torso, collar);
  torso.add(head);
  head.position.set(0, 0.101, 0.007);
  head.rotation.set(0.33, -0.27, 0.05);
  const contact = new HairContact("AnchorF", head, body);
  const project = (p: THREE.Vector3) => {
    contact.update();
    head.worldToLocal(p);
    contact.project(p, 0.0014);
    return head.localToWorld(p);
  };
  expect(project(new THREE.Vector3(0.12, 0.021, 0)).y).toBeGreaterThan(0.058);
  expect(project(new THREE.Vector3(0.048, 0.074, -0.008)).x).toBeGreaterThan(0.063);
  collar.visible = false;
  expect(project(new THREE.Vector3(0.048, 0.074, -0.008)).x).toBeCloseTo(0.0514, 4);
});

it("ADの頭頂はバンドの内側まで届き、額の中央に独立した毛先がある", async () => {
  const actor = await buildActor("AD");
  const strands = mesh(actor.group, "Fibers");
  // スタッフパスの印字にも同名の素材があるため、頭部のメッシュだけを調べる。
  const band = (strands.parent!.getObjectByName("Headset") as THREE.Mesh).geometry.attributes.position;
  const { restPosition, uv } = strands.geometry.attributes;
  let inner = Infinity;
  for (let i = 0; i < band.count; i++) {
    const abovePart = Math.abs(band.getX(i)) < 0.006 && band.getY(i) > 0.2;
    if (abovePart) inner = Math.min(inner, band.getY(i));
  }
  let crown = 0;
  let tips = 0;
  for (let i = 0; i < restPosition.count; i += 2) {
    const x = Math.abs(restPosition.getX(i));
    const y = restPosition.getY(i);
    const z = restPosition.getZ(i);
    const underBand = x < 0.006 && Math.abs(z - 0.008) < 0.004;
    if (underBand) crown = Math.max(crown, y);
    const betweenBrows = x < 0.018 && y > 0.121 && y < 0.149 && z > 0.104;
    if (betweenBrows && uv.getY(i) === 1) tips++;
  }
  expect(Math.abs(inner - crown)).toBeLessThan(0.002);
  expect(tips).toBeGreaterThan(0);
  actor.dispose();
});

it("ADのヘッドセット装着中だけ耳当てとバンドの内側で髪を止める", () => {
  const head = new THREE.Bone(),
    phones = new THREE.Mesh();
  phones.name = "Headset";
  head.add(phones);
  const contact = new HairContact("AD", head, new THREE.Group());
  const point = new THREE.Vector3(0.098, 0.103, 0.013);
  contact.update();
  contact.project(point, 0);
  expect(point.x).toBeCloseTo(0.088, 4);
  point.set(0, 0.253, 0.008);
  contact.project(point, 0);
  expect(point.y).toBeCloseTo(0.247, 4);
  phones.visible = false;
  contact.update();
  point.set(0.098, 0.103, 0.013);
  contact.project(point, 0);
  expect(point.x).toBe(0.098);
});

function simulate(fps: number) {
  const head = new THREE.Group(),
    body = new THREE.Group();
  const surface = (name: string, parent: THREE.Group, positions: number[]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 0, 1], 2));
    const object = new THREE.Mesh(geometry);
    object.name = name;
    parent.add(object);
    return geometry;
  };
  const hair = surface("HairF", head, [0, 0.21, 0.03, 0, 0.09, 0.091]);
  const cloth = surface("JacketF", body, [0, 1.049, 0.08, 0, 0.9, 0.1]);
  const physics = new NewsDynamics("AnchorF", body, head);
  const sample = (geometry: THREE.BufferGeometry, i: number) =>
    new THREE.Vector3().fromBufferAttribute(geometry.getAttribute("position"), i);
  const points = () => [sample(hair, 1), sample(cloth, 1)];
  const advance = (seconds: number, turn = false) => {
    for (let i = 0; i < fps * seconds; i++) {
      if (turn) head.rotation.y = ((i + 1) / (fps * seconds)) * 0.4;
      physics.update(1 / fps, head.rotation.y * 2);
    }
    return points();
  };
  const rest = advance(1);
  const turn = advance(0.2, true);
  const drift = advance(0.1);
  const stopped = advance(2);
  const settled = advance(1);
  expect(sample(hair, 0).distanceTo(new THREE.Vector3(0, 0.21, 0.03))).toBeLessThan(1e-6);
  return { rest, turn, drift, stopped, settled };
}

it("keeps the roots attached while tips and fabric carry momentum, settle and agree at 30 and 120 fps", () => {
  const slow = simulate(30);
  const fast = simulate(120);
  for (const i of [0, 1]) {
    expect(slow.turn[i].distanceTo(slow.rest[i])).toBeGreaterThan(0.0005);
    expect(slow.turn[i].distanceTo(slow.drift[i])).toBeGreaterThan(0.0001);
    expect(slow.stopped[i].distanceTo(slow.settled[i])).toBeLessThan(0.00005);
    expect(slow.turn[i].distanceTo(fast.turn[i])).toBeLessThan(0.0001);
  }
});

it.each(["main", "AD"] as const)(
  "%s の下顎から首は横を向いても面が折れず、静止時の法線が実際の面に沿う",
  async role => {
    const actor = await buildActor(role);
    const face = mesh(actor.group, "Face") as THREE.SkinnedMesh;
    const { position, normal, uv1 } = face.geometry.attributes;
    const eye = role === "AD" ? 0.123 : 0.092;
    const jaw = Array.from({ length: position.count }, (_, i) => {
      const x = Math.abs(position.getX(i));
      const h = eye - position.getY(i);
      const z = position.getZ(i);
      const skin = Math.abs(uv1.getX(i)) + Math.abs(uv1.getY(i)) < 0.5;
      return skin && x > 0.018 && x < 0.063 && z > 0.009 && z < 0.059 && h > 0.082 && h < 0.133;
    });
    const index = face.geometry.index!.array;
    const posed = jaw.map(() => new THREE.Vector3());
    const vertex = new THREE.Vector3();
    for (const [action, time] of [
      ["stand", 0],
      ["turn", 0.7],
      ["read", 1.3],
    ] as const) {
      actor.update(0, sampleAction(action, time, role === "AD"));
      actor.group.updateMatrixWorld(true);
      for (const [i, selected] of jaw.entries()) {
        if (selected) face.getVertexPosition(i, posed[i]);
      }
      const edges = new Map<number, THREE.Vector3>();
      let kink = 0,
        error = 0;
      const still = action === "stand";
      for (let i = 0; i < index.length; i += 3) {
        const a = index[i],
          b = index[i + 1],
          c = index[i + 2];
        const inside = jaw[a] && jaw[b] && jaw[c];
        if (!inside) continue;
        const n = THREE.Triangle.getNormal(posed[a], posed[b], posed[c], new THREE.Vector3());
        for (const [u, v] of [
          [a, b],
          [b, c],
          [c, a],
        ]) {
          const other = edges.get(v * position.count + u);
          if (other) kink = Math.max(kink, n.angleTo(other));
          edges.set(u * position.count + v, n);
          if (still) error = Math.max(error, n.angleTo(vertex.fromBufferAttribute(normal, u)));
        }
      }
      expect(edges.size).toBeGreaterThan(500);
      expect(THREE.MathUtils.radToDeg(kink), action).toBeLessThan(still ? 16 : 32);
      if (still) expect(THREE.MathUtils.radToDeg(error)).toBeLessThan(13);
    }
    actor.dispose();
  }
);

it("ADのうなじは襟から後頭部まで滑らかに細まり、横帯を作る法線の急変がない", async () => {
  const actor = await buildActor("AD");
  const { position, normal } = mesh(actor.group, "Face").geometry.attributes;
  // 顎側は喉仏や腱がある。後頭部の下だけを5mmごとの断面で比べる。
  const rows = Array.from({ length: 11 }, () => ({ radius: 0, tilt: 0, count: 0 }));
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const band = rows[Math.floor((position.getY(i) + 0.03) / 0.005)];
    const nape = band && Math.abs(x) < 0.032 && z < -0.036;
    if (!nape) continue;
    band.radius += Math.hypot(x, z + 0.003);
    band.tilt += normal.getY(i);
    band.count++;
  }
  for (const [i, band] of rows.entries()) {
    expect(band.count).toBeGreaterThan(10);
    const previous = rows[i - 1];
    if (!previous) continue;
    expect(band.radius / band.count).toBeLessThan(previous.radius / previous.count);
    expect(Math.abs(band.tilt / band.count - previous.tilt / previous.count)).toBeLessThan(0.09);
  }
  actor.dispose();
});

it.each(["full", "follow"] as const)("ADのリブ襟が首を包み、輪の内側が開かない（%s）", async detail => {
  const follow = detail === "follow";
  const actor = await buildActor("AD");
  const face = mesh(actor.group, "Face") as THREE.SkinnedMesh;
  const shirt = mesh(actor.group, "StaffShirt");
  const torso = face.skeleton.getBoneByName("Torso")!;
  const { _cloth: cut } = shirt.geometry.attributes;
  const rim: number[] = [];
  for (let i = 0; i < cut.count; i++) {
    const x = Math.abs(cut.getX(i)),
      z = Math.abs(cut.getY(i));
    const meridian = Math.min(x, z, Math.abs(x - z)) < 0.001;
    const folded = cut.getW(i) > 0.99 && cut.getZ(i) === 1;
    const check = folded && (follow || meridian);
    if (check) rim.push(i);
  }
  if (follow) expect(rim).toHaveLength(400);
  else expect(rim.length).toBeGreaterThanOrEqual(8);
  const shell = new THREE.BufferGeometry();
  const sample = new THREE.Vector3(),
    ray = new THREE.Raycaster();
  const positions = new THREE.Float32BufferAttribute(new Float32Array(face.geometry.attributes.position.count * 3), 3);
  shell.setAttribute("position", positions);
  shell.setIndex(face.geometry.index);
  const surface = new THREE.Mesh(shell, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const poses = follow
    ? [sampleFrame(dance, 525).actors[2]]
    : [
        sampleAction("stand", 1.3, true),
        sampleAction("bow", 1.3, true),
        sampleFrame(dance, 525).actors[2],
        sampleFrame(dance, 568).actors[2],
      ];
  if (follow) {
    actor.update(1 / 30, sampleFrame(dance, 523).actors[2], studioAir);
    actor.clothClock.requested = "sample";
    actor.update(1 / 30, sampleFrame(dance, 524).actors[2], studioAir);
    expect(actor.clothClock.detail).toBe("sample");
    actor.clothClock.requested = "follow";
  }
  for (const pose of poses) {
    actor.update(1 / 30, pose, follow ? studioAir : undefined);
    expect(actor.clothClock.detail).toBe(detail);
    actor.group.updateMatrixWorld(true);
    const relative = torso.matrixWorld.clone().invert();
    const head = relative.clone().multiply(face.matrixWorld);
    const top = relative.clone().multiply(shirt.matrixWorld);
    for (let i = 0; i < positions.count; i++) {
      face.getVertexPosition(i, sample).applyMatrix4(head);
      positions.setXYZ(i, sample.x, sample.y, sample.z);
    }
    shell.computeBoundingSphere();
    const gaps = rim.map(i => {
      shirt.getVertexPosition(i, sample).applyMatrix4(top);
      ray.ray.origin.set(0, sample.y, -0.002);
      ray.ray.direction.subVectors(sample, ray.ray.origin).normalize();
      const neck = ray.intersectObject(surface, false)[0]?.distance ?? NaN;
      return sample.distanceTo(ray.ray.origin) - neck;
    });
    expect(Math.min(...gaps)).toBeGreaterThan(0.0004);
    expect(Math.max(...gaps)).toBeLessThan(0.0058);
  }
  surface.material.dispose();
  shell.dispose();
  actor.dispose();
});

it("ADの顎は立位で襟から約3cm離れ、首振りと深い俯きでも喉の面が裏返らない", async () => {
  const actor = await buildActor("AD");
  const face = mesh(actor.group, "Face") as THREE.SkinnedMesh;
  const shirt = mesh(actor.group, "StaffShirt");
  const torso = face.skeleton.getBoneByName("Torso")!;
  const chestSpace = (part: THREE.Mesh) => {
    const matrix = torso.matrixWorld.clone().invert().multiply(part.matrixWorld);
    return Array.from({ length: part.geometry.attributes.position.count }, (_, i) =>
      part.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(matrix)
    );
  };
  actor.update(0, sampleAction("stand", 0, true));
  actor.group.updateMatrixWorld(true);
  const { position } = face.geometry.attributes;
  const rest = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i));
  const jaw = chestSpace(face).filter((_, i) => Math.abs(rest[i].x) < 0.014 && rest[i].z > 0.085);
  const collar = chestSpace(shirt).filter(p => Math.abs(p.x) < 0.01 && p.z > 0.04 && p.z < 0.085);
  const gap = Math.min(...jaw.map(p => p.y)) - Math.max(...collar.map(p => p.y));
  expect(gap).toBeGreaterThan(0.025);
  expect(gap).toBeLessThan(0.04);

  const index = face.geometry.index!.array;
  for (const [action, t] of [
    ["turn", 0.7],
    ["bow", 1.3],
    ["read", 1.3],
  ] as const) {
    actor.update(0, sampleAction(action, t, true));
    actor.group.updateMatrixWorld(true);
    const posed = chestSpace(face);
    const normal = new THREE.Vector3(),
      moved = new THREE.Vector3();
    let alignment = 1;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i],
        b = index[i + 1],
        c = index[i + 2];
      const throat = rest[a].y < 0.01 && rest[a].z > 0.025;
      if (!throat) continue;
      THREE.Triangle.getNormal(rest[a], rest[b], rest[c], normal);
      THREE.Triangle.getNormal(posed[a], posed[b], posed[c], moved);
      alignment = Math.min(alignment, normal.dot(moved));
    }
    expect(alignment, action).toBeGreaterThan(0);
  }
  actor.dispose();
});

it.each(cast)("%s の掌の模様は両手の指腹に届き、爪と前腕には及ばない", async role => {
  const actor = await buildActor(role);
  const { palmMap, uv, uv1 } = mesh(actor.group, "Skin").geometry.attributes;
  const pads = new Set<number>();
  let nailFacing = -1;
  let armFacing = 0;
  for (let i = 0; i < palmMap.count; i++) {
    const part = uv1.getX(i);
    const facing = palmMap.getZ(i);
    const nail = uv.getX(i) > 0.5;
    const arm = part === 0;
    const pad = facing > 0.5 && palmMap.getW(i) > 2.15;
    if (nail) nailFacing = Math.max(nailFacing, facing);
    if (arm) armFacing = Math.max(armFacing, facing);
    if (pad) pads.add(Math.sign(part) * Math.ceil(Math.abs(part) / 3));
  }
  expect(nailFacing).toBeLessThan(0);
  expect(armFacing).toBe(0);
  expect(pads).toEqual(new Set([-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]));
  const rest = palmMap.array.slice();
  actor.update(0, sampleAction("raise", 1.3, role === "AD"));
  expect(palmMap.array.every((value, i) => value === rest[i])).toBe(true);
  actor.dispose();
});

it("着席とダンスでピンマイクが藤沢のブラウスに沿い、風防もコードの下端も布に埋もれない", async () => {
  const actor = await buildActor("sub", false);
  const mic = mesh(actor.group, "Mic");
  const clip = mesh(actor.group, "Clip");
  const blouse = mesh(actor.group, "StudioBlouse").geometry;
  const surface = new THREE.Mesh(blouse, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const wire = mic.geometry.attributes.position;
  const point = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
  for (const pose of [sampleAction("sit", 1.9), sampleFrame(dance, 192).actors[1], sampleFrame(dance, 513).actors[1]]) {
    actor.update(1 / 30, pose, studioAir);
    expect(mic.position.equals(clip.position)).toBe(true);
    expect(mic.quaternion.equals(clip.quaternion)).toBe(true);
    const { position, normal } = blouse.attributes;
    let pin = -1;
    for (let i = 0; i < position.count; i++) {
      const seated = point.fromBufferAttribute(position, i).distanceTo(mic.position) < 1e-6;
      if (seated) pin = i;
    }
    expect(pin).toBeGreaterThanOrEqual(0);
    facing.set(0, 0, 1).applyQuaternion(mic.quaternion);
    expect(facing.dot(point.fromBufferAttribute(normal, pin).normalize())).toBeGreaterThan(0.999);
    let clearance = Infinity;
    for (let i = 0; i < wire.count; i += 7) {
      point.fromBufferAttribute(wire, i);
      const underClip = Math.abs(point.y) < 0.004;
      if (underClip) continue;
      point.applyQuaternion(mic.quaternion).add(mic.position);
      ray.ray.origin.set(point.x, point.y, 0.2);
      const [cloth] = ray.intersectObject(surface);
      clearance = Math.min(clearance, point.z - cloth.point.z);
    }
    expect(clearance).toBeGreaterThan(0);
    expect(clearance).toBeLessThan(0.004);
  }
  surface.material.dispose();
  actor.dispose();
});
