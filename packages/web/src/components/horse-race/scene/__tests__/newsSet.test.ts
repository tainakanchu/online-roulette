import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { beforeAll, expect, it } from "vitest";
import { expandNormals } from "../models";
import { cameraPose, studioView } from "../newsCameras";
import { modelBytes } from "./modelBytes";
import { sampleActors } from "../../../../../tools/newsSampleActors";
import { previewSeat } from "../../../../../tools/newsSeatView";
import { sampleAction } from "../newsActions";

let studio: THREE.Group;
beforeAll(async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const bytes = await modelBytes("news-studio.glb");
  studio = expandNormals(await loader.parseAsync(bytes, "")).scene;
  studio.updateMatrixWorld(true);
});

const object = (name: string) => studio.getObjectByName(name)!;
const down = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 2, z), new THREE.Vector3(0, -1, 0));

it("天板下と台輪の発光帯はどの横位置でも腰板や台輪の面と重ならない", () => {
  const solid = ["Studio_DeskWood", "Studio_DeskNavy"].map(object);
  for (const y of [0.131, 0.141, 0.758, 0.762, 0.765]) {
    for (let i = -10; i <= 10; i++) {
      const line = new THREE.Raycaster(new THREE.Vector3(i / 5, y, 1), new THREE.Vector3(0, 0, -1));
      const light = line.intersectObject(object("Studio_NeonLine"))[0];
      const facade = line.intersectObjects(solid)[0];
      expect(light.distance).toBeLessThan(1.08);
      const behind = facade?.distance ?? Infinity;
      expect(behind - light.distance).toBeGreaterThan(0.0005);
    }
  }
});

it("左右の原稿は平らな中央を手の高さに保ち、外側だけが反る", () => {
  const paper = object("Studio_Paper");
  const box = new THREE.Box3().setFromObject(paper);
  expect(box.min.y).toBeCloseTo(0.82, 4);
  expect(box.max.y).toBeGreaterThan(0.83);
  for (const side of [-1, 1]) {
    for (const dx of [-0.03, 0, 0.04]) {
      const [top, page, lower, block] = down(side * 0.85 + dx, -0.12).intersectObject(paper);
      expect(page.distance - top.distance).toBeGreaterThan(0.00008);
      expect(lower.distance - page.distance).toBeGreaterThan(0.00008);
      expect(block.distance - lower.distance).toBeGreaterThan(0.00008);
      expect(top.point.y).toBeCloseTo(0.82675, 4);
      expect(Math.sign(top.uv!.x - 0.5)).toBe(side);
    }
  }
});

it("タブレット画面の四隅が天板の内側にあり、手を置く原稿から離れている", () => {
  const screen = object("TabletScreen") as THREE.Mesh;
  const surface = new THREE.Box3().setFromObject(screen);
  expect(surface.min.y - 0.82).toBeLessThan(0.02);
  expect(surface.max.y - surface.min.y).toBeGreaterThan(0.04);
  expect(surface.max.y).toBeLessThan(0.91);
  const point = new THREE.Vector3();
  const vertices = screen.geometry.getAttribute("position");
  for (let i = 0; i < vertices.count; i++) {
    point.fromBufferAttribute(vertices, i).applyMatrix4(screen.matrixWorld);
    const top = down(point.x, point.z).intersectObject(object("Studio_DeskTop"))[0];
    expect(top.point.y).toBeCloseTo(0.82, 4);
    expect(point.x).toBeGreaterThan(1.24);
  }
});

it("中央の放送カメラはレンズの上下までハーフミラーに触れず、底面の原稿を反射する", () => {
  const rig = object("StudioCamera2");
  for (const y of [1.15, 1.2, 1.25]) {
    const ray = new THREE.Raycaster(new THREE.Vector3(0, y, 3.2), new THREE.Vector3(0, 0, 1));
    const hits = ray.intersectObject(rig);
    const surface = (name: string) =>
      hits.find(hit => (hit.object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.name === name)!;
    const glass = surface("Prompter");
    const lens = surface("Objective");
    expect(lens.distance - glass.distance).toBeGreaterThan(0.01);
    const reflected = ray.ray.direction.clone().reflect(glass.face!.normal);
    const monitor = new THREE.Raycaster(glass.point, reflected).intersectObject(object("StudioCameraLabels"))[0];
    expect(monitor.point.y).toBeCloseTo(1.053, 4);
  }
});

it("縦長の放送画面でも、ツーショットや引きの下端にカメラのフードが映らない", () => {
  const rigs = studio.children.filter(child => child.name.startsWith("StudioCamera"));
  const pose = cameraPose([0, 0, 0], [0, 0, 0], 30);
  const ray = new THREE.Raycaster();
  for (const aspect of [0.35, 9 / 20, 9 / 16]) {
    for (const shot of ["opening", "twoShot", "closing"] as const) {
      const segment = {
        id: "closing",
        shot,
        speaker: null,
        seconds: 5,
        wall: "logo",
        telop: null,
        script: null,
      } as const;
      for (const t of [0, 1.4, 3.2, 5]) {
        studioView(segment, t, aspect, pose);
        const camera = new THREE.PerspectiveCamera(pose.fov, aspect, 0.05, 60);
        camera.position.copy(pose.position);
        camera.lookAt(pose.target);
        camera.updateMatrixWorld();
        ray.near = camera.near;
        for (const x of [-0.9, 0, 0.9]) {
          ray.setFromCamera(new THREE.Vector2(x, -1), camera);
          expect(ray.intersectObjects(rigs), `${shot} t=${t} aspect=${aspect} x=${x}`).toHaveLength(0);
        }
      }
    }
  }
});

it("椅子の中央は着席時の支持面を保ち、両縁に向かって高くなる", () => {
  for (const [side, name] of [
    [-1, "ChairL"],
    [1, "ChairR"],
  ] as const) {
    const height = (dx: number) => down(0.85 * side + dx, -0.55).intersectObject(object(name))[0].point.y;
    expect(height(0)).toBeCloseTo(0.56, 4);
    expect(height(-0.22)).toBeGreaterThan(height(0));
    expect(height(0.22)).toBeGreaterThan(height(0));
  }
});

it("試着の座面は腰から前端と側面へたわみが弱まり、立つと元に戻る。放送用の座面は動かない", () => {
  const live = object("ChairL");
  const chair = live.clone();
  chair.position.set(0, 0, 0);
  chair.updateMatrixWorld(true);
  const settle = previewSeat(chair);
  const height = (x: number, z = 0) => down(x, z).intersectObject(chair)[0].point.y;
  const edge = height(0.22, 0.09);
  const thigh = height(0.08, 0.175);
  for (const [subject, sink] of [
    ["AnchorM", 0.047],
    ["AD", 0.031],
    ["AnchorF", 0.007],
  ] as const) {
    settle(subject, 0);
    expect(0.48 - height(0)).toBeCloseTo(sink, 2);
    const sideDrop = edge - height(0.22, 0.09);
    const skirt = subject === "AnchorF";
    if (skirt) {
      expect(sideDrop).toBeCloseTo(0, 5);
    } else {
      const frontDrop = thigh - height(0.08, 0.175);
      expect(sideDrop).toBeGreaterThan(0.003);
      expect(sideDrop).toBeLessThan(0.012);
      expect(frontDrop).toBeGreaterThan(sideDrop);
      expect(frontDrop).toBeLessThan(sink * 0.6);
    }
    settle(subject, 0.08);
    expect(height(0)).toBeGreaterThan(0.48 - sink);
    expect(height(0)).toBeLessThan(0.48);
    settle(subject, 1);
    expect(height(0)).toBeCloseTo(0.48, 5);
    expect(height(0.22, 0.09)).toBeCloseTo(edge, 5);
    expect(height(0.08, 0.175)).toBeCloseTo(thigh, 5);
  }
  expect(down(-0.85, -0.55).intersectObject(live)[0].point.y).toBeCloseTo(0.56, 5);
  const front = new THREE.Raycaster(new THREE.Vector3(-0.85, 0.52, 0), new THREE.Vector3(0, 0, -1));
  expect(front.intersectObject(live)[0].point.z).toBeCloseTo(-0.31, 4);
});

it("試着で座ると男性用ジャケットの後ろ裾が左右とも座面に沿い、試着を終えると元に戻る", async () => {
  const chair = object("ChairL").clone();
  chair.position.set(0, 0, 0);
  chair.updateMatrixWorld(true);
  const settle = previewSeat(chair);
  const cast = await sampleActors();
  try {
    const actor = cast.actors[0];
    const jacket = actor.group.getObjectByName("SuitM") as THREE.SkinnedMesh;
    const point = new THREE.Vector3();
    const pose = sampleAction("sit", 2.8);
    const withoutChair = { ...pose, chair: false };
    actor.update(0, withoutChair);
    const original = jacket.geometry.attributes.position.array.slice();
    settle("AnchorM", pose.stand);
    actor.update(0, pose);
    actor.group.updateMatrixWorld(true);
    const local = actor.group.matrixWorld.clone().invert().multiply(jacket.matrixWorld);
    const nearest = [Infinity, Infinity, Infinity];
    const cut = jacket.geometry.getAttribute("restPosition");
    const folds = [Infinity, Infinity];
    for (let i = 0; i < jacket.geometry.attributes.position.count; ++i) {
      jacket.getVertexPosition(i, point).applyMatrix4(local);
      const rear = point.y < 0.51 && point.z < -0.09 && Math.abs(point.x) < 0.16;
      const flank = Math.abs(cut.getX(i)) > 0.16 && cut.getZ(i) < -0.044 && cut.getZ(i) > -0.075;
      const fold = flank && cut.getY(i) > 0.504 && cut.getY(i) < 0.508;
      const touching = rear || fold;
      if (!touching) continue;
      const region = Math.abs(point.x) < 0.06 ? 1 : point.x < 0 ? 0 : 2;
      const seat = down(point.x, point.z).intersectObject(chair)[0].point.y;
      const side = point.x < 0 ? 0 : 1;
      if (fold) folds[side] = Math.min(folds[side], point.y - seat);
      if (rear) nearest[region] = Math.min(nearest[region], point.y - seat);
    }
    // 脇の折り返しの上まで座面に押し潰されない。
    for (const gap of folds) {
      expect(gap).toBeGreaterThan(0.006);
      expect(gap).toBeLessThan(0.014);
    }
    for (const gap of nearest) {
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(0.005);
    }
    actor.update(0, withoutChair);
    expect(jacket.geometry.attributes.position.array).toEqual(original);
  } finally {
    cast.dispose();
  }
});

it("座る途中と立つ途中に垂れたスカートの裾が座面の前端を横切らない", async () => {
  const chair = object("ChairL").clone();
  chair.position.set(0, 0, 0);
  chair.updateMatrixWorld(true);
  const settle = previewSeat(chair);
  const front = new THREE.Raycaster(new THREE.Vector3(0, 0.44, 0.4), new THREE.Vector3(0, 0, -1));
  const cast = await sampleActors();
  try {
    const actor = cast.actors[1];
    const skirt = actor.group.getObjectByName("Skirt") as THREE.SkinnedMesh;
    const point = new THREE.Vector3();
    for (const t of [1.2, 4.6]) {
      const pose = sampleAction("sit", t);
      settle("AnchorF", pose.stand);
      actor.update(0, pose);
      actor.group.updateMatrixWorld(true);
      const local = actor.group.matrixWorld.clone().invert().multiply(skirt.matrixWorld);
      let rearHem = Infinity;
      for (let i = 0; i < skirt.geometry.attributes.position.count; i++) {
        skirt.getVertexPosition(i, point).applyMatrix4(local);
        const nearSeat = point.y >= 0.4 && point.y <= 0.48;
        if (nearSeat) rearHem = Math.min(rearHem, point.z);
      }
      expect(Number.isFinite(rearHem)).toBe(true);
      expect(rearHem).toBeGreaterThan(front.intersectObject(chair)[0].point.z);
    }
  } finally {
    cast.dispose();
  }
});

it("左右の鉢の土は縁より低く、株元で照り返しが弱まる", () => {
  const soil = object("Studio_Moss");
  for (const side of [-1, 1]) {
    const probe = (offset: number) => down(side * (6.03 + offset), -3.25);
    const center = probe(0).intersectObject(soil)[0];
    const outside = probe(0.178).intersectObject(soil)[0];
    const rim = probe(0.238).intersectObject(object("Studio_Pot"))[0];
    expect(rim.point.y).toBeGreaterThan(center.point.y);
    expect(rim.point.y).toBeGreaterThan(outside.point.y);
    expect(center.uv!.x).toBeLessThan(outside.uv!.x);
  }
});

it("読み上げやお辞儀で身頃と腰帯が天板の内縁に入り込まない", async () => {
  const cast = await sampleActors();
  try {
    const desk = object("Studio_DeskTop");
    const alongZ = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
    const p = new THREE.Vector3();
    for (const [i, names] of [
      ["Shirt", "SuitM"],
      ["StudioBlouse", "Skirt"],
    ].entries()) {
      const actor = cast.actors[i];
      for (const action of ["program", "read", "bow", "turn"] as const) {
        actor.update(1 / 30, sampleAction(action, 1.4));
        actor.group.updateMatrixWorld(true);
        const front = new Map<number, THREE.Vector3>();
        for (const name of names) {
          const mesh = actor.group.getObjectByName(name) as THREE.SkinnedMesh;
          const { position } = mesh.geometry.attributes;
          for (let j = 0; j < position.count; ++j) {
            mesh.getVertexPosition(j, p).applyMatrix4(mesh.matrixWorld);
            const nearEdge = p.y >= 0.78 && p.y <= 0.82;
            if (!nearEdge) continue;
            const band = Math.round(p.x * 200);
            const tip = front.get(band);
            if (!tip) front.set(band, p.clone());
            else if (p.z > tip.z) tip.copy(p);
          }
        }
        expect(front.size).toBeGreaterThan(0);
        for (const tip of front.values()) {
          alongZ.ray.origin.set(tip.x, tip.y, -1);
          const edge = alongZ.intersectObject(desk)[0];
          expect(edge.point.z - tip.z, action).toBeGreaterThan(0);
        }
      }
    }
  } finally {
    cast.dispose();
  }
});
