// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { bakeCrowdLight } from "../crowdLight";
import { createRaceViewers } from "../raceSpectators";
import { gestures, sampleRaceViewer, type RaceViewer } from "../spectatorMotion";
import { SUN_DIRECTION } from "../standCanopy";
import { createInstanceRecorder } from "./instanceRecorder";

it("shows every viewer in the frame with their own face and coat, posed at the time of the update", () => {
  const paint = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect() {},
    strokeRect() {},
    fillText() {},
  } as unknown as CanvasRenderingContext2D);
  const viewers = Array.from({ length: 90 }, (_, i): RaceViewer => {
    const phase = (i * 2.4) % 6.2;
    const energy = (i * 0.37) % 1;
    const rail = i % 3 > 0;
    return {
      x: 200 + 0.7 * i,
      z: rail ? -17 : -23,
      terraceY: rail ? undefined : 0.52,
      phase,
      energy,
      yaw: Math.sin(i) * 0.6,
      gesture: gestures[(i * 5 + Math.floor(i / 6)) % gestures.length],
      throwAt: i % 4 ? 1000 : 0.5,
    };
  });
  const uniforms = {
    uSunDir: { value: SUN_DIRECTION },
    uCloudCover: { value: 0 },
    uTime: { value: 0 },
    uAmp: { value: 0 },
    uFinishSeconds: { value: -100 },
    uField: { value: new THREE.Vector2() },
  };
  const owned: { dispose(): void }[] = [];
  const steps = createRaceViewers(viewers, new THREE.Texture(), uniforms, 0.05, item => {
    owned.push(item);
    return item;
  });
  let step = steps.next();
  while (!step.done) step = steps.next();
  const crowd = step.value;
  const recorder = createInstanceRecorder(["instanceColor", "outfit", "style", "crowdLight", "pose", "mood"]);
  try {
    const empty = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 0);
    bakeCrowdLight(SUN_DIRECTION, empty, crowd.batches);
    // Everything that identifies a person, before any of it is sent out.
    const looks = new Map<number, number[]>();
    const boxes = new Map<number, THREE.Box3>();
    const fixed = ["outfit", "style", "crowdLight"];
    const matrix = new THREE.Matrix4();
    for (const { geometry, instanceMatrix, instanceColor } of crowd.batches) {
      geometry.computeBoundingBox();
      for (let i = 0; i < instanceMatrix.count; i++) {
        matrix.fromArray(instanceMatrix.array, i * 16);
        const attributes = fixed.map(name => geometry.getAttribute(name));
        looks.set(matrix.elements[12], [
          ...matrix.elements,
          ...instanceColor!.array.slice(i * 3, i * 3 + 3),
          ...attributes.flatMap(({ array }) => Array.from(array.slice(i * 4, i * 4 + 4))),
        ]);
        boxes.set(matrix.elements[12], geometry.boundingBox!.clone().applyMatrix4(matrix));
      }
    }
    expect(looks.size).toBe(viewers.length);
    const scene = new THREE.Scene();
    scene.add(crowd.group);
    const camera = new THREE.PerspectiveCamera(9, 16 / 9, 0.5, 500);
    const frustum = new THREE.Frustum(),
      pose = new Float32Array(4),
      mood = new Float32Array(4);
    let seen = 0;
    for (let frame = 0; frame < 24; frame++) {
      const lead = 195 + 3.1 * frame;
      uniforms.uTime.value = 40 + frame / 60;
      uniforms.uAmp.value = 0.004 * frame;
      uniforms.uField.value.set(lead, 9);
      const finish = -1 + frame * 0.12;
      uniforms.uFinishSeconds.value = finish;
      crowd.update();
      // The scene winds the finish clock on after the crowd has been updated.
      uniforms.uFinishSeconds.value += 0.12;
      camera.position.set(lead - 25, 4, 45);
      camera.lookAt(lead, 1.2, -18);
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const drawn = new Set<number>();
      for (const { count, read } of recorder.render(scene, camera).draws) {
        // The contact shadows have neither a coat nor a pose.
        if (!read("instanceColor", 0).some(Boolean)) continue;
        for (let slot = 0; slot < count; slot++) {
          const place = read("instanceMatrix", slot);
          const x = place[12];
          drawn.add(x);
          expect([
            ...place,
            ...read("instanceColor", slot).slice(0, 3),
            ...fixed.flatMap(name => read(name, slot)),
          ]).toEqual(looks.get(x));
          const viewer = viewers.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
          const amp = uniforms.uAmp.value * 8.9;
          sampleRaceViewer(viewer, uniforms.uTime.value, lead, 9, amp, finish, pose, mood, 0);
          expect(read("pose", slot)).toEqual([...pose]);
          expect(read("mood", slot)).toEqual([...mood]);
        }
      }
      for (const [x, box] of boxes) if (frustum.intersectsBox(box)) expect(drawn).toContain(x);
      expect(drawn.size).toBeLessThan(viewers.length / 2);
      seen += drawn.size;
    }
    expect(seen).toBeGreaterThan(200);
  } finally {
    paint.mockRestore();
    for (const item of owned) item.dispose();
    recorder.renderer.dispose();
  }
});
