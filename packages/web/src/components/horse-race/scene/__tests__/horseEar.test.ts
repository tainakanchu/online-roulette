import { expect, it } from "vitest";
import * as THREE from "three";
import { headShape, headSurface } from "../horseAnatomy";
import { EAR_SOCKET, earMaterial, earShell } from "../horseEar";
import { acquireHorseFur } from "../horseFur";
import { poseEar } from "../horseGait";

it("fits the socket to the sculpted forehead and keeps the cap buried through the swivel", () => {
  const g = earShell("#51332a");
  const p = g.getAttribute("position"),
    uv = g.getAttribute("uv");
  const cap = Array.from({ length: p.count }, (_, i) => i).filter(i => uv.getY(i) === 0);
  const ear = new THREE.Object3D(),
    v = new THREE.Vector3();
  const local = new THREE.Matrix3().fromArray(EAR_SOCKET.frame).transpose();
  const [xx, xy, yx, yy] = EAR_SOCKET.curvature;
  let worst = 0,
    clearance = Infinity;
  for (const seed of [0, 0xffffffff, 3303216448, 3101127333]) {
    const head = headShape(seed),
      scalp = headSurface(head),
      skin = head.getAttribute("position");
    for (const side of [-1, 1]) {
      for (const turn of [0, 0.5, 1])
        for (const gallop of [0, 1]) {
          poseEar(ear, seed, side, turn, gallop);
          for (const i of cap) {
            v.fromBufferAttribute(p, i).applyMatrix4(ear.matrix);
            clearance = Math.min(clearance, scalp.flank(v.x, v.y) - Math.abs(v.z));
          }
        }
      let samples = 0;
      for (let i = 0; i < skin.count; i++) {
        v.fromBufferAttribute(skin, i).sub(ear.position);
        if (v.length() > 0.06) continue;
        v.z *= side;
        const { x, y, z } = v.applyMatrix3(local);
        worst = Math.max(worst, Math.abs(z + 0.5 * (x * x * xx + x * y * (xy + yx) + y * y * yy)));
        samples++;
      }
      expect(samples).toBeGreaterThan(16);
    }
    head.dispose();
  }
  expect(clearance).toBeGreaterThan(0.008);
  expect(worst).toBeLessThan(0.006);
  g.dispose();
});

it("opens into a thin cupped pinna above a round root, preserving the animated apex", () => {
  const g = earShell("#744438");
  const p = g.getAttribute("position"),
    uv = g.getAttribute("uv");
  const midline = (t: number) => {
    const xs: number[] = [];
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(uv.getX(i)) < 1e-6 && uv.getY(i) === t) xs.push(p.getX(i));
    }
    return { front: Math.max(...xs), thickness: Math.max(...xs) - Math.min(...xs) };
  };
  const root = midline(0.25),
    bowl = midline(0.5),
    tip = midline(0.875);
  expect(root.thickness).toBeGreaterThan(2 * bowl.thickness);
  expect(bowl.thickness).toBeGreaterThan(2 * tip.thickness);
  expect(tip.thickness).toBeGreaterThan(0.002);
  const edges: number[] = [];
  let apex = 0;
  for (let i = 0; i < p.count; i++) {
    if (uv.getY(i) === 0.5 && Math.abs(uv.getX(i)) === 1) edges.push(p.getX(i));
    if (p.getY(i) > p.getY(apex)) apex = i;
  }
  expect(edges).toHaveLength(2);
  expect(Math.min(...edges) - bowl.front).toBeGreaterThan(0.016);
  expect(
    new THREE.Vector3().fromBufferAttribute(p, apex).distanceTo(new THREE.Vector3(-0.017, 0.17, 0.008))
  ).toBeLessThan(1e-6);
  g.dispose();
});

it("closes the rolled rim and tip and gives the fine fringe finite normals", () => {
  const g = earShell("#cabeb3");
  const p = g.getAttribute("position"),
    n = g.getAttribute("normal"),
    index = g.index!;
  // The shell and each tuft are separate components in one draw call.
  const edges = new Map<number, number>();
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
  let smallest = Infinity,
    shortest = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(p, index.getX(i));
    b.fromBufferAttribute(p, index.getX(i + 1));
    c.fromBufferAttribute(p, index.getX(i + 2));
    smallest = Math.min(smallest, b.sub(a).cross(c.sub(a)).length());
    for (let j = 0; j < 3; j++) {
      const from = index.getX(i + j),
        to = index.getX(i + ((j + 1) % 3));
      const key = Math.min(from, to) * p.count + Math.max(from, to);
      edges.set(key, (edges.get(key) ?? 0) + (from < to ? 1 : -1));
    }
  }
  let firstOpen = p.count;
  for (const [key, balance] of edges) if (balance !== 0) firstOpen = Math.min(firstOpen, Math.floor(key / p.count));
  for (let i = 0; i < p.count; i++) shortest = Math.min(shortest, a.fromBufferAttribute(n, i).length());
  expect(smallest).toBeGreaterThan(1e-10);
  expect(shortest).toBeCloseTo(1, 5);
  expect(firstOpen).toBeLessThan(p.count);
  expect(p.getY(firstOpen - 1)).toBeLessThan(-0.041);
  const fringe = g.getAttribute("fringe");
  expect(fringe.count).toBe(p.count);
  for (let i = 0; i < firstOpen; i++) {
    if (fringe.getX(i) !== -1) throw Error("Fringe coverage must not leak onto the cartilage");
  }
  expect(fringe.getX(firstOpen)).toBe(0);
  expect(fringe.getX(p.count - 1)).toBe(1);
  g.dispose();
});

it("shares the coat's filtered hair tile while the fur direction follows both ear instances", () => {
  const fur = acquireHorseFur();
  const mat = earMaterial({ value: fur.texture });
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof mat.onBeforeCompile>[0];
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  expect(shader.uniforms.uEarFur.value).toBe(fur.texture);
  expect(shader.vertexShader).toContain("instanceMatrix[1]");
  expect(shader.vertexShader).toContain("transformed += rootShift");
  expect(shader.vertexShader).toContain("mix(transformedNormal, scalp, vEarRoot)");
  expect(shader.fragmentShader).toContain("texture2D(uEarFur");
  expect(shader.fragmentShader).toContain("centroid varying vec2 vPinna");
  mat.dispose();
  fur.dispose();
});
