import * as THREE from "three";

// 表示用に静止メッシュを複製すると、風で動いた毛の位置と検査線がずれる。
// ワイヤーもガイドも本編で書き換えている position 属性をそのまま参照する。
function guideLines(fibers: THREE.Mesh) {
  const { position, uv } = fibers.geometry.attributes;
  const segments: number[] = [];
  const index = fibers.geometry.index!;
  // ガイドは左右2頂点のリボン。中心線が重なるため片側の縦辺だけ描く。
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 2);
    const longitudinal = uv.getX(a) < 0 && uv.getX(b) < 0 && uv.getY(a) !== uv.getY(b);
    if (longitudinal) segments.push(a, b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setIndex(segments);
  const material = new THREE.LineBasicMaterial({
    color: 0x45322c,
    opacity: 0.52,
    transparent: true,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  return lines;
}

export function hairInspector(scene: THREE.Scene) {
  const layers: ((mode: string, visible: boolean) => void)[] = [];
  const meshes: THREE.Mesh[] = [];
  scene.traverse(node => {
    const hair = node instanceof THREE.Mesh && node.userData.layer === "hair";
    if (hair) meshes.push(node);
  });
  for (const mesh of meshes) {
    const fibers = mesh.name === "Fibers";
    if (fibers) {
      const guide = guideLines(mesh);
      mesh.parent!.add(guide);
      layers.push((mode, visible) => {
        mesh.visible = visible && (mode === "beauty" || mode === "fibers");
        guide.visible = visible && mode === "guides";
      });
      continue;
    }
    const locks = mesh.name === "HairLocks";
    const surface = mesh.material;
    const matte = new THREE.MeshStandardMaterial({
      color: locks ? 0x154950 : 0x152231,
      roughness: 0.8,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const edges = new THREE.Mesh(
      mesh.geometry,
      new THREE.MeshBasicMaterial({
        color: locks ? 0xace9da : 0x75a1bc,
        wireframe: true,
        transparent: true,
        opacity: locks ? 0.62 : 0.37,
        depthWrite: false,
      })
    );
    edges.castShadow = false;
    edges.renderOrder = 1;
    mesh.add(edges);
    layers.push((mode, visible) => {
      const topology = mode === "mesh" || mode === "locks" || mode === "cap";
      const solo = locks ? "locks" : "cap";
      mesh.visible = visible && (mode === "beauty" || mode === "mesh" || mode === solo);
      mesh.material = topology ? matte : surface;
      edges.visible = topology;
    });
  }
  return (mode: string, visible: boolean) => {
    for (const apply of layers) apply(mode, visible);
  };
}
