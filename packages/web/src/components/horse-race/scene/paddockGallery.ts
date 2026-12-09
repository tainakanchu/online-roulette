import { createCrowdMaterial, createSpectatorGeometry, type CrowdUniforms } from "./stands";
import * as THREE from "three";

// The viewing decks follow the back straight of the parade ring, curve round
// the west end and terminate at the open plaza facing the paddock board.
export function createPaddockGallery(random: () => number) {
  const group = new THREE.Group();
  const concrete = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 });
  const glass = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.19, metalness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08,
  });
  const unit = new THREE.BoxGeometry();
  type Batch = { points: number[]; indices: number[]; normals: number[]; colors: number[] };
  const batch = (): Batch => ({ points: [], indices: [], normals: [], colors: [] });
  const shell = batch(), windows = batch();
  const unitPosition = unit.getAttribute("position"), unitNormal = unit.getAttribute("normal");
  const unitIndex = unit.index!;
  const color = new THREE.Color();
  const facade: THREE.Vector2[] = [];
  for (let x = 65; x >= -27; x -= 5.75) facade.push(new THREE.Vector2(x, 40));
  for (let k = 1; k <= 18; k++) {
    const angle = k * Math.PI / 18;
    facade.push(new THREE.Vector2(-27 - 40 * Math.sin(angle), 40 * Math.cos(angle)));
  }
  for (let x = -21.25; x <= 18; x += 5.75) facade.push(new THREE.Vector2(x, -40));
  const viewers: Array<readonly [number, number, number, number]> = [];
  for (let i = 1; i < facade.length; i++) {
    const a = facade[i - 1], b = facade[i], w = a.distanceTo(b);
    const ux = (b.x - a.x) / w, uz = (b.y - a.y) / w;
    const cx = (a.x + b.x) / 2, cz = (a.y + b.y) / 2;
    // v points into the building, away from the ring.
    const vx = uz, vz = -ux;
    const box = (along: number, y: number, back: number, width: number, height: number, depth: number, tint: string, dest = shell) => {
      const base = dest.points.length / 3;
      color.set(tint);
      for (let v = 0; v < unitPosition.count; v++) {
        const x = along + unitPosition.getX(v) * width, z = back - unitPosition.getZ(v) * depth;
        const nx = unitNormal.getX(v), nz = -unitNormal.getZ(v), ny = unitNormal.getY(v);
        dest.points.push(cx + x * ux + z * vx, y + height * unitPosition.getY(v), cz + x * uz + z * vz);
        dest.normals.push(ux * nx + vx * nz, ny, uz * nx + vz * nz);
        // Diffuse skylight falls off under the cantilever. Leave the front fascia
        // sunlit, with a darker soffit and a reflection gradient across each pane.
        const recess = THREE.MathUtils.smoothstep(z - Math.floor(y / 4.45) * 1.15, 0.7, 6.0);
        const shade = dest === windows ? 0.42 + (unitPosition.getY(v) + 0.5) * 0.63
          : (1 - 0.25 * recess) * (ny < -0.5 ? 0.63 : 1);
        dest.colors.push(color.r * shade, color.g * shade, color.b * shade);
      }
      for (let k = 0; k < unitIndex.count; k++) dest.indices.push(base + unitIndex.getX(k));
    };
    const portal = cz > 35 && Math.abs(cx - 22) < 6;
    // The gallery recedes upwards so spectators at all three balustrades can see the ring.
    for (let floor = 0; floor < 3; floor++) {
      const y = floor * 4.45 + 0.12, setback = floor * 1.15;
      box(0, y + 0.14, setback + 3.3, w + 0.22, 0.30, 7.1, "#b2aaa0");
      box(0, y + 0.56, setback, w + 0.22, 0.72, 0.40, "#d3d1c9");
      box(0, y + 0.97, setback - 0.02, w + 0.24, 0.09, 0.49, "#ebe7da");
      box(0, y + 1.29, setback - 0.05, w + 0.18, 0.052, 0.08, "#a1aaa8");
      if (floor === 0 && portal) continue;
      box(-w * 0.5, y + 2.28, setback + 1.45, 0.43, 4.45, 0.57, "#d0cabe");
      box(0, y + 2.29, setback + 5.74, w + 0.29, 4.25, 0.30, "#535952");
      for (let col = 0; col < 4; col++) {
        const offset = -w / 2 + (col + 0.5) * w / 4;
        const tint = ["#688081", "#526c72", "#71898b", "#607b82"][Math.floor(random() * 4)];
        box(offset, y + 2.05, setback + 5.48, w / 4 - 0.08, 2.75, 0.07, tint, windows);
        box(offset, y + 3.60, setback + 5.48, w / 4 - 0.08, 0.29, 0.07, "#839399", windows);
        box(offset, y + 1.11, setback + 0.01, 0.04, 0.33, 0.04, "#a6a5a0");
      }
      box(0, y + 4.11, setback + 3.2, w + 0.20, 0.30, 6.4, "#9d9b90");
      for (let at = -w / 2 + 0.35; at < w / 2 - 0.22; at += 0.74 + random() * 0.32) {
        if (random() < 0.21) continue;
        const d = setback + 0.56 + random() * 0.48;
        viewers.push([cx + ux * at + vx * d, y + 0.30, cz + uz * at + vz * d, Math.atan2(ux, uz)]);
      }
    }
    box(0, 13.50, 5.7, w + 0.45, 0.47, 9.1, "#d9d9d0");
    box(0, 13.88, 1.36, w + 0.40, 0.56, 0.42, "#e2e2d9");
    box(0, 14.18, 1.33, w + 0.43, 0.09, 0.49, "#aeb5b2");
  }
  unit.dispose();
  for (const [data, material] of [[shell, concrete], [windows, glass]] as const) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(data.points, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(data.normals, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(data.colors, 3));
    g.setIndex(data.indices);
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    mesh.castShadow = material === concrete;
    group.add(mesh);
  }
  return { group, viewers, materials: [concrete, glass] };
}

export type PaddockViewer = readonly [x: number, y: number, z: number, angle: number];

/** The same photographic atlas serves the grandstand and the closer paddock rail. */
export function createPaddockViewers(viewers: PaddockViewer[], random: () => number, uniforms: CrowdUniforms) {
  const material = createCrowdMaterial(uniforms);
  const geometry = createSpectatorGeometry();
  const mesh = new THREE.InstancedMesh(geometry, material, viewers.length);
  const phases = new Float32Array(viewers.length);
  const energies = new Float32Array(viewers.length);
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  viewers.forEach(([x, y, z], i) => {
    const height = (1.55 + random() * 0.34) / 1.56;
    transform.position.set(x, y + height, z);
    transform.scale.setScalar(height);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    mesh.setColorAt(i, color.setHSL(random(), 0.12 + random() * 0.28, 0.32 + random() * 0.50));
    phases[i] = random() * Math.PI * 2;
    energies[i] = random() * 0.35 + 0.18;
  });
  geometry.setAttribute("aPhase", new THREE.InstancedBufferAttribute(phases, 1));
  geometry.setAttribute("aEnergy", new THREE.InstancedBufferAttribute(energies, 1));
  geometry.setAttribute("aThrowAt", new THREE.InstancedBufferAttribute(new Float32Array(viewers.length).fill(1000), 1));
  return { mesh, material };
}
