import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { cullInstances, cullPatches } from "../instanceCulling";
import { createInstanceRecorder } from "./instanceRecorder";

const spacing = 1.5;

/** A row of unit cubes along x. The first in the row is not the first in the buffers. */
function row(count: number) {
  const geometry = new THREE.BoxGeometry();
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), count);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const pose = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const places = Array.from({ length: count }, (_, i) => ((i * 7) % count) * spacing);
  places.forEach((x, i) => {
    mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0));
    mesh.setColorAt(i, new THREE.Color(i / count, 0.5, 0.25));
    look.setXYZW(i, i, i + 0.25, i + 0.5, -i);
  });
  geometry.setAttribute("look", look);
  geometry.setAttribute("pose", pose);
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { mesh, scene, look, pose, places };
}

function lens(x: number, halfWidth: number) {
  const camera = new THREE.OrthographicCamera(-halfWidth, halfWidth, 2, -2, 0.1, 100);
  camera.position.set(x, 0, 10);
  camera.updateMatrixWorld();
  return camera;
}

const inFrame = (places: number[], camera: THREE.OrthographicCamera, reach: number) =>
  places.flatMap((x, i) => (Math.abs(x - camera.position.x) <= camera.right + reach ? [i] : []));

it("hands each camera its own people in their original order, complete with looks and pose", () => {
  const { mesh, scene, look, pose, places } = row(60);
  const colors = mesh.instanceColor!;
  // The set is moved into place after the crowd has been built.
  mesh.position.x = 200;
  cullInstances(mesh, 0.25);
  const recorder = createInstanceRecorder(["instanceColor", "look", "pose"]);
  const color = new THREE.Color();
  let drawn = 0;
  for (let frame = 0; frame < 90; frame++) {
    places.forEach((x, i) => pose.setXYZW(i, frame, x, i, 0));
    pose.needsUpdate = true;
    const main = lens(200 + frame, 4),
      screen = lens(290 - frame * 1.3, 9);
    for (const camera of [main, screen, main]) {
      const { draws } = recorder.render(scene, camera);
      const expected = inFrame(
        places.map(x => x + 200),
        camera,
        0.75
      );
      expect(draws).toHaveLength(expected.length ? 1 : 0);
      if (!expected.length) continue;
      const [{ count, read }] = draws;
      expect(count).toBe(expected.length);
      drawn += count;
      for (const [slot, i] of expected.entries()) {
        color.fromBufferAttribute(colors, i);
        expect(read("instanceMatrix", slot)[12]).toBe(places[i]);
        expect(read("instanceColor", slot)).toEqual([color.r, color.g, color.b, 0]);
        expect(read("look", slot)).toEqual([look.getX(i), look.getY(i), look.getZ(i), look.getW(i)]);
        expect(read("pose", slot)).toEqual([frame, places[i], i, 0]);
      }
    }
  }
  expect(drawn).toBeGreaterThan(1000);
  recorder.renderer.dispose();
});

it("poses people as a camera comes to see them, and leaves them alone until the next update", () => {
  const { mesh, scene, pose, places } = row(40);
  let moment = 0;
  const posed: number[] = [];
  cullInstances(mesh, 0, i => {
    posed.push(i);
    pose.setX(i, moment);
  });
  const recorder = createInstanceRecorder(["pose"]);
  const main = lens(9, 3),
    screen = lens(12, 9);
  const show = (camera: THREE.Camera) => {
    posed.length = 0;
    const [{ count, read }] = recorder.render(scene, camera).draws;
    for (let slot = 0; slot < count; slot++) expect(read("pose", slot)[0]).toBe(moment);
    return count;
  };
  for (moment = 1; moment < 4; moment++) {
    pose.needsUpdate = true;
    show(main);
    expect(posed).toEqual(inFrame(places, main, 0.5));
    show(main);
    expect(posed).toEqual([]);
    expect(show(screen)).toBe(inFrame(places, screen, 0.5).length);
  }
});

it("uploads nothing for a still view and only the slots behind a newcomer", () => {
  const { mesh, scene } = row(30);
  // Line the buffers up with the row, to have newcomers join at the end.
  const places = Array.from({ length: 30 }, (_, i) => i * spacing);
  places.forEach((x, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0)));
  cullInstances(mesh, 0);
  const recorder = createInstanceRecorder(["instanceColor", "look", "pose"]);
  const before = recorder.render(scene, lens(0, 10)).draws[0].count;
  expect(recorder.render(scene, lens(0.01, 10)).uploads).toEqual([]);
  const joined = recorder.render(scene, lens(spacing, 10));
  expect(joined.draws[0].count).toBe(before + 1);
  expect(joined.draws[0].read("look", before)[0]).toBe(before);
  // That slot still holds the looks from the first upload. Its pose does not.
  expect(joined.uploads).toEqual([4]);
  // Everyone moves up when the first in the row leaves the frame.
  const camera = lens(12.3, 10);
  const { draws, uploads } = recorder.render(scene, camera);
  const [first] = inFrame(places, camera, 0.5);
  expect(first).toBeGreaterThan(0);
  expect(draws[0].read("look", 0)[0]).toBe(first);
  const { count } = draws[0];
  expect([...uploads].sort((a, b) => a - b)).toEqual([3 * count, 4 * count, 4 * count, 16 * count]);
});

it("keeps people whose motion in the vertex shader reaches into the frame", () => {
  const { mesh, scene } = row(1);
  mesh.computeBoundingSphere();
  mesh.boundingSphere!.radius += 0.6;
  cullInstances(mesh, 0.6);
  const recorder = createInstanceRecorder([]);
  expect(recorder.render(scene, lens(-3, 2)).draws).toHaveLength(1);
  expect(recorder.render(scene, lens(-3.2, 2)).draws).toHaveLength(0);
});

it("compiles the shader for an empty first view and drops the batch from the next one", () => {
  const { mesh, scene } = row(3);
  // The bounds of the batch as a whole can reach a frame with nobody in it.
  mesh.computeBoundingSphere();
  mesh.boundingSphere!.radius = 50;
  cullInstances(mesh, 0);
  const setup = vi.spyOn(mesh, "onBeforeRender");
  const recorder = createInstanceRecorder([]);
  const empty = lens(-20, 2);
  expect(recorder.render(scene, empty).draws).toHaveLength(0);
  expect(setup).toHaveBeenCalledTimes(1);
  expect(recorder.renderer.info.programs).toHaveLength(1);
  recorder.render(scene, empty);
  expect(setup).toHaveBeenCalledTimes(1);
  expect(recorder.render(scene, lens(0, 2)).draws).toHaveLength(1);
});

it("draws the patches of a crowd near the lens and everyone at once in a wide shot", () => {
  const { mesh: crowd, scene, look, places } = row(120);
  const decals = new THREE.InstancedMesh(crowd.geometry.clone(), new THREE.MeshBasicMaterial(), 5);
  decals.frustumCulled = false;
  crowd.add(decals);
  cullPatches(crowd, 24, 0.5);
  const recorder = createInstanceRecorder(["instanceColor", "look"]);
  const people = (camera: THREE.Camera) => {
    const draws = recorder.render(scene, camera).draws.filter(({ count }) => count !== 5);
    return draws.map(({ count, read }) => Array.from({ length: count }, (_, slot) => read("look", slot)[0]));
  };
  const everyone = places.map((_, i) => i);
  // The first view prepares the buffers for the wide shots.
  expect(people(lens(30, 3))).toEqual([everyone]);
  for (const x of [0, 23, 30, 71, 178]) {
    const camera = lens(x, 3);
    const patches = people(camera);
    const drawn = patches.flat();
    expect(patches.length).toBeLessThanOrEqual(2);
    expect(new Set(drawn).size).toBe(drawn.length);
    expect(drawn.length).toBeLessThanOrEqual(33);
    for (const i of inFrame(places, camera, 1)) expect(drawn).toContain(i);
    for (const patch of patches) expect(patch).toEqual([...patch].sort((a, b) => a - b));
  }
  expect(people(lens(90, 60))).toEqual([everyone]);
  expect(people(lens(-40, 3))).toEqual([]);
  expect(recorder.render(scene, lens(-40, 3)).draws).toHaveLength(1);
  // Seen from either end of the row, the patches keep the order of the crowd.
  const along = new THREE.PerspectiveCamera(1, 16 / 9, 0.1, 60);
  for (const [from, to] of [
    [-1, 1],
    [180, 179],
  ]) {
    along.position.set(from, 0, 0);
    along.lookAt(to, 0, 0);
    along.updateMatrixWorld();
    const first = people(along).map(patch => patch[0]);
    expect(first).toHaveLength(3);
    expect(first).toEqual([...first].sort((a, b) => a - b));
  }
  // Neighbours keep the same looks in either form.
  const { read } = recorder.render(scene, lens(30, 3)).draws.find(({ count }) => count !== 5)!;
  const i = read("look", 0)[0];
  expect(read("look", 0)).toEqual([look.getX(i), look.getY(i), look.getZ(i), look.getW(i)]);
  expect(read("instanceMatrix", 0)[12]).toBe(places[i]);
  const patches = crowd.children.filter(child => child !== decals) as THREE.InstancedMesh[];
  expect(patches.reduce((sum, patch) => sum + patch.count, 0)).toBe(120);
  const disposed = vi.fn();
  for (const patch of patches) patch.geometry.addEventListener("dispose", disposed);
  crowd.dispose();
  expect(disposed).toHaveBeenCalledTimes(patches.length);
});
