import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { broadcastCocScale, CinemaGradePass, CinematicBlurPass } from "../postprocess";

vi.mock("three/examples/jsm/postprocessing/Pass.js", () => ({
  Pass: class {},
  FullScreenQuad: class {
    render() {}
    dispose() {}
  },
}));

it("中継レンズは同じ大きさで馬を追うと遠くのカメラほど背景がぼけ、入射瞳の上限で止まる", () => {
  // 合焦距離100m、焦点距離200mm、F2。入射瞳の半径は50mm。
  const height = 0.0054 * (100 / 0.2 - 1);
  expect(broadcastCocScale(100, height)).toBeCloseTo(0.05 / height, 8);
  expect(broadcastCocScale(50, height)).toBeCloseTo(0.025 / height, 8);
  expect(broadcastCocScale(300, height)).toBeCloseTo(0.1 / height, 8);
  expect(broadcastCocScale(100, 14)).toBeLessThan(broadcastCocScale(100, height) / 20);
  expect(broadcastCocScale(0, 0)).toBe(0);
});

it("入線後の寄りから掲示板に切り替えると中継レンズのぼけが残らない", () => {
  const depth = new THREE.Texture();
  const pass = new CinematicBlurPass(new THREE.PerspectiveCamera(), depth, 16);
  const u = pass["material"].uniforms;
  const base = { shutter: 0.31, tracking: false, focusDistance: 65, maxCoc: 0.0092 };
  pass.setSettings({ ...base, fieldHeight: 2.75 });
  expect(u.uCocScale.value).toBeCloseTo(broadcastCocScale(65, 2.75), 7);
  pass.setSettings({ ...base, focusRange: 5, maxCoc: 0.0045 });
  expect(u.uCocScale.value).toBe(0);
  expect(u.uFocusRange.value).toBe(5);
  expect(u.uMaxCoc.value).toBe(0.0045);
  pass.dispose();
  depth.dispose();
});

it("望遠と曇天で中間調を持ち上げ、カットをまたいで前の露出を引きずらない", () => {
  const depth = new THREE.DepthTexture(1, 1);
  const grade = new CinemaGradePass(new THREE.PerspectiveCamera(), depth);
  const iris = (distance: number, sun = 1, shade = 0, live = true) => {
    grade.setAmount(0.32, live, distance, 0, shade, sun);
    return grade["material"].uniforms.uIrisLift.value;
  };
  const clear = iris(80);
  expect(iris(80, 0)).toBeGreaterThan(clear);
  expect(iris(80, 1, 0.7)).toBeGreaterThan(clear);
  expect(iris(80, 1, 1)).toBeLessThan(iris(80, 0));
  expect(iris(160)).toBeGreaterThan(clear);
  expect(iris(160)).toBeLessThan(iris(290));
  expect(iris(320)).toBe(iris(290));
  expect(iris(80)).toBe(clear);
  expect(iris(0, 0)).toBe(0); // 着順掲示板
  expect(iris(80, 0, 0, false)).toBe(0); // パドック
  grade.dispose();
  depth.dispose();
});

it.each([10, 16])("露光を等分した各区間の中央に1点ずつ置き、進行方向に偏らせない（%i点）", samples => {
  const depth = new THREE.Texture();
  const pass = new CinematicBlurPass(new THREE.PerspectiveCamera(), depth, samples);
  const pattern: Float32Array = pass["material"].uniforms.uAperture.value;
  const times = Array.from(pattern.filter((_, i) => i % 4 === 3)).sort((a, b) => a - b);
  expect(times).toHaveLength(samples);
  times.forEach((t, i) => expect(t).toBeCloseTo((i + 0.5) / samples, 6));
  pass.dispose();
  depth.dispose();
});

it.each([10, 16])("追走中の露光は描画間隔に追従し、カット時には軌跡も履歴も消す（%i点）", samples => {
  const camera = new THREE.PerspectiveCamera(6, 16 / 9, 0.1, 900);
  const depth = new THREE.Texture();
  const buffer = new THREE.WebGLRenderTarget(64, 36);
  const renderer = { setRenderTarget: vi.fn(), copyFramebufferToTexture: vi.fn() } as unknown as THREE.WebGLRenderer;
  const pass = new CinematicBlurPass(camera, depth, samples);
  pass.temporalSampling = true;
  const u = pass["material"].uniforms;
  const horse = {
    root: new THREE.Group(),
    getUpperBodyPose() {},
    getLegPose() {},
  };
  const draw = (dt: number, shutter = 0.56, runners = [horse], tracking = true, panShutter?: number) => {
    camera.updateMatrixWorld();
    pass.setSettings({ shutter, panShutter, tracking, focusDistance: 70, focusRange: 5, maxCoc: 0.009 });
    pass.setRunners(runners, dt);
    pass.render(renderer, buffer, buffer);
  };
  draw(1 / 60);
  expect(u.uShutter.value).toBe(0);
  expect(u.uPanShutter.value).toBe(0);
  expect(u.uTracking.value).toBe(0);
  horse.root.position.x += 0.6;
  draw(1 / 30);
  expect(u.uTracking.value).toBe(1);
  expect(u.uShutter.value).toBeCloseTo(0.28);
  expect(u.uPanShutter.value).toBeCloseTo(0.28);
  expect(u.uDelta.value[0].x).toBeCloseTo(0.6);
  expect(u.uHasHistory.value).toBe(true);
  draw(1 / 60);
  expect(u.uTracking.value).toBe(1);
  expect(u.uShutter.value).toBeCloseTo(0.56);
  // 別の撮影台へ切り替えても馬は走り続ける。新しい撮影台から見た移動量だけを使う。
  camera.position.set(260, 8.8, -35.5);
  camera.lookAt(192, 1.5, 9.7);
  camera.updateMatrixWorld();
  const incoming = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  pass.markCut(camera);
  horse.root.position.x += 0.28;
  camera.lookAt(192.28, 1.5, 9.7);
  draw(1 / 60, 0.23, [horse], true, 0.54);
  expect(u.uShutter.value).toBeCloseTo(0.23);
  expect(u.uPanShutter.value).toBeCloseTo(0.54);
  expect(u.uTracking.value).toBe(1);
  expect(u.uDelta.value[0].x).toBeCloseTo(0.28);
  expect(u.uPrevViewProjection.value).toEqual(incoming);
  expect(u.uHasHistory.value).toBe(false);
  draw(1 / 60);
  expect(u.uHasHistory.value).toBe(true);
  pass.markCut();
  camera.position.set(70, 2, -5);
  horse.root.position.x += 25;
  draw(1 / 60, 0.23, [horse], true, 0.54);
  expect(u.uShutter.value).toBe(0);
  expect(u.uPanShutter.value).toBe(0);
  expect(u.uTracking.value).toBe(0);
  expect(u.uDelta.value[0].x).toBe(0);
  expect(u.uHasHistory.value).toBe(false);
  expect(u.uPrevViewProjection.value).toEqual(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  );
  for (const fps of [30, 60, 120]) {
    draw(1 / fps, 0.23, [horse], true, 0.54);
    expect(u.uTracking.value).toBe(1);
    expect(u.uShutter.value / fps).toBeCloseTo(0.23 / 60, 7);
    expect(u.uPanShutter.value / fps).toBeCloseTo(0.54 / 60, 7);
  }
  draw(1 / 60, 0.31, [horse], false, 0.41);
  expect(u.uTracking.value).toBe(0);
  expect(u.uPanShutter.value).toBeCloseTo(0.41);
  draw(1 / 60, 0.56, []);
  expect(u.uShutter.value).toBe(0);
  draw(1 / 60, 0.56, []);
  expect(u.uTracking.value).toBe(0);
  expect(u.uPanShutter.value).toBeCloseTo(0.56);
  pass.dispose();
  buffer.dispose();
  depth.dispose();
});
