import * as THREE from "three";

interface Crown {
  x: number;
  z: number;
  height: number;
  shrub?: boolean;
}

/** Look up the crowns between a branch and the sun, once at planting
 * time. Keep the result in branch space so it cannot slide during a pan.
 * Only the taller layer can shade other plants. */
export function canopyExposure(
  trees: readonly Crown[],
  sun: THREE.Vector3,
  groundAt: (x: number, z: number) => number
) {
  const pitch = 22;
  const cells = new Map<number, { tree: Crown; top: number }[]>();
  for (const tree of trees) {
    if (tree.shrub) continue;
    const key = Math.floor(tree.x / pitch) + Math.floor(tree.z / pitch) * 256;
    const cell = cells.get(key) ?? [];
    cell.push({ tree, top: groundAt(tree.x, tree.z) + tree.height * 0.69 });
    cells.set(key, cell);
  }
  const sx = sun.x / Math.max(sun.y, 0.15),
    sz = sun.z / Math.max(sun.y, 0.15);
  return (source: Crown, x: number, y: number, z: number) => {
    const key = Math.floor(x / pitch) + Math.floor(z / pitch) * 256;
    let light = 1;
    for (let row = -1; row <= 1; row++)
      for (let col = -1; col <= 1; col++) {
        const cell = cells.get(key + col + 256 * row);
        if (!cell) continue;
        for (const { tree, top } of cell) {
          if (tree === source) continue;
          const r = tree.height * 0.39,
            rise = top - y;
          if (rise < -r) continue;
          const dx = tree.x - x - sx * Math.max(0, rise);
          const dz = tree.z - z - sz * Math.max(0, rise);
          const q = (dx * dx + dz * dz + Math.min(0, rise) ** 2) / (r * r);
          light *= 0.29 + 0.71 * THREE.MathUtils.smoothstep(q, 0.06, 1.4);
        }
      }
    return Math.max(0.09, light);
  };
}

/** The camera sees the bases well beyond the horse-centred shadow map.
 * Use the actual stanchion positions and sun projection, in the same
 * terrain mesh as the contact under the vehicles and hedges. */
export function patrolTowerShade(
  matrix: THREE.Matrix4,
  sun: THREE.Vector3,
  patch: (
    matrix: THREE.Matrix4,
    center: THREE.Vector3,
    length: number,
    width: number,
    strength: number,
    steps: number
  ) => void
) {
  const center = new THREE.Vector3();
  patch(matrix, center, 4.1, 4.1, 0.2, 3);
  const drift = new THREE.Vector3(-sun.x, 0, -sun.z).divideScalar(Math.max(0.15, sun.y));
  const axis = new THREE.Matrix4().makeRotationY(Math.atan2(-drift.z, drift.x));
  const span = drift.length() * 2.7;
  for (const x of [-0.8, 0.8])
    for (const z of [-0.8, 0.8]) {
      const base = new THREE.Vector3(x, 0, z);
      patch(matrix, base, 1.27, 1.27, 0.71, 2);
      base.applyMatrix4(matrix).addScaledVector(drift, 0.12);
      patch(axis.setPosition(base), center, 0.93, 0.72, 0.46, 2);
      base.addScaledVector(drift, 1.23);
      patch(axis.setPosition(base), center, span + 0.48, 0.33, 0.4, 3);
    }
}

/** Static contact on flat ground. A unit square per instance, no shadow-map passes. */
export function createSceneryShade(count: number, opacity: number) {
  const geometry = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: "#101d25",
    opacity,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader =
      "varying vec2 vFoot;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vFoot = uv * 2.0 - 1.0;");
    shader.fragmentShader =
      "varying vec2 vFoot;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        "diffuseColor.a *= 1.0 - smoothstep(0.0, 1.0, length(vFoot));"
      );
  };
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.renderOrder = -1;
  mesh.addEventListener("dispose", () => {
    geometry.dispose();
    material.dispose();
  });
  return mesh;
}
