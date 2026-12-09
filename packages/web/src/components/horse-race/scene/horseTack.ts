import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { contour, piping } from "./horseAnatomy";

type MeshFactory = (geometry: THREE.BufferGeometry, material: THREE.Material) => THREE.Mesh;
type Point = [x: number, y: number, z: number];

export function fitBridle(head: THREE.Group, mesh: MeshFactory, leather: THREE.Material, iron: THREE.Material) {
  for (const side of [-1, 1]) {
    const strap = (points: Point[], width: number) => head.add(mesh(piping(points.map(([x, y, z]) => [x, y, z * side]), width), leather));
    strap([[-0.088, 0.09, 0.075], [0.06, 0.06, 0.161], [0.23, -0.004, 0.135], [0.50, -0.066, 0.112]], 0.011);
    strap([[-0.064, 0.11, 0.07], [-0.09, -0.048, 0.12], [0.017, -0.173, 0.048]], 0.008);
    const ring = mesh(new THREE.TorusGeometry(0.027, 0.006, 6, 14), iron);
    ring.position.set(0.515, -0.078, 0.122 * side);
    head.add(ring);
  }
  const noseBand: Point[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = i * Math.PI / 8;
    noseBand.push([0.455 - 0.022 * Math.cos(a), 0.002 + 0.102 * Math.cos(a), 0.105 * Math.sin(a)]);
  }
  head.add(mesh(piping(noseBand, 0.012), leather));
}

export function fitSaddle(body: THREE.Group, mesh: MeshFactory, leather: THREE.Material, iron: THREE.Material) {
  const seat = mesh(contour([
    [-0.44, 1.843, 1.82, 0.065], [-0.34, 1.915, 1.79, 0.226], [-0.20, 1.91, 1.76, 0.25],
    [0.055, 1.88, 1.76, 0.19], [0.22, 1.92, 1.785, 0.19], [0.29, 1.88, 1.8, 0.11],
  ], 18), leather);
  body.add(seat);
  for (const s of [-1, 1]) {
    // One leather panel curves continuously from the seat down the near side.
    const flapGeometry = new THREE.PlaneGeometry(1, 1, 10, 8);
    const flapPoints = flapGeometry.getAttribute("position");
    for (let i = 0; i < flapPoints.count; i++) {
      const u = flapPoints.getX(i) * s, t = flapPoints.getY(i) + 0.5;
      const arc = t * 1.04 + 0.31;
      const x = 0.076 + 0.063 * (1 - t) + u * (0.22 + 0.17 * Math.sin(Math.PI * t));
      flapPoints.setXYZ(i, x, 1.415 + 0.464 * Math.sin(arc) + 0.033 * u, s * (0.39 * Math.cos(arc) + 0.015));
    }
    flapGeometry.computeVertexNormals();
    body.add(mesh(flapGeometry, leather));
    body.add(mesh(piping([[0.13, 1.8, s * 0.24], [0.20, 1.67, s * 0.351], [0.22, 1.44, s * 0.395]], 0.014), leather));
    const stirrup = mesh(piping([[0.22, 1.49, s * 0.396], [0.136, 1.402, s * 0.414], [0.146, 1.386, s * 0.414], [0.28, 1.386, s * 0.414], [0.291, 1.4, s * 0.414], [0.22, 1.49, s * 0.396]], 0.012), iron);
    body.add(stirrup);
  }
  // The girth wraps under the sternum and appears below the saddle cloth.
  const girth: Point[] = [];
  for (let i = 0; i <= 20; i++) {
    const a = i * Math.PI * 2 / 20;
    girth.push([0.267, 1.395 + 0.445 * Math.cos(a), 0.38 * Math.sin(a)]);
  }
  const strap = mesh(piping(girth, 0.03), leather);
  body.add(strap);
}

/** All the rigid pieces sharing a material and a joint can use one draw call.
 * Each input geometry belongs exclusively to its mesh. */
export function batchRigidMeshes(group: THREE.Group, preserve: Set<THREE.Object3D>) {
  const batches = new Map<THREE.Material, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>();
  for (const child of group.children) {
    if (child instanceof THREE.Group) batchRigidMeshes(child, preserve);
    if (!(child instanceof THREE.Mesh) || preserve.has(child) || !child.visible || Array.isArray(child.material)) continue;
    const batch = batches.get(child.material) ?? [];
    batch.push(child);
    batches.set(child.material, batch);
  }
  for (const [material, batch] of batches) {
    if (batch.length < 2) continue;
    const geometry = mergeGeometries(batch.map(piece => {
      piece.updateMatrix();
      return piece.geometry.applyMatrix4(piece.matrix);
    }));
    if (!geometry) throw new Error("Incompatible racing tack geometry");
    const merged = new THREE.Mesh(geometry, material);
    merged.castShadow = batch.some(piece => piece.castShadow);
    merged.receiveShadow = true;
    for (const piece of batch) {
      group.remove(piece);
      piece.geometry.dispose();
    }
    group.add(merged);
  }
}

/** Each rein is a dark, four-sided leather cord. Only the cord's vertices are
 * updated as the bit and the rider's hands move relative to the withers. */
export class Reins {
  readonly mesh: THREE.Mesh;
  private readonly hand = new THREE.Vector3();
  private readonly bit = new THREE.Vector3();
  private readonly positions = new THREE.BufferAttribute(new Float32Array(2 * 9 * 4 * 3), 3);

  constructor(material: THREE.Material) {
    const g = new THREE.BufferGeometry();
    this.positions.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.positions);
    const normals: number[] = [], indices: number[] = [];
    for (let side = 0; side < 2; side++) {
      for (let row = 0; row < 9; row++) {
        for (let j = 0; j < 4; j++) {
          const a = (side * 9 + row) * 4 + j;
          const b = (side * 9 + row) * 4 + (j + 1) % 4;
          if (row < 8) indices.push(a, b, a + 4, b, b + 4, a + 4);
          normals.push(0, Math.cos(j * Math.PI / 2), Math.sin(j * Math.PI / 2));
        }
      }
    }
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(indices);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
  }

  pose(neck: THREE.Group, head: THREE.Group, rider: THREE.Group, upperBody: THREE.Group) {
    this.mesh.visible = rider.visible;
    if (!rider.visible) return;
    neck.updateMatrix(); head.updateMatrix(); rider.updateMatrix(); upperBody.updateMatrix();
    for (let k = 0; k < 2; k++) {
      const side = k * 2 - 1;
      this.bit.set(0.515, -0.078, 0.124 * side).applyMatrix4(head.matrix).applyMatrix4(neck.matrix);
      this.hand.set(0.585, 0.16, 0.19 * side).applyMatrix4(upperBody.matrix).applyMatrix4(rider.matrix);
      for (let row = 0; row < 9; row++) {
        const t = row / 8, sag = 4 * t * (1 - t);
        const x = THREE.MathUtils.lerp(this.hand.x, this.bit.x, t);
        const y = THREE.MathUtils.lerp(this.hand.y, this.bit.y, t) - 0.058 * sag;
        const z = THREE.MathUtils.lerp(this.hand.z, this.bit.z, t) + 0.047 * sag * side;
        for (let j = 0; j < 4; j++) {
          this.positions.setXYZ((k * 9 + row) * 4 + j, x, y + 0.009 * Math.cos(j * Math.PI / 2), z + 0.005 * Math.sin(j * Math.PI / 2));
        }
      }
    }
    this.positions.needsUpdate = true;
  }
}
