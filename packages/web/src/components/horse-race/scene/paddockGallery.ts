import { createCrowdMaterial, createSpectatorGeometry, type CrowdUniforms } from "./stands";
import * as THREE from "three";
import { createConcreteMaterial } from "./props";
import type { CourseUniforms } from "./surfaceCommon";
import type { PaddockBuildingMaterials } from "./paddockBuildingMaterials";

// JRA's paddock photograph shows the white galleries turning towards the board.
// https://www.jra.go.jp/facilities/race/nakayama/rcmap/img/pic_paddck.jpg
export function createPaddockGallery(random: () => number, uniforms: CourseUniforms, finishes: PaddockBuildingMaterials,
  half: number, radius: number, deckHeight: number, eastEnd: number) {
  const group = new THREE.Group();
  const concrete = createConcreteMaterial(uniforms, { color: "#ffffff" });
  concrete.vertexColors = true;
  const unit = new THREE.BoxGeometry();
  type Batch = { points: number[]; indices: number[]; normals: number[]; colors: number[] };
  const batch = (): Batch => ({ points: [], indices: [], normals: [], colors: [] });
  const shell = batch(), windows = batch(), trim = batch(), soffits = batch(), lights = batch();
  const unitPosition = unit.getAttribute("position"), unitNormal = unit.getAttribute("normal");
  const unitIndex = unit.index!;
  const color = new THREE.Color();
  const facade: THREE.Vector2[] = [];
  for (let i = 0; i <= 4; i++) {
    const angle = Math.PI * 1.5 - (4 - i) * 0.15;
    facade.push(new THREE.Vector2(-half + radius * Math.cos(angle), radius * Math.sin(angle)));
  }
  for (let i = 1; i <= 9; i++) facade.push(new THREE.Vector2(-half + (2 * half * i) / 9, -radius));
  for (let i = 1; i <= 7; i++) {
    const angle = -Math.PI / 2 + (Math.PI / 2 + eastEnd) * i / 7;
    facade.push(new THREE.Vector2(half + radius * Math.cos(angle), radius * Math.sin(angle)));
  }
  // Offset neighbouring decks to the same mitre line, including the rear glazing and roof.
  const mitres = facade.map((p, i) => {
    const isEnd = i === 0 || i === facade.length - 1;
    if (isEnd) return 0;
    const before = p.clone().sub(facade[i - 1]).normalize();
    const after = facade[i + 1].clone().sub(p).normalize();
    return before.cross(after) / (1 + before.dot(after));
  });
  const viewers: Array<readonly [number, number, number, number]> = [];
  for (let i = 1; i < facade.length; i++) {
    const a = facade[i - 1], b = facade[i], w = a.distanceTo(b);
    const ux = (b.x - a.x) / w, uz = (b.y - a.y) / w;
    const cx = (a.x + b.x) / 2, cz = (a.y + b.y) / 2;
    // v points into the building, away from the ring.
    const vx = uz, vz = -ux;
    const box = (along: number, y: number, back: number, width: number, height: number, depth: number, finish: string | Batch) => {
      const dest = typeof finish === "string" ? shell : finish;
      const base = dest.points.length / 3;
      if (typeof finish === "string") color.set(finish);
      for (let v = 0; v < unitPosition.count; v++) {
        const x = along + unitPosition.getX(v) * width, z = back - unitPosition.getZ(v) * depth;
        const offsetX = x + z * THREE.MathUtils.lerp(-mitres[i - 1], mitres[i], x / w + 0.5);
        const nx = unitNormal.getX(v), nz = -unitNormal.getZ(v), ny = unitNormal.getY(v);
        dest.points.push(cx + offsetX * ux + z * vx, y + height * unitPosition.getY(v), cz + offsetX * uz + z * vz);
        dest.normals.push(ux * nx + vx * nz, ny, uz * nx + vz * nz);
        if (dest === shell) {
          const recess = THREE.MathUtils.smoothstep(z - Math.floor((y - deckHeight) / 4.45) * 0.78, 0.7, 6.0);
          const shade = (1 - 0.25 * recess) * (ny < -0.5 ? 0.63 : 1);
          dest.colors.push(color.r * shade, color.g * shade, color.b * shade);
        }
      }
      for (let k = 0; k < unitIndex.count; k++) dest.indices.push(base + unitIndex.getX(k));
    };
    box(0, deckHeight / 2, 3.4, w + 0.24, deckHeight, 7.15, "#cbcfd0");
    // The gallery recedes upwards so spectators at all three balustrades can see the ring.
    for (let floor = 0; floor < 3; floor++) {
      const y = deckHeight + floor * 4.45, setback = floor * 0.78;
      box(0, y + 0.14, setback + 3.3, w + 0.22, 0.30, 7.1, "#d9dad6");
      box(0, y + 0.56, setback, w + 0.22, 0.72, 0.40, "#eeefeb");
      box(0, y + 0.97, setback - 0.02, w + 0.24, 0.09, 0.49, trim);
      box(0, y + 1.29, setback - 0.05, w + 0.18, 0.052, 0.08, trim);
      box(-w * 0.5, y + 2.28, setback + 1.45, 0.43, 4.45, 0.57, "#e0e3df");
      const isEndBay = i === 1 || i === facade.length - 1;
      if (isEndBay) box((i === 1 ? -0.5 : 0.5) * w, y + 2.2, setback + 3.3, 0.32, 4.42, 7.1, "#e3e6e5");
      box(0, y + 2.29, setback + 7.5, w + 0.29, 4.25, 0.25, "#756d60");
      box(0, y + 1.11, setback + 6.7, w - 0.28, 0.09, 0.46, "#97816a");
      box(-w * 0.43, y + 2.12, setback + 6.55, 0.12, 3.64, 1.96, "#817b70");
      for (let col = 0; col < 4; col++) {
        const offset = -w / 2 + (col + 0.5) * w / 4;
        const hasBlind = random() < 0.28;
        box(offset, y + 2.13, setback + 5.48, w / 4 - 0.055, 3.18, 0.04, windows);
        box(offset - w / 8, y + 2.13, setback + 5.45, 0.057, 3.22, 0.13, trim);
        if (hasBlind) box(offset, y + 3.13, setback + 5.63, w / 4 - 0.09, 1.10, 0.035, "#aaa497");
        box(offset, y + 1.11, setback + 0.01, 0.04, 0.33, 0.04, trim);
      }
      box(0, y + 2.96, setback + 5.43, w, 0.075, 0.14, trim);
      box(0, y + 0.52, setback + 5.44, w, 0.075, 0.21, trim);
      box(0, y + 4.11, setback + 3.2, w + 0.20, 0.30, 6.4, soffits);
      box(-w * 0.5, y + 3.87, setback + 2.75, 0.21, 0.30, 5.58, "#a8a59d");
      box(0, y + 3.92, setback + 2.2, 1.75, 0.065, 0.14, lights);
      for (let at = -w / 2 + 0.35; at < w / 2 - 0.22; at += 0.74 + random() * 0.32) {
        if (random() < 0.21) continue;
        const d = setback + 0.56 + random() * 0.48;
        viewers.push([cx + ux * at + vx * d, y + 0.30, cz + uz * at + vz * d, Math.atan2(ux, uz)]);
      }
    }
    box(0, deckHeight + 13.52, 3.85, w + 0.45, 0.47, 10.3, "#e7e9e7");
    box(0, deckHeight + 13.82, -1.19, w + 0.40, 0.23, 0.27, "#f3f3ee");
    const tower = i === facade.length - 1;
    if (tower) {
      box(w / 2 + 1.7, 8.45, 3.8, 3.6, 16.9, 8.0, "#e3e6e5");
      for (const y of [4.5, 8.9, 13.4]) box(w / 2 + 1.7, y, -0.225, 2.52, 0.31, 0.08, windows);
    }
  }
  unit.dispose();
  for (const [data, material] of [[shell, concrete], [windows, finishes.glass],
    [trim, finishes.aluminium], [soffits, finishes.soffit], [lights, finishes.light]] as const) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(data.points, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(data.normals, 3));
    if (data === shell) g.setAttribute("color", new THREE.Float32BufferAttribute(data.colors, 3));
    g.setIndex(data.indices);
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    mesh.castShadow = data !== windows && data !== lights;
    group.add(mesh);
  }
  return { group, viewers, materials: [concrete] };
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
