import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { expandNormals } from "../models";
import { neutral, sampleAction, type NewsPose } from "../newsActions";
import { NewsCrew } from "../newsCrew";
import { sampleFrame, type Choreography } from "../newsDance";
import { HairContact } from "../newsHairContact";
import { fitEarPads } from "../newsEquipment";
import { fibers } from "../newsFibers";
import type { CastAssets } from "../newsWardrobe";
import { modelBytes } from "./modelBytes";

const dance: Choreography = JSON.parse(
  readFileSync(new URL("../../../../../public/models/news/dance.json", import.meta.url), "utf8")
);
let files: CastAssets;
let actor: NewsCrew;
let head: THREE.Object3D;
const material = new THREE.MeshStandardMaterial();
const polo = new THREE.MeshPhysicalMaterial();

beforeAll(async () => {
  const read = async (model: string) => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    return expandNormals(await loader.parseAsync(await modelBytes(`news-${model}.glb`), ""));
  };
  const [human, wardrobe, equipment] = await Promise.all(["ad", "wardrobe", "equipment"].map(read));
  files = { human, wardrobe, equipment };
  actor = new NewsCrew(files, part => (part.materialName === "StaffShirt" ? polo : material));
  head = actor.group.getObjectByName("AD_Head")!;
});

afterAll(() => {
  actor.dispose();
  material.dispose();
  polo.dispose();
});

function setPose(pose: NewsPose) {
  actor.update(1 / 30, pose);
  actor.group.updateMatrixWorld(true);
}

function part(layer: string, name: string, crew = actor) {
  let found: THREE.Mesh | undefined;
  crew.group.traverse(node => {
    const match =
      node instanceof THREE.Mesh && node.name === name && (node.userData.garment ?? node.userData.layer) === layer;
    if (match) found = node;
  });
  if (!found) throw new Error(`Missing ${layer}.${name}`);
  return found;
}

function points(mesh: THREE.Mesh) {
  return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld)
  );
}

function nearest(a: THREE.Vector3[], b: THREE.Vector3[]) {
  let gap = Infinity;
  for (const p of a) for (const q of b) gap = Math.min(gap, p.distanceToSquared(q));
  return Math.sqrt(gap);
}

it("ADが振り向いても踊っても、腰と耳の端子から同じケーブルが離れない", () => {
  const cable = part("Radio", "Headset");
  expect(cable).toBeInstanceOf(THREE.SkinnedMesh);
  const sockets = part("Radio", "EarPad");
  const y = sockets.geometry.getAttribute("position");
  for (const pose of [
    neutral,
    { ...neutral, yaw: -0.8, pitch: 0.2 },
    { ...neutral, yaw: 0.8, pitch: -0.2 },
    ...[364, 401, 456, 555].map(frame => sampleFrame(dance, frame).actors[2]),
  ]) {
    setPose(pose);
    const lead = points(cable);
    expect(nearest(lead, points(part("equipment", "Radio")))).toBeLessThan(0.002);
    const rubber = points(sockets);
    const aerial = rubber.filter((_, i) => y.getY(i) > 0.99);
    expect(aerial.length).toBeGreaterThan(0);
    expect(nearest(lead, rubber)).toBeLessThan(0.002);
    expect(nearest(lead, aerial)).toBeGreaterThan(0.008);
  }
});

it("ADの首を深く曲げても、耳とクリップの間のコードが折れず丸い断面を保つ", () => {
  const cable = part("Radio", "Headset");
  const { restPosition } = cable.geometry.attributes;
  for (const frame of [139, 252, 525, 556, 568]) {
    setPose(sampleFrame(dance, frame).actors[2]);
    const vertices = points(cable);
    const centers: THREE.Vector3[] = [];
    for (let i = 0; i < vertices.length; i += 8) {
      const aboveClip = restPosition.getY(i) > 1.414;
      if (!aboveClip) continue;
      const ring = vertices.slice(i, i + 8);
      const center = ring.reduce((sum, point) => sum.add(point), new THREE.Vector3()).divideScalar(8);
      centers.push(center);
      for (const point of ring) {
        const radius = point.distanceTo(center);
        expect(radius).toBeGreaterThan(0.00158);
        expect(radius).toBeLessThan(0.00172);
      }
    }
    expect(centers.length).toBeGreaterThan(25);
    for (let i = 1; i < centers.length - 1; i++) {
      const before = new THREE.Vector3().subVectors(centers[i], centers[i - 1]);
      const after = new THREE.Vector3().subVectors(centers[i + 1], centers[i]);
      expect(before.angleTo(after)).toBeLessThan(THREE.MathUtils.degToRad(22));
    }
  }
});

function clearance(surface: THREE.Mesh) {
  const cloth = points(surface);
  const indices = surface.geometry.index!;
  const triangle = new THREE.Triangle();
  const normal = new THREE.Vector3();
  const delta = new THREE.Vector3();
  return (p: THREE.Vector3) => {
    let gap = Infinity;
    for (let i = 0; i < indices.count; i += 3) {
      triangle.set(cloth[indices.getX(i)], cloth[indices.getX(i + 1)], cloth[indices.getX(i + 2)]);
      triangle.closestPointToPoint(p, delta).sub(p);
      const closer = delta.lengthSq() < gap * gap;
      if (closer) gap = -Math.sign(triangle.getNormal(normal).dot(delta)) * delta.length();
    }
    return gap;
  };
}

it("突風の中で腰をひねっても、コードが長いアンテナの途中を横切らない", ({ onTestFinished }) => {
  const ad = new NewsCrew(files, () => material);
  onTestFinished(() => ad.dispose());
  const wire = part("Radio", "Headset", ad);
  const sockets = part("Radio", "EarPad", ad);
  let closest = Infinity;
  for (const frame of [455, 456, 457]) {
    ad.update(1 / 30, sampleFrame(dance, frame).actors[2], { speed: 12, direction: (frame - 455) * 15, gusts: true });
    ad.group.updateMatrixWorld(true);
    // 軸は縦長の面で上下の頂点から離れたまま貫通し得る。根元のプラグだけは接触が必要。
    const gap = clearance(sockets);
    const loop = points(wire).filter((_, i) => {
      const y = wire.geometry.attributes.restPosition.getY(i);
      return y > 0.989 && y < 1.024;
    });
    expect(loop.length).toBeGreaterThan(50);
    for (const p of loop) closest = Math.min(closest, Math.abs(gap(p)));
  }
  expect(closest).toBeGreaterThan(0.005);
});

it("正面の突風でポロが膨らんでも、無線機のコードは折れずにシャツの外を通る", ({ onTestFinished }) => {
  const ad = new NewsCrew(files, () => material);
  onTestFinished(() => ad.dispose());
  const wire = part("Radio", "Headset", ad);
  const pose = sampleFrame(dance, 28).actors[2];
  const gust = { speed: 12, direction: 90, gusts: true };
  for (let frame = 0; frame < 24; frame++) ad.update(1 / 30, pose, gust);
  ad.group.updateMatrixWorld(true);

  const gap = clearance(part("Polo", "StaffShirt", ad));
  const { restPosition } = wire.geometry.attributes;
  const vertices = points(wire);
  const centers: THREE.Vector3[] = [];
  const gaps: number[] = [];
  for (let i = 0; i < vertices.length; i += 8) {
    const y = restPosition.getY(i);
    const aboveClip = y > 1.392;
    if (aboveClip) break;
    const center = vertices
      .slice(i, i + 8)
      .reduce((sum, p) => sum.add(p), new THREE.Vector3())
      .divideScalar(8);
    centers.push(center);
    const nearCloth = y > 1.018 && y < 1.36;
    if (nearCloth) gaps.push(gap(center));
  }
  expect(gaps.length).toBeGreaterThan(30);
  expect(Math.min(...gaps)).toBeGreaterThan(0.00165);
  expect(Math.max(...gaps)).toBeLessThan(0.012);
  for (let i = 1; i < centers.length - 1; i++) {
    const before = new THREE.Vector3().subVectors(centers[i], centers[i - 1]);
    const after = new THREE.Vector3().subVectors(centers[i + 1], centers[i]);
    expect(before.angleTo(after)).toBeLessThan(THREE.MathUtils.degToRad(16));
  }
  expect(nearest(vertices, points(part("Pass", "CableClip", ad)))).toBeLessThan(0.002);
  expect(nearest(vertices.slice(0, 8), points(part("Radio", "EarPad", ad)))).toBeLessThan(0.002);
});

it("腰をひねってもベルトがシャツの外周に沿い、無線機は取付部から離れない", () => {
  const belt = part("Radio", "Belt");
  const clip = part("Radio", "IntercomMount");
  const panel = part("Radio", "RadioPanel");
  const shirt = part("Polo", "StaffShirt");
  const uv = belt.geometry.getAttribute("uv");
  const samples = Array.from({ length: uv.count }, (_, i) => i).filter(
    i => Math.abs(uv.getY(i) - 0.9625) < 0.002 && Math.abs(uv.getX(i) * 10 - Math.round(uv.getX(i) * 10)) < 0.002
  );
  const pairs = Array.from({ length: 10 }, (_, section) =>
    samples.filter(i => Math.round(uv.getX(i) * 10) === section)
  );
  const middle = Array.from({ length: uv.count }, (_, i) => i).filter(i => uv.getX(i) < 0.0001);
  const bottom = middle.find(i => uv.getY(i) < 0.001)!;
  const top = middle.find(i => uv.getY(i) > 0.999)!;
  expect(pairs.every(pair => pair.length === 2)).toBe(true);
  for (const pose of [
    sampleAction("sit", 4, true),
    ...[364, 405, 456].map(frame => sampleFrame(dance, frame).actors[2]),
  ]) {
    setPose(pose);
    const gap = clearance(shirt);
    const waist = points(belt);
    // 表と裏は同じUV。剣先が重なる区間でも内側の浮きと厚みを独立に検査する。
    for (const [a, b] of pairs) {
      const inner = Math.min(gap(waist[a]), gap(waist[b]));
      const thickness = waist[a].distanceTo(waist[b]);
      expect(inner).toBeGreaterThan(0.0001);
      expect(inner).toBeLessThan(0.006);
      expect(thickness).toBeGreaterThan(0.002);
      expect(thickness).toBeLessThan(0.008);
    }
    expect(nearest(points(clip), waist)).toBeLessThan(0.006);
    const seated = !pose.dance;
    if (seated) {
      const width = waist[top].distanceTo(waist[bottom]);
      expect(width).toBeGreaterThan(0.036);
      expect(width).toBeLessThan(0.043);
      expect(Math.min(...points(part("Radio", "Buckle")).map(gap))).toBeGreaterThan(0.001);
    }
  }
  const shift = panel.position.clone();
  actor.group.rotation.y = Math.PI;
  actor.update(0, sampleFrame(dance, 456).actors[2]);
  actor.group.rotation.y = 0;
  expect(panel.position.distanceTo(shift)).toBeLessThan(0.00001);
});

it("腰を下ろしてもポロシャツの締めじわは帯の中心線を追う", () => {
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof polo.onBeforeCompile>[0];
  polo.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const belt = part("Radio", "Belt");
  const uv = belt.geometry.getAttribute("uv");
  const shirt = part("Polo", "StaffShirt");
  const planes: Float32Array = shader.uniforms.uWaistPlanes.value;
  const sections = planes.length / 8;
  for (const pose of [neutral, sampleAction("sit", 4, true), sampleFrame(dance, 364).actors[2]]) {
    setPose(pose);
    const local: THREE.Matrix4 = shader.uniforms.uWaistLocal.value;
    const positions = points(belt);
    const gaps = [];
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i) * sections;
      const aligned = Math.abs(u - Math.round(u)) < 0.002 && Math.abs(uv.getY(i) - 0.5) < 0.002;
      if (!aligned) continue;
      const axis = new THREE.Vector4().fromArray(planes, Math.round(u) * 8);
      const p = shirt.worldToLocal(positions[i]).applyMatrix4(local);
      gaps.push(Math.abs(axis.dot(new THREE.Vector4(p.x, p.y, p.z, 1))));
    }
    expect(gaps.length).toBeGreaterThanOrEqual(sections);
    expect(Math.max(...gaps)).toBeLessThan(0.003);
  }
});

it("無線機の本体は踊りに追従して振れ、板ばねの軸から外れない", () => {
  const spring = part("Radio", "IntercomMount");
  const radio = part("Radio", "Radio");
  const display = part("Radio", "RadioPanel");
  const hinge = new THREE.Vector3(0.1266322, 0.93678112, -0.0026944);
  const swings = [];
  for (let frame = 344; frame <= 362; frame += 2) {
    setPose(sampleFrame(dance, frame).actors[2]);
    const pivot = spring.localToWorld(hinge.clone());
    for (const item of [radio, display]) {
      expect(item.localToWorld(hinge.clone()).distanceTo(pivot)).toBeLessThan(0.0001);
    }
    swings.push(spring.quaternion.angleTo(radio.quaternion));
  }
  expect(Math.max(...swings)).toBeLessThan(0.1);
  expect(Math.max(...swings) - Math.min(...swings)).toBeGreaterThan(0.012);
});

it("腕を上げたり胸前に引いたりしても首紐の両端が肩の生地に沈まず、帯幅を保つ", () => {
  const cord = part("Pass", "Lanyard");
  const polo = part("Polo", "StaffShirt");
  const { restPosition: rest, simulatedPosition, uv } = cord.geometry.attributes;
  const sections = new Map<number, number[]>();
  for (let i = 0; i < rest.count; i++) {
    const v = uv.getY(i);
    const section = sections.get(v) ?? [];
    section.push(i);
    sections.set(v, section);
  }
  const crest = [...sections.values()].filter(ids => ids.every(i => rest.getY(i) > 1.376 && rest.getZ(i) > 0.11));
  expect(crest.length).toBeGreaterThan(30);
  const index = polo.geometry.index!.array;
  const ray = new THREE.Ray(),
    hit = new THREE.Vector3();
  for (const pose of [neutral, sampleAction("raise", 1.4, true), sampleFrame(dance, 513).actors[2]]) {
    setPose(pose);
    const local = cord.matrixWorld.clone().invert();
    const fabric = points(polo).map(p => p.applyMatrix4(local));
    const tape = points(cord).map(p => p.applyMatrix4(local));
    const simulated = tape.map((_, i) => new THREE.Vector3().fromBufferAttribute(simulatedPosition, i));
    const gaps = [];
    for (const ids of crest) {
      const span = (vertices: THREE.Vector3[]) =>
        Math.max(...ids.flatMap(a => ids.map(b => vertices[a].distanceTo(vertices[b]))));
      expect(span(tape)).toBeCloseTo(span(simulated), 6);
      for (const i of ids) {
        const point = tape[i];
        ray.direction.set(0, 1.35 - point.y, 0.09 - point.z).normalize();
        ray.origin.copy(point).addScaledVector(ray.direction, -0.02);
        let gap = Infinity;
        for (let j = 0; j < index.length; j += 3) {
          const a = fabric[index[j]];
          const nearby = a.distanceToSquared(point) < 0.03 ** 2;
          if (!nearby) continue;
          const found = ray.intersectTriangle(a, fabric[index[j + 1]], fabric[index[j + 2]], false, hit);
          if (found) gap = Math.min(gap, hit.sub(point).dot(ray.direction));
        }
        const hitFabric = Number.isFinite(gap);
        if (hitFabric) gaps.push(gap);
      }
    }
    expect(gaps.length).toBeGreaterThan(300);
    expect(Math.min(...gaps)).toBeGreaterThan(0);
    expect(Math.max(...gaps)).toBeLessThan(0.009);
  }
});

it("風を受けたADの胸では、体・Tシャツ・首紐の順に重なる", ({ onTestFinished }) => {
  const ad = new NewsCrew(files, () => material);
  onTestFinished(() => ad.dispose());
  // 72コマ目だけでは胸前のたるみが再現しない。
  for (let i = 0; i <= 72; i++) {
    ad.update(1 / 30, sampleFrame(dance, i).actors[2], { speed: 12, direction: ((i + 1) * 15) % 360, gusts: true });
  }
  ad.group.updateMatrixWorld(true);
  const cord = ad.group.getObjectByName("Lanyard") as THREE.Mesh;
  const shirt = ad.group.getObjectByName("StaffShirt") as THREE.Mesh;
  const body = ad.group.getObjectByName("BaseLayer") as THREE.Mesh;
  const local = cord.matrixWorld.clone().invert();
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
  const hit = new THREE.Vector3();
  const front = (mesh: THREE.Mesh) => {
    const vertices = points(mesh).map(p => p.applyMatrix4(local));
    const index = mesh.geometry.index!.array;
    return (x: number, y: number) => {
      ray.origin.set(x, y, 0.35);
      let depth = -Infinity;
      for (let j = 0; j < index.length; j += 3) {
        const a = vertices[index[j]];
        const away = Math.abs(a.x - x) > 0.039 || Math.abs(a.y - y) > 0.039;
        if (away) continue;
        const found = ray.intersectTriangle(a, vertices[index[j + 1]], vertices[index[j + 2]], false, hit);
        if (found) depth = Math.max(depth, hit.z);
      }
      return depth;
    };
  };
  const form = front(body);
  const fabric = front(shirt);
  const gaps = [];
  for (const p of points(cord)) {
    p.applyMatrix4(local);
    const chest = p.y > 1.28 && p.y < 1.31 && p.z > 0.14;
    if (!chest) continue;
    const cloth = fabric(p.x, p.y);
    const inner = form(p.x, p.y);
    gaps.push(cloth - inner, p.z - cloth);
  }
  expect(gaps.length).toBeGreaterThan(40);
  expect(gaps.every(Number.isFinite)).toBe(true);
  expect(Math.min(...gaps)).toBeGreaterThan(0);
});

it("前傾時は名札が垂れ、ストラップと襟のケーブル留めは外れない", () => {
  const pass = part("Pass", "PassCard");
  const cord = part("Pass", "Lanyard");
  const swivel = part("Pass", "Clip");
  const keeper = part("Pass", "CableClip");
  const wire = part("Radio", "Headset");
  const leaning = sampleAction("sit", 1.8, true);
  actor.update(0.12, leaning);
  actor.group.updateMatrixWorld(true);
  const upright = new THREE.Vector3(0, 1, 0).transformDirection(pass.matrixWorld);
  const chest = new THREE.Vector3(0, 1, 0).transformDirection(cord.matrixWorld);
  expect(upright.y).toBeGreaterThan(0.99);
  expect(upright.y - chest.y).toBeGreaterThan(0.03);
  expect(nearest(points(cord), points(swivel))).toBeLessThan(0.002);
  expect(nearest(points(keeper), points(wire))).toBeLessThan(0.002);
  const suspended = points(cord);
  actor.update(0, leaning);
  actor.group.updateMatrixWorld(true);
  const paused = points(cord);
  expect(Math.max(...suspended.map((v, i) => v.distanceTo(paused[i])))).toBeLessThan(0.00001);
});

it("一時停止したまま前傾から立位や着座へ移ると、名札だけが前に張り出さずカンペとも離れる", () => {
  const pass = part("Pass", "PassSleeve");
  const cord = part("Pass", "Lanyard");
  const book = actor.group.getObjectByName("AD_Card")!;
  const cover = book.getObjectByName("CueCover") as THREE.Mesh;
  actor.update(0.12, sampleAction("sit", 1.5, true));
  for (const time of [0, 1.5, 2.8]) {
    actor.update(0, { ...sampleAction("sit", time, true), holdCard: true });
    actor.group.updateMatrixWorld(true);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(pass.matrixWorld);
    expect(up.y, String(time)).toBeGreaterThan(0.999);
    expect(book.visible).toBe(true);
    const local = book.matrixWorld.clone().invert();
    const depth = (p: THREE.Vector3) => p.applyMatrix4(local).z;
    const back = Math.min(...points(cover).map(depth));
    const front = Math.max(...points(pass).map(depth), ...points(cord).map(depth));
    expect(back - front, String(time)).toBeGreaterThan(0.04);
  }
});

it("揺れる名札をその場で一時停止すると慣性による傾きが保たれる", () => {
  const pass = part("Pass", "PassCard");
  actor.update(0.12, sampleAction("sit", 1.7, true));
  const pose = sampleAction("sit", 1.94, true);
  actor.update(1 / 30, pose);
  actor.group.updateMatrixWorld(true);
  const moving = pass.matrixWorld.clone();
  expect(new THREE.Vector3(0, 1, 0).transformDirection(moving).y).toBeLessThan(0.999);
  actor.update(0, pose);
  actor.group.updateMatrixWorld(true);
  expect(pass.matrixWorld.elements).toEqual(moving.elements);
});

it("耳に硬い筐体が触れず、風防は頬と唇から離れて口角の脇にある", () => {
  setPose(neutral);
  const skin = points(part("body", "Face"));
  const pad = nearest(skin, points(part("equipment", "EarPad")));
  expect(pad).toBeGreaterThan(0.00025);
  expect(pad).toBeLessThan(0.003);
  expect(nearest(skin, points(part("equipment", "Headset")))).toBeGreaterThan(0.005);
  const foam = part("mic", "Mic");
  expect(nearest(skin, points(foam))).toBeGreaterThan(0.02);
  foam.geometry.computeBoundingBox();
  const box = foam.geometry.boundingBox!;
  expect(box.min.x).toBeGreaterThan(0.037);
  expect(box.min.z).toBeGreaterThan(0.114);
  expect(box.min.y).toBeGreaterThan(0.034);
  expect(box.max.y).toBeLessThan(0.058);
});

it("装着時だけ左右のパッドと頭頂バンドが近くの毛束の横滑りを抑える", () => {
  const contact = new HairContact("AD", head, actor.group);
  const band = part("equipment", "Headset");
  contact.update();
  const probes = [
    [0.088, 0.127, -0.014],
    [-0.083, 0.151, 0.015],
    [0, 0.246, 0.008],
  ];
  for (const rest of probes) {
    const root = new THREE.Vector3().fromArray(rest);
    const tip = root.clone().add(new THREE.Vector3(0.008, 0.005, 0.004));
    contact.project(tip, 0, rest);
    expect(tip.distanceTo(root)).toBeLessThan(0.003);
  }
  band.visible = false;
  contact.update();
  const loose = new THREE.Vector3(-0.108, 0.151, 0.015);
  contact.project(loose, 0, probes[1]);
  expect(loose.x).toBe(-0.108);
  band.visible = true;
});

it("ADの毛束は左右の耳当てと同じ境界をGPUで参照し、首を振っても頂点バッファを転送し直さない", () => {
  const hair = fibers("AD");
  const crew = new NewsCrew(files, part => (part.materialName === "Fibers" ? hair : material));
  const head = crew.group.getObjectByName("AD_Head")!;
  const pad = fitEarPads(head)!;
  const { position, hairGrip } = (head.getObjectByName("Fibers") as THREE.Mesh).geometry.attributes;
  const texture: THREE.DataTexture = hair.uniforms.padLimits.value;
  const grid: THREE.Vector4 = hair.uniforms.padGrid.value;
  const { data, width, height } = texture.image;
  const point = new THREE.Vector3();
  let maximum = 0;
  for (let side = 0; side < 2; side++) {
    const rows = height / 2;
    for (let y = 1; y < rows - 1; y++)
      for (let z = 1; z < width - 1; z++) {
        point.set(side === 0 ? 0.15 : -0.15, grid.y + (y - grid.w) * grid.z, grid.x + (z - grid.w) * grid.z);
        pad.project(point);
        const limit = (data as Float32Array)[(side * rows + y) * width + z];
        maximum = Math.max(maximum, Math.abs(Math.abs(point.x) - limit));
      }
  }
  expect(maximum).toBeLessThan(0.000001);
  expect(hair.defines.HEADSET).toBe(1);
  expect(hairGrip.count).toBe(position.count);
  let pressure = 0,
    mismatch = 0;
  for (let i = 0; i < hairGrip.count; i += 2) {
    pressure = Math.max(pressure, hairGrip.getX(i));
    const difference = hairGrip.getX(i) !== hairGrip.getX(i + 1);
    if (difference) mismatch++;
  }
  expect(pressure).toBeCloseTo(0.978, 4);
  expect(mismatch).toBe(0);
  const version = (position as THREE.BufferAttribute).version;
  crew.update(1 / 30, sampleAction("turn", 1, true));
  expect((position as THREE.BufferAttribute).version).toBe(version);
  const released = vi.fn();
  texture.addEventListener("dispose", released);
  crew.dispose();
  hair.dispose();
  expect(released).toHaveBeenCalledOnce();
});

it("名札を表裏のどちらから見ても、透明ケースの内側に紙がある", () => {
  const paper = part("Pass", "PassCard");
  const cover = part("Pass", "PassSleeve");
  for (const pose of [neutral, sampleAction("sit", 1.8, true), sampleFrame(dance, 513).actors[2]]) {
    setPose(pose);
    const middle = new THREE.Box3().setFromPoints(points(paper)).getCenter(new THREE.Vector3());
    for (const side of [-1, 1]) {
      const normal = new THREE.Vector3(0, 0, side).transformDirection(paper.matrixWorld);
      const origin = middle.clone().addScaledVector(normal, 0.03);
      const ray = new THREE.Raycaster(origin, normal.negate());
      const ink = ray.intersectObject(paper)[0];
      const plastic = ray.intersectObject(cover)[0];
      const gap = ink.distance - plastic.distance;
      expect(gap).toBeGreaterThan(0.00025);
      expect(gap).toBeLessThan(0.00065);
    }
  }
});

it("スタッフ証の印刷面は胸の前、無線機の表示面は腰帯と同じ高さにある", () => {
  setPose(neutral);
  const shirt = points(part("Polo", "StaffShirt"));
  const pass = part("Pass", "PassCard");
  expect(nearest(points(pass), shirt)).toBeGreaterThan(0.002);
  const waist = new THREE.Box3().setFromPoints(points(part("Radio", "Belt")));
  const panel = part("Radio", "RadioPanel");
  const screen = new THREE.Box3().setFromPoints(points(panel));
  expect(screen.min.y).toBeGreaterThan(waist.min.y);
  expect(screen.max.y).toBeLessThan(waist.max.y);
  for (const item of [pass, panel]) {
    const uv = item.geometry.getAttribute("uv");
    const box = new THREE.Box2().setFromPoints(
      Array.from({ length: uv.count }, (_, i) => new THREE.Vector2(uv.getX(i), uv.getY(i)))
    );
    expect(Math.min(box.max.x - box.min.x, box.max.y - box.min.y)).toBeGreaterThan(0.8);
  }
});
