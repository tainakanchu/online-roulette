import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { bakeCrowdLight } from "../crowdLight";
import { shelterSpectators, shelterTerraces } from "../grandstand";
import { receiveStandShadow, ROOF, STANDS, SUN_DIRECTION } from "../standCanopy";
import { createCourseUniforms } from "../surfaceCommon";

// Check the shared light without loading the spectator atlases.
vi.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => ({}));
vi.mock("../stands", () => ({}));
vi.mock("../raceSpectators", () => ({}));

it("段床を日陰にしても空からの光と通路にかかる庇の影は保つ", () => {
  const material = new THREE.MeshStandardMaterial();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
  const key = material.customProgramCacheKey();
  shelterTerraces(material, SUN_DIRECTION);
  receiveStandShadow(mesh, createCourseUniforms(SUN_DIRECTION));
  expect(material.customProgramCacheKey()).not.toBe(key);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const fragment = shader.fragmentShader;
  expect(fragment).toContain("directLight.color *= standSun");
  expect(fragment).toContain("reflectedLight.directDiffuse *= sunlit");
  expect(fragment).toContain("reflectedLight.directSpecular *= sunlit");
  expect(fragment).not.toContain("indirectDiffuse *= sunlit");
  const wall = shader.uniforms.uGalleryWall.value as THREE.Vector4;
  const slope = shader.uniforms.uGallerySlope.value as THREE.Vector2;
  expect(wall.z).toBe(ROOF.back);
  for (const [z, y] of [
    [STANDS.front, 0.52],
    [STANDS.front - 22, 13.08],
  ]) {
    const offset = slope.clone().multiplyScalar(z - wall.z);
    expect(y + offset.y).toBeLessThan(wall.w);
    expect(260 + offset.x).toBeGreaterThan(wall.x);
    expect(STANDS.start + 1 + offset.x).toBeLessThan(wall.x);
  }
  mesh.geometry.dispose();
  material.dispose();
});

it("座席と最前列の観客に同じ日陰を落とし、スタンド端の日なたと隣の人の陰は保つ", () => {
  const faces = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 2);
  const rail = new THREE.InstancedMesh(new THREE.BufferGeometry(), faces.material, 1);
  faces.setMatrixAt(0, new THREE.Matrix4().makeTranslation(260, 4, STANDS.front - 6));
  faces.setMatrixAt(1, new THREE.Matrix4().makeTranslation(STANDS.start + 1, 4, STANDS.front - 6));
  rail.setMatrixAt(0, new THREE.Matrix4().makeTranslation(260, 0, STANDS.front + 6));
  bakeCrowdLight(SUN_DIRECTION, faces, [rail]);
  const seats = faces.geometry.getAttribute("crowdLight");
  const front = rail.geometry.getAttribute("crowdLight");
  const exposed = seats.getW(1);
  seats.setZ(0, 0.36);
  shelterSpectators(SUN_DIRECTION, faces, [rail]);
  expect(seats.getZ(0)).toBeCloseTo(0.36);
  expect(seats.getW(0)).toBeGreaterThan(1.19);
  expect(seats.getW(1)).toBe(exposed);
  expect(front.getW(0)).toBeGreaterThan(1.19);
  for (const mesh of [faces, rail]) {
    mesh.geometry.dispose();
    mesh.dispose();
  }
  faces.material.dispose();
});
