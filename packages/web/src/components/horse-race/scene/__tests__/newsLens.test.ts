import { expect, it } from "vitest";
import {
  ConstantAlphaFactor,
  ZeroFactor,
  CustomBlending,
  DepthTexture,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  WebGLRenderTarget,
  BufferGeometry,
  Mesh,
  Scene,
  type WebGLRenderer,
  Group,
} from "three";
import { fibers } from "../newsFibers";
import { NewsLens, studioCocScale } from "../newsLens";

it("寄りで背景のぼけが増し、焦点距離が決まらない間はぼかさない", () => {
  const radius = (height: number) => (studioCocScale(4.5, height) * 1080 * (7.5 - 4.5 - 0.15)) / 7.5;
  expect(radius(0.8)).toBeGreaterThan(6);
  expect(radius(0.8)).toBeLessThan(9);
  expect(radius(2.1)).toBeCloseTo(1.04, 1);
  expect(studioCocScale(0, 0)).toBe(0);
});

it("シーンと同じ深度で合焦させ、造形の検査ではピントの処理を切る", () => {
  const camera = new PerspectiveCamera(10, 16 / 9, 0.05, 60);
  const source = new WebGLRenderTarget(640, 360, { depthTexture: new DepthTexture(640, 360) });
  const lens = new NewsLens();
  camera.position.set(0.21, 1.45, 4.25);
  camera.lookAt(0, 1.2, -0.22);
  camera.updateMatrixWorld();
  lens.setCamera(camera, source, 4.5, false);
  expect(lens.uniforms.sceneDepth.value).toBe(source.depthTexture);
  expect(camera.focus).toBe(4.5);
  expect(lens.uniforms.aperture.value).toBeGreaterThan(0);
  lens.setCamera(camera, source, 4.5, true);
  expect(lens.uniforms.aperture.value).toBe(0);
  source.dispose();
  lens.dispose();
});

it("毛の被覆に応じて下地の接触影だけを減らし、合焦用の透過率を保つ", () => {
  const lens = new NewsLens();
  const shader = lens.material.fragmentShader;
  expect(shader).toContain("src.a*shadow(px,z)");
  expect(shader).toContain("lens(px,z,color,src.a)");
  lens.dispose();
});

it("手前の毛は合焦させ、奥の毛は顔と一緒にぼかす。鏡や別カットを挟んでも焦点に追従する", () => {
  const fiber = fibers("AnchorF");
  expect(fiber.depthWrite).toBe(false);
  expect(fiber.blending).toBe(CustomBlending);
  expect(fiber.blendSrcAlpha).toBe(ZeroFactor);
  expect(fiber.blendDstAlpha).toBe(OneMinusSrcAlphaFactor);
  const geometry = new BufferGeometry();
  const hair = new Mesh(geometry, fiber);
  const camera = new PerspectiveCamera(10, 16 / 9, 0.05, 60);
  const renderer = { getCurrentViewport: () => ({ w: 1080 }) } as unknown as WebGLRenderer;
  const scene = new Scene();
  const group = new Group();
  const render = (focus: number, depth: number) => {
    camera.focus = focus;
    hair.position.z = -depth;
    hair.updateMatrixWorld();
    fiber.onBeforeRender(renderer, scene, camera, geometry, hair, group);
    return fiber.blendAlpha;
  };
  expect(render(4.5, 4.5)).toBe(0);
  expect(render(4.5, 4.61)).toBe(0);
  expect(render(4.5, 5)).toBeGreaterThan(0);
  expect(render(4.5, 5)).toBeLessThan(1);
  expect(fiber.blendSrcAlpha).toBe(ConstantAlphaFactor);
  expect(render(4.5, 8)).toBe(1);
  expect(render(8, 4.5)).toBe(1);
  expect(fiber.blendSrcAlpha).toBe(ConstantAlphaFactor);
  expect(render(8, 8)).toBe(0);
  expect(fiber.blendSrcAlpha).toBe(ZeroFactor);
  geometry.dispose();
  fiber.dispose();
});
