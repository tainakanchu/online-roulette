import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { takeNode } from "../models";
import { createModelRails, releaseRailDetail } from "../rails";
import { createCourseUniforms } from "../surfaceCommon";

vi.mock("../models", () => ({ takeNode: vi.fn() }));

function inspectMaterial(mesh: THREE.InstancedMesh) {
  const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" } as THREE.WebGLProgramParametersWithUniforms;
  (mesh.material as THREE.MeshStandardMaterial).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.uniforms;
}

it("keeps the fittings centred on the inner and outer pipes and shares the weathering volume", () => {
  vi.mocked(takeNode).mockImplementation((_, name) => {
    // Sample each beam at opposite ends of its section, the bend of
    // the upright and a ring around its shank below the clamp.
    const inner = name === "InnerRailSegment";
    const points = inner ? [0, 1.1, 0, 3, 1.037, 0.057] : [0, 1.1, 0, 3, 1.045, 0.055, 0, 0.584, 0, 3, 0.55, 0.034];
    const geometry = new THREE.BufferGeometry();
    const z = inner ? -0.45 : 0;
    const radius = inner ? 0.041 : 0.043;
    const normals: number[] = points.map((_, i) => (i % 3 === 1 ? 1 : 0));
    points.push(radius, 0.79, z, radius, 0.665, z);
    normals.push(1, 0, 0, 1, 0, 0);
    for (const [x, across] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      points.push(x * radius, 0.39, z + across * radius);
      normals.push(x, 0, across);
    }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    return {
      origin: new THREE.Vector3(),
      parts: [
        { geometry, materialName: "RailWhite", color: new THREE.Color() },
        {
          geometry: new THREE.BoxGeometry(0.07, 0.08, 0.08).translate(0, 1.045, 0),
          materialName: "RailBase",
          color: new THREE.Color(),
        },
      ],
    };
  });
  const uniforms = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  const atlas = new THREE.Texture();
  const matrix = new THREE.Matrix4().makeScale(0.625, 1, 1).setPosition(810, 0, 810);
  const rails = createModelRails(
    {} as Parameters<typeof createModelRails>[0],
    uniforms,
    { inner: [matrix], outer: [matrix] },
    () => 0,
    atlas
  );
  try {
    // One draw apiece for the beams, the hardware and the braces on each side.
    const meshes = rails.group.children as THREE.InstancedMesh[];
    expect(meshes).toHaveLength(6);
    const volumes = new Set();
    const stays = meshes.filter(mesh => mesh.geometry.hasAttribute("verge"));
    for (const mesh of stays) {
      const brace = inspectMaterial(mesh);
      expect(brace.uWetness).toBe(uniforms.uWetness);
      expect(brace.uSkyHorizon).toBe(uniforms.uSkyHorizon);
      expect(brace.uBladeAtlas.value).toBe(atlas);
      volumes.add(brace.uRailDetail.value);
    }
    const panels = meshes.filter(mesh => !mesh.geometry.hasAttribute("verge"));
    for (const [paint, fixing] of [
      [panels[0], panels[1]],
      [panels[2], panels[3]],
    ]) {
      const tube = paint.geometry.getAttribute("aTube");
      const hardware = inspectMaterial(fixing);
      const finish = inspectMaterial(paint);
      expect(hardware.uWetness).toBe(uniforms.uWetness);
      expect(finish.uWetness).toBe(uniforms.uWetness);
      // Each full pitch still spans three physical metres, without
      // restarting the same dirt pattern at every upright on a straight.
      const frame: THREE.Matrix3 = finish.uRailFrame.value;
      const vertical = new THREE.Vector3(0, 3, 0).applyMatrix3(frame);
      expect(vertical.equals(new THREE.Vector3(0, 1, 0))).toBe(true);
      for (const pitch of [new THREE.Vector3(3, 0, 0), new THREE.Vector3(0, 0, 3)]) {
        const step = pitch.applyMatrix3(frame);
        expect(step.length()).toBeCloseTo(1, 6);
        expect(step.y).toBe(0);
        expect(step.distanceTo(step.clone().round())).toBeGreaterThan(0.25);
      }
      expect(finish.uRailDetail.value.generateMipmaps).toBe(true);
      expect(finish.uRailDetail.value.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      volumes.add(finish.uRailDetail.value);
      expect(fixing.instanceMatrix.array).toEqual(paint.instanceMatrix.array);
      const clamp = tube.count - 6;
      for (let i = 0; i < clamp; i++) {
        expect(tube.getX(i)).toBeCloseTo(i < 2 ? hardware.uSaddleHeight.value.x : hardware.uSaddleHeight.value.y, 6);
        expect(tube.getY(i)).toBeGreaterThan(0);
      }
      const p = paint.geometry.getAttribute("position");
      const inner = paint === panels[0];
      // Follow the paint from the brace to the saddle. Its protective
      // cap should read as part of the pale run even on the outer rail.
      const enamel: THREE.Color = finish.uPostColor.value;
      const cover: THREE.Color = hardware.uSaddleCover.value;
      const beam: THREE.Color = finish.uBeamTint.value;
      expect((fixing.material as THREE.MeshStandardMaterial).color).toEqual(enamel);
      expect(enamel.g).toBeGreaterThan(Math.max(enamel.r, enamel.b));
      expect(cover.g).toBeLessThan(beam.g);
      expect(beam.g - cover.g).toBeLessThan(cover.g - enamel.g);
      const { uv, color, verge } = stays[inner ? 0 : 1].geometry.attributes;
      let shaft = 0;
      for (let i = 0; i < uv.count; i++) {
        if (verge.getX(i) > 0 || uv.getX(i) !== 1 || uv.getY(i) !== 0) continue;
        shaft++;
        expect(color.getX(i)).toBeCloseTo(enamel.r, 6);
        expect(color.getY(i)).toBeCloseTo(enamel.g, 6);
        expect(color.getZ(i)).toBeCloseTo(enamel.b, 6);
      }
      expect(shaft).toBeGreaterThan(0);
      expect(tube.getY(clamp)).toBeLessThan(0);
      expect(p.getX(clamp)).toBeCloseTo(inner ? 0.041 : 0.043, 6);
      const shoulder = clamp + 1,
        ring = shoulder + 1;
      const width = p.getX(ring) - p.getX(ring + 2);
      const depth = p.getZ(ring + 1) - p.getZ(ring + 3);
      const normal = new THREE.Vector3().fromBufferAttribute(paint.geometry.getAttribute("normal"), shoulder);
      expect(normal.length()).toBeCloseTo(1, 6);
      if (inner) {
        expect(width).toBeGreaterThan(0.12);
        expect(depth).toBeGreaterThan(width);
        expect(depth).toBeLessThan(0.16);
        expect(p.getZ(ring + 1) + p.getZ(ring + 3)).toBeCloseTo(-0.9, 6);
        expect(p.getX(shoulder)).toBeCloseTo((p.getX(ring) + p.getX(clamp)) / 2, 6);
        expect(normal.y).toBeGreaterThan(0.2);
      } else {
        expect(normal.y).toBe(0);
        expect(width).toBeCloseTo(0.086, 6);
        expect(depth).toBeCloseTo(width, 6);
      }
    }
    expect(volumes.size).toBe(1);

    // Changing the distance rebuilds the rails, but not their weathering.
    const [volume] = volumes as Set<THREE.Data3DTexture>;
    const released = vi.fn();
    volume.addEventListener("dispose", released);
    rails.dispose();
    const rebuilt = createModelRails(
      {} as Parameters<typeof createModelRails>[0],
      uniforms,
      { inner: [matrix], outer: [matrix] },
      () => 0,
      atlas
    );
    const paint = rebuilt.group.children.find(
      mesh => mesh instanceof THREE.InstancedMesh && mesh.geometry.hasAttribute("aTube")
    );
    expect(inspectMaterial(paint as THREE.InstancedMesh).uRailDetail.value).toBe(volume);
    rebuilt.dispose();
    expect(released).not.toHaveBeenCalled();
    releaseRailDetail();
    expect(released).toHaveBeenCalledTimes(1);
  } finally {
    rails.dispose();
    atlas.dispose();
  }
});
