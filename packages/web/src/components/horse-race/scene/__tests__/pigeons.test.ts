import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { DISTANCE_STEP, MAX_DISTANCE, MIN_DISTANCE } from "@tainakanchu/roulette-core";
import { FINISH_S, racePathFor } from "../../../../utils/trackPath";
import { Pigeons } from "../pigeons";
import { rehearse } from "../viewCulling";

vi.mock("../models", () => ({}));
vi.mock("../environment", async () => ({
  FINISH_X: (await vi.importActual<typeof import("../../../../utils/trackPath")>("../../../../utils/trackPath"))
    .FINISH_S,
}));

it.each(["turf", "dirt"] as const)("%sの全距離で、3群とも馬群が最初に通る前に飛び立つ", surface => {
  const flock = new Pigeons({
    parts: new Map(),
    headJoint: new THREE.Vector3(),
    shoulderLeft: new THREE.Vector3(),
    shoulderRight: new THREE.Vector3(),
    tailJoint: new THREE.Vector3(),
  });
  for (let meters = MIN_DISTANCE; meters <= MAX_DISTANCE; meters += DISTANCE_STEP) {
    const path = racePathFor(surface, meters);
    const start = FINISH_S - meters;
    flock.reset(start, path);
    const birds = flock["pigeons"];
    expect(new Set(birds.map(b => b.home.toArray().join(","))).size).toBe(3);
    // 走路上の距離は周回しても増え続ける。実際にゲートや馬の足元にいるかをワールド座標で調べる。
    const gate = path.pointAt(start);
    expect(Math.min(...birds.map(b => Math.hypot(b.position.x - gate.x, b.position.z - gate.z)))).toBeGreaterThan(40);
    const end = start + Math.min(meters, path.circumference);
    for (let s = start; s <= end; s += 10) {
      flock.update(0.5, s);
      const horse = path.pointAt(s);
      for (const b of birds) {
        if (Math.hypot(b.home.x - horse.x, b.home.z - horse.z) < 15) {
          expect(b.state).not.toBe("ground");
        }
      }
    }
    expect(birds.every(b => b.state !== "ground")).toBe(true);
  }
  flock.dispose();
});

it("部品ごとに、それが見える鳩のいる画と影にだけ今の姿勢で描き、飛び去った後は描かない", () => {
  const names = ["PigeonBody", "PigeonHead", "PigeonLegs", "PigeonWingL", "PigeonWingR"] as const;
  const part = () => ({
    origin: new THREE.Vector3(),
    parts: [{ geometry: new THREE.BoxGeometry(0.1, 0.1, 0.1), materialName: "Leg", color: new THREE.Color() }],
  });
  const flock = new Pigeons({
    parts: new Map(names.map(name => [name, part()])),
    headJoint: new THREE.Vector3(),
    shoulderLeft: new THREE.Vector3(),
    shoulderRight: new THREE.Vector3(),
    tailJoint: new THREE.Vector3(),
  });
  const path = racePathFor("turf", 1600);
  const start = FINISH_S - 1600;
  flock.reset(start, path);
  const birds = flock["pigeons"];
  const lens = (at: THREE.Vector3) => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
    camera.position.copy(at).add(new THREE.Vector3(0, 6, 9));
    camera.lookAt(at);
    camera.updateMatrixWorld();
    const clip = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
    return new THREE.Frustum().setFromProjectionMatrix(clip);
  };
  /** 描く部品の名前。描く部品の行列は、どの鳩も今の位置に合っていること */
  const drawn = (at: THREE.Vector3) => {
    const view = lens(at);
    return names.filter(name => {
      const [mesh] = flock["meshes"].get(name)!;
      if (!mesh.intersectsFrustum(view)) return false;
      const matrix = new THREE.Matrix4(),
        place = new THREE.Vector3();
      birds.forEach((bird, i) => {
        mesh.getMatrixAt(i, matrix);
        // 歩く鳩は首を 2.5cm まで前後に振る
        if (matrix.elements[0] || matrix.elements[2]) {
          expect(place.setFromMatrixPosition(matrix).distanceTo(bird.position)).toBeLessThan(0.03);
        }
      });
      return true;
    });
  };
  const empty = new THREE.Vector3(0, 0, 2000);
  // シェーダーを用意するため、画と影で 1 回ずつは必ず描く
  expect([1, 2, 3].map(() => drawn(empty).length)).toEqual([5, 5, 0]);
  const standing = ["PigeonBody", "PigeonHead", "PigeonLegs"];
  for (const { home } of birds) expect(drawn(home)).toEqual(expect.arrayContaining(standing.slice(0, 1)));
  expect(drawn(birds[0].position)).toEqual(standing);
  flock.update(0.4, -Infinity);
  expect(drawn(birds[0].position)).toEqual(standing);
  // 最初の群れだけが飛び立つ
  const { triggerX } = birds[0];
  for (let i = 0; i < 40; i++) flock.update(0.05, triggerX + 60);
  expect(birds[0].state).toBe("flying");
  expect(birds.at(-1)!.state).toBe("ground");
  expect(drawn(birds[0].position)).toEqual(["PigeonBody", "PigeonHead", "PigeonWingL", "PigeonWingR"]);
  expect(drawn(birds.at(-1)!.position)).toEqual(standing);
  // シェーダーの用意だけのために描くときも、飛び立つ前の姿を元の場所に残さない
  flock.update(0.05, triggerX + 60);
  rehearse();
  expect(drawn(empty)).toHaveLength(5);
  expect(drawn(empty)).toHaveLength(5);
  for (let i = 0; i < 200; i++) flock.update(0.1, FINISH_S);
  expect(birds.every(bird => bird.state === "gone")).toBe(true);
  for (const { position, home } of birds) expect([...drawn(position), ...drawn(home)]).toEqual([]);
  flock.dispose();
});
