import * as THREE from "three";
import { expect, it } from "vitest";
import { addDetail } from "../newsMaterials";

function compile(bump: number, declarations?: string) {
  const texture = new THREE.Data3DTexture();
  const material = addDetail(new THREE.MeshPhysicalMaterial(), {
    texture,
    bump,
    period: 0.015,
    space: "object",
    declarations,
  });
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const key = material.customProgramCacheKey();
  material.dispose();
  texture.dispose();
  return { ...shader, key };
}

it("50µmより細かい凹凸も丸めずに材質ごとの値で反映する", () => {
  const thin = compile(0.000014);
  const thick = compile(0.000037);
  expect(thin.uniforms.uDetailHeight.value).toBe(0.000014);
  expect(thick.uniforms.uDetailHeight.value).toBe(0.000037);
  expect(thin.fragmentShader).toContain("dFdy(h)) * uDetailHeight");
  expect(thin.key).toBe(thick.key);
  expect(thin.fragmentShader).toBe(thick.fragmentShader);
});

it("凹凸のない面や異なる頂点属性を使う面が同じプログラムを誤用しない", () => {
  const flat = compile(0);
  expect(flat.fragmentShader).not.toContain("uDetailHeight");
  expect(flat.uniforms.uDetailHeight).toBeUndefined();
  expect(flat.key).not.toBe(compile(0.000014).key);
  expect(flat.key).not.toBe(compile(0, "varying vec3 vExtra;").key);
});
