import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { PlanarReflection } from "../newsMaterials";
import { NewsStudio } from "../newsStudio";

/** モデルと材質を省き、描画先と大きさの管理だけを本物で組んだスタジオ */
function studioTargets(pixelRatio: number) {
  const renderer = { getPixelRatio: () => pixelRatio } as THREE.WebGLRenderer;
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 4 }));
  composer.setPixelRatio(1);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.09, 0.3, 1.18);
  composer.addPass(bloom);
  const reflection = new PlanarReflection(0.08);
  const studio: NewsStudio = Object.assign(Object.create(NewsStudio.prototype), {
    renderer,
    frameInterval: vi.fn(),
    anchors: {},
    composer,
    reflection,
    camera: new THREE.PerspectiveCamera(),
    pose: { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: 30 },
    resultPanel: new THREE.Mesh(),
    frameSize: new THREE.Vector2(1, 1),
    segmentTime: 0,
  });
  const targets = [
    composer.renderTarget1,
    composer.renderTarget2,
    bloom.renderTargetBright,
    ...bloom.renderTargetsHorizontal,
    ...bloom.renderTargetsVertical,
    reflection.target,
  ];
  return { studio, targets, pixels: () => targets.reduce((sum, target) => sum + target.width * target.height, 0) };
}

it("レース中はスタジオの描画先を 1 画素に畳み、放送の間だけ本来の大きさで持つ", () => {
  const { studio, targets, pixels } = studioTargets(1.2);
  studio.setSize(1920, 1080);
  expect(pixels()).toBe(targets.length);
  studio.setOnAir(true);
  expect(targets[0].width).toBe(2304);
  expect(targets[0].height).toBe(1296);
  expect(targets.at(-1)?.width).toBe(1152);
  // VTR をはさんでスタジオに戻るカットで確保し直さない
  const dispose = vi.fn();
  for (const target of targets) target.addEventListener("dispose", dispose);
  studio.setOnAir(true);
  expect(dispose).not.toHaveBeenCalled();
  studio.setOnAir(false);
  expect(dispose).toHaveBeenCalledTimes(targets.length);
  expect(pixels()).toBe(targets.length);
});

it("放送中に全画面へ切り替えると新しい大きさに合わせ、次の放送にも引き継ぐ", () => {
  const { studio, targets } = studioTargets(1);
  studio.setSize(606, 340);
  studio.setOnAir(true);
  expect(targets[0].width).toBe(606);
  studio.setSize(1920, 1080);
  expect(targets[0].width).toBe(1920);
  studio.setOnAir(false);
  studio.setSize(1280, 720);
  expect(targets[0].width).toBe(1);
  studio.setOnAir(true);
  expect(targets[0].width).toBe(1280);
});
