import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { separateVertexLayouts } from "../vertexLayouts";

const morphed = (targets: number) => {
  const geometry = new THREE.BoxGeometry();
  geometry.morphAttributes.position = Array.from({ length: targets }, () => geometry.getAttribute("position"));
  return geometry;
};
const caster = <T extends THREE.Mesh>(mesh: T) => {
  mesh.castShadow = true;
  return mesh;
};

// Sleeves, a jacket and two rigid straps, all cut from the same silk.
function outfit() {
  const root = new THREE.Group();
  const silk = new THREE.MeshPhysicalMaterial({ color: "#a01c2c", sheen: 0.4, map: new THREE.Texture() });
  silk.onBeforeCompile = vi.fn();
  silk.onBeforeRender = vi.fn();
  silk.customProgramCacheKey = () => "silk";
  const strap = caster(new THREE.Mesh(new THREE.BoxGeometry(), silk)),
    buckle = caster(new THREE.Mesh(new THREE.BoxGeometry(), silk)),
    jacket = caster(new THREE.Mesh(morphed(4), silk)),
    sleeves = caster(new THREE.SkinnedMesh(morphed(2), silk)),
    studs = caster(new THREE.InstancedMesh(new THREE.BoxGeometry(), silk, 2));
  root.add(strap, buckle, new THREE.Group().add(jacket, sleeves), studs);
  return { root, silk, strap, buckle, jacket, sleeves, studs };
}

it("gives each vertex layout one material with the look and the shader hooks of the original", () => {
  const { root, silk, strap, buckle, jacket, sleeves, studs } = outfit();
  const separated = separateVertexLayouts(root);
  expect(strap.material).toBe(silk);
  expect(buckle.material).toBe(silk);
  const twins = [jacket, sleeves, studs].map(mesh => mesh.material as THREE.MeshPhysicalMaterial);
  expect(new Set([silk, ...twins]).size).toBe(4);
  const look = ({ uuid: _uuid, version: _version, ...rest }: Record<string, unknown>) => rest;
  for (const twin of twins) {
    expect(look(twin.toJSON() as unknown as Record<string, unknown>)).toEqual(
      look(silk.toJSON() as unknown as Record<string, unknown>)
    );
    expect(twin.map).toBe(silk.map);
    expect(twin.onBeforeCompile).toBe(silk.onBeforeCompile);
    expect(twin.onBeforeRender).toBe(silk.onBeforeRender);
    expect(twin.customProgramCacheKey()).toBe("silk");
  }
  const disposed = vi.fn();
  for (const twin of twins) twin.addEventListener("dispose", disposed);
  separated.dispose();
  expect(disposed).toHaveBeenCalledTimes(3);
});

it("shares the shadow materials of a field and frees them with its last runner", () => {
  const first = outfit(),
    second = outfit();
  const a = separateVertexLayouts(first.root),
    b = separateVertexLayouts(second.root);
  const depth = (mesh: THREE.Mesh) => mesh.customDepthMaterial as THREE.MeshDepthMaterial;
  expect(depth(first.strap)).toBe(depth(first.buckle));
  const layouts = ["strap", "jacket", "sleeves", "studs"] as const;
  expect(new Set(layouts.map(key => depth(first[key]))).size).toBe(4);
  const disposed = vi.fn();
  for (const key of layouts) {
    expect(depth(second[key])).toBe(depth(first[key]));
    depth(first[key]).addEventListener("dispose", disposed);
  }
  a.dispose();
  expect(disposed).not.toHaveBeenCalled();
  b.dispose();
  expect(disposed).toHaveBeenCalledTimes(4);
  // A later field starts from scratch instead of picking up a freed material.
  const third = outfit();
  const c = separateVertexLayouts(third.root);
  expect(depth(third.strap)).not.toBe(depth(first.strap));
  c.dispose();
});

it("keeps cut-out hair, custom casters and two-sided cloth out of the plain shadow materials", () => {
  const root = new THREE.Group();
  const own = new THREE.MeshDepthMaterial();
  const box = () => new THREE.BoxGeometry();
  const mesh = (material: THREE.Material | THREE.Material[]) => caster(new THREE.Mesh(box(), material));
  const hair = mesh(new THREE.MeshStandardMaterial({ alphaTest: 0.4 })),
    fringe = mesh([new THREE.MeshStandardMaterial({ alphaTest: 0.4 }), new THREE.MeshStandardMaterial()]),
    jacket = mesh(new THREE.MeshStandardMaterial()),
    skin = mesh(new THREE.MeshStandardMaterial()),
    cloth = mesh(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide })),
    print = mesh(new THREE.MeshStandardMaterial({ map: new THREE.Texture() })),
    eye = new THREE.Mesh(box(), new THREE.MeshStandardMaterial());
  jacket.customDepthMaterial = own;
  root.add(hair, fringe, jacket, skin, cloth, print, eye);
  const separated = separateVertexLayouts(root);
  expect(hair.customDepthMaterial).toBeUndefined();
  expect(fringe.customDepthMaterial).toBeUndefined();
  expect(eye.customDepthMaterial).toBeUndefined();
  expect(jacket.customDepthMaterial).toBe(own);
  expect(new Set([skin, cloth, print, jacket].map(m => m.customDepthMaterial)).size).toBe(4);
  separated.dispose();
});
