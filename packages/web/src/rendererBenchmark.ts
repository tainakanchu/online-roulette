import * as THREE from "three";
import { HorseModel } from "./components/horse-race/scene/horseModel";
import { loadModel } from "./components/horse-race/scene/models";
import { loadHorseSkin } from "./components/horse-race/scene/thoroughbredSkin";
import { CourseWind } from "./components/horse-race/scene/wind";
import { createCourseUniforms } from "./components/horse-race/scene/surfaceCommon";

const query = new URLSearchParams(location.search);
const fullField = query.get("field") === "18";
const WIDTH = fullField ? 2560 : 1280;
const HEIGHT = fullField ? 1440 : 720;
const count = fullField ? 18 : 8;
const WARMUP_MS = 2500;
const SAMPLE_MS = 6000;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const colors = ["#944", "#36a", "#695", "#da3", "#638", "#4aa", "#745", "#444"];

async function createRenderer(backend: "webgl" | "webgpu") {
  const options = { antialias: false, powerPreference: "high-performance" } as const;
  if (backend === "webgl") return new THREE.WebGLRenderer(options);

  const three = await import("three/webgpu");
  const renderer = new three.WebGPURenderer(options);
  await renderer.init();
  const isWebGPU = "isWebGPUBackend" in renderer.backend && renderer.backend.isWebGPUBackend === true;
  if (!isWebGPU) {
    renderer.dispose();
    throw new Error("この環境では WebGPU を初期化できませんでした。");
  }
  return renderer;
}

async function measure(backend: "webgl" | "webgpu") {
  const label = backend === "webgl" ? "WebGL" : "WebGPU";
  status.textContent = `${label} とモデルを読み込んでいます…`;
  // Stop here if the authored horse is missing. The horses would silently keep the procedural skin.
  await loadModel("thoroughbred.glb");
  await loadHorseSkin();
  const renderer = await createRenderer(backend);
  renderer.setPixelRatio(1);
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.querySelector("#stage")!.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#c3d6e2");
  const camera = new THREE.PerspectiveCamera(32, WIDTH / HEIGHT, 0.1, 100);
  camera.position.set(7, 5, 12).multiplyScalar(fullField ? 1.65 : 1);
  camera.lookAt(0, 1, 0);
  scene.add(new THREE.HemisphereLight("#ffffff", "#809269", 2));
  const sun = new THREE.DirectionalLight("#fff5dd", 2);
  sun.position.set(4, 7, 3);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: "#679252" }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const wind = new CourseWind(createCourseUniforms(sun.position));
  wind.set({ directionDeg: 90, speedMps: 6 });
  let windTime = 0;
  const sample = new THREE.Vector3();
  const windAt = (position: THREE.Vector3) => wind.sample(position, windTime, sample);
  const horses = Array.from({ length: count }, (_, i) => {
    const color = colors[i % colors.length];
    const horse = new HorseModel({ number: i + 1, name: String(i + 1), seed: 31 * (i + 1), color });
    horse.setJockeyVisible(true);
    horse.root.position.set(((i % 3) - 1) * 3, 0, (i - (count - 1) / 2) * 1.2);
    scene.add(horse.root);
    return horse;
  });
  // WebGPU ignores the broadcast's GLSL hooks. Use the underlying stock
  // materials on both renderers so those effects cannot skew the comparison.
  scene.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      material.onBeforeCompile = THREE.Material.prototype.onBeforeCompile;
    }
  });

  let interrupted = document.hidden;
  const onVisibility = () => {
    interrupted ||= document.hidden;
  };
  document.addEventListener("visibilitychange", onVisibility);
  const intervals: number[] = [];
  let previous = 0;
  try {
    status.textContent = `${label} のウォームアップ中…`;
    await renderer.compileAsync(scene, camera);
    const start = performance.now();
    let measuringFrom = 0;
    while (true) {
      const now = await new Promise<number>(resolve => requestAnimationFrame(resolve));
      if (interrupted) throw new Error("タブが非表示になりました。描画方式を選んで再計測してください。");
      const age = Math.max(0, now - start);
      const dt = previous ? Math.min(0.1, (now - previous) / 1000) : 0;
      if (measuringFrom) {
        intervals.push(now - previous);
        if (now - measuringFrom >= SAMPLE_MS) break;
      } else if (age >= WARMUP_MS) {
        measuringFrom = now;
        status.textContent = `${label} を計測中…`;
      }
      previous = now;
      windTime = age / 1000;
      for (const horse of horses) {
        horse.setWind(windAt(horse.root.position));
        horse.update(dt, 16, 0.7, age / 1000);
        horse.syncCoatSpace(camera, HEIGHT);
      }
      renderer.render(scene, camera);
    }
    const elapsed = intervals.reduce((sum, interval) => sum + interval, 0);
    const fps = (intervals.length * 1000) / elapsed;
    const p95 = intervals.sort((a, b) => a - b)[Math.ceil(intervals.length * 0.95) - 1];
    status.textContent = `${label}（three.js r${THREE.REVISION}） / ${fps.toFixed(2)} FPS / p95 ${p95.toFixed(2)} ms / ${intervals.length} フレーム`;
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
    for (const horse of horses) horse.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
    renderer.dispose();
  }
}

const backend = query.get("renderer");
if (backend === "webgl" || backend === "webgpu") {
  void measure(backend).catch((error: unknown) => {
    status.textContent = error instanceof Error ? error.message : String(error);
    console.error(error);
  });
}
