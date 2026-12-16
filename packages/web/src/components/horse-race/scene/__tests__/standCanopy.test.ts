import { expect, it } from "vitest";
import * as THREE from "three";
import { FINISH_S, TURF_HALF_WIDTH } from "../../../../utils/trackPath";
import { receiveStandShadow, ROOF, STANDS, standShadeMargin, SUN_DIRECTION } from "../standCanopy";
import { surfaceShadow } from "../surfaceShadow";
import { createCourseUniforms, OVERCAST_SKY, updateCloudDrift } from "../surfaceCommon";

it("follows the curved roof edge at hoof and helmet height, including on the uphill section", () => {
  const center = (STANDS.start + STANDS.end) / 2;
  const depth = ROOF.lip.z + ROOF.lip.depth / 2;
  for (const u of [-0.99, -0.75, -0.3, 0, 0.45, 0.81, 0.99]) {
    const arc = ((1 - u * u) * depth) / ROOF.depth;
    const edge = new THREE.Vector3(
      center + u * ROOF.span,
      ROOF.lip.y + ROOF.lip.height / 2 + ROOF.height + ROOF.rise * arc,
      ROOF.back + depth + ROOF.sweep * arc
    );
    for (const y of [-2.2, 0, 1.4, 2.6]) {
      const point = edge.clone().addScaledVector(SUN_DIRECTION, (y - edge.y) / SUN_DIRECTION.y);
      expect(Math.abs(standShadeMargin(point))).toBeLessThan(0.01);
      point.z -= 0.5;
      expect(standShadeMargin(point)).toBeGreaterThan(0.48);
      point.z += 1;
      expect(standShadeMargin(point)).toBeLessThan(-0.48);
    }
  }
});

it("covers the entire leading group up to helmet height without shadowing the far dirt track or paddock", () => {
  for (const toGo of [0, 30, 60, 90]) {
    for (const y of [0, 1.4, 2.6]) {
      const point = new THREE.Vector3(FINISH_S - toGo, y, TURF_HALF_WIDTH);
      expect(standShadeMargin(point)).toBeGreaterThan(0.5);
    }
  }
  for (const z of [42, -148]) {
    expect(standShadeMargin(new THREE.Vector3(FINISH_S, 1.4, z))).toBeLessThan(-1);
  }
  expect(standShadeMargin(new THREE.Vector3(45, -1, 8))).toBeLessThan(-10);
});

it("shades sunlight once per shared material and preserves the close shadow filter and emissive displays", () => {
  const material = new THREE.MeshStandardMaterial();
  const display = new THREE.MeshBasicMaterial();
  const prepare = display.onBeforeCompile;
  material.onBeforeCompile = shader => {
    shader.fragmentShader = surfaceShadow(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => "turf";
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [material, display, material]);
  const weather = createCourseUniforms(SUN_DIRECTION);
  receiveStandShadow(mesh, weather);
  receiveStandShadow(mesh, weather);
  expect(material.customProgramCacheKey()).toBe("turf-stand");
  expect(display.onBeforeCompile).toBe(prepare);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const source = shader.fragmentShader;
  expect(shader.uniforms.uCloudDrift).toBe(weather.uCloudDrift);
  expect(source.match(/uniform sampler3D uNoise3D/g)).toHaveLength(1);
  expect(source).toContain("standVisibility(litPoint) * cloudVisibility(litPoint)");
  expect(source.match(/directLight\.color \*= standSun/g)).toHaveLength(1);
  expect(source.indexOf("#define getShadow courseShadow")).toBeGreaterThan(0);
  expect(source.indexOf("#undef getShadow")).toBeGreaterThan(source.indexOf("directLight.color *= standSun"));
  mesh.geometry.dispose();
  material.dispose();
  display.dispose();
});

it("雲の投影を風下へ流し、曇天では入射光を二重に弱めない", () => {
  const weather = createCourseUniforms(SUN_DIRECTION);
  const drift = weather.uCloudDrift.value;
  weather.uWindDir.value.set(-0.6, 0.8);
  weather.uTime.value = 10;
  updateCloudDrift(weather);
  const first = drift.clone();
  expect(first.w).toBeGreaterThan(0);
  expect(first.w).toBeLessThan(1);
  expect(first.x).toBeGreaterThan(0);
  expect(first.y).toBeLessThan(0);
  weather.uWindStrength.value = 2;
  updateCloudDrift(weather);
  expect(drift.x).toBeCloseTo(2 * first.x);
  expect(drift.y).toBeCloseTo(2 * first.y);
  expect(drift.z).toBe(first.z);
  weather.uCloudCover.value = OVERCAST_SKY.cloudCover;
  updateCloudDrift(weather);
  expect(drift.w).toBe(0);
});
