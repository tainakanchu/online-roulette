import { expect, it, vi } from "vitest";
import { textureImage } from "./textureImage";
import * as THREE from "three";
import { acquireHorseFur } from "../horseFur";
import { coatDampness, createCoatMaterial, createCoatUniforms, racingCoat } from "../horseCoat";
import { raceGear } from "../raceGear";
import { receiveStandShadow, SUN_DIRECTION } from "../standCanopy";
import { createCourseUniforms } from "../surfaceCommon";

it("輪郭の一部だけを覆う三角形でも毛艶の反射幅が負にならない", () => {
  const texture = new THREE.DataTexture();
  const material = createCoatMaterial(createCoatUniforms(texture, 42), {
    color: "#6e4130",
    roughness: 0.5,
    dapple: false,
    gear: raceGear(42),
    space: "horse",
    neck: texture,
    skin: { socks: 0, darkPoints: true, webbing: 0, trim: "#fff", coat: texture },
  });
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  for (const source of [shader.vertexShader, shader.fragmentShader]) {
    expect(source).toContain("centroid varying vec4 vCoatUV");
  }
  expect(shader.fragmentShader).toContain("napSpread = clamp(vCoatUV.w * (1.0 - fabric), 0.0, 1.0)");
  expect(shader.vertexShader).toContain("vCoatPart = position;");
  const coverage = /gl_FragColor\.a = smoothstep\(([\d.]+), ([\d.]+), vCoatPart\.y\)/.exec(shader.fragmentShader);
  // Rest-pose carpus/hock (0.625 m) plus its radius. Do not mark the belly as a passing leg.
  expect(Number(coverage?.[1])).toBeGreaterThanOrEqual(0.625 + 0.065);
  expect(Number(coverage?.[2])).toBeGreaterThan(Number(coverage?.[1]));
  expect(Number(coverage?.[2])).toBeLessThan(1.0);
  expect(material.transparent).toBe(false);
  material.dispose();
  texture.dispose();
});

it("前腕の毛と艶が同じ方向を向き、遠景では前腕専用の読み取りを省く", () => {
  const texture = new THREE.DataTexture();
  const seed = 3303216448;
  const material = createCoatMaterial(createCoatUniforms(texture, seed), {
    color: racingCoat(seed).body,
    roughness: 0.64,
    dapple: true,
    gear: raceGear(seed),
    space: "part",
    neck: texture,
    skin: { socks: 0, darkPoints: false, webbing: 0, trim: "#fff", coat: texture },
  });
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const source = shader.fragmentShader;
  const elbow = shader.vertexShader.indexOf("vCoatPos = transformed;");
  expect(elbow).toBeGreaterThan(shader.vertexShader.indexOf("#include <morphtarget_vertex>"));
  expect(elbow).toBeLessThan(shader.vertexShader.indexOf("#include <skinning_vertex>"));
  expect(source).toContain("vec3 arm = vCoatPos;");
  expect(source).toContain("noise3(pelt * 0.8");
  // Derivatives must be available before the non-uniform coverage branch.
  const gradient = source.indexOf("armDx = dFdx(armUV)");
  const mask = source.indexOf("if (armCoat >");
  expect(source).toContain("float armCoat = nearSkin *");
  const breast = source.indexOf("float breastRow = abs(arm.z)");
  expect(breast).toBeGreaterThan(0);
  expect(source.slice(breast, gradient)).toContain("row = mix(row, breastRow, breastHair)");
  expect(gradient).toBeGreaterThan(0);
  expect(mask).toBeGreaterThan(gradient);
  expect(source.indexOf("textureGrad(uHorseFur, armUV, armDx, armDy)")).toBeGreaterThan(mask);
  expect(source.indexOf("ex * armDy.y - ey * armDx.y")).toBeGreaterThan(mask);
  expect(shader.uniforms.uHorseFur.value).toBe(texture);
  material.dispose();
  texture.dispose();
});

it("庇が直射光を遮っても空の反射は残り、手綱と隣の馬の陰では弱まる", () => {
  const seed = 4115619848,
    coat = racingCoat(seed),
    texture = new THREE.DataTexture();
  const uniforms = createCoatUniforms(texture, seed);
  const material = createCoatMaterial(uniforms, {
    color: coat.body,
    roughness: 0.64,
    dapple: coat.dapple,
    gear: raceGear(seed),
    space: "part",
    neck: texture,
    skin: { socks: 0, darkPoints: coat.darkPoints, webbing: 0, trim: "#fff", coat: texture },
  });
  const runner = new THREE.Mesh(new THREE.BufferGeometry(), material);
  receiveStandShadow(runner, createCourseUniforms(SUN_DIRECTION));
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const source = shader.fragmentShader;
  const canopy = source.indexOf("directLight.color *= standSun");
  expect(source.match(/uniform sampler3D uNoise3D/g)).toHaveLength(1);
  const sun = source.indexOf("float key = dot(reflectedLight.directDiffuse");
  const sky = source.indexOf("+ bodyShade * fieldLight");
  const tack = source.indexOf("ambient *= localSky");
  expect(canopy).toBeGreaterThan(0);
  expect(sun).toBeGreaterThan(canopy);
  expect(sky).toBeGreaterThan(sun);
  const reflection = source.slice(sun, sky);
  expect(reflection).toContain("dark * (1.0 - lit) * (1.0 - fabric)");
  expect(reflection).toContain("normalize(mix(nonPerturbedNormal, fibreNormal");
  expect(reflection).toContain("dot(mantle, fieldSky)");
  expect(reflection).toContain("reflect(-viewDir, mantle)");
  expect(reflection).toContain("ambient = ambient * (1.0 - bodyShade");
  expect(reflection).not.toContain("standSun");
  expect(tack).toBeGreaterThan(sky);
  expect(shader.uniforms.uPack.value).toBe(uniforms.pack.lobes);
  expect(shader.uniforms.uPackReturn.value).toBe(uniforms.pack.returnLight);
  expect(shader.vertexShader).toContain("varying vec3 vPackBounce;");
  expect(source).toContain("varying vec3 vPackBounce;");
  expect(source).toContain("neighbour *= localSky");
  expect(source.indexOf("ambient * (vec3(vPackSky) + 0.68 * vPackBounce)")).toBeGreaterThan(tack);
  runner.geometry.dispose();
  material.dispose();
  texture.dispose();
});

it("同じ毛色でも濃淡を分け、パドックとレースで個体の色を保つ", () => {
  const lighter = racingCoat(3741071818),
    darker = racingCoat(3303216448);
  expect(lighter.dapple && darker.dapple).toBe(true);
  expect(lighter.body).not.toEqual(darker.body);
  expect(lighter.mane).toEqual(darker.mane);
  expect(racingCoat(3741071818 | 0)).toEqual(lighter);
  expect(racingCoat(4115619848)).toMatchObject({ darkPoints: true, dapple: false });
});

it("芦毛の頬と首の境目で毛根と筋肉の陰影を同じ変形前の座標から描く", () => {
  const seed = 3303216448,
    coat = racingCoat(seed),
    texture = new THREE.DataTexture();
  const uniforms = createCoatUniforms(texture, seed);
  const common = {
    color: coat.body,
    roughness: 0.64,
    dapple: coat.dapple,
    gear: raceGear(seed),
    space: "part" as const,
    neck: texture,
  };
  const skin = createCoatMaterial(uniforms, {
    ...common,
    skin: { socks: 0, darkPoints: false, webbing: 0, trim: "#fff", coat: texture },
  });
  const face = createCoatMaterial(uniforms, { ...common, facePlate: texture, marking: "blaze" });
  for (const material of [skin, face]) {
    const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(material).toMatchObject({ defines: { COAT_DAPPLE: "" } });
    expect(shader.uniforms.uGroom).toBe(uniforms.uGroom);
    const rest = material === skin ? "vCoatPart" : "vPoll.xyz";
    const blend = material === skin ? "1.0" : "join";
    // Both the pigment and its reflection must follow the same rows.
    // Only the tangent sees the flexion. Texels stay tied to the hide.
    const rows = material === skin ? "rows = neckRows(pelt)" : "comb = neckRows(vPoll.xyz)";
    const grain = material === skin ? "across" : "comb.y";
    const source = shader.fragmentShader;
    expect(source).toContain(rows);
    expect(source).toContain(`ex * dFdy(${grain}) - ey * dFdx(${grain})`);
    const growth = source.slice(source.indexOf("vec2 neckRows("), source.indexOf("vec3 followHair("));
    expect(growth).toContain("neckPlane(p.xy)");
    expect(growth).not.toMatch(/texture|noise3|gl_FragCoord|vViewPosition/);
    expect(shader.fragmentShader).toContain(`neckDetail(${rest}, ${blend}, coatRelief, raisedEdge)`);
    expect(shader.fragmentShader).toContain("ridge(jugular(rest.xy)");
    expect(source).toContain("neckScatter = clamp(vNeckUV.z, 0.0, 1.0)");
    if (material === skin) {
      expect(source).toContain("greyNeck(pelt, coatCloud,");
      expect(source).toContain("mantleSpread * (1.0 - lit)");
    } else {
      expect(source).toContain("greyNeck(vPoll.xyz, rootsAtPoll,");
      expect(source).toContain("join = clamp(vPoll.w, 0.0, 1.0)");
      // Remove the portrait lighting only from the coat. The bare skin
      // and the white markings are layered on top, before the moving glint.
      const hair = source.indexOf("facialHair = smoothstep(");
      const reflectance = source.indexOf("plate.rgb / (portraitBase * portraitLight)");
      const bareSkin = source.indexOf("mix(pigment, plate.rgb");
      const star = source.indexOf("mix(diffuseColor.rgb, paleHair, coverage)");
      expect(hair).toBeGreaterThan(0);
      expect(reflectance).toBeGreaterThan(hair);
      expect(bareSkin).toBeGreaterThan(reflectance);
      expect(star).toBeGreaterThan(bareSkin);
      expect(source.indexOf("facialHair * (1.0 - join)")).toBeGreaterThan(star);
      expect(source.slice(hair, reflectance)).not.toMatch(/texture|vViewPosition|gl_FragCoord/);
    }
    material.dispose();
  }
  texture.dispose();
});

it("芦毛の前躯は毛の細部を保ち、陰では肩の向きに応じて馬場と空の反射を受ける", () => {
  const seed = 3741071818,
    coat = racingCoat(seed),
    texture = new THREE.DataTexture();
  const material = createCoatMaterial(createCoatUniforms(texture, seed), {
    color: coat.body,
    roughness: 0.64,
    dapple: coat.dapple,
    gear: raceGear(seed),
    space: "part",
    neck: texture,
    skin: { socks: 0, darkPoints: false, webbing: 0, trim: "#fff", coat: texture },
  });
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const source = shader.fragmentShader;
  expect(source).toContain("float neckFibre = neckDetail(vCoatPart");
  expect(source).toMatch(/lowShade = min\(0\.0, coatRelief - .*textureBand .* - neckFibre\)/);
  const fill = source.slice(source.indexOf("float paleFold ="), source.indexOf("ambient *= localSky"));
  expect(fill).toContain("greyForehand * (1.0 - lit) * (1.0 - fabric)");
  expect(fill).toContain("dot(fibreNormal, viewMatrix[1].xyz)");
  expect(fill).toContain("paleFold * tint * ground");
  expect(fill).toContain("+ bodyShade * fieldLight");
  expect(fill).not.toMatch(/texture|noise3|gl_FragCoord|uTime/);
  material.dispose();
  texture.dispose();
});

it("脚と顔の泥粒は変形前の座標に固定し、遠くの細粒は画素の大きさに応じて平均化する", () => {
  const seed = 4077630024,
    texture = new THREE.DataTexture(),
    uniforms = createCoatUniforms(texture, seed);
  const common = {
    color: racingCoat(seed).body,
    roughness: 0.64,
    dapple: false,
    gear: raceGear(seed),
    space: "part" as const,
    neck: texture,
  };
  const skin = createCoatMaterial(uniforms, {
    ...common,
    skin: { socks: 0, darkPoints: true, webbing: 0, trim: "#fff", coat: texture },
  });
  const face = createCoatMaterial(uniforms, { ...common, facePlate: texture });
  for (const material of [skin, face]) {
    const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uSand).toBe(uniforms.uSand);
    expect(shader.uniforms.uSpray).toBe(uniforms.uSpray);
    const source = shader.fragmentShader;
    // Both variants share the same uniform object, but Three only uploads
    // it if the active material declares it in the fragment program.
    expect(source.match(/uniform float uSpray;/g)).toHaveLength(1);
    const field = material === skin ? "spatter" : "splash";
    expect(source).toContain(`vec4 ${field} = noise3(vCoatPart *`);
    expect(source).toContain("float pixelSpan = length(fwidth(vCoatPart))");
    expect(source).toContain(`sandMarks(${field}, coatGrain, hair, fabric, wet, pixelSpan)`);
    const start = source.indexOf("vec2 sandMarks(");
    const marks = source.slice(start, source.indexOf("}", start));
    expect(marks).toMatch(/resolved = 1\.0 - smoothstep\(.+, span\)/);
    expect(marks).toContain("vec2(clod, flakes), resolved");
    expect(marks).not.toMatch(/texture|noise3|gl_FragCoord|uTime/);
    material.dispose();
  }
  texture.dispose();
});

it("パドックの待ち時間に左右されず、リプレイでも同じ地点で同じ汗の量になる", () => {
  const seeds = [2475652791, 4115619848, 3303216448];
  for (const seed of seeds) {
    const start = coatDampness(seed);
    expect(coatDampness(seed, -1)).toBe(start);
    expect(start).toBeLessThan(0.12);
    const turn = coatDampness(seed, 820);
    const sprint = coatDampness(seed, 1200);
    expect(turn).toBeGreaterThan(start);
    expect(turn).toBeLessThan(sprint);
    expect(sprint).toBeLessThan(coatDampness(seed, 3200));
    expect(coatDampness(seed, 3200)).toBeLessThan(1);
    expect(coatDampness(seed, 820)).toBe(turn);
  }
  expect(new Set(seeds.map(seed => coatDampness(seed, 1200))).size).toBe(seeds.length);
});

it("keeps individual grain and dapple placement across replays without duplicating the coat tile", () => {
  const fur = acquireHorseFur();
  const bay = createCoatUniforms(fur.texture, 2475652791);
  const other = createCoatUniforms(fur.texture, 4115619848);
  const replay = createCoatUniforms(fur.texture, 2475652791);
  expect(other.uHorseFur.value).toBe(bay.uHorseFur.value);
  expect(other.uGroom.value).not.toEqual(bay.uGroom.value);
  expect(replay.uGroom.value).toEqual(bay.uGroom.value);
  fur.dispose();
});

it("keeps the locks long along the hair and averages their reflected slopes to neutral in wide shots", () => {
  const fur = acquireHorseFur();
  const { data, width, height } = textureImage(fur.texture);
  expect(fur.texture.format).toBe(THREE.RGBAFormat);
  const count = width * height;
  let along = 0,
    across = 0,
    slope = 0,
    volume = 0,
    aligned = 0;
  for (let i = 0; i < count; i++) {
    const h = data[4 * i + 3],
      b = data[4 * i + 2] - 128;
    const row = i - (i % width);
    const next = data[4 * (row + ((i + 1) % width)) + 3];
    const above = data[4 * ((i + width) % count) + 3];
    const below = data[4 * ((i + count - width) % count) + 3];
    along += Math.abs(next - h);
    across += Math.abs(above - h);
    slope += b;
    volume += h - 128;
    aligned += b * (above - below);
  }
  expect(along).toBeGreaterThan(count);
  expect(across).toBeGreaterThan(3 * along);
  expect(aligned / count).toBeGreaterThan(1000);
  expect(Math.abs(slope / count)).toBeLessThan(1);
  expect(Math.abs(volume / count)).toBeLessThan(2);
  fur.dispose();
});

it("shares the same coat tile across a field and disposes it after the last horse leaves", () => {
  const first = acquireHorseFur(),
    second = acquireHorseFur();
  const disposed = vi.fn();
  first.texture.addEventListener("dispose", disposed);
  expect(second.texture).toBe(first.texture);
  first.dispose();
  expect(disposed).not.toHaveBeenCalled();
  second.dispose();
  expect(disposed).toHaveBeenCalledTimes(1);

  const replay = acquireHorseFur();
  expect(replay.texture).not.toBe(first.texture);
  const previous = textureImage(first.texture).data,
    current = textureImage(replay.texture).data;
  expect(current.length).toBe(previous.length);
  expect(current.every((value, i) => value === previous[i])).toBe(true);
  expect(replay.texture.generateMipmaps).toBe(true);
  replay.dispose();
});
