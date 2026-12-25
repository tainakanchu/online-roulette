import * as THREE from "three";

// three.js remembers a single program per material. When the next mesh with
// that material is skinned, instanced or morphed differently from the last
// one, it rebuilds the parameter list, the cache key and the uniform list to
// find a program it already has: 24 times per horse in every frame. Give each
// vertex layout a material of its own, and every mesh finds its program in place.

/** What WebGLRenderer compares between a mesh and the material's current program. */
function vertexLayout(mesh: THREE.Mesh) {
  const { position, normal, color } = mesh.geometry.morphAttributes;
  const pose = mesh instanceof THREE.SkinnedMesh ? "skinned" : mesh instanceof THREE.InstancedMesh ? "instanced" : "";
  return [pose, position?.length ?? 0, !!normal, !!color].join();
}

/** Material.clone() leaves the shader hooks behind. Their closures hold the
 * runner's uniforms, so the copy keeps following the same pose, mud and wind. */
function twin(material: THREE.Material) {
  const copy = material.clone();
  copy.onBeforeCompile = material.onBeforeCompile;
  copy.customProgramCacheKey = material.customProgramCacheKey;
  copy.onBeforeRender = material.onBeforeRender;
  return copy;
}

const depths = new Map<string, { material: THREE.MeshDepthMaterial; users: number }>();

/**
 * Separate the materials below `root` by vertex layout, for the picture and for
 * the shadow map. The depth materials hold nothing of a single runner, so the
 * whole field shares them. Call after batching, but before the shade of the
 * stand hooks into the materials it finds on the meshes.
 */
export function separateVertexLayouts(root: THREE.Object3D) {
  const owners = new Map<THREE.Material, string>();
  const twins = new Map<string, THREE.Material>();
  const held = new Set<string>();
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const layout = vertexLayout(mesh);
    const own = (material: THREE.Material) => {
      if (!owners.has(material)) owners.set(material, layout);
      if (owners.get(material) === layout) return material;
      const key = `${material.id}:${layout}`;
      const copy = twins.get(key) ?? twin(material);
      twins.set(key, copy);
      return copy;
    };
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(own);
      return;
    }
    const material = (mesh.material = own(mesh.material));
    // Hair is cut out of its cards. three.js derives a depth material from
    // each of those by itself, and it must never serve an opaque caster.
    if (!mesh.castShadow || mesh.customDepthMaterial || material.alphaTest > 0) return;
    const key = [layout, "map" in material && !!material.map, material.side].join();
    const depth = depths.get(key) ?? { material: new THREE.MeshDepthMaterial(), users: 0 };
    depths.set(key, depth);
    if (!held.has(key)) depth.users++;
    held.add(key);
    mesh.customDepthMaterial = depth.material;
  });
  return {
    dispose() {
      for (const copy of twins.values()) copy.dispose();
      for (const key of held) {
        const depth = depths.get(key)!;
        if (--depth.users > 0) continue;
        depth.material.dispose();
        depths.delete(key);
      }
    },
  };
}
