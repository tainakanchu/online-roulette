// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { createFinishTiming } from "../finishTiming";

it("keeps the timekeepers' rigs behind the flowers, leaving the sight line open as the clock advances", () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    createLinearGradient: () => ({ addColorStop() {} }),
    translate() {},
    fillRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    rotate() {},
    fillText() {},
    save() {},
    restore() {},
  } as unknown as CanvasRenderingContext2D);
  try {
    const timing = createFinishTiming();
    timing.group.updateMatrixWorld();
    const hits = (x: number, y: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, y, 8), new THREE.Vector3(0, 0, -1)).intersectObject(timing.group);
    for (const y of [0.8, 2.4, 3.52, 4.15]) {
      for (const x of [-0.49, 0, 0.49]) expect(hits(x, y)).toEqual([]);
    }
    for (const [x, y] of [
      [2.52, 3.54],
      [2.52, 4.84],
      [-1.86, 3.87],
    ]) {
      const targets = hits(x, y);
      expect(targets.length).toBeGreaterThan(0);
      expect(targets[0].point.z).toBeLessThan(-0.69);
    }
    const clock = hits(2.52, 3.54).find(h => h.object.children.length > 0)!.object;
    const hands = clock.children[0] as THREE.InstancedMesh;
    // All four mountings touch the barrel back and their uprights,
    // without protruding through the barrel. Keep the rig in one batch.
    expect(timing.group.children).toHaveLength(3);
    const frame = timing.group.children.find(
      child => child instanceof THREE.InstancedMesh && child.geometry instanceof THREE.BoxGeometry
    ) as THREE.InstancedMesh;
    const unit = new THREE.Box3().setFromBufferAttribute(frame.geometry.attributes.position as THREE.BufferAttribute);
    const parts = Array.from({ length: frame.count }, (_, i) => {
      const matrix = new THREE.Matrix4();
      frame.getMatrixAt(i, matrix);
      return unit.clone().applyMatrix4(matrix);
    });
    const uprights = parts.filter(bounds => bounds.max.y - bounds.min.y >= 4);
    for (const dx of [-0.545, 0.545]) {
      for (const dy of [-0.33, 0.33]) {
        const back = new THREE.Vector3(clock.position.x + dx, clock.position.y + dy, clock.position.z - 0.155);
        const clamps = parts.filter(bounds => bounds.containsPoint(back));
        expect(clamps).toHaveLength(1);
        expect(clamps[0].max.z - back.z).toBeLessThan(0.01);
        expect(uprights.some(bounds => bounds.intersectsBox(clamps[0]))).toBe(true);
      }
    }
    // The centre pin, bezel and both blades sit in front of the printed
    // face. Each blade clears the other even when their angles coincide.
    const front = (offset: number) =>
      hits(2.52, 3.54 + offset).find(hit => hit.object === clock)!.point.z - clock.position.z;
    const dial = front(0.34);
    const pin = front(0);
    expect(front(0.615)).toBeGreaterThan(dial + 0.08);
    const depths = [0, 1].map(index => {
      const transform = new THREE.Matrix4();
      hands.getMatrixAt(index, transform);
      const depth = new THREE.Box3().setFromBufferAttribute(
        hands.geometry.attributes.position as THREE.BufferAttribute
      );
      return depth.applyMatrix4(transform);
    });
    expect(depths[0].min.z).toBeGreaterThan(dial);
    expect(depths[1].min.z).toBeGreaterThan(depths[0].max.z);
    expect(depths[1].max.z).toBeLessThan(pin);
    const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" } as THREE.WebGLProgramParametersWithUniforms;
    ((clock as THREE.Mesh).material as THREE.MeshStandardMaterial).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    const shadows = shader.uniforms.uPointers.value as THREE.Vector4;
    const verifyAlignment = () => {
      for (const i of [0, 1]) {
        const transform = new THREE.Matrix4();
        hands.getMatrixAt(i, transform);
        const axis = new THREE.Vector3().setFromMatrixColumn(transform, 1).normalize();
        expect(shadows.getComponent(i * 2)).toBeCloseTo(axis.x, 6);
        expect(shadows.getComponent(i * 2 + 1)).toBeCloseTo(axis.y, 6);
      }
    };
    verifyAlignment();
    const pose = new THREE.Matrix4();
    hands.getMatrixAt(1, pose);
    const version = hands.instanceMatrix.version;
    timing.update(0.99);
    expect(hands.instanceMatrix.version).toBe(version);
    timing.update(60);
    verifyAlignment();
    const minute = new THREE.Matrix4();
    hands.getMatrixAt(1, minute);
    expect(
      Math.acos(
        new THREE.Vector3()
          .setFromMatrixColumn(pose, 1)
          .normalize()
          .dot(new THREE.Vector3().setFromMatrixColumn(minute, 1).normalize())
      )
    ).toBeCloseTo(Math.PI / 30);
    timing.dispose();
  } finally {
    context.mockRestore();
  }
});
