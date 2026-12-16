import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { fitCameraParasol } from "../cameraParasol";

function platform() {
  const frame = new THREE.BufferGeometry();
  frame.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        // Handrail, pole cap and white gore share one paint in course-props.glb.
        0.96, 2, 0.75, 0.96, 2.65, 0.75, -0.96, 2.65, 0.75, -0.56, 4.29, -0.32, -0.534, 4.29, -0.32, -0.56, 4.29,
        -0.294, -0.56, 4.39, -0.32, 0.69, 3.89, -0.32, 0.52, 3.89, 0.305,
      ],
      3
    )
  );
  frame.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const original = new THREE.BufferGeometry();
  const cloth = { geometry: original, materialName: "Canvas", color: new THREE.Color(0.025, 0.23, 0.21) };
  const dispose = vi.spyOn(original, "dispose");
  const parts = [cloth, { geometry: frame, materialName: "PaintWhite", color: new THREE.Color(0.86, 0.89, 0.86) }];
  fitCameraParasol({ parts, origin: new THREE.Vector3() });
  return { frame, cloth, dispose };
}

it("replaces both paints of the umbrella in one draw without removing the mast or rail", () => {
  const { frame, cloth, dispose } = platform();
  expect(Array.from(frame.index!.array)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(dispose).toHaveBeenCalledTimes(1);
  const g = cloth.geometry;
  expect(g.groups).toHaveLength(0);
  expect(g.index!.count / 3).toBeLessThan(1700);
  expect(g.getAttribute("color").count).toBe(g.getAttribute("position").count);
  const normal = g.getAttribute("normal");
  expect(normal.array.every(Number.isFinite)).toBe(true);
  const n = new THREE.Vector3();
  for (let i = 0; i < normal.count; i++) {
    if (n.fromBufferAttribute(normal, i).lengthSq() < 0.99) throw new Error("Invalid canopy normal at " + i);
  }
});

it("joins green and white gores at every rib and leaves a scalloped hem clear of the camera", () => {
  const { cloth } = platform();
  const p = cloth.geometry.getAttribute("position");
  const colors = cloth.geometry.getAttribute("color");
  const verts = Array.from({ length: p.count }, (_, i) => ({
    x: p.getX(i) + 0.56,
    z: p.getZ(i) + 0.32,
    y: p.getY(i),
    green: colors.getX(i) < colors.getY(i) * 0.5,
  }));
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const tips = verts.filter(v => Math.hypot(v.x - 1.25 * Math.cos(a), v.z - 1.25 * Math.sin(a)) < 0.001);
    const seam = tips.filter(v => Math.abs(v.y - 3.908) < 0.001);
    expect(seam.some(v => v.green)).toBe(true);
    expect(seam.some(v => !v.green)).toBe(true);
    expect(tips.filter(v => v.y < 3.84)).toHaveLength(2);
  }
  const low = Math.min(...verts.filter(v => Math.hypot(v.x, v.z) > 1).map(v => v.y));
  expect(low).toBeGreaterThan(3.69);
  expect(low).toBeLessThan(3.76);
});
