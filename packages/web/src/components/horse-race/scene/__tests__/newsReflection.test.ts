import { expect, it, vi } from "vitest";
import { Mesh, PerspectiveCamera, Scene, Vector4, WebGLRenderTarget, type WebGLRenderer } from "three";
import { PlanarReflection } from "../newsMaterials";

const camera = new PerspectiveCamera(22, 16 / 9, 0.05, 60);
camera.position.set(0, 1.5, 4.4);
camera.lookAt(0, 1.2, -0.6);
camera.updateMatrixWorld();

function fixture() {
  const floor = new Mesh(),
    top = new Mesh();
  top.visible = false;
  const previous = new WebGLRenderTarget();
  const heights: number[] = [];
  const renderer = {
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => previous,
    setRenderTarget: vi.fn(),
    clear: vi.fn(),
    render: vi.fn((_scene: Scene, mirror: PerspectiveCamera) => {
      heights.push(mirror.position.y);
      expect(floor.visible || top.visible).toBe(false);
    }),
  };
  const reflection = new PlanarReflection(0.08);
  const perform = (y?: number) =>
    reflection.render(renderer as unknown as WebGLRenderer, new Scene(), camera, [floor, top], y);
  return { floor, top, previous, renderer, heights, reflection, perform };
}

it("同じ描画先を天板と床で使い、現在の水平面にだけ映り込みを渡す", () => {
  const { perform, reflection, heights, top, floor } = fixture();
  const plane = reflection.uniforms.uReflectionHeight;
  perform(0.82);
  expect(plane.value).toBe(0.82);
  expect(heights[0]).toBeCloseTo(2 * 0.82 - 1.5);
  perform();
  expect(heights[1]).toBeCloseTo(2 * 0.08 - 1.5);
  expect(plane.value).toBe(0.08);
  expect(top.visible).toBe(false);
  expect(floor.visible).toBe(true);
  perform(1.7);
  expect(heights).toHaveLength(2);
  expect(plane.value).toBeLessThan(0);
  reflection.dispose();
});

it("反射の描画が中断されてもカメラの描画先・影・セットの表示が元に戻る", () => {
  const { perform, reflection, renderer, previous, floor, top } = fixture();
  renderer.render.mockImplementationOnce(() => {
    throw new Error("render stopped");
  });
  expect(() => perform(0.82)).toThrow("render stopped");
  expect(floor.visible).toBe(true);
  expect(top.visible).toBe(false);
  expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous);
  expect(renderer.shadowMap.autoUpdate).toBe(true);
  expect(reflection.uniforms.uReflectionHeight.value).toBeLessThan(0);
  reflection.dispose();
});

it("床と天板を切り替えても反射の深度から接地点と物体の高さを区別できる", () => {
  const { perform, reflection, renderer } = fixture();
  const { uMirrorDepth, uMirrorScale } = reflection.uniforms;
  for (const [surface, width] of [
    [0.82, 800],
    [0.08, 1920],
    [0.08, 375],
  ]) {
    reflection.setSize(width, 720);
    perform(surface);
    const mirror = renderer.render.mock.lastCall![1];
    expect(uMirrorDepth.value).toBe(reflection.target.depthTexture);
    const project = (height: number, z: number) =>
      new Vector4(0.3, height + surface, z, 1)
        .applyMatrix4(mirror.matrixWorldInverse)
        .applyMatrix4(mirror.projectionMatrix);
    const depth = (clip: Vector4) => 0.5 * (1 + clip.z / clip.w);
    for (const z of [1.3, -0.6, -3]) {
      const zero = depth(project(0, z));
      for (const height of [0.005, 0.08, 0.4]) {
        const clip = project(height, z);
        expect((depth(clip) - zero) * uMirrorScale.value * clip.w).toBeCloseTo(height, 6);
      }
    }
  }
  reflection.dispose();
});
