import { expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { NewsAnchor, type AnchorRole } from "../newsAnchors";

vi.mock("../models", () => ({ takeNode: () => null }));

function onAirAnchor(role: AnchorRole) {
  const anchor = new NewsAnchor(
    { scene: new THREE.Group() } as GLTF,
    role,
    new THREE.Texture(),
    () => new THREE.MeshBasicMaterial()
  );
  const portrait = anchor.group.children.find(object => object instanceof THREE.Mesh) as THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  >;
  const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" } as Parameters<
    typeof portrait.material.onBeforeCompile
  >[0];
  portrait.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const expression = shader.uniforms.expression.value as THREE.Vector4;
  return { anchor, expression };
}

// A missing/invalid face uniform makes the alpha-tested presenter completely invisible.
it("keeps the on-air presenter visible after a delayed frame during speech", () => {
  const { anchor, expression } = onAirAnchor("main");
  anchor.setSpeaking(true);
  for (const dt of [0.04, 3.25, 0.44, 6.7, 0.04, 0.032]) {
    anchor.update(dt);
    expect(expression.toArray().every(Number.isFinite)).toBe(true);
    expect(expression.x).toBeGreaterThanOrEqual(0);
    expect(expression.x).toBeLessThanOrEqual(1);
    expect(Math.abs(expression.z)).toBeLessThan(1);
  }
  anchor.dispose();
});

it.each(["main", "sub"] as const)("keeps %s upright while speaking, blinking and resting", role => {
  const { anchor, expression } = onAirAnchor(role);
  let opening = 0,
    blink = 0,
    pitch = 0;
  anchor.setSpeaking(true);
  for (let frame = 0; frame < 300; frame++) {
    if (frame === 114) anchor.setSpeaking(false);
    anchor.update(1 / 60);
    opening = Math.max(opening, expression.x);
    blink = Math.max(blink, expression.y);
    pitch = Math.max(pitch, Math.abs(expression.z));
  }
  expect(opening).toBeGreaterThan(0.4);
  expect(blink).toBeGreaterThan(0.9);
  expect(pitch).toBeLessThan(THREE.MathUtils.degToRad(1.5));
  expect(expression.x).toBeLessThan(0.001);
  anchor.dispose();
});
