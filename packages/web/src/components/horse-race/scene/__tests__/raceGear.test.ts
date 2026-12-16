import { expect, it } from "vitest";
import { DataTexture, ShaderLib, type WebGLRenderer } from "three";
import { EYE, headShape, headSurface } from "../horseAnatomy";
import { createCoatMaterial, createCoatUniforms } from "../horseCoat";
import { bandageCut, blinkerCups, BREASTPLATE, raceGear, WRAP_NORMAL } from "../raceGear";

it("keeps the same gear for signed and unsigned seeds and varies the hood separately from the wraps", () => {
  const combinations = new Set<string>();
  for (const high of [0, 0x80000000]) {
    for (let wrap = 0; wrap < 11; wrap++) {
      for (let hood = 0; hood < 7; hood++) {
        const seed = high | (wrap << 23) | (hood << 13);
        const gear = raceGear(seed);
        expect(raceGear(seed >>> 0)).toEqual(gear);
        combinations.add(JSON.stringify(gear));
      }
    }
  }
  expect(combinations.size).toBe(8);
});

it("cradles the back of the fetlock and clears the front crease and both upper joints", () => {
  const knee = 1.265 - 0.64,
    fetlock = knee - 0.485;
  expect(bandageCut.heel).toBeLessThan(fetlock);
  expect(bandageCut.heel).toBeGreaterThan(fetlock - 0.03);
  expect(bandageCut.front).toBeGreaterThan(fetlock + 0.04);
  for (const top of [bandageCut.foreTop, bandageCut.hindTop]) {
    expect(top).toBeLessThan(knee - 0.1);
    expect(top - bandageCut.front).toBeGreaterThan(0.25);
  }
});

it("applies padding to the chosen pair before leg animation, on the same material as the coat", () => {
  const image = new DataTexture();
  const uniforms = createCoatUniforms(image, 1);
  for (const pair of [3, 5]) {
    const gear = raceGear(pair << 23);
    const material = createCoatMaterial(uniforms, {
      color: 0x453628,
      dapple: false,
      roughness: 0.65,
      space: "part",
      neck: image,
      gear,
      skin: { socks: 0, darkPoints: false, webbing: 0, trim: "#ddbd51", coat: image },
    });
    const shader = { ...ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as WebGLRenderer);
    expect(shader.uniforms.uWrap.value.toArray()).toEqual(pair === 3 ? [0, 1] : [1, 0]);
    const normal = shader.vertexShader.indexOf(WRAP_NORMAL);
    const offset = shader.vertexShader.indexOf("transformed.xz += wrapOffset");
    expect(normal).toBeGreaterThan(-1);
    expect(offset).toBeGreaterThan(normal);
    expect(offset).toBeLessThan(shader.vertexShader.indexOf("#include <skinning_vertex>"));
    material.dispose();
  }
  image.dispose();
});

it("keeps the breastplate padding and both bound edges on the same curve through shoulder animation", () => {
  const image = new DataTexture();
  const uniforms = createCoatUniforms(image, 334);
  for (const webbing of [0, 1, 2, 3]) {
    const material = createCoatMaterial(uniforms, {
      color: 0x453628,
      dapple: false,
      roughness: 0.65,
      space: "horse",
      neck: image,
      gear: raceGear(334),
      skin: { socks: 0, darkPoints: false, webbing, trim: "#ddbd51", coat: image },
    });
    const shader = { ...ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as WebGLRenderer);
    expect(shader.uniforms.uWebbing.value).toBe(webbing);
    expect(shader.uniforms.uGroom).toBe(uniforms.uGroom);
    const { vertexShader, fragmentShader } = shader;
    const fit = vertexShader.indexOf(BREASTPLATE);
    expect(fit).toBeGreaterThan(vertexShader.indexOf("#include <skinning_vertex>"));
    expect(fit).toBeLessThan(vertexShader.indexOf("#include <project_vertex>"));
    expect(BREASTPLATE).toContain("if (uWebbing < 1.5)");
    expect(BREASTPLATE).toContain("abs(vCollar)");
    expect(fragmentShader).toContain("if (uWebbing < 1.5)");
    expect(fragmentShader).toContain("float line = vCollar;");
    material.dispose();
  }
  image.dispose();
});

it.each([0, 1442007589, 0xffffffff])(
  "fits both guards to the brow without covering the eyes or forward view (%i)",
  seed => {
    const head = headShape(seed),
      face = headSurface(head);
    const geometry = blinkerCups(face);
    const p = geometry.getAttribute("position"),
      n = geometry.getAttribute("normal");
    const c = Math.cos(EYE.angle),
      s = Math.sin(EYE.angle);
    let opening = Infinity,
      rear = 0,
      front = 0,
      symmetryError = 0,
      minDepth = Infinity;
    for (let i = 0; i < p.count / 2; i++) {
      const j = i + p.count / 2;
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      const u = (x - EYE.x) * c + (y - EYE.y) * s;
      const v = (y - EYE.y) * c - (x - EYE.x) * s;
      opening = Math.min(opening, Math.hypot(u / 0.035, v / 0.019));
      symmetryError = Math.max(symmetryError, Math.hypot(x - p.getX(j), y - p.getY(j), z + p.getZ(j)));
      const depth = -z - face.flank(x, y);
      minDepth = Math.min(minDepth, depth);
      if (u < -0.035) rear = Math.max(rear, depth);
      if (u > 0.035) front = Math.max(front, depth);
    }
    expect(symmetryError).toBeLessThan(1e-6);
    expect(opening).toBeGreaterThan(1.5);
    expect(minDepth).toBeGreaterThan(-0.003);
    expect(rear).toBeGreaterThan(0.04);
    expect(front).toBeLessThan(0.012);
    expect(n.array.every(Number.isFinite)).toBe(true);
    geometry.dispose();
    head.dispose();
  }
);
