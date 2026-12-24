import { expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  COURSE_SECTIONS,
  DIRT_CHUTE,
  DIRT_1200_TURF_END,
  FINISH_S,
  NAKAYAMA_OUTER,
  racePathFor,
  TURF_HALF_WIDTH,
} from "../../../../utils/trackPath";
import { SKY_ORDER } from "../drawOrder";
import { createTurfMaterial, GrassField } from "../grass";
import { GroundContact } from "../groundContact";
import { createFarGroundMaterial } from "../landscape";
import { createCourseUniforms } from "../surfaceCommon";
import { TURF_STRIPE_PERIOD } from "../trackRibbon";
import { CourseWind } from "../wind";

vi.mock("../noise3d", () => {
  const volume = {};
  return { getNoise3D: () => volume, noise3DUniform: () => ({ uNoise3D: { value: volume } }), NOISE3D_GLSL: "" };
});

function assemble(material: THREE.Material) {
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

function inspect(material: THREE.Material) {
  return assemble(material).uniforms;
}

function createField(stripePeriod = 16, count = 64) {
  const contact = new GroundContact();
  const weather = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const height = { value: 0.068 };
  const wear = new THREE.Texture();
  const field = new GrassField(weather, {
    count,
    contact,
    wear,
    period: 112,
    stripePeriod,
    bladeWidth: 0.01,
    bladeHeight: height,
    color: "#68763d",
  });
  const material = field.mesh.material as THREE.MeshStandardMaterial;
  return {
    field,
    material,
    weather,
    wear,
    height,
    dispose() {
      field.dispose();
      wear.dispose();
      contact.dispose();
    },
  };
}

it("keeps the same tufts on compact screens when batching nearby roots", () => {
  const compact = createField(16, 2091);
  const full = createField(16, 5934);
  try {
    const roots = ({ field }: ReturnType<typeof createField>) => {
      const blade = field.mesh.geometry.getAttribute("aBlade");
      return Array.from({ length: blade.count }, (_, i) => new THREE.Vector4().fromArray(blade.array, i * 4));
    };
    const plants = roots(full);
    const cells = plants.map(p => Math.floor((p.x / 112) * 64) * 16 + Math.floor((1 + p.y) * 8));
    expect(cells).toEqual([...cells].sort((a, b) => a - b));
    const seeds = new Set(plants.map(p => p.toArray().join()));
    expect(seeds.size).toBe(5934);
    expect(roots(compact).every(p => seeds.has(p.toArray().join()))).toBe(true);
  } finally {
    compact.dispose();
    full.dispose();
  }
});

it("keeps the mowing passes, wear and daylight aligned on the blade tips and the cut surface", () => {
  const stripePeriod = 12;
  const { material, weather, wear, dispose } = createField(stripePeriod);
  const map = new THREE.Texture();
  const cut = createTurfMaterial(map, weather, stripePeriod, wear);
  try {
    const surface = inspect(cut);
    const tips = inspect(material);
    expect(surface.uNoise3D.value).toBe(tips.uNoise3D.value);
    weather.uCloudCover.value = 0.93;
    weather.uWetness.value = 1;
    for (const shader of [surface, tips]) {
      expect(shader.uStripePeriod.value).toBe(stripePeriod);
      expect(shader.uTurfWear.value).toBe(wear);
      expect(shader.uCloudCover.value).toBe(0.93);
      expect(shader.uWetness.value).toBe(1);
    }
  } finally {
    dispose();
    cut.dispose();
    map.dispose();
  }
});

it("keeps the cut in focus across the inside rail on a zoom, with hoof pressure only on the course", () => {
  const { material, weather, wear, dispose } = createField(TURF_STRIPE_PERIOD);
  const map = new THREE.Texture();
  const cut = createTurfMaterial(map, weather, TURF_STRIPE_PERIOD, wear);
  const lawn = createFarGroundMaterial(map, { value: new THREE.Vector4() }, weather, { x: 0, z: 0 });
  try {
    const tips = assemble(material),
      track = assemble(cut),
      infield = assemble(lawn);
    for (const { uniforms } of [tips, track, infield]) {
      expect(uniforms.uStripePeriod.value).toBe(TURF_STRIPE_PERIOD);
      expect(uniforms.uNoise3D.value).toBe(tips.uniforms.uNoise3D.value);
      expect(uniforms.uSunDir).toBe(weather.uSunDir);
    }
    for (const shader of [tips.vertexShader, track.fragmentShader, infield.fragmentShader]) {
      expect(shader).toMatch(/mowingLight\([^;]+projectionMatrix\[1\]\[1\]/);
    }
    expect(infield.uniforms.uTurfWear).toBeUndefined();
    for (const shader of [tips.vertexShader, track.fragmentShader]) {
      expect(shader).toMatch(/oldStrikes\([^;]+\* survivingPrint\(/);
    }
    // Preserve skylight on a shaded blade even at the bottom of a print.
    expect(track.fragmentShader).toMatch(/min\(outgoingLight, reflectedLight\.directDiffuse\)[^;]+scuffShade/);
  } finally {
    lawn.dispose();
    cut.dispose();
    map.dispose();
    dispose();
  }
});

it("carries a gust over both layers at the same speed as the horse feels it, even at the foliage limit", () => {
  const { material, weather, wear, dispose } = createField();
  const wind = new CourseWind(weather);
  const map = new THREE.Texture();
  const ground = createTurfMaterial(map, weather, 16, wear);
  const shaders = [inspect(ground), inspect(material)];
  try {
    for (const [speedMps, directionDeg] of [
      [1, 0],
      [3, 180],
      [8, 90],
    ]) {
      wind.set({ speedMps, directionDeg });
      for (const { uGustDelay, uWindDir } of shaders) {
        const delay = uGustDelay.value;
        expect(delay).toBeCloseTo(1 / (speedMps + 2), 8);
        const downwind = uWindDir.value;
        // The same gust reaches a point 16 m downwind after span * delay.
        const span = 16;
        const point = new THREE.Vector3(downwind.x * span, 0, downwind.y * span);
        const arrival = 1.017 + span * delay;
        const sample = wind.sample(point, arrival, new THREE.Vector3());
        const start = wind.sample(new THREE.Vector3(), 1.017, new THREE.Vector3());
        expect(Math.hypot(sample.x, sample.z)).toBeCloseTo(Math.hypot(start.x, start.z), 7);
      }
    }
  } finally {
    ground.dispose();
    map.dispose();
    dispose();
  }
});

it("keeps the cut direction fixed on a bend when the camera recentres the grass strip", () => {
  const { field, material, dispose } = createField();
  try {
    const { uTrackSamples, uTrackTangent, uStripStart } = inspect(material);
    const sample = (centre: number) => {
      field.setCenter(centre, NAKAYAMA_OUTER, Infinity);
      // Sample the same 48 m on both sides of a cut and again on replay.
      return Array.from({ length: 13 }, (_, i) => {
        const s = -384 + 4 * i;
        const j = (s - uStripStart.value) / 4;
        const point = NAKAYAMA_OUTER.pointAt(s);
        expect(uTrackTangent.value[j].toArray()).toEqual([point.dirX, point.dirZ]);
        return [...uTrackSamples.value[j].toArray(), ...uTrackTangent.value[j].toArray()];
      });
    };
    const before = sample(-381);
    expect(sample(-337)).toEqual(before);
    expect(sample(-381)).toEqual(before);
  } finally {
    dispose();
  }
});

it("leaves the short dirt start at its original cut and restores the full turf without rebuilding the field", () => {
  const { field, material, height, dispose } = createField();
  try {
    const { uFullTurf, uTurfEnd, uBladeHeight, uTrackSamples, uStripStart } = inspect(material);
    const geometry = field.mesh.geometry as THREE.InstancedBufferGeometry;
    const roots = geometry.getAttribute("aBlade");
    field.setCenter(0, NAKAYAMA_OUTER, Infinity);
    expect(uFullTurf.value).toBe(1);
    height.value = 0.028;
    field.setCenter(DIRT_1200_TURF_END - 7, DIRT_CHUTE, DIRT_1200_TURF_END);
    expect(uFullTurf.value).toBe(0);
    expect(uTurfEnd.value).toBe(DIRT_1200_TURF_END);
    expect(uBladeHeight.value).toBe(0.028);
    for (let i = 0; i < uTrackSamples.value.length; i++) {
      expect(uTrackSamples.value[i].y).toBe(DIRT_CHUTE.pointAt(uStripStart.value + 4 * i).y);
    }
    height.value = 0.068;
    field.setCenter(0, NAKAYAMA_OUTER, Infinity);
    expect(uFullTurf.value).toBe(1);
    expect(uBladeHeight.value).toBe(0.068);
    expect(geometry.instanceCount).toBe(64);
    expect(geometry.getAttribute("aBlade")).toBe(roots);
    expect(material.depthWrite).toBe(false);
  } finally {
    dispose();
  }
});

/** The tufts bound for the next draw, in the order in which they are drawn. */
function drawnTufts({ field }: ReturnType<typeof createField>) {
  const { mesh } = field;
  const parts = [mesh, ...(mesh.children as THREE.Mesh[]).filter(child => child.visible)];
  expect(parts.map(part => part.renderOrder)).toEqual([...new Set(parts.map(part => part.renderOrder))].sort());
  return parts.flatMap(part => {
    const geometry = part.geometry as THREE.InstancedBufferGeometry;
    const { offset, data } = geometry.getAttribute("aBlade") as THREE.InterleavedBufferAttribute;
    return Array.from({ length: geometry.instanceCount }, (_, i) => offset / data.stride + i);
  });
}

it("binds every tuft that a lens can see anywhere on the courses, in the order of the buffer", () => {
  const field = createField(16, 1200);
  const { uTrackSamples, uTrackTangent, uStripStart } = inspect(field.material);
  const roots = field.field.mesh.geometry.getAttribute("aBlade").array;
  field.field.setZone(0, TURF_HALF_WIDTH);
  field.weather.uWindStrength.value = 2.4;
  const reach = 11 * 0.01 + 1.52 * field.height.value * (3.5 + 0.255 * 2.4) + 0.006;
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.45, 3000);
  const clip = new THREE.Matrix4(),
    view = new THREE.Frustum(),
    root = new THREE.Vector4();
  const forward = new THREE.Vector2();
  let seed = 11;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  /** The frustum test of BLADE_VERTEX. */
  function visible(tuft: number, centre: number) {
    const x = roots[4 * tuft],
      across = roots[4 * tuft + 1] * TURF_HALF_WIDTH;
    const u = (x + 112 * Math.floor((centre - x) / 112 + 0.5) - uStripStart.value) / 4;
    const i = Math.floor(u);
    forward.lerpVectors(uTrackTangent.value[i], uTrackTangent.value[i + 1], u - i).normalize();
    const p = new THREE.Vector3().lerpVectors(uTrackSamples.value[i], uTrackSamples.value[i + 1], u - i);
    root.set(p.x - forward.y * across, p.y, p.z + forward.x * across, 1).applyMatrix4(clip);
    const { elements: e } = camera.projectionMatrix;
    return Math.abs(root.x) <= root.w + reach * (e[0] + 1) && Math.abs(root.y) <= root.w + reach * (e[5] + 1);
  }
  const paths = new Set([
    ...COURSE_SECTIONS.map(section => section.path),
    ...[1200, 1600, 2000, 2200, 2500, 3200].map(meters => racePathFor("turf", meters)),
  ]);
  let views = 0,
    submitted = 0,
    pairs = 0;
  try {
    for (const path of paths) {
      for (let s = FINISH_S - path.circumference; s < FINISH_S + 90; s += 41.3) {
        field.field.setCenter(s, path, Infinity);
        const from = path.pointAt(s + 160 * (random() - 0.5), 120 * (random() - 0.5));
        const at = path.pointAt(s + 90 * (random() - 0.5), 20 * (random() - 0.5));
        camera.position.set(from.x, from.y + 1 + 24 * random() ** 2, from.z);
        camera.lookAt(at.x, at.y + 1, at.z);
        camera.fov = 2 + 38 * random() ** 2;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const shown = field.field.mesh.intersectsFrustum(view.setFromProjectionMatrix(clip));
        const drawn = shown ? drawnTufts(field) : [];
        if (views++ && !shown) expect(drawnTufts(field)).toEqual([]);
        for (let i = 1; i < drawn.length; i++) if (drawn[i] <= drawn[i - 1]) throw new Error("Tufts out of order");
        const bound = new Set(drawn);
        for (let i = 0; i < 1200; i++) {
          if (!bound.has(i) && visible(i, s)) throw new Error(`Tuft ${i} is missing at station ${s}`);
        }
        submitted += drawn.length;
        if (field.field.mesh.children[0].visible) pairs++;
      }
    }
    expect(views).toBeGreaterThan(400);
    expect(pairs).toBeGreaterThan(20);
    expect(submitted / views).toBeLessThan(0.6 * 1200);
  } finally {
    field.dispose();
  }
});

it("draws the blades after the sky, which would cover them, and prepares their shader even with none in view", () => {
  const { field, dispose } = createField();
  try {
    expect(field.mesh.renderOrder).toBeGreaterThan(SKY_ORDER);
    field.setZone(0, TURF_HALF_WIDTH);
    field.setCenter(0, NAKAYAMA_OUTER, Infinity);
    const camera = new THREE.PerspectiveCamera();
    camera.position.y = 500;
    camera.lookAt(0, 1000, 1);
    camera.updateMatrixWorld();
    const { projectionMatrix, matrixWorldInverse } = camera;
    const above = new THREE.Frustum().setFromProjectionMatrix(projectionMatrix.clone().multiply(matrixWorldInverse));
    expect(field.mesh.intersectsFrustum(above)).toBe(true);
    expect((field.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(0);
    expect(field.mesh.intersectsFrustum(above)).toBe(false);
  } finally {
    dispose();
  }
});
