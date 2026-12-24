import * as THREE from "three";
import { cullByFootprint } from "./viewCulling";

// Three rejects the entire batch by its bounding sphere first. Along a
// straight this sphere can extend hundreds of metres beyond a narrow row.
// Test small consecutive sections in local space without changing draw
// order or creating one draw call per section. Instance matrices must be
// fixed once this is installed. Padding covers motion in the vertex shader.
const clip = new THREE.Matrix4();
const frustum = new THREE.Frustum();

export function cullStaticBatch(mesh: THREE.InstancedMesh, padding: number) {
  const count = mesh.count;
  // Test individual rail sections when possible, and cap the number of
  // tests for a larger batch like the sprites in the infield.
  const step = Math.max(1, Math.ceil(count / 320));
  const sections: THREE.Box3[] = [];
  const matrix = new THREE.Matrix4();
  const box = new THREE.Box3();
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  for (let i = 0; i < count; i++) {
    if (i % step === 0) sections.push(new THREE.Box3());
    mesh.getMatrixAt(i, matrix);
    box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix);
    sections[sections.length - 1].union(box);
  }
  for (const section of sections) section.expandByScalar(padding);
  cullByFootprint(mesh, padding);

  // A single instanced draw starts at index zero. Discard its invisible
  // suffix only, independently for the light and each broadcast camera.
  function trim(camera: THREE.Camera) {
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    frustum.setFromProjectionMatrix(clip, camera.coordinateSystem);
    let end = sections.length;
    while (end && !frustum.intersectsBox(sections[end - 1])) end--;
    mesh.count = Math.min(count, end * step);
  }
  const restore = () => {
    mesh.count = count;
  };
  mesh.onBeforeRender = (_renderer, _scene, camera) => trim(camera);
  mesh.onBeforeShadow = (_renderer, _scene, _camera, light) => trim(light);
  mesh.onAfterRender = mesh.onAfterShadow = restore;
}
