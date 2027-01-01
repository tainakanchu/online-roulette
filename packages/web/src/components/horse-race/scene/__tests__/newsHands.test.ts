import { readFileSync } from "node:fs";
import {
  Box3,
  Camera,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  type Vector2,
  Scene,
  ShaderLib,
  type WebGLRenderer,
  Matrix4,
  Ray,
  SkinnedMesh,
  Triangle,
  Vector3,
  Vector4,
} from "three";
import { Octree } from "three/examples/jsm/math/Octree.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sampleFrame, type Choreography } from "../newsDance";
import { outer as outerRow, pattern } from "../newsCrewSeam";
import { walkOnPose } from "../newsWalkOn";
import { studioAir } from "../newsWind";
import { palmMaterial } from "../newsPalm";
import { handCloth } from "../newsHandCloth";
import { scriptPads } from "../newsDeskShading";
import { sampleActors } from "../../../../../tools/newsSampleActors";
import { neutral, sampleAction, type NewsPose } from "../newsActions";

type Cast = Awaited<ReturnType<typeof sampleActors>>;
type Actor = Cast["actors"][number];
let cast: Cast;
beforeAll(async () => {
  cast = await sampleActors();
});
afterAll(() => cast.dispose());

function skinAt(actor: Actor, pose: NewsPose) {
  actor.update(1 / 30, pose);
  actor.group.updateMatrixWorld(true);
  return actor.group.getObjectByName("Skin") as SkinnedMesh;
}

const paperY = 0.82675;

it("読み上げとお辞儀で原稿に指腹が残り、どちらの前腕も天板の下に潜らない", () => {
  for (const [i, name] of ["SleeveM", "StudioBlouse"].entries()) {
    const actor = cast.actors[i];
    const sleeve = actor.group.getObjectByName(name) as SkinnedMesh;
    for (const action of ["program", "read", "bow", "turn"] as const) {
      const skin = skinAt(actor, sampleAction(action, 1.6));
      const { uv1 } = skin.geometry.attributes;
      const p = new Vector3();
      const gaps = Array<number>(10).fill(Infinity);
      for (let k = 0; k < uv1.count; k++) {
        const part = uv1.getX(k);
        const hand = part !== 0;
        if (!hand) continue;
        skin.getVertexPosition(k, p).applyMatrix4(skin.matrixWorld);
        const id = (part > 0 ? 5 : 0) + Math.ceil(Math.abs(part) / 3) - 1;
        gaps[id] = Math.min(gaps[id], p.y - paperY);
      }
      expect(Math.min(...gaps), action).toBeGreaterThanOrEqual(0);
      // 男性は下の右手、女性は両手のそれぞれの指腹で原稿を押さえる。
      const touching = i === 0 ? gaps.slice(0, 5) : gaps;
      expect(Math.max(...touching), action).toBeLessThan(0.0015);
      const bottom = [Infinity, Infinity];
      const { uv, _cloth: cut } = sleeve.geometry.attributes;
      for (let k = 0; k < uv.count; ++k) {
        const forearm = uv.getY(k) > 0.42 && (i === 0 || cut.getY(k) !== 0);
        if (!forearm) continue;
        sleeve.getVertexPosition(k, p).applyMatrix4(sleeve.matrixWorld);
        const behindDesk = p.z < -0.43;
        if (behindDesk) continue;
        const side = p.x > actor.group.position.x ? 1 : 0;
        bottom[side] = Math.min(bottom[side], p.y);
      }
      expect(Math.min(...bottom), action).toBeGreaterThanOrEqual(0.8199);
      expect(Math.max(...bottom), action).toBeLessThan(0.839);
    }
  }
});

it("原稿の接触影は指の腹から末節に沿い、挙手して戻るまで机の上に残らない", () => {
  const pads = Array.from({ length: 20 }, () => new Vector3());
  const joints = Array.from({ length: 20 }, () => new Vector3());
  const [main, sub] = cast.actors;
  const rightAndLeft = scriptPads(skinAt(sub, neutral));
  scriptPads(skinAt(main, neutral))(pads, 0, joints);
  const stacked = pads.slice(0, 10).map(p => p.y);
  const other = joints.slice(0, 10).map(p => p.clone());
  expect(Math.max(...stacked.slice(0, 5))).toBeLessThan(paperY + 0.005);
  expect(Math.max(...stacked.slice(5))).toBeGreaterThan(paperY + 0.03);
  const heights = (raise: number) => {
    skinAt(sub, { ...neutral, raise });
    rightAndLeft(pads, 10, joints);
    return pads.slice(10).map(p => p.y - paperY);
  };
  const rest = heights(0);
  expect(Math.min(...rest)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...rest)).toBeLessThan(0.005);
  const restJoints = joints.slice(10).map(p => p.clone());
  for (const [index, joint] of restJoints.entries()) {
    const tip = pads[10 + index];
    const length = tip.distanceTo(joint);
    expect(length).toBeGreaterThan(0.01);
    expect(length).toBeLessThan(0.037);
    expect(joint.y).toBeGreaterThan(tip.y);
  }
  expect(heights(1).filter(gap => gap > 0.25)).toHaveLength(5);
  expect(joints.slice(10).filter(p => p.y > paperY + 0.25)).toHaveLength(5);
  for (const [i, height] of heights(0).entries()) expect(height).toBeCloseTo(rest[i], 8);
  expect(pads.slice(0, 10).map(p => p.y)).toEqual(stacked);
  expect(joints.slice(0, 10)).toEqual(other);
  for (const [index, p] of restJoints.entries()) expect(p.distanceTo(joints[index + 10])).toBeLessThan(1e-8);
});

it("男性の左親指と人差し指が右手の甲に沿い、挙手の始めも交差しない", () => {
  const [main] = cast.actors;
  for (const raise of [0, 0.05, 0.1]) {
    const skin = skinAt(main, { ...neutral, raise });
    const { uv1 } = skin.geometry.attributes;
    const vertices = Array.from({ length: uv1.count }, (_, i) =>
      skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld)
    );
    const right = new Octree();
    const faces = skin.geometry.index!.array;
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k],
        b = faces[k + 1],
        c = faces[k + 2];
      const lower = uv1.getX(a) < 0 && uv1.getX(b) < 0 && uv1.getX(c) < 0;
      if (lower) right.addTriangle(new Triangle(vertices[a], vertices[b], vertices[c]));
    }
    right.build();
    const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
    const gaps = Array<number>(5).fill(Infinity);
    for (const [k, p] of vertices.entries()) {
      const finger = Math.ceil(uv1.getX(k) / 3) - 1;
      const upper = finger >= 0;
      if (!upper) continue;
      ray.origin.set(p.x, 1.1, p.z);
      const hit = right.rayIntersect(ray);
      if (hit) gaps[finger] = Math.min(gaps[finger], p.y - hit.position.y);
    }
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(-0.00005);
    const resting = raise === 0;
    if (resting) expect(Math.max(...gaps.slice(0, 3))).toBeLessThan(0.001);
  }
});

function cardFrame(actor: Actor, skin: SkinnedMesh) {
  const card = actor.group.getObjectByName(actor.group.name + "_Card")!;
  const crew = actor.group.name === "AD";
  return new Matrix4()
    .makeRotationX(crew ? Math.PI / 18 : 0)
    .multiply(card.matrixWorld.clone().invert())
    .multiply(skin.matrixWorld);
}

function cardGaps(actor: Actor, pose: NewsPose) {
  const skin = skinAt(actor, pose);
  const { uv1 } = skin.geometry.attributes;
  const frame = cardFrame(actor, skin);
  const p = new Vector3();
  const gaps = Array<number>(10).fill(Infinity);
  for (let k = 0; k < uv1.count; k++) {
    const digit = uv1.getX(k);
    if (!digit) continue;
    skin.getVertexPosition(k, p).applyMatrix4(frame);
    const onPage = Math.abs(p.x) < 0.2 && Math.abs(p.y) < 0.15;
    if (!onPage) continue;
    const finger = Math.ceil(Math.abs(digit) / 3) - 1;
    const gap = finger === 0 ? -0.0155 - p.z : p.z;
    const id = (digit > 0 ? 5 : 0) + finger;
    gaps[id] = Math.min(gaps[id], gap);
  }
  return gaps;
}

it("3人とも親指を含む10本の爪は末節の背側にあり、カンペを指腹で挟む", () => {
  for (const actor of cast.actors) {
    const skin = skinAt(actor, sampleAction("cue", 1.34));
    const { uv, uv1, palmMap, _nail: bed } = skin.geometry.attributes;
    const frame = cardFrame(actor, skin);
    const counts = Array<number>(10).fill(0);
    const p = new Vector3();
    let clearance = Infinity,
      facing = -1,
      phase = Infinity,
      extent = 0;
    for (let i = 0; i < uv.count; i++) {
      const onNail = uv.getX(i) > 0.5;
      if (!onNail) continue;
      const part = uv1.getX(i);
      const finger = Math.abs(part) / 3 - 1;
      counts[(part > 0 ? 5 : 0) + finger]++;
      skin.getVertexPosition(i, p).applyMatrix4(frame);
      clearance = Math.min(clearance, finger === 0 ? -0.0155 - p.z : p.z);
      facing = Math.max(facing, palmMap.getZ(i));
      phase = Math.min(phase, palmMap.getW(i));
      extent = Math.max(extent, Math.abs(bed.getX(i)), Math.abs(bed.getY(i)));
    }
    expect(Math.min(...counts)).toBeGreaterThan(32);
    expect(clearance).toBeGreaterThan(0.003);
    expect(facing).toBeLessThan(0);
    expect(phase).toBeGreaterThan(2);
    expect(extent).toBeLessThanOrEqual(1);
  }
});

it("机に下ろした親指は爪の縁でなく腹を原稿に付ける", () => {
  for (const actor of cast.actors.slice(0, 2)) {
    const skin = skinAt(actor, neutral);
    const { uv, uv1, palmMap } = skin.geometry.attributes;
    const p = new Vector3();
    for (const sign of actor.group.name === "AnchorM" ? [-1] : [-1, 1]) {
      let pad = Infinity,
        nail = Infinity;
      for (let i = 0; i < uv.count; ++i) {
        const thumb = sign * uv1.getX(i) === 3;
        if (!thumb) continue;
        const gap = skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).y - paperY;
        const plate = uv.getX(i) > 0.5;
        const pulp = palmMap.getZ(i) > 0.3;
        if (plate) nail = Math.min(nail, gap);
        if (pulp) pad = Math.min(pad, gap);
      }
      expect(nail).toBeGreaterThan(0.002);
      expect(pad).toBeGreaterThanOrEqual(0);
      expect(pad).toBeLessThan(0.0005);
    }
  }
});

it("3人ともカンペを上下しても両親指は裏表紙、ほかの8指は紙面に接する", () => {
  for (const actor of cast.actors) {
    for (const t of [0, 0.64, 1.3, 2.53]) {
      const gaps = cardGaps(actor, sampleAction("cue", t));
      expect(Math.min(...gaps), actor.group.name).toBeGreaterThanOrEqual(0);
      expect(Math.max(...gaps), actor.group.name).toBeLessThan(0.0004);
    }
  }
});

it("3人とも指腹で紙を支え、ADは母指球を台紙の縁に当てて中指から小指を寄せる", () => {
  for (const actor of cast.actors) {
    const skin = skinAt(actor, sampleAction("cue", 1.34));
    const { uv1, palmMap } = skin.geometry.attributes;
    const frame = cardFrame(actor, skin);
    const points = Array.from({ length: uv1.count }, (_, i) =>
      skin.getVertexPosition(i, new Vector3()).applyMatrix4(frame)
    );
    const contacts = Array<number>(10).fill(0);
    const totalY = Array<number>(10).fill(0);
    const web = [Infinity, Infinity];
    let heel = 0;
    for (const [i, p] of points.entries()) {
      const digit = uv1.getX(i);
      if (!digit) continue;
      const side = digit > 0 ? 1 : 0;
      const thenar = palmMap.getX(i) > 8 && palmMap.getY(i) > 42 && palmMap.getY(i) < 79 && palmMap.getW(i) < 1.7;
      if (thenar) web[side] = Math.min(web[side], Math.hypot(Math.abs(p.x) - 0.203, p.z + 0.0155));
      const besideCover = digit > 0 && Math.abs(p.x - 0.203) < 0.0004 && p.z > -0.0155 && p.z < -0.0095;
      if (besideCover && palmMap.getW(i) < 0.45) heel++;
      const pad = palmMap.getW(i) > 1.79 && Math.abs(p.x) < 0.2 && Math.abs(p.y) < 0.15;
      if (!pad) continue;
      const finger = Math.ceil(Math.abs(digit) / 3) - 1;
      const distance = finger === 0 ? -0.0155 - p.z : p.z;
      const touching = distance >= 0 && distance < 0.00035;
      if (!touching) continue;
      const id = side * 5 + finger;
      contacts[id]++;
      totalY[id] += p.y;
    }
    expect(Math.min(...contacts), actor.group.name).toBeGreaterThanOrEqual(6);
    const crew = actor.group.name === "AD";
    if (crew) {
      expect(heel).toBeGreaterThanOrEqual(3);
      expect(Math.max(...web)).toBeLessThan(0.001);
      const center = totalY.map((y, i) => y / contacts[i]);
      const rightGap = center[3] - center[4];
      const leftGap = center[8] - center[9];
      expect(leftGap - rightGap).toBeGreaterThan(0.004);
      for (const i of [1, 6]) {
        const [index, middle, ring, little] = center.slice(i, i + 4);
        const close = Math.max(middle - ring, ring - little);
        expect(index - middle).toBeGreaterThan(close + 0.002);
      }
    }

    const faces = skin.geometry.index!.array;
    for (const [width, back, front] of [
      [0.2, -0.008, 0],
      [0.203, -0.0155, -0.0095],
    ]) {
      let closest = Infinity;
      for (let k = 0; k < faces.length; k++) {
        const i = faces[k],
          j = faces[k % 3 === 2 ? k - 2 : k + 1];
        const hand = uv1.getX(i) * uv1.getX(j) > 0;
        if (!hand) continue;
        const a = points[i],
          b = points[j];
        const x = Math.abs(a.x),
          y = Math.abs(b.x);
        const crossing = x > width && y <= width;
        if (!crossing) continue;
        const z = a.z + ((b.z - a.z) * (x - width)) / (x - y);
        closest = Math.min(closest, Math.max(back - z, z - front));
      }
      expect(closest, actor.group.name).toBeGreaterThanOrEqual(0);
    }
  }
});

it("ADが左手を離す途中でカンペに指がめり込まず、右手は残る", () => {
  const crew = cast.actors[2];
  for (const action of ["raise", "reach"] as const) {
    for (const amount of [0.04, 0.11, 0.16, 0.24, 0.28, 0.32, 0.73]) {
      const gaps = cardGaps(crew, { ...neutral, [action]: amount });
      expect(Math.min(...gaps), action + amount).toBeGreaterThanOrEqual(0);
      expect(Math.max(...gaps.slice(0, 5))).toBeLessThan(0.0004);
    }
  }
});

it("着席、カンペ、挙手、水平挙上で親指の付け根とADの上腕や肘に鋭い折り返しがない", () => {
  for (const actor of cast.actors) {
    for (const action of ["program", "cue", "raise", "tpose"] as const) {
      const skin = skinAt(actor, sampleAction(action, 1.34, actor.group.name === "AD"));
      const { uv1 } = skin.geometry.attributes;
      const faces = skin.geometry.index!.array;
      const points = Array.from({ length: uv1.count }, (_, i) => skin.getVertexPosition(i, new Vector3()));
      const edges = new Map<number, Vector3>();
      let worst = 1;
      let biceps = Infinity;
      const raised = actor.group.name === "AD" && action === "raise";
      for (let k = 0; k < faces.length; k += 3) {
        const a = faces[k],
          b = faces[k + 1],
          c = faces[k + 2];
        const normal = Triangle.getNormal(points[a], points[b], points[c], new Vector3());
        for (let j = 0; j < 3; j++) {
          const p = faces[k + j],
            q = faces[k + ((j + 1) % 3)];
          const key = Math.min(p, q) * uv1.count + Math.max(p, q);
          const other = edges.get(key);
          const first = !other;
          if (first) {
            edges.set(key, normal);
            continue;
          }
          const cosine = normal.dot(other);
          worst = Math.min(worst, cosine);
          const arm = raised && uv1.getX(p) === 0 && uv1.getX(q) === 0;
          if (!arm) continue;
          const t = (uv1.getY(p) + uv1.getY(q)) / 2;
          const aboveElbow = t > 0.39 && t < 0.475;
          if (aboveElbow) biceps = Math.min(biceps, cosine);
        }
      }
      expect(worst, actor.group.name + action).toBeGreaterThan(-0.25);
      if (raised) expect((Math.acos(biceps) * 180) / Math.PI).toBeLessThan(20);
    }
  }
});

function armSection(skin: SkinnedMesh) {
  const points = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) =>
    skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld)
  );
  const faces = skin.geometry.index!.array;
  const hit = new Vector3();
  return (center: Vector3, along: Vector3, out: Vector3) => {
    const ray = new Ray(new Vector3(), out);
    return (mm: number) => {
      ray.origin.copy(center).addScaledVector(along, mm / 1000);
      let nearest = Infinity;
      for (let i = 0; i < faces.length; i += 3) {
        const a = points[faces[i]],
          b = points[faces[i + 1]],
          c = points[faces[i + 2]];
        const crossing = ray.intersectTriangle(a, b, c, false, hit);
        if (crossing) nearest = Math.min(nearest, ray.origin.distanceTo(hit));
      }
      return nearest;
    };
  };
}

function armPose(skin: SkinnedMesh, side: string) {
  const joint = (name: string) => skin.skeleton.getBoneByName(name + side)!.getWorldPosition(new Vector3());
  const shoulder = joint("Shoulder");
  const elbow = joint("Elbow");
  const wrist = joint("Wrist");
  const upper = elbow.clone().sub(shoulder).normalize();
  const lower = wrist.clone().sub(elbow).normalize();
  const hand = joint("Middle1").sub(wrist).normalize();
  return { shoulder, elbow, wrist, upper, lower, hand, joint };
}

it("ADが腕を伸ばしても肘の5cm上で上腕骨が皮膚の片側に寄らない", () => {
  for (const action of ["stand", "walk", "tpose"] as const) {
    const skin = skinAt(cast.actors[2], { ...sampleAction(action, 0, true), holdCard: false });
    const section = armSection(skin);
    for (const side of ["L", "R"]) {
      const { elbow, upper, lower } = armPose(skin, side);
      const forward = lower.clone().projectOnPlane(upper).normalize();
      const front = section(elbow, upper, forward)(-50);
      const back = section(elbow, upper, forward.negate())(-50);
      expect(Math.abs(front - back) / 2, action + side).toBeLessThan(0.008);
      expect(front + back, action + side).toBeGreaterThan(0.058);
      expect(front + back, action + side).toBeLessThan(0.083);
    }
  }
});

it("ADの肘を深く曲げて掌を返しても、肘頭の厚みと手首の幅を保つ", () => {
  for (const [frame, side] of [
    [26, "R"],
    [293, "R"],
    [499, "L"],
    [585, "L"],
  ] as const) {
    const skin = skinAt(cast.actors[2], sampleFrame(dance, frame).actors[2]);
    const section = armSection(skin);
    const { elbow, wrist, upper, lower, hand, joint } = armPose(skin, side);
    const axis = upper.clone().add(lower).normalize();
    const outside = upper.clone().sub(lower).normalize();
    const across = upper.clone().cross(lower).normalize();
    const width = section(elbow, axis, across)(0) + section(elbow, axis, across.negate())(0);
    const tip = section(elbow, axis, outside)(0);
    const crease = section(elbow, axis, outside.negate())(0);
    const deeplyFlexed = upper.angleTo(lower) > 1.9;
    const handAxis = lower.clone().add(hand).normalize();
    const ulnar = joint("Little1").sub(joint("Index1")).projectOnPlane(handAxis).normalize();
    const span = section(wrist, handAxis, ulnar)(-24) + section(wrist, handAxis, ulnar.negate())(-24);
    const dorsal = lower.clone().cross(ulnar).normalize();
    const depth = section(wrist, lower, dorsal)(-50) + section(wrist, lower, dorsal.negate())(-50);
    const label = frame + side;
    expect(crease, label).toBeGreaterThan(deeplyFlexed ? 0.06 : 0.05);
    expect(crease, label).toBeLessThan(0.075);
    expect(depth, label).toBeGreaterThan(0.05);
    expect(depth, label).toBeLessThan(0.06);
    expect(width, label).toBeGreaterThan(0.046);
    expect(width, label).toBeLessThan(0.07);
    expect(tip, label).toBeGreaterThan(0.02);
    expect(tip, label).toBeLessThan(0.035);
    expect(span, label).toBeGreaterThan(0.054);
    expect(span, label).toBeLessThan(0.066);
  }
});

it("ADが肘を深く曲げても、上腕の後ろが二つ目の肘のように出っ張らない", () => {
  const skin = skinAt(cast.actors[2], sampleFrame(dance, 26).actors[2]);
  const { elbow, upper, lower } = armPose(skin, "R");
  const back = lower.clone().projectOnPlane(upper).normalize().negate();
  const profile = armSection(skin)(elbow, upper, back);
  const center = profile(-70);
  const ends = (profile(-35) + profile(-105)) / 2;
  expect(Math.abs(center - ends)).toBeLessThan(0.004);
});

it("ADが掌を返しても親指側だけが手首の手前で急に細くならない", () => {
  for (const [frame, side] of [
    [513, "R"],
    [585, "L"],
  ] as const) {
    const skin = skinAt(cast.actors[2], sampleFrame(dance, frame).actors[2]);
    const { wrist, lower, hand, joint } = armPose(skin, side);
    const axis = lower.add(hand).normalize();
    const radial = joint("Index1").sub(joint("Little1")).projectOnPlane(axis).normalize();
    const [forearm, base, palm] = [-45, -25, -5].map(armSection(skin)(wrist, axis, radial));
    const label = frame + side;
    expect(base, label).toBeGreaterThan(0.0255);
    expect(base, label).toBeLessThan(0.03);
    expect(Math.abs((forearm + palm) / 2 - base), label).toBeLessThan(0.002);
  }
});

it("ADが拳を胸へ返しても尺骨の手前がこぶ状に膨らまない", async ({ onTestFinished }) => {
  const dancers = await sampleActors();
  onTestFinished(() => dancers.dispose());
  for (const [frame, side] of [
    [293, "R"],
    [475, "R"],
    [513, "R"],
    [585, "L"],
  ] as const) {
    const skin = skinAt(dancers.actors[2], sampleFrame(dance, frame).actors[2]);
    const { wrist, lower, joint } = armPose(skin, side);
    const ulnar = joint("Little1").sub(joint("Index1")).projectOnPlane(lower).normalize();
    const section = armSection(skin)(wrist, lower, ulnar);
    const radii = [-75, -65, -55, -45, -35, -25, -15].map(section);
    const label = frame + side;
    expect(Math.min(...radii), label).toBeGreaterThan(0.027);
    expect(Math.max(...radii), label).toBeLessThan(0.036);
    expect(Math.max(...radii) - Math.min(...radii), label).toBeLessThan(0.0045);
  }
});

it("ADの肘を深く曲げても先端が一点に尖らず、左右に骨の幅を保つ", async ({ onTestFinished }) => {
  const dancers = await sampleActors();
  onTestFinished(() => dancers.dispose());
  for (const [frame, side] of [
    [26, "R"],
    [475, "L"],
    [499, "L"],
    [585, "L"],
    [598, "L"],
  ] as const) {
    const skin = skinAt(dancers.actors[2], sampleFrame(dance, frame).actors[2]);
    const { elbow, lower, upper } = armPose(skin, side);
    const section = armSection(skin);
    const axis = upper.clone().add(lower).normalize();
    const sideway = upper.clone().cross(lower).normalize();
    const width = section(elbow, axis, sideway)(0) + section(elbow, axis, sideway.negate())(0);
    const outside = section(elbow, axis, upper.sub(lower).normalize());
    const prominence = outside(0) - (outside(-12) + outside(12)) / 2;
    const label = frame + side;
    expect(width, label).toBeGreaterThan(0.054);
    expect(width, label).toBeLessThan(0.07);
    expect(prominence, label).toBeGreaterThan(0.0005);
    expect(prominence, label).toBeLessThan(0.0034);
  }
});

it("ADの肘の陰影に、左右それぞれの実際の曲げ角が渡る", async ({ onTestFinished }) => {
  const dancers = await sampleActors();
  const actor = dancers.actors[2];
  const material = palmMaterial(new MeshPhysicalMaterial(), true);
  onTestFinished(() => {
    material.dispose();
    dancers.dispose();
  });
  const renderer = {} as WebGLRenderer;
  const scene = new Scene(),
    camera = new Camera();
  const shader = { ...ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, renderer);
  for (const frame of [26, 475, 598]) {
    const skin = skinAt(actor, sampleFrame(dance, frame).actors[2]);
    material.onBeforeRender(renderer, scene, camera, skin.geometry, skin, actor.group);
    const bends = shader.uniforms.uElbowBend.value as Vector2;
    for (const [side, angle] of [
      ["R", bends.x],
      ["L", bends.y],
    ] as const) {
      const { upper, lower } = armPose(skin, side);
      expect(angle, frame + side).toBeCloseTo(upper.angleTo(lower), 4);
    }
  }
});

it("ADが深く肘を曲げる途中で、折り目の奥に丸い隙間が残らない", async () => {
  // 共用の役者を進めると、後続の袖と呼吸の位相まで変わる。
  const dancers = await sampleActors();
  try {
    for (const [frame, side] of [
      [24, "R"],
      [26, "R"],
      [596, "L"],
      [598, "L"],
      [600, "L"],
    ] as const) {
      const skin = skinAt(dancers.actors[2], sampleFrame(dance, frame).actors[2]);
      const section = armSection(skin);
      const { elbow, upper, lower } = armPose(skin, side);
      const inside = lower.clone().sub(upper).normalize();
      const across = upper.clone().add(lower).normalize();
      const forearm = section(elbow, inside, across);
      const biceps = section(elbow, inside, across.clone().negate());
      const upperGap = biceps(75);
      const lowerGap = forearm(75);
      const crease = upperGap + lowerGap;
      const touching = upper.angleTo(lower) > 2.3;
      const label = frame + side;
      expect(Math.min(upperGap, lowerGap), label).toBeGreaterThan(0.0002);
      expect(crease, label).toBeLessThan(biceps(90) + forearm(90));
      if (!touching) continue;
      expect(crease, label).toBeLessThan(0.003);
      const lateral = upper.clone().cross(lower).normalize();
      const edge = elbow.clone().addScaledVector(lateral, side === "R" ? 0.022 : -0.022);
      const upperEdge = section(edge, inside, across.clone().negate())(80);
      const lowerEdge = section(edge, inside, across)(80);
      expect(Math.min(upperEdge, lowerEdge), label).toBeGreaterThan(0.0002);
      expect(upperEdge + lowerEdge, label).toBeLessThan(0.003);
    }
  } finally {
    dancers.dispose();
  }
});

it("ADが右肘を最も深く曲げても、肘の内側で上腕と前腕の表面が交差しない", () => {
  const skin = skinAt(cast.actors[2], sampleFrame(dance, 26).actors[2]);
  const section = armSection(skin);
  const { elbow, upper, lower } = armPose(skin, "R");
  const inside = lower.clone().sub(upper).normalize();
  const across = upper.clone().add(lower).normalize();
  for (const direction of [-1, 1]) {
    const surface = section(elbow, inside, across.clone().multiplyScalar(direction));
    for (const offset of [75, 90, 105, 120]) {
      const clearance = surface(offset);
      expect(clearance).toBeGreaterThan(0.0002);
      expect(clearance).toBeLessThan(offset <= 105 ? 0.003 : 0.014);
    }
  }
});

it("ADは直立時に軽く肘を曲げ、歩行では前へ振る側だけ大きく曲げる", () => {
  const actor = cast.actors[2];
  const standing = skinAt(actor, { ...sampleAction("stand", 0, true), holdCard: false });
  for (const side of ["L", "R"]) {
    const { upper, lower, hand } = armPose(standing, side);
    expect(upper.angleTo(lower)).toBeGreaterThan(0.15);
    expect(upper.angleTo(lower)).toBeLessThan(0.4);
    expect(lower.angleTo(hand)).toBeLessThan(0.2);
  }
  for (const time of [0, 0.58]) {
    const walking = skinAt(actor, { ...sampleAction("walk", time, true), holdCard: false });
    const arms = ["L", "R"].map(side => armPose(walking, side));
    const [back, front] = arms.sort((a, b) => a.wrist.z - b.wrist.z);
    expect(front.upper.angleTo(front.lower) - back.upper.angleTo(back.lower)).toBeGreaterThan(0.17);
  }
});

it("ADの立ち姿で空いた右小指と前腕がズボンやシャツの脇に入らない", () => {
  const actor = cast.actors[2];
  for (const time of [0, 0.8, 5.35]) {
    const skin = skinAt(actor, { ...sampleAction("sit", time, true), holdCard: false });
    const { uv1 } = skin.geometry.attributes;
    const lowerArm = (i: number) => uv1.getX(i) < 0 || (uv1.getX(i) === 0 && uv1.getY(i) > 0.52);
    for (const name of ["StaffPants", "StaffShirt"]) {
      const garment = actor.group.getObjectByName(name) as SkinnedMesh;
      expect(piercesCloth(skin, clothSurface(garment), lowerArm), name).toBe(false);
    }
  }
});

it("ADは歩行中も強い横風の中で立っても、両腕と指先が腰の服やベルトを突き抜けない", async () => {
  const walking = await sampleActors();
  try {
    const actor = walking.actors[2];
    const clear = (skin: SkinnedMesh, label: string) => {
      const { uv1 } = skin.geometry.attributes;
      const lowerArm = (i: number) => uv1.getX(i) !== 0 || uv1.getY(i) > 0.52;
      for (const name of ["StaffPants", "StaffShirt", "Belt"]) {
        const garment = actor.group.getObjectByName(name) as SkinnedMesh;
        expect(piercesCloth(skin, clothSurface(garment), lowerArm), name + " " + label).toBe(false);
      }
    };
    for (const time of [0.03, 0.34, 0.4, 0.61, 0.88]) {
      clear(skinAt(actor, { ...sampleAction("walk", time, true), holdCard: false }), String(time));
    }
    const standing = { ...sampleAction("stand", 0, true), holdCard: false };
    for (let i = 0; i < 8; i++) actor.update(1 / 30, standing, { speed: 12, direction: 180, gusts: true });
    actor.group.updateMatrixWorld(true);
    clear(actor.group.getObjectByName("Skin") as SkinnedMesh, "横風");
  } finally {
    walking.dispose();
  }
});

it("杉浦が膝に置いた左右の薬指はスラックスの折り目から浮かず、布を突き抜けない", () => {
  const actor = cast.actors[0];
  const pants = actor.group.getObjectByName("Trousers") as SkinnedMesh;
  for (const time of [2.1, 2.8, 3.6]) {
    const skin = skinAt(actor, { ...sampleAction("sit", time), holdCard: false });
    const { uv1 } = skin.geometry.attributes;
    const cloth = clothSurface(pants);
    expect(
      piercesCloth(skin, cloth, i => uv1.getX(i) !== 0),
      String(time)
    ).toBe(false);
    const down = new Ray(new Vector3(), new Vector3(0, -1, 0));
    const gap = [Infinity, Infinity];
    for (let i = 0; i < uv1.count; i++) {
      const tag = uv1.getX(i);
      const ring = Math.ceil(Math.abs(tag) / 3) === 4;
      if (!ring) continue;
      skin.getVertexPosition(i, down.origin).applyMatrix4(skin.matrixWorld);
      const hit = cloth.rayIntersect(down);
      const side = Number(tag > 0);
      if (hit) gap[side] = Math.min(gap[side], hit.distance);
    }
    expect(Math.max(...gap)).toBeLessThan(0.0015);
  }
});

it("ADは座って両掌と全ての指腹を太腿に預け、立ち座りでズボンを突き抜けない", () => {
  const actor = cast.actors[2];
  const pants = actor.group.getObjectByName("StaffPants") as SkinnedMesh;
  for (const time of [1.2, 1.5, 1.8, 2.8, 4.3, 4.6]) {
    const skin = skinAt(actor, { ...sampleAction("sit", time, true), holdCard: false });
    const { uv1 } = skin.geometry.attributes;
    const hand = (i: number) => uv1.getX(i) !== 0;
    const cloth = clothSurface(pants);
    expect(piercesCloth(skin, cloth, hand), String(time)).toBe(false);
    const seated = time === 2.8;
    for (const side of ["L", "R"]) {
      const { upper, lower, hand: palm } = armPose(skin, side);
      expect(upper.angleTo(lower)).toBeGreaterThan(0.65);
      if (seated) expect(lower.angleTo(palm)).toBeLessThan(0.35);
    }
    if (!seated) continue;
    const { palmMap } = skin.geometry.attributes;
    const down = new Ray(new Vector3(), new Vector3(0, -1, 0));
    const gap = Array<number>(14).fill(Infinity);
    for (let i = 0; i < uv1.count; i++) {
      const pad = hand(i) && palmMap.getZ(i) > 0.1;
      if (!pad) continue;
      const id = uv1.getX(i);
      const digit = Math.ceil(Math.abs(id) / 3) - 1;
      const phase = palmMap.getW(i);
      const part = phase > 1.8 ? digit + 2 : phase < 0.2 ? (palmMap.getY(i) < 50 ? 0 : 1) : -1;
      const between = part < 0;
      if (between) continue;
      skin.getVertexPosition(i, down.origin).applyMatrix4(skin.matrixWorld);
      const hit = cloth.rayIntersect(down);
      const index = (id > 0 ? 7 : 0) + part;
      if (hit) gap[index] = Math.min(gap[index], hit.distance);
    }
    expect(Math.max(...gap)).toBeLessThan(0.006);
  }
});

it("ADがカンペを下げても両手首が反り返らない", () => {
  const skin = skinAt(cast.actors[2], sampleAction("cue", 1.3, true));
  for (const side of ["L", "R"]) {
    const { lower, hand } = armPose(skin, side);
    expect(lower.angleTo(hand), side).toBeLessThan(0.58);
  }
});

it("ADが両肘を開いても、左右の袖山と肩の間に厚い空洞ができない", () => {
  const actor = cast.actors[2];
  const skin = skinAt(actor, sampleFrame(dance, 475).actors[2]);
  const cloth = armSection(actor.group.getObjectByName("StaffSleeve") as SkinnedMesh);
  const body = armSection(actor.group.getObjectByName("BaseLayer") as SkinnedMesh);
  for (const side of ["L", "R"]) {
    const { shoulder, upper } = armPose(skin, side);
    const clavicle = skin.skeleton.getBoneByName("Clavicle" + side)!;
    const sign = side === "L" ? 1 : -1;
    for (const degrees of [30, 45, 60]) {
      const angle = (degrees * Math.PI) / 180;
      const direction = new Vector3(sign * Math.cos(angle), Math.sin(angle), 0).transformDirection(
        clavicle.matrixWorld
      );
      const gap = cloth(shoulder, upper, direction)(0) - body(shoulder, upper, direction)(0);
      expect(gap, side + degrees).toBeGreaterThan(0.001);
      expect(gap, side + degrees).toBeLessThan(0.011);
    }
  }
});

it("ADが肘を開いて両腕を前に出すと半袖の前に引きじわが寄り、直立するとほどける", () => {
  const actor = cast.actors[2];
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const depth = (side: string) => {
    const sign = side === "L" ? 1 : -1;
    const { columns } = pattern(shirt, sleeve, sign)!;
    const { ids } = columns.find(column => column.front > 0.999)!;
    const clavicle = sleeve.skeleton.getBoneByName("Clavicle" + side)!;
    const front = new Vector3(0, 0, 1).transformDirection(clavicle.matrixWorld);
    const z = (row: number) =>
      sleeve.getVertexPosition(ids[row], new Vector3()).applyMatrix4(sleeve.matrixWorld).dot(front);
    let relief = 0;
    for (let i = 6; i <= 12; i++) relief = Math.max(relief, z(i) - (z(i - 2) + z(i + 2)) / 2);
    const { sleeveFold } = sleeve.geometry.attributes;
    const shade = Array.from(ids, id => sleeveFold.getX(id));
    return { relief, ridge: Math.max(...shade), valley: Math.min(...shade) };
  };
  skinAt(actor, sampleFrame(dance, 475).actors[2]);
  for (const side of ["R", "L"]) {
    const { relief: peak, ridge, valley } = depth(side);
    expect(ridge, side).toBeGreaterThan(0.4);
    expect(valley, side).toBeLessThan(-0.1);
    expect(peak, side).toBeGreaterThan(0.0018);
    expect(peak, side).toBeLessThan(0.005);
  }
  skinAt(actor, { ...sampleAction("stand", 0, true), holdCard: false });
  for (const side of ["R", "L"]) {
    const { relief, ridge, valley } = depth(side);
    expect(relief, side).toBeLessThan(0.0015);
    expect(ridge - valley, side).toBeLessThan(0.45);
  }
});

it("ADが身体を傾けて左肘を引くと、袖口の重力側が腕に沿って垂れる", () => {
  const actor = cast.actors[2];
  const skin = skinAt(actor, sampleFrame(dance, 598).actors[2]);
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const { uv, restPosition, _cloth: cut } = sleeve.geometry.attributes;
  const { shoulder, upper } = armPose(skin, "L");
  const gravity = new Vector3(0, -1, 0).projectOnPlane(upper).normalize();
  const low: number[] = [],
    high: number[] = [];
  const section = armSection(skin);
  for (let i = 0; i < uv.count; i++) {
    const lining = uv.getY(i) === 1 && restPosition.getX(i) > 0 && cut.getW(i) < 0;
    if (!lining) continue;
    const edge = sleeve.getVertexPosition(i, new Vector3()).applyMatrix4(sleeve.matrixWorld).sub(shoulder);
    const length = edge.dot(upper);
    const radius = edge.projectOnPlane(upper).length();
    const direction = edge.normalize();
    const gap = radius - section(shoulder, upper, direction)(1000 * length);
    expect(gap).toBeGreaterThan(0.0005);
    expect(gap).toBeLessThan(0.018);
    const down = direction.dot(gravity);
    const onSide = Math.abs(down) < 0.7;
    if (onSide) continue;
    const sector = down > 0 ? low : high;
    sector.push(length);
  }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const drop = mean(low) - mean(high);
  expect(drop).toBeGreaterThan(0.002);
  expect(drop).toBeLessThan(0.008);
});

it("ADの立位・歩行・腕を前後に振る姿勢で三角筋が袖山に収まる", () => {
  const actor = cast.actors[2];
  const poses = [
    { pose: { ...sampleAction("stand", 0, true), holdCard: false }, sides: ["R", "L"] },
    { pose: { ...sampleAction("walk", 0.49, true), holdCard: false }, sides: ["R", "L"] },
    { pose: sampleFrame(dance, 513).actors[2], sides: ["R"] },
    ...[596, 597, 598, 599].map(frame => ({ pose: sampleFrame(dance, frame).actors[2], sides: ["L"] })),
  ];
  for (const { pose, sides } of poses) {
    const skin = skinAt(actor, pose);
    const sleeve = armSection(actor.group.getObjectByName("StaffSleeve") as SkinnedMesh);
    const body = armSection(actor.group.getObjectByName("BaseLayer") as SkinnedMesh);
    for (const side of sides) {
      const { shoulder, upper } = armPose(skin, side);
      const clavicle = skin.skeleton.getBoneByName("Clavicle" + side)!;
      const sign = side === "L" ? 1 : -1;
      for (const degrees of [-25, -10, 0, 30, 60, 90]) {
        const radians = (Math.PI * degrees) / 180;
        const direction = new Vector3(sign * Math.cos(radians), Math.sin(radians), 0).transformDirection(
          clavicle.matrixWorld
        );
        const gap = sleeve(shoulder, upper, direction)(0) - body(shoulder, upper, direction)(0);
        const label = side + " " + degrees + "°";
        expect(gap, label).toBeGreaterThan(0.001);
        expect(gap, label).toBeLessThan(0.02);
      }
    }
  }
});

it("ADの軽量描画で衝突判定を間引いたコマも、半袖は現在の肩を覆う", () => {
  const actor = cast.actors[2];
  const { clothClock } = actor;
  const body = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const { position } = body.geometry.attributes;
  const armhole = (i: number) =>
    position.getY(i) > 1.17 && position.getY(i) < 1.42 && Math.abs(position.getX(i)) > 0.065;
  const requested = clothClock.requested;
  try {
    for (const frame of [5, 183, 377, 513, 521, 597, 598]) {
      clothClock.requested = "sample";
      skinAt(actor, sampleFrame(dance, frame - 2).actors[2]);
      skinAt(actor, sampleFrame(dance, frame - 1).actors[2]);
      clothClock.requested = "follow";
      skinAt(actor, sampleFrame(dance, frame).actors[2]);
      expect(clothClock.detail).toBe("follow");
      expect(
        piercesCloth(sleeve, clothSurface(body, armhole), () => true),
        String(frame)
      ).toBe(false);
    }
  } finally {
    clothClock.requested = requested;
    clothClock.reset();
  }
});

it("ADが横に腕を上げても袖山が肩から離れず、脇側には布のゆとりがある", () => {
  const actor = cast.actors[2];
  // 肘を後ろへ引いた状態から挙げても、前の袖の張りが肩先に残らない。
  for (const frame of [596, 597, 598]) skinAt(actor, sampleFrame(dance, frame).actors[2]);
  for (const action of ["raise", "tpose"] as const) {
    const skin = skinAt(actor, sampleAction(action, 1.4, true));
    const sleeve = armSection(actor.group.getObjectByName("StaffSleeve") as SkinnedMesh);
    const body = armSection(actor.group.getObjectByName("BaseLayer") as SkinnedMesh);
    const sides = action === "tpose" ? ["L", "R"] : ["L"];
    for (const side of sides) {
      const { shoulder, upper } = armPose(skin, side);
      const up = new Vector3(0, 1, 0).projectOnPlane(upper).normalize();
      const front = upper
        .clone()
        .cross(up)
        .normalize()
        .multiplyScalar(side === "L" ? 1 : -1);
      const label = action + side;
      for (const direction of [front, up]) {
        const outer = sleeve(shoulder, upper, direction);
        const inner = body(shoulder, upper, direction);
        for (const mm of [0, 15, 30, 45, 60]) {
          const gap = outer(mm) - inner(mm);
          expect(gap, label + mm).toBeGreaterThan(0.001);
          expect(gap, label + mm).toBeLessThan(0.027);
        }
      }
      const underarm = sleeve(shoulder, upper, new Vector3(0, -1, 0));
      const depth = underarm(30);
      expect(depth, label).toBeGreaterThan(0.062);
      expect(depth, label).toBeLessThan(0.103);
      expect(underarm(45), label).toBeLessThan(depth);
      expect(underarm(60), label).toBeLessThan(underarm(45));
      expect(depth - underarm(60), label).toBeLessThan(0.031);
    }
  }
});

it("ADの挙手で身頃も引かれ、袖下だけが型紙の3割を超えて伸びない", () => {
  const actor = cast.actors[2];
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const { columns } = pattern(shirt, sleeve, 1)!;
  const { ids } = columns.find(({ rise }) => rise < -0.999)!;
  const rest = (i: number) => new Vector3().fromBufferAttribute(sleeve.geometry.attributes.restPosition, ids[i]);
  const point = (i: number) => sleeve.getVertexPosition(ids[i], new Vector3());
  const skin = skinAt(actor, sampleAction("raise", 1.4, true));
  const span = point(0).distanceTo(point(outerRow));
  const length = rest(0).distanceTo(rest(outerRow));
  expect(span).toBeLessThan(length * 1.3);
  const { shoulder, upper } = armPose(skin, "L");
  const rim = columns
    .filter(({ rise, front }) => rise > 0.3 && front > -0.01)
    .map(column =>
      sleeve
        .getVertexPosition(column.ids[outerRow], new Vector3())
        .applyMatrix4(sleeve.matrixWorld)
        .sub(shoulder)
        .dot(upper)
    );
  expect(Math.max(...rim) - Math.min(...rim)).toBeLessThan(0.003);
});

it("ADが突風の中で腕を上げた直後も袖下の伸びが型紙の3割以内に収まる", async ({ onTestFinished }) => {
  const scene = await sampleActors();
  onTestFinished(() => scene.dispose());
  const actor = scene.actors[2];
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const { columns } = pattern(shirt, sleeve, 1)!;
  const { ids } = columns.find(({ rise }) => rise < -0.999)!;
  const rest = (i: number) => new Vector3().fromBufferAttribute(sleeve.geometry.attributes.restPosition, ids[i]);
  const length = rest(0).distanceTo(rest(outerRow));
  const point = (i: number) => sleeve.getVertexPosition(ids[i], new Vector3());
  const pose = sampleAction("raise", 1.4, true);
  for (const frame of [0, 575, 585]) {
    skinAt(actor, sampleFrame(dance, frame).actors[2]);
    for (const direction of [90, 150, 210]) {
      actor.update(1 / 30, pose, { speed: 12, direction, gusts: true });
      actor.group.updateMatrixWorld(true);
      expect(point(0).distanceTo(point(outerRow)), frame + "/" + direction).toBeLessThan(length * 1.3);
    }
  }
});

it("胸を横切る振りで3人の上腕が映像と同じ方向に傾き、肘を曲げたまま手首が反対の肩へ届く", () => {
  for (const [index, frame] of [
    [0, 261],
    [0, 318],
    [1, 180],
    [1, 318],
    [2, 539],
    [2, 595],
  ] as const) {
    const pose = sampleFrame(dance, frame).actors[index];
    const skin = skinAt(cast.actors[index], pose);
    const { shoulder, upper, lower, wrist } = armPose(skin, "R");
    const opposite = skin.skeleton.getBoneByName("ShoulderL")!.getWorldPosition(new Vector3());
    const p = pose.dance!.joints;
    const expected = Math.atan2(p[8] - p[4], p[9] - p[5]);
    const actual = Math.atan2(upper.x, -upper.y);
    const label = `${index} / ${frame}`;
    expect(Math.abs(actual - expected), label).toBeLessThan((8 * Math.PI) / 180);
    expect((wrist.x - shoulder.x) / (opposite.x - shoulder.x), label).toBeGreaterThan(0.63);
    expect(upper.angleTo(lower), label).toBeGreaterThan((80 * Math.PI) / 180);
  }
});

it("ADが胸の前に手を寄せても、正面から見た上腕の傾きが映像と逆にならない", () => {
  for (const [frame, side] of [
    [483, "R"],
    [513, "R"],
    [552, "L"],
  ] as const) {
    const pose = sampleFrame(dance, frame).actors[2];
    const { upper } = armPose(skinAt(cast.actors[2], pose), side);
    const p = pose.dance!.joints;
    const k = side === "R" ? 0 : 2;
    const expected = Math.atan2(p[8 + k] - p[4 + k], p[9 + k] - p[5 + k]);
    const actual = Math.atan2(upper.x, -upper.y);
    expect(actual * expected, frame + side).toBeGreaterThan(0);
    expect(Math.abs(actual - expected), frame + side).toBeLessThan(Math.PI / 180);
  }
});

it("ADが肘を引くと鎖骨も後ろへ回り、正面から見た左上腕が外へ開きすぎない", () => {
  for (const frame of [597, 598]) {
    const pose = sampleFrame(dance, frame).actors[2];
    const skin = skinAt(cast.actors[2], pose);
    const { shoulder, upper } = armPose(skin, "L");
    const clavicle = skin.skeleton.getBoneByName("ClavicleL")!;
    const socket = clavicle.parent!.worldToLocal(shoulder).sub(clavicle.position);
    const p = pose.dance!.joints;
    const tracked = Math.atan2(p[10] - p[6], p[11] - p[7]);
    const angle = Math.atan2(upper.x, -upper.y);
    expect(socket.z, String(frame)).toBeLessThan(-0.033);
    expect(Math.abs(angle - tracked), String(frame)).toBeLessThan((4.5 * Math.PI) / 180);
  }
});

it("ADの左腕が画面端で隠れても、反対の腕や太ももへ1コマで飛ばない", () => {
  const actor = cast.actors[2];
  const left = (frame: number) => armPose(skinAt(actor, sampleFrame(dance, frame).actors[2]), "L");
  for (const frame of [414, 415, 512, 557, 598]) {
    const before = left(frame - 1);
    const after = left(frame);
    expect(after.elbow.distanceTo(before.elbow), String(frame)).toBeLessThan(0.085);
    expect(after.wrist.distanceTo(before.wrist), String(frame)).toBeLessThan(0.12);
  }
});

it.each([
  { motion: "右腕を胸に寄せる", sign: -1, frames: [511, 513, 515], limit: 17, rear: true },
  { motion: "右腕を外へ開く", sign: -1, frames: [551, 552, 553], limit: 14, rear: false },
  { motion: "左腕を後ろに引く", sign: 1, frames: [597, 598, 599], limit: 14, rear: false },
])("ADの袖山から上腕に角が立たない（$motion）", ({ frames, sign, limit, rear }) => {
  const actor = cast.actors[2];
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const { columns } = pattern(shirt, sleeve, sign)!;
  const cap = columns.filter(({ front, rise }) => (rear ? front < -0.1 && rise > 0.1 : rise > 0.76));
  expect(cap.length).toBeGreaterThan(0);
  const point = (i: number) => sleeve.getVertexPosition(i, new Vector3());
  for (const frame of frames) {
    skinAt(actor, sampleFrame(dance, frame).actors[2]);
    let peak = 0;
    for (const { ids } of cap) {
      for (let row = rear ? 7 : 3; row <= 15; row++) {
        const start = point(ids[row - 1]),
          middle = point(ids[row]),
          end = point(ids[row + 1]);
        const angle = middle.clone().sub(start).angleTo(end.sub(middle));
        peak = Math.max(peak, angle);
      }
    }
    expect((peak * 180) / Math.PI, String(frame)).toBeLessThan(limit);
  }
});

it("ADが左肘を引いたとき、袖と背中の実際の面が縫い目で鋭角に折れない", async ({ onTestFinished }) => {
  // 他の動作の風と呼吸が残ると、縫い線の奥行きが実行順で変わる。
  const dancers = await sampleActors();
  onTestFinished(() => dancers.dispose());
  const actor = dancers.actors[2];
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const { columns } = pattern(shirt, sleeve, 1)!;
  // 縫い目の頂点法線は共有されるため、面の折れは三角形そのものから測る。
  function faceAt(mesh: SkinnedMesh, a: number, b: number) {
    const index = mesh.geometry.index!.array;
    for (let i = 0; i < index.length; i += 3) {
      const ids = [index[i], index[i + 1], index[i + 2]];
      const shared = ids.includes(a) && ids.includes(b);
      if (!shared) continue;
      const [p, q, r] = ids;
      const point = (id: number) => mesh.getVertexPosition(id, new Vector3()).applyMatrix4(mesh.matrixWorld);
      return () => Triangle.getNormal(point(p), point(q), point(r), new Vector3());
    }
    throw new Error(mesh.name + " に袖ぐりの辺がない");
  }
  const seam = columns.flatMap(({ front, rise, root, ids }, i) => {
    const rear = front < -0.08 && rise > 0.04;
    if (!rear) return [];
    const next = columns[i + 1];
    return [{ body: faceAt(shirt, root, next.root), cap: faceAt(sleeve, ids[0], next.ids[0]) }];
  });
  expect(seam.length).toBeGreaterThan(6);
  const back = columns.filter(({ front, rise }) => front < -0.8 && Math.abs(rise) < 0.3);
  const crown = columns.filter(({ rise }) => rise > 0.95);
  expect(back.length).toBeGreaterThan(0);
  expect(crown.length).toBeGreaterThan(0);
  const clavicle = sleeve.skeleton.getBoneByName("ClavicleL")!;
  const shoulder = sleeve.skeleton.getBoneByName("ShoulderL")!;
  for (const frame of [597, 598, 599]) {
    skinAt(actor, sampleFrame(dance, frame).actors[2]);
    const angles = seam.map(({ body, cap }) => body().angleTo(cap()));
    expect((Math.max(...angles) * 180) / Math.PI, String(frame)).toBeLessThan(10);
    // 身頃との角度が小さくても、縫い目ごと背中や肩先から浮くことがある。
    const point = (i: number) => sleeve.getVertexPosition(i, new Vector3()).applyMatrix4(sleeve.matrixWorld);
    const pivot = shoulder.getWorldPosition(new Vector3());
    const behind = new Vector3(0, 0, -1).transformDirection(clavicle.matrixWorld);
    const up = new Vector3(0, 1, 0).transformDirection(clavicle.matrixWorld);
    const depth = back.map(({ ids }) => point(ids[0]).sub(pivot).dot(behind));
    const height = crown.map(({ ids }) => point(ids[0]).sub(pivot).dot(up));
    expect(Math.max(...depth), String(frame)).toBeLessThan(0.077);
    expect(Math.max(...height), String(frame)).toBeLessThan(0.046);
  }
});

it("ADが腕を胸へ寄せると、鎖骨から斜め上に張り出す袖山が18mm以内に収まる", () => {
  const actor = cast.actors[2];
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const { restPosition } = sleeve.geometry.attributes;
  const point = new Vector3();
  for (const frame of [511, 513, 515]) {
    const skin = skinAt(actor, sampleFrame(dance, frame).actors[2]);
    const { shoulder } = armPose(skin, "R");
    const clavicle = skin.skeleton.getBoneByName("ClavicleR")!;
    const outward = new Vector3(-1, 1, 0).normalize().transformDirection(clavicle.matrixWorld);
    let height = -Infinity;
    for (let i = 0; i < restPosition.count; i++) {
      const right = restPosition.getX(i) < 0;
      if (!right) continue;
      sleeve.getVertexPosition(i, point).applyMatrix4(sleeve.matrixWorld).sub(shoulder);
      height = Math.max(height, point.dot(outward));
    }
    expect(height, String(frame)).toBeGreaterThan(0);
    expect(height, String(frame)).toBeLessThan(0.018);
  }
});

it("ADが腕を寄せても、肩甲骨の上で身頃の一辺だけが倍以上に伸びない", () => {
  const actor = cast.actors[2];
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const { restPosition: rest, _cloth } = shirt.geometry.attributes;
  const faces = shirt.geometry.index!.array;
  const acrossBack = (i: number) =>
    Math.abs(rest.getX(i)) > 0.106 && rest.getY(i) > 1.35 && rest.getZ(i) < 0.058 && _cloth.getW(i) === 0;
  const a = new Vector3(),
    b = new Vector3();
  const edges = [];
  for (let i = 0; i < faces.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const first = faces[i + j],
        last = faces[i + ((j + 1) % 3)];
      const onPanel = acrossBack(first) && acrossBack(last);
      if (!onPanel) continue;
      const length = a.fromBufferAttribute(rest, first).distanceTo(b.fromBufferAttribute(rest, last));
      edges.push({ first, last, length });
    }
  }
  expect(edges.length).toBeGreaterThan(120);
  for (const frame of [499, 513]) {
    skinAt(actor, sampleFrame(dance, frame).actors[2]);
    const stretch = edges.map(
      ({ first, last, length }) =>
        shirt.getVertexPosition(first, a).distanceTo(shirt.getVertexPosition(last, b)) / length
    );
    expect(Math.max(...stretch)).toBeLessThan(2);
  }
});

it("ADの半袖は腕を下ろしても上げても左右の袖ぐりで身頃と同じ位置・法線を保つ", () => {
  const actor = cast.actors[2];
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const tags = shirt.geometry.attributes._cloth;
  const { uv, restPosition, normal } = sleeve.geometry.attributes;
  const seam = new Map<number, number>();
  for (let i = 0; i < tags.count; i++) {
    const id = tags.getZ(i);
    const onArmhole = Math.abs(id) > 1;
    if (onArmhole) seam.set(id, i);
  }
  const count = seam.size / 2;
  expect(count).toBeGreaterThanOrEqual(32);
  const poses = [
    sampleAction("stand", 0, true),
    sampleAction("raise", 1.4, true),
    sampleAction("tpose", 0, true),
    sampleFrame(dance, 585).actors[2],
  ];
  for (const pose of poses) {
    skinAt(actor, pose);
    const sewn = new Set<number>();
    let gap = 0,
      split = 0;
    for (let i = 0; i < uv.count; i++) {
      const atShoulder = uv.getY(i) === 0;
      if (!atShoulder) continue;
      const tag = Math.sign(restPosition.getX(i)) * (2 + (Math.round(uv.getX(i) * count) % count));
      const anchor = seam.get(tag)!;
      sewn.add(anchor);
      const a = shirt.getVertexPosition(anchor, new Vector3()).applyMatrix4(shirt.matrixWorld);
      const b = sleeve.getVertexPosition(i, new Vector3()).applyMatrix4(sleeve.matrixWorld);
      gap = Math.max(gap, a.distanceTo(b));
      const n = new Vector3().fromBufferAttribute(shirt.geometry.attributes.normal, anchor);
      split = Math.max(split, n.distanceTo(new Vector3().fromBufferAttribute(normal, i)));
    }
    expect(sewn.size).toBe(seam.size);
    expect(gap).toBeLessThan(1e-6);
    expect(split).toBeLessThan(1e-6);
  }
});

it("ADが強風の中で腕を上げても、半袖の折り返しが肌と表地の間に残る", () => {
  const actor = cast.actors[2];
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const skin = actor.group.getObjectByName("Skin") as SkinnedMesh;
  const { uv, restPosition, _cloth: cut } = sleeve.geometry.attributes;
  const point = (i: number) => sleeve.getVertexPosition(i, new Vector3()).applyMatrix4(sleeve.matrixWorld);
  for (const action of ["stand", "raise", "tpose"] as const) {
    const pose = { ...sampleAction(action, 1.4, true), holdCard: action === "raise" };
    actor.update(1 / 30, pose, { speed: 12, direction: 90, gusts: true });
    actor.group.updateMatrixWorld(true);
    const section = armSection(skin);
    for (const side of ["L", "R"]) {
      const { shoulder, upper } = armPose(skin, side);
      const sign = side === "L" ? 1 : -1;
      const outside = new Map<number, Vector3>();
      const inside = new Map<number, Vector3>();
      for (let i = 0; i < uv.count; ++i) {
        const rim = uv.getY(i) === 1 && sign * restPosition.getX(i) > 0;
        if (!rim) continue;
        const layer = cut.getW(i) < 0 ? inside : outside;
        layer.set(cut.getX(i), point(i));
      }
      expect(inside.size).toBeGreaterThan(0);
      expect(inside.size).toBe(outside.size);
      let totalClearance = 0;
      for (const [id, inner] of inside) {
        const outer = outside.get(id)!;
        const thickness = outer.distanceTo(inner);
        expect(thickness).toBeGreaterThan(0.0006);
        expect(thickness).toBeLessThan(0.0009);
        const delta = inner.clone().sub(shoulder);
        const distance = delta.dot(upper);
        const radial = delta.projectOnPlane(upper);
        const radius = radial.length();
        const direction = radial.normalize();
        expect(outer.sub(inner).dot(direction)).toBeGreaterThan(0.0006);
        const clearance = radius - section(shoulder, upper, direction)(1000 * distance);
        totalClearance += clearance;
        expect(clearance, action + side).toBeGreaterThan(0.0005);
        expect(clearance, action + side).toBeLessThan(0.018);
        const supportsCloth = direction.y > 0.85;
        if (supportsCloth) expect(clearance).toBeLessThan(0.006);
        const hangsBelow = action === "raise" && direction.y < -0.85;
        if (hangsBelow) expect(clearance, action + side).toBeLessThan(0.0055);
      }
      expect(totalClearance / inside.size, action + side).toBeLessThan(0.008);
    }
  }
});

it("ADの小指球から前腕へ続く輪郭に深いV字のくぼみがない", () => {
  const actor = cast.actors[2];
  const skin = skinAt(actor, sampleAction("program", 1.32, true));
  const section = armSection(skin);
  for (const side of ["L", "R"]) {
    const { joint, wrist, lower } = armPose(skin, side);
    const forearm = lower.negate();
    const outward = joint("Little1").sub(wrist).projectOnPlane(forearm).normalize();
    const [start, middle, end] = [5, 20, 35].map(section(wrist, forearm, outward));
    expect(Math.max(start, middle, end), side).toBeLessThan(0.045);
    expect((start + end) * 0.5 - middle, side).toBeLessThan(0.002);
  }
});

it("ADがカンペを支える両肘の内側は体積を保ち、深い折り目ができない", () => {
  const skin = skinAt(cast.actors[2], sampleAction("program", 1.32, true));
  const section = armSection(skin);
  for (const side of ["L", "R"]) {
    const { elbow, lower, upper } = armPose(skin, side);
    const inside = lower.clone().sub(upper).normalize();
    const along = lower.add(upper).normalize();
    const [start, middle, end] = [-15, 0, 15].map(section(elbow, along, inside));
    expect(middle, side).toBeGreaterThan(0.05);
    expect(middle, side).toBeLessThan(0.075);
    expect((start + end) * 0.5 - middle, side).toBeLessThan(0.026);
  }
});

it("通常風や手の届かない姿勢ではスカートの風による変形を変えない", () => {
  const actor = cast.actors[1];
  const seated = sampleAction("sit", 2.74);
  skinAt(actor, seated);
  const mesh = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const positions = mesh.geometry.attributes.position.array;
  const before = positions.slice();
  const press = handCloth(actor.group)!;
  press(seated, 0.6);
  press(sampleAction("walk", 0.24), 0.6);
  press(sampleAction("sit", 1.28), 8);
  press(sampleAction("tpose", 1), 8);
  press(neutral, 8);
  expect(positions).toEqual(before);
});

it("膝上の指の接触は両手ごとに変化し、離した後や机の前では残らない", () => {
  const actor = cast.actors[1];
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const { handPressure, uv } = skirt.geometry.attributes;
  expect(handPressure.itemSize).toBe(1);
  const peaks = () => {
    const result = [0, 0];
    for (let i = 0; i < handPressure.count; ++i) {
      const side = uv.getX(i) < 0.5 ? 1 : 0;
      result[side] = Math.max(result[side], handPressure.getX(i));
    }
    return result;
  };
  const seated = sampleAction("sit", 2.74);
  skinAt(actor, neutral);
  expect(peaks()).toEqual([0, 0]);
  skinAt(actor, seated);
  const [right, left] = peaks();
  expect(Math.min(right, left)).toBeGreaterThan(0.9);
  expect(Math.max(right, left)).toBeLessThanOrEqual(1);
  skinAt(actor, { ...seated, raise: 0.46 });
  expect(peaks()).toEqual([right, 0]);
  skinAt(actor, sampleAction("stand", 1));
  expect(peaks()).toEqual([0, 0]);
  skinAt(actor, seated);
  skinAt(actor, { ...seated, holdCard: true });
  expect(peaks()).toEqual([0, 0]);
});

const dance: Choreography = JSON.parse(
  readFileSync(new URL("../../../../../public/models/news/dance.json", import.meta.url), "utf8")
);

it("ADが手のひらを返しても母指球から手首までの陰影が変形後の面に沿う", () => {
  const skin = skinAt(cast.actors[2], sampleFrame(dance, 585).actors[2]);
  const { normal, uv1, palmMap } = skin.geometry.attributes;
  const surface = skin.geometry.clone();
  const p = new Vector3();
  for (let i = 0; i < uv1.count; i++) {
    skin.getVertexPosition(i, p);
    surface.attributes.position.setXYZ(i, p.x, p.y, p.z);
  }
  surface.computeVertexNormals();
  const angles: number[] = [];
  for (let i = 0; i < uv1.count; i++) {
    const thumb = Math.abs(uv1.getX(i)) === 1 && palmMap.getX(i) > 12 && palmMap.getY(i) < 18 && palmMap.getZ(i) > 0;
    if (!thumb) continue;
    const n = skin.applyBoneTransform(i, new Vector4(normal.getX(i), normal.getY(i), normal.getZ(i), 0));
    const expected = p.fromBufferAttribute(surface.attributes.normal, i);
    angles.push(new Vector3(n.x, n.y, n.z).angleTo(expected));
  }
  surface.dispose();
  expect(angles.length).toBeGreaterThan(0);
  expect((Math.max(...angles) * 180) / Math.PI).toBeLessThan(4);
});

function deformed(mesh: SkinnedMesh) {
  return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)
  );
}

function clothSurface(mesh: SkinnedMesh, include?: (index: number) => boolean) {
  const upper = new Octree();
  const points = deformed(mesh);
  const indices = mesh.geometry.index!.array;
  for (let k = 0; k < indices.length; k += 3) {
    const skip = include && (!include(indices[k]) || !include(indices[k + 1]) || !include(indices[k + 2]));
    if (skip) continue;
    upper.addTriangle(new Triangle(points[indices[k]], points[indices[k + 1]], points[indices[k + 2]]));
  }
  upper.build();
  return upper;
}

function piercesCloth(layer: SkinnedMesh, cloth: Octree, include: (index: number) => boolean) {
  const ray = new Ray(),
    hit = new Vector3(),
    box = new Box3();
  const candidates: Triangle[] = [];
  const pierced = (p: Vector3, q: Vector3, face: Triangle) => {
    ray.origin.copy(p);
    const length = ray.direction.subVectors(q, p).length();
    ray.direction.normalize();
    const crossing = ray.intersectTriangle(face.a, face.b, face.c, false, hit);
    return crossing && hit.distanceTo(p) < length;
  };
  const crosses = ({ a, b, c }: Triangle, target: Triangle) =>
    pierced(a, b, target) || pierced(b, c, target) || pierced(c, a, target);
  const faces = layer.geometry.index!.array;
  const points = deformed(layer);
  for (let k = 0; k < faces.length; k += 3) {
    const selected = include(faces[k]);
    if (!selected) continue;
    const a = points[faces[k]],
      b = points[faces[k + 1]],
      c = points[faces[k + 2]];
    candidates.length = 0;
    cloth.getBoxTriangles(box.setFromPoints([a, b, c]), candidates);
    const skin = new Triangle(a, b, c);
    const exposed = candidates.some(f => crosses(skin, f) || crosses(f, skin));
    if (exposed) return true;
  }
  return false;
}

it("ADが腕を閉じても、脇の下で上腕内側が胸郭を突き抜けない", () => {
  const actor = cast.actors[2];
  const body = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const { position, uv, uv1 } = body.geometry.attributes;
  // 上腕と胸郭は連続した面。共有辺の接触を数えず、それぞれの内側を検査する。
  const flank = (i: number) =>
    uv1.getX(i) === 0 &&
    uv.getX(i) > -0.8 &&
    Math.abs(position.getX(i)) > 0.06 &&
    position.getY(i) > 1.16 &&
    position.getY(i) < 1.4;
  const upper = (i: number) => Math.abs(uv1.getX(i)) === 1 && uv.getX(i) < -1.2;
  for (const pose of [
    { ...sampleAction("stand", 0, true), holdCard: false },
    sampleAction("cue", 1.2, true),
    sampleAction("raise", 0.48, true),
    sampleFrame(dance, 513).actors[2],
  ]) {
    skinAt(actor, pose);
    expect(piercesCloth(body, clothSurface(body, flank), upper)).toBe(false);
  }
});

function danceAt(index: 0 | 1 | 2, frame: number) {
  const actor = cast.actors[index];
  for (let i = frame - 3; i <= frame; i++) actor.update(1 / dance.fps, sampleFrame(dance, i).actors[index], studioAir);
  actor.group.updateMatrixWorld(true);
  return (name: string) => actor.group.getObjectByName(name) as SkinnedMesh;
}

it("ADが入場して右腕を振るとき、肘と前腕がポロシャツの脇に入らない", () => {
  for (const frame of [305, 306, 307, 356, 357, 358, 360, 362]) {
    const mesh = danceAt(2, frame);
    const skin = mesh("Skin");
    const shirt = clothSurface(mesh("StaffShirt"));
    const forearm = (i: number) => skin.geometry.attributes.uv1.getX(i) === 0;
    expect(piercesCloth(skin, shirt, forearm), String(frame)).toBe(false);
  }
});

it("強い横風でADが腕を寄せても、肘と半袖の折り返しが身頃に潜らない", async ({ onTestFinished }) => {
  const local = await sampleActors();
  onTestFinished(() => local.dispose());
  const actor = local.actors[2];
  const sleeve = actor.group.getObjectByName("StaffSleeve") as SkinnedMesh;
  const shirt = actor.group.getObjectByName("StaffShirt") as SkinnedMesh;
  const hem = (i: number) => sleeve.geometry.attributes.uv.getY(i) >= 0.62;
  const skin = actor.group.getObjectByName("Skin") as SkinnedMesh;
  const arm = (i: number) => skin.geometry.attributes.uv1.getX(i) === 0;
  for (const frame of [39, 455, 511]) {
    const first = frame === 39 ? 0 : frame - 3;
    for (let i = first; i <= frame; i++) {
      const air = { speed: 12, direction: (i * 11) % 360, gusts: true };
      actor.update(1 / dance.fps, sampleFrame(dance, i).actors[2], air);
    }
    actor.group.updateMatrixWorld(true);
    const panel = clothSurface(shirt);
    expect(piercesCloth(sleeve, panel, hem), String(frame)).toBe(false);
    expect(piercesCloth(skin, panel, arm), String(frame)).toBe(false);
  }
});

it("藤沢が着席しても踊っても、袖ぐりの下で上腕の布が身頃に入り込まない", () => {
  const actor = cast.actors[1];
  const blouse = actor.group.getObjectByName("StudioBlouse") as SkinnedMesh;
  const { _cloth, uv } = blouse.geometry.attributes;
  const panel = (i: number) => _cloth.getY(i) === 0;
  // 同じメッシュの縫い目を共有する辺は接触として数えない。
  const sleeve = (i: number) => !panel(i) && uv.getY(i) > 1 / 56 && uv.getY(i) < 21 / 56;
  for (const pose of [sampleAction("program", 1.4), sampleAction("turn", 1.4), sampleFrame(dance, 363).actors[1]]) {
    skinAt(actor, pose);
    expect(piercesCloth(blouse, clothSurface(blouse, panel), sleeve)).toBe(false);
  }
});

it("横風でも藤沢の袖が胸を横切らず、腕を前に出すと後ろ脇の布が腰に沿う", async ({ onTestFinished }) => {
  const local = await sampleActors();
  onTestFinished(() => local.dispose());
  const actor = local.actors[1];
  const blouse = actor.group.getObjectByName("StudioBlouse") as SkinnedMesh;
  const { _cloth, uv } = blouse.geometry.attributes;
  const panel = (i: number) => _cloth.getY(i) === 0;
  const sleeve = (i: number) => !panel(i) && uv.getY(i) > 1 / 56 && uv.getY(i) < 21 / 56;
  const air = { speed: 12, direction: 225, gusts: true };
  for (const frame of [116, 486, 569]) {
    for (let i = frame - 5; i <= frame; i++) {
      actor.update(1 / dance.fps, sampleFrame(dance, i).actors[1], air);
    }
    actor.group.updateMatrixWorld(true);
    expect(piercesCloth(blouse, clothSurface(blouse, panel), sleeve), String(frame)).toBe(false);
  }
  // 最後は右腕を胸の前へ伸ばす姿勢。正面から見た後ろ脇の余りを帯の端から測る。
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const band = deformed(skirt).filter((_, i) => skirt.geometry.attributes.uv.getY(i) === 0);
  const rest = blouse.geometry.attributes.restPosition;
  const back = deformed(blouse).filter((_, i) => panel(i) && rest.getY(i) < 0.84 && rest.getZ(i) < -0.02);
  const ease = Math.min(...band.map(p => p.x)) - Math.min(...back.map(p => p.x));
  expect(ease).toBeGreaterThan(0);
  expect(ease).toBeLessThan(0.023);
});

it("藤沢が両手を入れ替える瞬間も左の指先が右袖を貫かない", () => {
  for (const frame of [375.625, 375.75, 375.875, 376, 542.75, 543, 543.125, 543.375, 543.75]) {
    const mesh = danceAt(1, frame);
    const skin = mesh("Skin");
    const blouse = mesh("StudioBlouse");
    const sleeve = clothSurface(blouse, i => blouse.geometry.attributes._cloth.getY(i) < 0);
    const left = (i: number) => skin.geometry.attributes.uv1.getX(i) > 0;
    expect(piercesCloth(skin, sleeve, left), String(frame)).toBe(false);
  }
});

it("ダンスで膝を上げるときも脚を開くときも、太腿とすねがスカートの表地と折り返しを突き抜けない", () => {
  for (const frame of [13, 27, 44, 85, 513, 553, 585]) {
    const mesh = danceAt(1, frame);
    const layer = mesh("BaseLayer");
    const { uv1 } = layer.geometry.attributes;
    const leg = (i: number) => Math.abs(uv1.getX(i)) === 2;
    expect(piercesCloth(layer, clothSurface(mesh("Skirt")), leg), String(frame)).toBe(false);
  }
});

it("左右に踏み込むと、スカートの脇が緩やかに絞られ、裾で広がる", () => {
  const mesh = cast.actors[1].group.getObjectByName("Skirt") as SkinnedMesh;
  const { uv, position, _cloth: cut } = mesh.geometry.attributes;
  const side = Array.from({ length: uv.count }, (_, i) => i).filter(
    i => Math.abs(uv.getX(i) - 0.25) < 0.001 && cut.getW(i) >= 0
  );
  const row = (t: number) => side.reduce((i, j) => (Math.abs(uv.getY(i) - t) < Math.abs(uv.getY(j) - t) ? i : j));
  const [top, middle, edge] = [0.55, 0.76, 1].map(row);
  // カメラの傾きやスカート全体の横移動を含めず、脇線の弦と中間点の距離を測る。
  for (const frame of [513, 585]) {
    danceAt(1, frame);
    const t = (position.getY(middle) - position.getY(top)) / (position.getY(edge) - position.getY(top));
    const chord = position.getX(top) + t * (position.getX(edge) - position.getX(top));
    const inset = chord - position.getX(middle);
    expect(inset, String(frame)).toBeGreaterThan(0.002);
    expect(inset, String(frame)).toBeLessThan(0.024);
  }
});

it("踊りで肘を腰に寄せるときも、袖口と前腕がスカートへ潜らない", () => {
  for (const frame of [38, 39, 40, 62, 202, 270, 381]) {
    const mesh = danceAt(1, frame);
    const top = mesh("StudioBlouse");
    const { uv, _cloth: cut } = top.geometry.attributes;
    const forearm = (i: number) => cut.getX(i) > 0 && uv.getY(i) > 0.48;
    expect(piercesCloth(top, clothSurface(mesh("Skirt")), forearm), String(frame)).toBe(false);
  }
});

it("杉浦が左手を下ろすと、親指の先の関節は人差し指の横に沿い、指先や爪が重ならない", () => {
  for (const frame of [29, 375, 513, 534, 600]) {
    const skin = danceAt(0, frame)("Skin");
    const { joint } = armPose(skin, "L");
    const gap = joint("Thumb3").distanceTo(joint("Index2"));
    expect(gap, String(frame)).toBeLessThan(0.045);
    const { uv1, palmMap } = skin.geometry.attributes;
    const digit = (i: number) => Math.ceil(uv1.getX(i) / 3);
    const index = clothSurface(skin, i => digit(i) === 2 && palmMap.getW(i) > 0.08);
    const tip = (i: number) => digit(i) === 1 && palmMap.getW(i) > 1.45;
    expect(piercesCloth(skin, index, tip), String(frame)).toBe(false);
  }
});

it("ADの指の観測値と手首の向きは、前後に見失ったコマがあっても変えない", () => {
  for (const [frame, row] of dance.details.entries()) {
    const { hands } = sampleFrame(dance, frame).actors[2].dance!;
    for (const [side, hand] of hands.entries()) {
      const tracked = (row[2][0] & (2 << side)) !== 0;
      const length = tracked ? 8 : 3;
      const start = 5 + 8 * side;
      expect(hand.slice(0, length), `${frame} / ${side}`).toEqual(row[2].slice(start, start + length));
    }
  }
});

it("ダンスで握った四指の腹が掌に沿い、親指が他の指を貫かず人差し指か中指に重なる", () => {
  for (const [actor, frame, side, limit = 0.006] of [
    [0, 125, -1],
    [1, 295, 1],
    [1, 401, -1],
    [1, 538, 1],
    [2, 475, 1],
    [2, 513, -1],
    [2, 515, -1],
    [2, 585, 1],
    // 画面外で握りかけた右手は指腹をつけず、人差し指だけ鉤状に残さない。
    [2, 538, -1, 0.012],
    [2, 539, -1, 0.012],
    [2, 540, -1, 0.012],
    [2, 544.5, -1, 0.012],
  ] as const) {
    const mesh = danceAt(actor, frame)("Skin");
    const { uv, uv1, palmMap } = mesh.geometry.attributes;
    const digit = (i: number) => Math.ceil((side * uv1.getX(i)) / 3);
    const depth = (i: number) => palmMap.getW(i);
    const palm = clothSurface(mesh, i => digit(i) > 0 && depth(i) < (digit(i) === 1 ? 1.45 : 0.08));
    const fingers = clothSurface(mesh, i => (digit(i) === 2 || digit(i) === 3) && depth(i) > 0.08);
    const label = `${actor} / ${frame}`;
    expect(
      piercesCloth(mesh, fingers, i => digit(i) === 1 && depth(i) > 1.45),
      label
    ).toBe(false);
    expect(
      piercesCloth(mesh, palm, i => digit(i) > 1 && depth(i) > 1.95),
      label
    ).toBe(false);

    const gap = [Infinity, Infinity, Infinity, Infinity, Infinity];
    const box = new Box3(),
      closest = new Vector3(),
      p = new Vector3();
    const nearby: Triangle[] = [];
    for (let i = 0; i < uv1.count; i++) {
      const d = digit(i);
      const pad = d > 0 && depth(i) > 1.95 && palmMap.getZ(i) > 0.1 && uv.getX(i) < 0.5;
      if (!pad) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const target = d === 1 ? fingers : palm;
      nearby.length = 0;
      target.getBoxTriangles(box.set(p, p).expandByScalar(limit), nearby);
      for (const t of nearby) gap[d - 1] = Math.min(gap[d - 1], t.closestPointToPoint(p, closest).distanceTo(p));
    }
    expect(Math.max(...gap), label).toBeLessThan(limit);
  }
});

it("3人が手を返すとき、正面から見た人差し指と小指の並びが収録値に従い前腕が逆にねじれない", () => {
  for (const [actor, frame, side] of [
    [0, 375, "L"],
    [0, 570, "R"],
    [1, 545, "R"],
    [2, 472, "L"],
    [2, 475, "R"],
    [2, 485, "L"],
    [2, 513, "R"],
  ] as const) {
    const { joint, lower, upper, hand } = armPose(danceAt(actor, frame)("Skin"), side);
    const span = joint("Little1").sub(joint("Index1"));
    const right = side === "R";
    const projected = (right ? 1 : -1) * (hand.y * span.x - hand.x * span.y);
    const pronation = sampleFrame(dance, frame).actors[actor].dance!.hands[right ? 0 : 1][1];
    const label = `${actor}/${frame}${side}`;
    expect(projected * pronation, label).toBeGreaterThan(0.006);
    const toShoulder = upper.negate().projectOnPlane(lower);
    const radial = span.negate().projectOnPlane(lower);
    expect(radial.angleTo(toShoulder), label).toBeLessThan(Math.PI / 2);
  }
});

it("藤沢の左手が肘の真上を通っても掌の法線が1/4コマで12度以上跳ねない", () => {
  for (const peak of [238, 373]) {
    let previous: Vector3 | undefined;
    for (let frame = peak - 0.75; frame <= peak + 0.25; frame += 0.25) {
      const { joint, hand } = armPose(danceAt(1, frame)("Skin"), "L");
      const normal = joint("Index1").sub(joint("Little1")).cross(hand).normalize();
      if (previous) expect(normal.angleTo(previous), String(frame)).toBeLessThan(Math.PI / 15);
      previous = normal;
    }
  }
});

it("指先を伸ばして両手を返しても、手首から小指の末節まで互いを突き抜けない", () => {
  for (const [actor, frames] of [
    [0, [298.125, 298.25, 462]],
    [1, [395.5, 478, 544, 544.375, 544.5, 544.75, 544.875, 545, 545.125, 545.375, 561.5]],
    [2, [448.75, 449, 449.25, 477, 505, 505.5, 506, 515, 515.25, 515.5, 589.5, 589.625, 590.125]],
  ] as const) {
    for (const frame of frames) {
      const mesh = danceAt(actor, frame);
      const hands = mesh("Skin");
      const { uv1 } = hands.geometry.attributes;
      const left = (i: number) => uv1.getX(i) > 0;
      const right = (i: number) => uv1.getX(i) < 0;
      expect(piercesCloth(hands, clothSurface(hands, left), right), String(frame)).toBe(false);
      const skirted = actor === 1;
      if (skirted) expect(piercesCloth(hands, clothSurface(mesh("Skirt")), left), String(frame)).toBe(false);
    }
  }
});

it("藤沢の手が交差した直後に奥行きが1/8コマで2cm以上跳ねない", () => {
  const wrists = (frame: number) => {
    const skin = danceAt(1, frame)("Skin");
    return [armPose(skin, "L").wrist, armPose(skin, "R").wrist];
  };
  let previous = wrists(544.875);
  for (let frame = 545; frame <= 545.875; frame += 0.125) {
    const now = wrists(frame);
    for (const [side, point] of now.entries()) {
      expect(Math.abs(point.z - previous[side].z), String(frame)).toBeLessThan(0.02);
    }
    previous = now;
  }
});

it("藤沢が左手を肩まで上げても掌の付け根が袖山に潜らない", () => {
  for (const frame of [372.875, 373, 373.125, 373.25, 373.375]) {
    const mesh = danceAt(1, frame);
    const hand = mesh("Skin");
    const blouse = mesh("StudioBlouse");
    const left = (i: number) => hand.geometry.attributes.uv1.getX(i) > 0;
    const sleeve = (i: number) => blouse.geometry.attributes._cloth.getY(i) > 0;
    expect(piercesCloth(hand, clothSurface(blouse, sleeve), left), String(frame)).toBe(false);
  }
});

it("杉浦が手首を返しても掌の付け根は白いカフスの表地に突き出ない", () => {
  for (const frame of [0, 5, 187, 212, 518]) {
    const mesh = danceAt(0, frame);
    const hands = mesh("Skin");
    const shirt = mesh("Shirt");
    const { _cloth: cut } = shirt.geometry.attributes;
    // 袖の内側へ戻る縫い代は手首に触れる。表に出る綿布だけを調べる。
    const outer = (i: number) => cut.getZ(i) === 4 && cut.getW(i) >= 0;
    const hand = (i: number) => hands.geometry.attributes.uv1.getX(i) !== 0;
    expect(piercesCloth(hands, clothSurface(shirt, outer), hand), String(frame)).toBe(false);
  }
});

it("杉浦が立ち座りや解説で手首を返しても白いカフスの表地が途切れない", () => {
  const actor = cast.actors[0];
  const shirt = actor.group.getObjectByName("Shirt") as SkinnedMesh;
  const { _cloth: cut } = shirt.geometry.attributes;
  const outer = (i: number) => cut.getZ(i) === 4 && cut.getW(i) >= 0;
  for (const [action, time] of [
    ["stand", 1],
    ["walk", 0.6],
    ["sit", 4.9],
    ["sit", 1.3],
    ["cue", 2],
    ["program", 1],
    ["explain", 2],
  ] as const) {
    const skin = skinAt(actor, sampleAction(action, time));
    expect(
      piercesCloth(skin, clothSurface(shirt, outer), () => true),
      action
    ).toBe(false);
  }
});

it("藤沢がカンペを持っても前腕は袖口の表地に突き出ない", () => {
  const actor = cast.actors[1];
  const blouse = actor.group.getObjectByName("StudioBlouse") as SkinnedMesh;
  const { _cloth: cut, uv } = blouse.geometry.attributes;
  const outer = (i: number) => Math.abs(cut.getY(i)) === 1 && uv.getY(i) > 0.84 && Math.round(56 * uv.getY(i)) <= 54;
  const skin = skinAt(actor, sampleAction("cue", 2.3));
  expect(piercesCloth(skin, clothSurface(blouse, outer), () => true)).toBe(false);
});

it("藤沢の腕を下ろすと袖口は折り返しの厚みを保って手首に沿う", () => {
  const actor = cast.actors[1];
  const blouse = actor.group.getObjectByName("StudioBlouse") as SkinnedMesh;
  const { _cloth: cut, uv } = blouse.geometry.attributes;
  for (const [action, time] of [
    ["stand", 1],
    ["walk", 0.6],
  ] as const) {
    skinAt(actor, sampleAction(action, time));
    const points = deformed(blouse);
    for (const side of ["L", "R"]) {
      const sign = side === "L" ? 1 : -1;
      const wrist = blouse.skeleton.getBoneByName("Wrist" + side)!.getWorldPosition(new Vector3());
      const elbow = blouse.skeleton.getBoneByName("Elbow" + side)!.getWorldPosition(new Vector3());
      const axis = elbow.sub(wrist).normalize();
      const rim = points.filter((_, i) => cut.getY(i) === sign && Math.round(56 * uv.getY(i)) === 54);
      const turn = points.filter((_, i) => cut.getY(i) === sign && Math.round(56 * uv.getY(i)) === 55);
      const thickness = rim.map(p => Math.min(...turn.map(q => q.distanceTo(p))));
      expect(Math.min(...thickness)).toBeGreaterThan(0.0011);
      expect(Math.max(...thickness)).toBeLessThan(0.0016);
      const radii = rim.map(p => p.sub(wrist).projectOnPlane(axis).length());
      expect(radii.length).toBeGreaterThan(0);
      expect(Math.min(...radii)).toBeGreaterThan(0.024);
      expect(Math.max(...radii)).toBeLessThan(0.03);
    }
  }
});

it("踊りで親指から小指までがズボンやブラウスを突き抜けない", () => {
  for (const [index, frame] of [
    [0, 187],
    [1, 372.9375],
    [1, 373],
    [1, 373.0625],
    [1, 374],
  ] as const) {
    const mesh = danceAt(index, frame);
    const hand = mesh("Skin");
    const finger = (i: number) => hand.geometry.attributes.uv1.getX(i) !== 0;
    const garment = mesh(index === 0 ? "Trousers" : "StudioBlouse");
    const bodice = (i: number) => garment.geometry.attributes._cloth.getX(i) <= 0;
    const surface = clothSurface(garment, index === 1 ? bodice : undefined);
    expect(piercesCloth(hand, surface, finger), String(frame)).toBe(false);
  }
});

it("片膝を上げたとき、軸脚の膝下で同じ布が縦に引き延ばされない", () => {
  for (const frame of [13, 27, 44, 85]) {
    const skirt = danceAt(1, frame)("Skirt");
    const { uv, position, restPosition } = skirt.geometry.attributes;
    const side = frame === 13 || frame === 44 ? 1 : -1;
    const seam = Array.from({ length: uv.count }, (_, i) => i)
      .filter(i => {
        const u = uv.getX(i) - Math.round(uv.getX(i)),
          t = uv.getY(i);
        return Math.abs(u - side / 6) < 0.001 && t > 0.74 && t < 0.85;
      })
      .sort((i, j) => uv.getY(i) - uv.getY(j));
    const length = (attr: typeof position) => {
      const a = new Vector3(),
        b = new Vector3();
      let sum = 0;
      for (let j = 1; j < seam.length; ++j)
        sum += a.fromBufferAttribute(attr, seam[j - 1]).distanceTo(b.fromBufferAttribute(attr, seam[j]));
      return sum;
    };
    const stretch = length(position) / length(restPosition);
    expect(stretch).toBeGreaterThan(0.75);
    expect(stretch).toBeLessThan(1.25);
  }
});

it("入場の踏み替えで前裾が急にしぼんで跳ね返らない", () => {
  const actor = cast.actors[1];
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const { position, uv, _cloth: seam } = skirt.geometry.attributes;
  const hem = Array.from({ length: uv.count }, (_, i) => i).filter(i => seam.getW(i) === 0);
  const front: number[] = [];
  for (let frame = 76; frame <= 86; frame++) {
    actor.update(1 / dance.fps, walkOnPose(1, frame / dance.fps).pose, studioAir);
    front.push(Math.max(...hem.map(i => position.getZ(i))));
  }
  // 急な折れが減っても、脚を揃えたときに裾が膨らんだままにならない。
  expect(front[4] - front[8]).toBeGreaterThan(0.07);
  for (let j = 1; j + 1 < front.length; ++j) {
    const change = front[j - 1] - 2 * front[j] + front[j + 1];
    expect(Math.abs(change)).toBeLessThan(0.034);
  }
});

it("膝を振り上げると前裾が後ろ裾より高くなり、踏み替えると引き上げる側が変わる", () => {
  const actor = cast.actors[1];
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const { position, uv, _cloth: seam } = skirt.geometry.attributes;
  const rim = Array.from({ length: uv.count }, (_, i) => i).filter(i => seam.getW(i) === 0);
  const edge = (zone: (u: number) => boolean) => {
    const samples = rim.filter(i => zone(uv.getX(i) - Math.round(uv.getX(i))));
    return samples.reduce((sum, i) => sum + position.getY(i), 0) / samples.length;
  };
  for (const frame of [13, 27, 44, 85]) {
    for (let i = frame - 3; i <= frame; i++) actor.update(1 / dance.fps, sampleFrame(dance, i).actors[1], studioAir);
    const lift = edge(u => Math.abs(u) < 0.08) - edge(u => Math.abs(u) > 0.41);
    const right = edge(u => u > -0.16 && u < -0.06);
    const left = edge(u => u > 0.06 && u < 0.16);
    const rightLeads = frame === 13 || frame === 44;
    expect(lift).toBeGreaterThan(0.004);
    expect(lift).toBeLessThan(0.016);
    expect(rightLeads ? right - left : left - right).toBeGreaterThan(0.0007);
  }
});

it("強風下でも、スカートは膝の上の指腹を抜けず、手の重さで留まる", () => {
  const actor = cast.actors[1];
  const pose = sampleAction("sit", 2.74);
  for (let k = 0; k < 5; ++k) actor.update(1 / 30, pose, { speed: 8, direction: 225, gusts: true });
  actor.group.updateMatrixWorld(true);
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const skin = actor.group.getObjectByName("Skin") as SkinnedMesh;
  const { uv1 } = skin.geometry.attributes;
  const upper = clothSurface(skirt);
  const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
  const gaps = [Infinity, Infinity],
    p = new Vector3();
  for (let i = 0; i < uv1.count; ++i) {
    const digit = uv1.getX(i);
    if (!digit) continue;
    skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld);
    ray.origin.set(p.x, 1.1, p.z);
    const hit = upper.rayIntersect(ray);
    if (!hit) continue;
    const hand = digit > 0 ? 1 : 0;
    gaps[hand] = Math.min(gaps[hand], p.y - hit.position.y);
  }
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...gaps)).toBeLessThan(0.002);
});

it("女性が膝に手を置いて座るときも、スカートの左右端は鋭く折り返さない", () => {
  const actor = cast.actors[1];
  skinAt(actor, sampleAction("sit", 2.74));
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const { uv, _cloth: seam } = skirt.geometry.attributes;
  for (const side of [0.25, 0.75]) {
    const hem = Array.from({ length: uv.count }, (_, i) => i)
      .filter(i => seam.getW(i) === 0 && Math.abs(uv.getX(i) - side) < 0.1)
      .sort((a, b) => uv.getX(a) - uv.getX(b))
      .map(i => skirt.getVertexPosition(i, new Vector3()));
    expect(hem.length).toBeGreaterThan(8);
    const outer = Math.max(...hem.map(point => Math.abs(point.x)));
    const lowest = hem.reduce((a, b) => (a.y < b.y ? a : b));
    expect(outer - Math.abs(lowest.x)).toBeGreaterThan(0.004);
    expect(outer - Math.abs(lowest.x)).toBeLessThan(0.025);
    const edges = hem.slice(1).map((end, i) => end.clone().sub(hem[i]).normalize());
    for (let i = 1; i < edges.length; ++i) {
      expect(edges[i - 1].dot(edges[i])).toBeGreaterThan(0.5);
    }
  }
});

it("斜め前から風を受けて座る途中でも、膝下がスカートの裾の折り返しを抜けない", () => {
  const actor = cast.actors[1];
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const layer = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const { uv1 } = layer.geometry.attributes;
  const wind = { speed: 12, direction: 135, gusts: true };
  for (let i = 35; i <= 44; ++i) actor.update(1 / 30, sampleAction("sit", i / 30), wind);
  actor.group.updateMatrixWorld(true);
  expect(piercesCloth(layer, clothSurface(skirt), i => Math.abs(uv1.getX(i)) === 2)).toBe(false);
});

it("正面の突風で立ち上がるとき、試着用の椅子がある場合にだけ前縁が裾を止める", () => {
  const actor = cast.actors[1];
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const wind = { speed: 12, direction: 90, gusts: true };
  const point = new Vector3();
  const back = (pose: NewsPose) => {
    for (let i = 0; i < 5; ++i) actor.update(1 / 30, pose, wind);
    actor.group.updateMatrixWorld(true);
    const local = new Matrix4().copy(actor.group.matrixWorld).invert().multiply(skirt.matrixWorld);
    let z = Infinity;
    for (let i = 0; i < skirt.geometry.attributes.position.count; ++i) {
      skirt.getVertexPosition(i, point).applyMatrix4(local);
      const atEdge = Math.abs(point.x) < 0.12 && point.y >= 0.4 && point.y <= 0.448;
      if (atEdge) z = Math.min(z, point.z);
    }
    return z;
  };
  const pose = sampleAction("sit", 4.7);
  const contact = back(pose);
  expect(contact).toBeGreaterThan(0.219);
  expect(contact).toBeLessThan(0.23);
  expect(back({ ...pose, chair: false })).toBeLessThan(0.21);
});

it("着座時は布と臀部が座面の丸みに沿い、立ち直ると脚の形と法線が元へ戻る", () => {
  const actor = cast.actors[1];
  const layer = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const { position, normal, uv1 } = layer.geometry.attributes;
  const leg = Array.from({ length: position.count }, (_, i) => i).filter(i => Math.abs(uv1.getX(i)) === 2);
  const center = new Matrix4();
  const p = new Vector3();
  const underside = (mesh: SkinnedMesh) => {
    let bottom = Infinity;
    for (let i = 0; i < mesh.geometry.attributes.position.count; ++i) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(center);
      const cushion = Math.abs(p.x) < 0.105 && Math.abs(p.z) < 0.068;
      if (cushion) bottom = Math.min(bottom, p.y);
    }
    return bottom;
  };
  const move = (t: number) => skinAt(actor, sampleAction("sit", t));
  move(0);
  const rest = position.array.slice(),
    normals = normal.array.slice();
  for (let trial = 0; trial < 2; trial++) {
    move(1.67);
    move(2.74);
    center.copy(actor.group.matrixWorld).invert();
    const cloth = underside(skirt),
      skin = underside(layer);
    expect(cloth).toBeGreaterThan(0.47);
    expect(cloth).toBeLessThan(0.48);
    expect(skin - cloth).toBeGreaterThan(0.002);
    expect(skin - cloth).toBeLessThan(0.019);
    move(4.29);
    move(5.65);
    let drift = 0;
    for (const i of leg) {
      for (let axis = 0; axis < 3; ++axis) {
        const j = 3 * i + axis;
        drift = Math.max(drift, Math.abs(position.array[j] - rest[j]), Math.abs(normal.array[j] - normals[j]));
      }
    }
    expect(drift).toBeLessThan(0.000001);
  }
});

it.each([
  { posture: "着席中", pose: sampleAction("sit", 2.74) },
  { posture: "開脚中", pose: sampleFrame(dance, 553).actors[1] },
])("裾の折り返しが表側へ出ず、前と両脇に厚みがある（$posture）", ({ pose }) => {
  const actor = cast.actors[1];
  skinAt(actor, pose);
  const skirt = actor.group.getObjectByName("Skirt") as SkinnedMesh;
  const { uv, _cloth: seam } = skirt.geometry.attributes;
  const columns = new Map<number, number[]>();
  for (let i = 0; i < uv.count; ++i) {
    const u = uv.getX(i) - Math.round(uv.getX(i));
    const side = Math.abs(u) < 0.36;
    if (!side) continue;
    const ids = columns.get(u) ?? [];
    ids.push(i);
    columns.set(u, ids);
  }
  const samples = [...columns.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, ids]) =>
      ids
        .sort((a, b) => seam.getW(a) - seam.getW(b))
        .slice(0, 4)
        .map(i => skirt.getVertexPosition(i, new Vector3()))
    );
  expect(samples.length).toBeGreaterThan(48);
  for (let j = 1; j + 1 < samples.length; ++j) {
    const [inside, fold, edge, top] = samples[j];
    const across = samples[j + 1][2].clone().sub(samples[j - 1][2]);
    const outward = edge.clone().sub(top).cross(across).normalize();
    for (const point of [inside, fold]) {
      const thickness = edge.clone().sub(point).dot(outward);
      expect(thickness).toBeGreaterThan(0.0014);
      expect(thickness).toBeLessThan(0.0022);
    }
  }
});

it("カンペの両端は指腹の接する面に残り、束の上で中央と下端がたわむ", () => {
  for (const actor of cast.actors) {
    skinAt(actor, sampleAction("cue", 1.3));
    const card = actor.group.getObjectByName(actor.group.name + "_Card")!;
    const tilt = actor.group.name === "AD" ? Math.PI / 18 : 0;
    const part = (name: string) => {
      const mesh = card.getObjectByName(name) as Mesh;
      const local = new Matrix4().makeRotationX(tilt).multiply(mesh.matrix);
      const { position } = mesh.geometry.attributes;
      return Array.from({ length: position.count }, (_, i) =>
        new Vector3().fromBufferAttribute(position, i).applyMatrix4(local)
      );
    };
    const edge = part("CueCover");
    const stack = part("CuePaper");
    const sheet = part("CuePage");
    const height = (p: Vector3) => p.z;
    const support = sheet.filter(p => Math.abs(p.x) > 0.123 && Math.abs(p.y) < 0.09);
    expect(support.length).toBeGreaterThan(0);
    expect(Math.max(...support.map(p => Math.abs(p.z)))).toBeLessThan(0.00001);
    const bow = Math.max(...sheet.map(height));
    expect(bow).toBeGreaterThan(0.001);
    expect(bow).toBeLessThan(0.005);
    const gaps = [
      Math.min(...stack.map(height)) - Math.max(...edge.map(height)),
      Math.min(...sheet.map(height)) - Math.max(...stack.map(height)),
    ];
    expect(Math.min(...gaps)).toBeGreaterThan(0);
    expect(Math.max(...gaps)).toBeLessThan(0.0001);
  }
});

it("カンペの表紙と裏表紙の影は3人それぞれの実際の指腹に追従する", () => {
  const renderer = {} as WebGLRenderer;
  const scene = new Scene(),
    camera = new Camera();
  for (const actor of cast.actors) {
    const cue = sampleAction("cue", 1.31);
    const distances = cardGaps(actor, cue);
    const card = actor.group.getObjectByName(actor.group.name + "_Card")!;
    for (const side of ["CuePage", "CueCover"]) {
      const mesh = card.getObjectByName(side) as Mesh;
      const mat = mesh.material as Material;
      const shader = { ...ShaderLib.standard, uniforms: {} } as Parameters<typeof mat.onBeforeCompile>[0];
      mat.onBeforeCompile(shader, renderer);
      mat.onBeforeRender(renderer, scene, camera, mesh.geometry, mesh, actor.group);
      const pads = shader.uniforms.uPads.value as Vector3[];
      const thumb = side === "CueCover";
      const expected = distances.filter((_, i) => (i % 5 === 0) === thumb);
      expect(pads).toHaveLength(expected.length);
      for (const [i, pad] of pads.entries()) {
        expect(pad.z).toBeCloseTo(1000 * card.scale.x * expected[i], 3);
      }
      if (!thumb) continue;
      const web = shader.uniforms.uThenar.value as Vector3[];
      const crew = actor.group.name === "AD";
      if (!crew) {
        expect(Math.min(...web.map(p => p.z))).toBeGreaterThan(3);
        continue;
      }
      expect(Math.max(...web.map(p => p.z))).toBeLessThan(1);
      skinAt(actor, { ...neutral, raise: 1 });
      mat.onBeforeRender(renderer, scene, camera, mesh.geometry, mesh, actor.group);
      expect(web[0].z).toBeLessThan(1);
      expect(web[1].z).toBeGreaterThan(50);
    }
  }
});

it("藤沢のTポーズでは両手の親指が掌の下に沿い、4本の指先が扇状に開かない", () => {
  const skin = skinAt(cast.actors[1], sampleAction("tpose", 0));
  const { uv1 } = skin.geometry.attributes;
  const p = new Vector3();
  for (const side of ["L", "R"]) {
    const wrist = skin.skeleton.getBoneByName("Wrist" + side)!.getWorldPosition(new Vector3());
    const sign = side === "L" ? 1 : -1;
    const thumb = new Box3();
    const fingers = new Box3();
    for (let i = 0; i < uv1.count; i++) {
      const part = uv1.getX(i) * sign;
      const distal = part > 0 && part % 3 === 0;
      if (!distal) continue;
      skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).sub(wrist);
      const tip = part === 3 ? thumb : fingers;
      tip.expandByPoint(p);
    }
    expect(thumb.min.y).toBeGreaterThan(-0.034);
    expect(thumb.max.y).toBeLessThan(fingers.min.y);
    expect(fingers.max.y).toBeLessThan(0.012);
    expect(fingers.max.z - fingers.min.z).toBeGreaterThan(0.052);
    expect(fingers.max.z - fingers.min.z).toBeLessThan(0.064);
  }
});

it.each(["杉浦", "藤沢"])("%sの内腿が膝の踏み替えで交差せず、直立で元の形と法線に戻る", name => {
  const i = name === "杉浦" ? 0 : 1;
  const actor = cast.actors[i];
  const layer = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const { uv1, position, normal } = layer.geometry.attributes;
  const standing = sampleAction("stand", 0);
  skinAt(actor, standing);
  // 着衣中の描画範囲に含まれない内腿も、股ぐりの共有辺を除いて検査する。
  const left = (j: number) => uv1.getX(j) === 2 && uv1.getY(j) < 0.4;
  const right = (j: number) => uv1.getX(j) === -2 && uv1.getY(j) < 0.4;
  const thighs = Array.from({ length: position.count }, (_, j) => j).filter(j => left(j) || right(j));
  expect(thighs.length).toBeGreaterThan(0);
  const shape = () =>
    thighs.flatMap(j => [
      position.getX(j),
      position.getY(j),
      position.getZ(j),
      normal.getX(j),
      normal.getY(j),
      normal.getZ(j),
    ]);
  const before = shape();
  let compressed = false;
  for (const frame of [192, 194, 249, 360.5, 471]) {
    skinAt(actor, sampleFrame(dance, frame).actors[i]);
    compressed ||= shape().some((value, k) => value !== before[k]);
    expect(piercesCloth(layer, clothSurface(layer, left), right), String(frame)).toBe(false);
  }
  expect(compressed).toBe(true);
  skinAt(actor, standing);
  expect(shape()).toEqual(before);
});

it("杉浦のスラックスは着座と踏み込みで左右の内股が交差しない", () => {
  const actor = cast.actors[0];
  const pants = actor.group.getObjectByName("Trousers") as SkinnedMesh;
  const { uv1, _cloth: cut } = pants.geometry.attributes;
  // 型紙では縫い代が中央をまたぐ。座標の符号で左右を分けると、同じ脚の面まで数えてしまう。
  const left = (i: number) => uv1.getX(i) === 2 && cut.getW(i) < 0.65;
  const right = (i: number) => uv1.getX(i) === -2 && cut.getW(i) < 0.65;
  const poses = [
    sampleAction("sit", 2.6),
    sampleAction("walk", 1.1),
    ...[27, 192, 361, 470].map(f => sampleFrame(dance, f).actors[0]),
  ];
  for (const [index, pose] of poses.entries()) {
    skinAt(actor, pose);
    expect(piercesCloth(pants, clothSurface(pants, left), right), String(index)).toBe(false);
  }
});

it("杉浦のスラックスが踏み替えで張っても内腿は生地を突き抜けない", () => {
  const actor = cast.actors[0];
  const pants = actor.group.getObjectByName("Trousers") as SkinnedMesh;
  const layer = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const { restPosition: cut } = pants.geometry.attributes;
  const { uv1 } = layer.geometry.attributes;
  // 縫い代の中央側へ張り出した生地も含め、反対の脚に当たらないか左右両側から調べる。
  const side = (sign: number) => ({
    panel: (i: number) => sign * cut.getX(i) > 0 && cut.getY(i) < 0.61,
    thigh: (i: number) => uv1.getX(i) === -2 * sign && uv1.getY(i) < 0.45,
  });
  const sides = [side(-1), side(1)];
  for (const frame of [190, 192, 249, 361, 470, 498]) {
    skinAt(actor, sampleFrame(dance, frame).actors[0]);
    for (const { panel, thigh } of sides)
      expect(piercesCloth(layer, clothSurface(pants, panel), thigh), String(frame)).toBe(false);
  }
  skinAt(actor, sampleAction("stand", 0));
});

it("杉浦のスラックスは開脚時も内腿の付け根から膝へ急に細くならない", () => {
  const actor = cast.actors[0];
  const pants = actor.group.getObjectByName("Trousers") as SkinnedMesh;
  const { uv1, _cloth: cut } = pants.geometry.attributes;
  for (const f of [0, 190, 192, 194, 498]) {
    skinAt(actor, sampleFrame(dance, f).actors[0]);
    const hip = pants.skeleton.getBoneByName("HipL")!.getWorldPosition(new Vector3());
    const axis = pants.skeleton.getBoneByName("KneeL")!.getWorldPosition(new Vector3()).sub(hip).normalize();
    // 縫い目の頂点数に依存しないよう、左脚内側の40 mm幅の帯ごとに大腿軸からの距離を平均する。
    const inner = deformed(pants)
      .filter((_, i) => uv1.getX(i) === 2 && cut.getX(i) < -0.96)
      .map(point => {
        point.sub(hip);
        const along = point.dot(axis);
        return { along, radius: point.addScaledVector(axis, -along).length() };
      });
    const meanRadius = (from: number) => {
      const band = inner.filter(({ along }) => along >= from && along < from + 0.04);
      expect(band.length).toBeGreaterThan(0);
      return band.reduce((sum, { radius }) => sum + radius, 0) / band.length;
    };
    expect(meanRadius(0.12) - meanRadius(0.24), String(f)).toBeLessThan(0.03);
  }
  skinAt(actor, sampleAction("stand", 0));
});

it("杉浦のスラックスは踏み込んだ腿を包み、脱ぐと圧迫が残らない", () => {
  const actor = cast.actors[0];
  const pants = actor.group.getObjectByName("Trousers") as SkinnedMesh;
  const layer = actor.group.getObjectByName("BaseLayer") as SkinnedMesh;
  const { position, normal, uv1 } = layer.geometry.attributes;
  const thigh = (i: number) => Math.abs(uv1.getX(i)) === 2 && uv1.getY(i) < 0.4;
  const region = Array.from({ length: position.count }, (_, i) => i).filter(thigh);
  const pose = sampleFrame(dance, 0).actors[0];
  const undressed = () => {
    pants.visible = false;
    skinAt(actor, pose);
    return region.flatMap(i => [
      position.getX(i),
      position.getY(i),
      position.getZ(i),
      normal.getX(i),
      normal.getY(i),
      normal.getZ(i),
    ]);
  };
  const visible = pants.visible;
  try {
    const free = undressed();
    pants.visible = true;
    skinAt(actor, pose);
    expect(piercesCloth(layer, clothSurface(pants), thigh)).toBe(false);
    expect(undressed()).toEqual(free);
  } finally {
    pants.visible = visible;
    skinAt(actor, sampleAction("stand", 0));
  }
});
