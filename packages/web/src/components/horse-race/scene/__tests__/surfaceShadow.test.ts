import { expect, it } from "vitest";
import * as THREE from "three";
import { surfaceShadow } from "../surfaceShadow";

// three.js が影の方式の名前や getShadow() の引数を変えると、差し替えはエラーも出さずに外れ、
// コースの影は three.js の標準のものに戻る。0.180 から 0.187 に上げたときに起きた。
it("stands in for the getShadow() that three.js compiles for a PCF shadow map", () => {
  const { shadowmap_pars_fragment, lights_fragment_begin } = THREE.ShaderChunk;
  const [, type, stock] = shadowmap_pars_fragment.match(/#if defined\( (\w+) \)\s+float getShadow\(([^)]*)\)/)!;
  expect(type).toBe("SHADOWMAP_TYPE_PCF");
  // standCanopy.ts は visible を下ろして、日差しの届かない所で影の地図を読ませない
  expect(lights_fragment_begin).toContain(
    "( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], "
  );

  const source = surfaceShadow(THREE.ShaderLib.standard.fragmentShader);
  const condition = source.match(/#if (.*)\n\s*uniform vec2 uShadowSpan;/)![1];
  expect(condition.match(/SHADOWMAP_TYPE_\w+/g)).toEqual([type]);
  const types = (parameters: string) => parameters.split(",").map(parameter => parameter.trim().split(" ")[0]);
  expect(types(source.match(/float courseShadow\(([^)]*)\)/)![1])).toEqual(types(stock));
  // 太陽の光を足す所だけに掛ける
  const order = [
    "float courseShadow(",
    "#define getShadow courseShadow",
    "<lights_fragment_begin>",
    "#undef getShadow",
  ];
  const places = order.map(part => source.indexOf(part));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
});
