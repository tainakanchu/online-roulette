import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MAX_HORSES } from "@tainakanchu/roulette-core";
import type { CoatShade } from "../coatShade";
import { HorseModel } from "../horseModel";
import { Paddock } from "../paddock";
import { raceGear } from "../raceGear";
import { RUNNER_HEIGHT, RUNNER_RADIUS } from "../runnerSight";
import { createCourseUniforms } from "../surfaceCommon";

// The portraits, silks and cloths are painted at construction. Only their size matters here.
const context: unknown = new Proxy(
  {},
  {
    get: (_, key) => {
      if (key === "getImageData" || key === "createImageData") {
        return (a: number, b: number, width = a, height = b) => ({ data: new Uint8ClampedArray(4 * width * height) });
      }
      if (key === "measureText") return () => ({ width: 10 });
      if (String(key).startsWith("create")) return () => ({ addColorStop() {} });
      return () => {};
    },
    set: () => true,
  }
);
const lead = (seed: number) => new HorseModel({ number: 1, name: "Test", color: "#c33", seed });
/** In the saddle, as at the gate. */
const build = (seed: number) => {
  const horse = lead(seed);
  horse.setJockeyVisible(true);
  return horse;
};
let runner: HorseModel, double: HorseModel, hooded: HorseModel;

beforeAll(() => {
  const createElement = () => ({ width: 1, height: 1, style: {}, addEventListener() {}, getContext: () => context });
  vi.stubGlobal("document", { createElement, createElementNS: createElement });
  vi.stubGlobal("Path2D", class {});
  let seed = 32;
  while (!raceGear(seed).hood) seed++;
  [runner, double, hooded] = [31, 31, seed].map(build);
});

afterAll(() => {
  for (const horse of [runner, double, hooded]) horse.dispose();
  vi.unstubAllGlobals();
});

function meshes(horse: HorseModel) {
  const list: THREE.Mesh[] = [];
  horse.root.traverse(object => {
    if (object instanceof THREE.Mesh) list.push(object);
  });
  return list;
}
const materials = (mesh: THREE.Mesh): THREE.Material[] =>
  Array.isArray(mesh.material) ? mesh.material : [mesh.material];

const inside = (horse: HorseModel) =>
  horse as unknown as {
    coatUniforms: { shade: CoatShade };
    skinDetail: { skin: THREE.Mesh };
  };

// The state WebGLRenderer.setProgram() compares with the last mesh drawn in a material.
function layout(mesh: THREE.Mesh) {
  const { position, normal } = mesh.geometry.morphAttributes;
  return [mesh instanceof THREE.SkinnedMesh, mesh instanceof THREE.InstancedMesh, position?.length, !!normal].join();
}

it("never draws two vertex layouts with one material, in the picture or in the shadow map", () => {
  const seen = new Map<THREE.Material, string>();
  let casters = 0;
  for (const horse of [runner, double, hooded]) {
    for (const mesh of meshes(horse)) {
      // three.js clones the depth material of cut-out hair per material of its own.
      const drawn = materials(mesh).slice();
      if (mesh.castShadow && !drawn[0].alphaTest) {
        expect(mesh.customDepthMaterial).toBeInstanceOf(THREE.MeshDepthMaterial);
        drawn.push(mesh.customDepthMaterial!);
        casters++;
      }
      for (const material of drawn) {
        expect(seen.get(material) ?? layout(mesh)).toBe(layout(mesh));
        seen.set(material, layout(mesh));
      }
    }
  }
  expect(casters).toBeGreaterThan(75);
  // Besides the jacket's own, the whole field gets by with one per layout, side and print.
  const depths = new Set([runner, double, hooded].flatMap(horse => meshes(horse).map(m => m.customDepthMaterial)));
  expect([...depths].filter(Boolean).length).toBeLessThan(16);
});

// From the stalls through a turn to the salute after the line, at 20 steps a second.
function* ride(horse: HorseModel, step = 0.05) {
  for (let t = -0.4; t < 5; t += step) {
    const run = Math.max(0, t);
    horse.root.position.x = 9 * run ** 1.3;
    const lean = 0.15 * Math.sin(2.6 * t);
    horse.update(step, Math.min(17, 9 * run), 0.8, t, lean, 0, horse.root.position.x, run);
    yield t;
  }
  for (let t = 0; t < 6; t += step) {
    horse.root.position.x += 12 * step;
    horse.update(step, 16 - 2 * t, 0, undefined, 0, Math.min(1, t / 4), 1600 + 12 * t, 90 + t);
    horse.root.updateMatrixWorld(true);
    horse.finishRider.salute(t);
    yield 90 + t;
  }
}

it("stays inside the sphere that decides whether a camera can see it", () => {
  const centre = new THREE.Vector3(),
    point = new THREE.Vector3(),
    instance = new THREE.Matrix4(),
    sphere = new THREE.Sphere();
  let reach = 0,
    hair = 0,
    top = 0,
    frame = 0;
  for (const _ of ride(hooded)) {
    if (frame++ % 9) continue;
    hooded.syncCoatSpace();
    hooded.root.updateMatrixWorld(true);
    centre.copy(hooded.root.position).setY(RUNNER_HEIGHT);
    for (const mesh of meshes(hooded)) {
      if (mesh instanceof THREE.SkinnedMesh) mesh.skeleton.update();
      const { count } = mesh.geometry.getAttribute("position");
      for (let k = 0; k < (mesh instanceof THREE.InstancedMesh ? mesh.count : 1); k++) {
        if (mesh instanceof THREE.InstancedMesh) mesh.getMatrixAt(k, instance);
        for (let i = 0; i < count; i += 7) {
          mesh.getVertexPosition(i, point).applyMatrix4(instance).applyMatrix4(mesh.matrixWorld);
          reach = Math.max(reach, point.distanceTo(centre));
          top = Math.max(top, point.y);
        }
        instance.identity();
      }
      // Hair turns its layers around while it is drawn. It must not miss a
      // draw which the renderer's own culling would have let through.
      if (mesh.name !== "Mane" && mesh.name !== "Forelock") continue;
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld);
      hair = Math.max(hair, sphere.center.distanceTo(centre) + sphere.radius);
    }
  }
  expect(reach).toBeGreaterThan(2);
  expect(reach).toBeLessThan(RUNNER_RADIUS - 0.4);
  expect(hair).toBeLessThan(RUNNER_RADIUS - 0.4);
  expect(top).toBeLessThan(3.1);
});

/** Led around the paddock for a while, away from the origin and at an angle. */
function parade(horse: HorseModel, visit?: (step: number) => void) {
  for (let step = 0; step < 90; step++) {
    visit?.(step);
    horse.root.position.set(204 + 0.05 * step, 0.02, -141 + 0.02 * step);
    horse.root.rotation.y = 0.7 + 0.01 * step;
    horse.root.updateMatrixWorld(true);
    horse.update(1 / 30, 1.52);
    horse.syncCoatSpace();
  }
}

it("shows no trace of a rider who waits out of sight", () => {
  const [alone, waiting] = [57, 57].map(lead);
  const visible = (horse: HorseModel) => {
    const names: string[] = [];
    horse.root.traverseVisible(object => {
      if (object instanceof THREE.Mesh) names.push(`${object.name} ${object.geometry.getAttribute("position").count}`);
    });
    return names;
  };
  const before = visible(waiting);
  parade(alone);
  parade(waiting, step => {
    if (step === 20 || step === 30) expect(waiting.tailor()).toBeNull();
    if (step !== 40) return;
    const parts = waiting.mount();
    expect(parts.flatMap(part => part.children).length).toBeGreaterThan(4);
    // A second call has nothing left to do.
    expect(waiting.mount()).toEqual([]);
  });
  expect(visible(waiting)).toEqual(before);
  const coat = (horse: HorseModel) => {
    const { uMounted, uLegs, uForehand, uHem } = inside(horse).coatUniforms.shade;
    return { mounted: uMounted.value, shade: [uLegs, uForehand, uHem].map(({ value }) => value.map(v => v.toArray())) };
  };
  expect(coat(waiting)).toEqual(coat(alone));
  expect(coat(waiting).mounted).toBe(false);
  for (const horse of [alone, waiting]) horse.dispose();
});

it("tailors the same rider in the middle of the parade as at the origin", () => {
  const [early, late] = [58, 58].map(lead);
  early.mount();
  parade(early);
  // One garment per frame, beside a running picture. The last ones in a hurry.
  parade(late, step => step < 3 && late.tailor());
  for (const horse of [early, late]) {
    horse.setJockeyVisible(true);
    horse.setDrawOrder(3);
  }
  const frames = [early, late].map(horse => ride(horse));
  for (let i = 0; i < 40; i++) {
    for (const frame of frames) frame.next();
    for (const horse of [early, late]) horse.syncCoatSpace();
  }
  // The renderer measures the ears and hooves when it first meets them.
  for (const horse of [early, late]) meshes(horse).forEach(mesh => mesh.intersectsFrustum(new THREE.Frustum()));
  expect(picture(late)).toEqual(picture(early));
  const orders = (horse: HorseModel) => meshes(horse).map(mesh => mesh.renderOrder);
  expect(orders(late)).toEqual(orders(early));
  for (const horse of [early, late]) horse.dispose();
  // Nobody dresses a rider for a horse that has left.
  const gone = lead(59);
  gone.dispose();
  expect(gone.mount()).toEqual([]);
});

// Everything of a runner that reaches the graphics card.
function picture(horse: HorseModel) {
  horse.root.updateMatrixWorld(true);
  const { uReins, uHem, uLegs, uForehand } = inside(horse).coatUniforms.shade;
  return {
    shade: [uReins, uHem, uLegs, uForehand].map(({ value }) => value.map(v => v.toArray())),
    meshes: meshes(horse).map(mesh => {
      if (mesh instanceof THREE.SkinnedMesh) mesh.skeleton.update();
      return [
        mesh.visible,
        mesh.matrixWorld.toArray(),
        mesh.morphTargetInfluences?.slice(),
        mesh instanceof THREE.SkinnedMesh ? mesh.skeleton.boneMatrices!.slice() : null,
        mesh instanceof THREE.InstancedMesh ? [mesh.instanceMatrix.array.slice(), mesh.boundingSphere!.clone()] : null,
        mesh.geometry.getAttribute("position").array.slice(),
        mesh.geometry.getAttribute("normal").array.slice(),
      ];
    }),
  };
}

it("comes back into the picture as if it had never been skipped", () => {
  const uploads = () => (runner.reins!.mesh.geometry.getAttribute("position") as THREE.BufferAttribute).version;
  const always = ride(double);
  const frustum = new THREE.Frustum();
  let frame = 0;
  for (const t of ride(runner)) {
    always.next();
    frame++;
    // Off camera for most of the way, including the jump over the line.
    const seen = frame % 40 === 0;
    const before = uploads();
    double.syncCoatSpace();
    // The renderer measures the meshes of a drawn runner while culling them.
    for (const mesh of meshes(double)) frustum.intersectsObject(mesh);
    runner.syncCoatSpace(undefined, 720, seen);
    runner.setDrawn(seen);
    expect(runner.seen).toBe(seen);
    expect(uploads()).toBe(before + Number(seen));
    if (seen) expect(picture(runner), `at ${t.toFixed(2)} s`).toEqual(picture(double));
  }
  expect(frame).toBeGreaterThan(200);
});

it("keeps the reins on the bit when a mounted horse leaves the field and walks out of the paddock", () => {
  const scene = new THREE.Group(),
    groom = new THREE.Object3D();
  groom.name = "GroomA_Body";
  scene.add(groom);
  const model = { scene } as unknown as GLTF;
  const models = { set: model, groom: model };
  const paddock = new Paddock(models, createCourseUniforms(new THREE.Vector3(0, 1, 0)));
  for (const _ of paddock.build(models));
  const options = { animateEntry: false, replaced: new Map(), onLeft: vi.fn() };
  paddock.sync([runner], options);
  // The entrant is removed while the riders are up. RaceScene no longer calls syncCoatSpace() for it.
  paddock.sync([], options);
  const { mesh } = runner.reins!;
  const strap = mesh.geometry.getAttribute("position");
  const bit = new THREE.Vector3(),
    point = new THREE.Vector3();
  let gap = 0;
  for (let t = 0; t < 3; t += 0.1) {
    paddock.update(0.1, t);
    mesh.worldToLocal(runner.bridlePosition(bit));
    let nearest = Infinity;
    for (let i = 0; i < strap.count; i++) {
      nearest = Math.min(nearest, point.fromBufferAttribute(strap, i).distanceTo(bit));
    }
    gap = Math.max(gap, nearest);
  }
  expect(gap).toBeLessThan(0.015);
  // The scene is closed before the horse is out. Nobody else would dispose of it.
  expect(options.onLeft).not.toHaveBeenCalled();
  paddock.dispose();
  expect(options.onLeft).toHaveBeenCalledExactlyOnceWith(runner);
});

it("leaves every pass but keeps its name when it is not drawn", () => {
  const drawn = () => {
    const names: THREE.Object3D[] = [];
    hooded.root.traverseVisible(object => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) names.push(object);
    });
    return names;
  };
  const before = drawn();
  hooded.setDrawn(false);
  expect(drawn()).toEqual([hooded.label]);
  hooded.setDrawn(true);
  expect(drawn()).toEqual(before);
});

it("stays in the picture without a single caster in the shade of the stand", () => {
  const casters = () => meshes(hooded).filter(mesh => mesh.castShadow);
  const before = casters();
  expect(before.length).toBeGreaterThan(20);
  hooded.setDrawn(true, false);
  expect(casters()).toEqual([]);
  expect(hooded.root.getObjectByName("Hooves")!.parent!.visible).toBe(true);
  hooded.setDrawn(true);
  expect(casters()).toEqual(before);
});

it("draws the nearest runner first and its coat last, without changing what shows at an equal depth", () => {
  let last = -Infinity;
  for (const [i, horse] of [hooded, runner].entries()) {
    const { skin } = inside(horse).skinDetail;
    const hooves = horse.root.getObjectByName("Hooves") as THREE.Mesh;
    const rest = meshes(horse).filter(mesh => mesh !== skin && mesh !== hooves);
    const hair = rest.filter(mesh => materials(mesh)[0].transparent),
      covers = rest.filter(mesh => !hair.includes(mesh));
    const before = hair.map(mesh => mesh.renderOrder);
    horse.setDrawOrder(i * (MAX_HORSES - 1));
    const orders = covers.map(mesh => mesh.renderOrder);
    expect(covers.length).toBeGreaterThan(20);
    expect(Math.min(...orders)).toBeGreaterThan(last);
    expect(skin.renderOrder).toBeGreaterThan(Math.max(...orders));
    expect(skin.renderOrder).toBeLessThan(0);
    last = skin.renderOrder;
    // The hooves wait for the ground, and hair is sorted by its distance.
    expect(hooves.renderOrder).toBe(0);
    expect(hair.map(mesh => mesh.renderOrder)).toEqual(before);
    // The skin used to be drawn first and lose every tie. A strict test keeps it that way.
    expect(materials(skin)[0].depthFunc).toBe(THREE.LessDepth);
    for (const mesh of [...covers, hooves]) expect(materials(mesh)[0].depthFunc).toBe(THREE.LessEqualDepth);
    // The second material of the sleeves is the youngest one. They still come
    // right after the jacket, ahead of the gloves pulled over their cuffs.
    const turn = (name: string) =>
      covers.filter(mesh => mesh.parent!.name === name || mesh.name === name).map(mesh => mesh.renderOrder);
    const sleeves = covers.filter(mesh => mesh instanceof THREE.SkinnedMesh && "sheen" in materials(mesh)[0]);
    expect(sleeves).toHaveLength(1);
    expect(turn("rider-chest")).toContain(sleeves[0].renderOrder);
    for (const glove of [...turn("rider-left-grip"), ...turn("rider-right-grip")]) {
      expect(glove).toBeGreaterThan(sleeves[0].renderOrder);
    }
    expect(turn("rider-breeches")[0]).toBeGreaterThan(sleeves[0].renderOrder);
  }
});
