import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expect, it } from "vitest";
import presenterPoints from "../../../../../tools/news/presenter_points.json";
import type { Person } from "../newsHead";
import { personMaterial } from "../newsPeopleMaterials";
import { modelBytes } from "./modelBytes";

const skin = new THREE.Texture();
const views = new THREE.Texture();
const suiting = {
  albedo: new THREE.Texture(),
  normal: new THREE.Texture(),
  roughness: new THREE.Texture(),
  jacquard: new THREE.Texture(),
};
const detail = { hair: new THREE.Data3DTexture(), skin: new THREE.Data3DTexture(), wool: new THREE.Data3DTexture() };

function compile(role: Person, materialName: string, geometry = new THREE.BufferGeometry()) {
  const part = { materialName, geometry, color: new THREE.Color() };
  const material = personMaterial(role, part, { skin, views, suiting }, detail)!;
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return { material, ...shader };
}

it("uses a separate cutting pattern for the dress collar and silk knot, without the presenters photo", () => {
  for (const name of ["Shirt", "Tie"]) {
    const { vertexShader, fragmentShader, uniforms } = compile("AnchorM", name);
    expect(vertexShader, name).toContain("vCut = _cloth");
    expect(fragmentShader, name).toContain("vCut.z");
    expect(fragmentShader, name).not.toContain("uShirt");
    expect(uniforms.uShirt, name).toBeUndefined();
  }
  for (const [role, name] of [
    ["AnchorM", "ShirtSleeve"],
    ["AnchorF", "Blouse"],
    ["AnchorF", "BlouseSleeve"],
  ] as const) {
    const { vertexShader, fragmentShader } = compile(role, name);
    expect(vertexShader, name).not.toContain("_cloth");
    expect(fragmentShader, name).not.toContain("vCut");
  }
});

it.each([
  ["AD", "StaffShirt"],
  ["AnchorM", "Shirt"],
] as const)("%sの%sで身頃の型紙座標 (0, 0) が襟やカフスの法線を壊さない", (role, part) => {
  const { fragmentShader } = compile(role, part);
  expect(fragmentShader).toContain("atan(vCut.x,abs(vCut.y)<1.e-7 ? 1.e-7 : vCut.y)");
  expect(fragmentShader).not.toMatch(/atan\(vCut\.x,\s*vCut\.y\)/);
});

it("シャツの襟に落ちる影の距離はカフスの負の型紙座標でも非負に保つ", () => {
  const { fragmentShader } = compile("AnchorM", "Shirt");
  // カフスでは xy が sin, cos。exp(143) を経由するとマスクを掛けても NaN が残る。
  expect(fragmentShader).toContain("vec2 edgeDistance = max(vec2(0.),vCut.xy)");
  expect(fragmentShader).not.toMatch(/exp\(\s*-\s*vCut\.[xy]\s*\*/);
});

it("matches the sheen across the black tee's sleeves without borrowing the skirt's weave", () => {
  const torso = compile("AD", "StaffShirt");
  const arm = compile("AD", "StaffSleeve");
  expect(torso.vertexShader).toContain("vCut = _cloth");
  expect(torso.fragmentShader).toContain("atan(vCut.x,");
  expect(arm.vertexShader).toContain("vCut = _cloth");
  expect(arm.fragmentShader).toContain("1000. * abs(vCut.w)");
  expect(arm.fragmentShader).toContain("hemDepth = gl_FrontFacing");
  expect(arm.vertexShader).toContain("vSleeveFold=sleeveFold");
  expect(arm.fragmentShader).toContain("varying float vSleeveFold;");
  expect(torso.fragmentShader).not.toContain("vSleeveFold");
  expect(torso.fragmentShader).not.toContain("hemDepth");
  expect(arm.fragmentShader).toContain("float stitches =");
  expect(arm.fragmentShader).toContain("float seamRoll =");
  expect(torso.fragmentShader).not.toContain("float seamRoll =");
  expect(arm.fragmentShader).toContain("fwidth(courses)");
  expect(torso.fragmentShader).toContain("fwidth(courses)");
  expect(torso.fragmentShader).not.toContain("float stitches =");
  const skirt = compile("AnchorF", "Skirt");
  const body = torso.material as THREE.MeshPhysicalMaterial;
  const sleeve = arm.material as THREE.MeshPhysicalMaterial;
  expect(body.sheen).toBeGreaterThan(0);
  expect(sleeve.sheen).toBe(body.sheen);
  expect(sleeve.sheenRoughness).toBe(body.sheenRoughness);
  expect(sleeve.roughness).toBe(body.roughness);
  expect(skirt.fragmentShader).not.toContain("fwidth(courses)");
  expect(skirt.uniforms.uJacquard.value).toBe(suiting.jacquard);
  expect(skirt.vertexShader).toContain("vHandPressure = handPressure");
  expect(skirt.fragmentShader).toContain("vHandPressure");
  const trousers = compile("AnchorM", "Trousers");
  expect(trousers.vertexShader).not.toContain("handPressure");
  expect(trousers.material.customProgramCacheKey()).not.toBe(skirt.material.customProgramCacheKey());
  expect(torso.uniforms.uJacquard).toBeUndefined();
  expect(arm.uniforms.uJacquard).toBeUndefined();
});

it("手と前腕は頬の平均色を引き継ぎ、毛穴はポーズに追従する立体テクスチャから取る", () => {
  for (const role of ["AnchorF", "AnchorM", "AD"] as const) {
    const { material, uniforms, vertexShader, fragmentShader } = compile(role, "Skin");
    const hasCrewSkin = (material as THREE.MeshPhysicalMaterial).defines?.NEWS_CREW_SKIN !== undefined;
    expect(hasCrewSkin).toBe(role === "AD");
    expect(uniforms.uDetail.value).toBe(detail.skin);
    const source = role === "AD" ? "restPosition" : "transformed";
    expect(vertexShader).toContain(`vec3 detailSource = ${source};`);
    expect(fragmentShader).not.toContain("vec3 restFace");
    expect(vertexShader.includes("attribute vec3 armMap")).toBe(role === "AD");
    expect(fragmentShader.includes("elbowSkin(hand,detail)")).toBe(role === "AD");
    expect(fragmentShader.includes("armCell(")).toBe(role === "AD");
    expect(fragmentShader.includes("fine *= 1.-arm")).toBe(role === "AD");
    expect(fragmentShader).toContain("textureLod(uSkinMap,vec2(");
    expect(fragmentShader).not.toContain("texture2D(uSkinMap,");
    expect(fragmentShader).toContain("shadeNail(hand,detail,nail");
  }
});

it("registers face, iris, hair and measured facial features to the same film crop", () => {
  for (const part of ["Face", "HairF", "HairLocks", "Skin"]) {
    const { uniforms } = compile("AnchorF", part);
    expect(uniforms.uSkinMap.value).toBe(skin);
    expect(uniforms.uViews.value).toBe(views);
    expect(uniforms.uClose.value.toArray().slice(0, 3)).toEqual([430, 477, 3.17]);
  }
  const cornea = compile("AnchorF", "Cornea").material as THREE.MeshPhysicalMaterial;
  expect(cornea.map).toBe(skin);
  const features = compile("AnchorF", "Face").uniforms.uFilmFeatures.value as THREE.Vector4[];
  for (const [index, left, right] of [
    [0, 39, 42],
    [3, 36, 45],
    [6, 21, 22],
    [10, 17, 26],
    [11, 31, 35],
    [12, 48, 54],
    [13, 8, 8],
  ]) {
    const { x, y, z, w } = features[index];
    expect(430 - x * 3.17).toBeCloseTo(presenterPoints[left][0]);
    expect(477 - y * 3.17).toBeCloseTo(presenterPoints[left][1]);
    expect(430 + z * 3.17).toBeCloseTo(presenterPoints[right][0]);
    expect(477 - w * 3.17).toBeCloseTo(presenterPoints[right][1]);
  }
});

it("3人の肌だけ光源側に影の標本を固定し、PCF以外では標準処理を保つ", () => {
  expect(THREE.ShaderChunk.lights_fragment_begin).toMatch(/\bgetShadow\s*\(/);
  for (const role of ["AnchorF", "AnchorM", "AD"] as const) {
    for (const name of ["Face", "Skin"]) {
      const { fragmentShader } = compile(role, name);
      const start = fragmentShader.indexOf("#include <shadowmap_pars_fragment>");
      const end = fragmentShader.indexOf("#include <lights_fragment_begin>");
      const filter = fragmentShader.slice(start, end);
      expect(filter).toContain("defined(SHADOWMAP_TYPE_PCF)");
      expect(filter).toContain("#define getShadow skinShadow");
      expect(filter).not.toContain("gl_FragCoord");
      expect(fragmentShader.slice(end)).toContain("#undef getShadow");
    }
  }
  for (const name of ["HairM", "StaffShirt"]) {
    expect(compile("AD", name).fragmentShader).not.toContain("skinShadow");
  }
});

it("藤沢の顔の遮蔽を使う時だけ、顎の縁の反射と首元の間接光を分ける", () => {
  const baked = new THREE.BufferGeometry();
  baked.setAttribute("uv2", new THREE.Float32BufferAttribute([0.2, 0.7], 2));
  const { fragmentShader, vertexShader } = compile("AnchorF", "Face", baked);
  expect(vertexShader).toContain("vBlocked = uv2");
  expect(fragmentShader).toContain("float neckShade");
  expect(fragmentShader).toContain("float jawRim");
  expect(compile("AnchorF", "Face").fragmentShader).not.toContain("float neckShade");
  for (const role of ["AnchorM", "AD"] as const) {
    expect(compile(role, "Face", baked).fragmentShader).not.toContain("float neckShade");
  }
});

it("ADの顔と首だけに専用の陰影補正を使い、キャスターや手・髪には適用しない", () => {
  const face = compile("AD", "Face");
  expect(face.material).toHaveProperty("defines.NEWS_CREW_FACE");
  expect(face.fragmentShader).toContain("#ifdef NEWS_CREW_FACE");
  for (const [role, part] of [
    ["AnchorM", "Face"],
    ["AnchorF", "Face"],
    ["AD", "Skin"],
    ["AD", "HairM"],
  ] as const) {
    expect(compile(role, part).material, role + part).not.toHaveProperty("defines.NEWS_CREW_FACE");
  }
});

it("ADのパンツは変形前の織り目と型紙の縫い代を保ち、糸の凹凸で光沢が変わる", () => {
  const { material, vertexShader, fragmentShader, uniforms } = compile("AD", "StaffPants");
  const pants = material as THREE.MeshPhysicalMaterial;
  expect(vertexShader).toContain("vec3 detailSource = restPosition;");
  expect(vertexShader).toContain("vCut = _cloth;");
  expect(fragmentShader).toContain("vCut.w");
  expect(uniforms.uDetail.value).toBe(detail.wool);
  expect(uniforms.uWeave.value).toBe(suiting.normal);
  expect(uniforms.uNap.value).toBe(suiting.roughness);
  expect(pants.specularIntensity).toBeLessThan(0.5);
  expect(pants.customProgramCacheKey()).not.toBe(compile("AD", "StaffShirt").material.customProgramCacheKey());
});

it("ADの前開きが左右の股関節の中央にあり、細かい綾目は画素幅に応じて減衰する", async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(await modelBytes("news-ad.glb"), "");
  const joints = scene.getObjectByName("AD_Body")!.userData.joints as { leg: THREE.Vector3Tuple[] }[];
  const center = (joints[0].leg[0][0] + joints[1].leg[0][0]) / 2;
  const { fragmentShader } = compile("AD", "StaffPants");
  const offset = fragmentShader.match(/p\.x\s*\+=\s*([-.\d]+);/);
  expect(Number(offset?.[1])).toBeCloseTo(-center, 3);
  expect(fragmentShader).toContain("fwidth(turn)");
});
