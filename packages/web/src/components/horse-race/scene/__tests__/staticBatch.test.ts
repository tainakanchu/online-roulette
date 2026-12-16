import { expect, it } from "vitest";
import * as THREE from "three";
import { cullStaticBatch } from "../staticBatch";

const renderer = {} as THREE.WebGLRenderer;
const scene = new THREE.Scene();
const group = new THREE.Group();
const geometry = new THREE.BoxGeometry(1, 1, 1);
const material = new THREE.MeshBasicMaterial();

function camera(x: number) {
  const view = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100);
  view.position.set(x, 0, 10);
  view.updateMatrixWorld();
  return view;
}

it("preserves instance indices and independently culls each view and shadow pass", () => {
  const batch = new THREE.InstancedMesh(geometry, material, 24);
  // The three sections are not in spatial order. The first section is
  // invisible to the broadcast camera, but must retain its original slots.
  for (let i = 0; i < batch.count; i++) {
    batch.setMatrixAt(i, new THREE.Matrix4().makeTranslation([20, 0, -20][Math.floor(i / 8)], 0, 0));
  }
  batch.position.x = 100;
  batch.updateMatrixWorld();
  cullStaticBatch(batch, 0.25);
  const broadcast = camera(100),
    light = camera(80);
  const render = [renderer, scene, broadcast, geometry, material, group] as const;
  const shadow = [renderer, scene, broadcast, light, geometry, material, group] as const;
  batch.onBeforeRender(...render);
  expect(batch.count).toBe(16);
  batch.onAfterRender(...render);
  expect(batch.count).toBe(24);
  batch.onBeforeShadow(...shadow);
  expect(batch.count).toBe(24);
  batch.onAfterShadow(...shadow);
  light.position.set(0, 0, 10);
  light.updateMatrixWorld();
  batch.onBeforeShadow(...shadow);
  expect(batch.count).toBe(0);
  batch.onAfterShadow(...shadow);
  expect(batch.count).toBe(24);
});

it("keeps the last partial section when shader motion can bring it into view", () => {
  const batch = new THREE.InstancedMesh(geometry, material, 601);
  batch.setMatrixAt(600, new THREE.Matrix4().makeTranslation(3, 0, 0));
  cullStaticBatch(batch, 0.65);
  const render = [renderer, scene, camera(0), geometry, material, group] as const;
  batch.onBeforeRender(...render);
  expect(batch.count).toBe(601);
  batch.onAfterRender(...render);
});
