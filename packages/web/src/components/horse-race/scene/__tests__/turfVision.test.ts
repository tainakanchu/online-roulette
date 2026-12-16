// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { DIRT_HALF_WIDTH, FINISH_S, NAKAYAMA_DIRT, TURF_HALF_WIDTH } from "../../../../utils/trackPath";
import { TurfVision } from "../turfVision";
import { CLEAR_SKY, createCourseUniforms, OVERCAST_SKY } from "../surfaceCommon";
import { VISION_VIDEO_WIDTH, VISION_WIDTH } from "../visionDimensions";

vi.mock("three/examples/jsm/postprocessing/Pass.js", () => ({
  FullScreenQuad: class {
    dispose() {}
  },
}));

// 描画対象の三角形だけを調べる。板と映像の重なる領域は遠景でちらつきの原因になる。
function leftEdge(mesh: THREE.Mesh) {
  const {
    index,
    attributes,
    drawRange: { start, count },
  } = mesh.geometry;
  if (!index) throw new Error("Missing screen indices");
  let x = Infinity;
  for (let i = start; i < Math.min(start + count, index.count); i++) {
    x = Math.min(x, attributes.position.getX(index.getX(i)));
  }
  return x + mesh.position.x;
}

it("raises the LED output in daylight without redrawing the photo or standings", () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    setTransform() {},
    fillRect() {},
  } as unknown as CanvasRenderingContext2D);
  const daylight = createCourseUniforms(new THREE.Vector3(-0.53, 0.704, -0.47));
  const board = new TurfVision(daylight);
  const still = new THREE.Texture();
  still.image = { width: 1920, height: 1080 };
  try {
    const [panel, video] = board.group.children as [
      THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
      THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>,
    ];
    const [secondary, repeatVideo] = board.createRepeater().children as THREE.Mesh[];
    expect(secondary.material).toBe(panel.material);
    expect(secondary.geometry).toBe(panel.geometry);
    expect(repeatVideo.material).toBe(video.material);
    board.setState({ mode: "result" });
    expect(repeatVideo.visible).toBe(false);
    board.setFinishFrame(still);
    expect(repeatVideo.visible).toBe(true);
    board.setState({ mode: "result" });
    board.update();
    const map = panel.material.map!;
    const version = map.version;
    const drive = panel.material.color;
    expect(video.material.uniforms.uLedDrive.value).toBe(drive);
    const clear = drive.r;
    const levels = video.material.uniforms.uStillLevels.value as THREE.Vector2;
    const sunny = levels.clone();
    // Keep the developed photo below panel white. Its brightest details
    // have space above the midtones, even under full daylight drive.
    expect(clear).toBeGreaterThan(1);
    expect(sunny.y).toBeLessThan(1);
    expect(sunny.y).toBeGreaterThan(sunny.x);
    daylight.uCloudCover.value = (CLEAR_SKY.cloudCover + OVERCAST_SKY.cloudCover) / 2;
    board.update();
    const cloudy = drive.r;
    const mid = levels.clone();
    expect(mid.x).toBeLessThan(sunny.x);
    expect(mid.y).toBeLessThan(sunny.y);
    expect(cloudy).toBeLessThan(clear);
    daylight.uCloudCover.value = OVERCAST_SKY.cloudCover;
    board.update();
    expect(drive.r).toBeLessThan(cloudy);
    expect(levels.x).toBeLessThan(mid.x);
    expect(levels.y).toBeLessThan(mid.y);
    expect(levels.x).toBeGreaterThan(0.5);
    expect(levels.y).toBeGreaterThan(levels.x);
    expect(drive.toArray()).toEqual([1, 1, 1]);
    expect(map.version).toBe(version);
    expect(video.material.uniforms.uVideo.value).toBe(still);
  } finally {
    board.dispose();
    still.dispose();
    context.mockRestore();
  }
});

it("keeps the panel out of the picture during live, photo and result, including a late still frame", () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  const daylight = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const board = new TurfVision(daylight);
  const [panel, video] = board.group.children as [THREE.Mesh, THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>];
  const still = new THREE.Texture();
  still.image = { width: 1920, height: 1080 };
  const boundary = -VISION_WIDTH / 2 + VISION_VIDEO_WIDTH;
  try {
    // The video and the standings are portions of one physical display.
    // Both follow weather changes without rebuilding the screen.
    const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" } as THREE.WebGLProgramParametersWithUniforms;
    (panel.material as THREE.MeshBasicMaterial).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    for (const name of ["uCloudCover", "uWetness", "uSkyTop", "uSkyHorizon", "uSunDir"] as const) {
      expect(shader.uniforms[name]).toBe(daylight[name]);
      expect(video.material.uniforms[name]).toBe(daylight[name]);
    }
    // The reflected rails must continue onto the adjoining picture.
    const rails = shader.uniforms.uRailZ.value as THREE.Vector4;
    expect(video.material.uniforms.uRailZ.value).toBe(rails);
    const dirt = NAKAYAMA_DIRT.pointAt(FINISH_S).z;
    expect(rails.toArray()).toEqual([
      -TURF_HALF_WIDTH,
      TURF_HALF_WIDTH,
      dirt - DIRT_HALF_WIDTH,
      dirt + DIRT_HALF_WIDTH,
    ]);
    const panelMap = (panel.material as THREE.MeshBasicMaterial).map!;
    expect(panelMap.width).toBe(2373);
    expect(panelMap.height).toBe(960);
    panelMap.updateMatrix();
    const u = (x: number) => new THREE.Vector2(x, 0).applyMatrix3(panelMap.matrix).x;
    expect(u(0)).toBeLessThan(0);
    expect(u(VISION_VIDEO_WIDTH / VISION_WIDTH)).toBeCloseTo(0, 7);
    expect(u(1)).toBeCloseTo(1, 7);
    expect(leftEdge(panel)).toBeCloseTo(boundary);
    expect(leftEdge(video)).toBeCloseTo(-VISION_WIDTH / 2);
    board.setPhoto(still, [], 0);
    board.setState({ mode: "photo" });
    expect(video.material.uniforms.uStill.value).toBe(false);
    expect(leftEdge(panel)).toBeCloseTo(boundary);
    expect(video.material.uniforms.uOverlay.value).toBeInstanceOf(THREE.CanvasTexture);

    board.setState({ mode: "result" });
    expect(video.visible).toBe(false);
    expect(leftEdge(panel)).toBeCloseTo(-VISION_WIDTH / 2);
    board.setFinishFrame(still);
    expect(video.visible).toBe(true);
    expect(video.material.uniforms.uStill.value).toBe(true);
    expect(leftEdge(panel)).toBeCloseTo(boundary);
    expect(video.material.uniforms.uOverlay.value).toBeNull();

    board.reset();
    expect(board.showsVideo).toBe(true);
    expect(video.material.uniforms.uStill.value).toBe(false);
    expect(video.material.uniforms.uOverlay.value).toBeInstanceOf(THREE.CanvasTexture);
  } finally {
    board.dispose();
    still.dispose();
    context.mockRestore();
  }
});
