import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { barrel, contour, drapedCloth, piping } from "./horseAnatomy";
import { STIRRUP_TREAD } from "./jockeyPose";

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

/** Cut one saddle pattern against the horse and number cloth. The left and
 * right fittings share it, and each horse owns the copies that get batched. */
function cutSaddle() {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const surface = [barrel(), drapedCloth(1), drapedCloth(-1).scale(1, 1, -1)]
    .map(geometry => new THREE.Mesh(geometry, material));
  const ray = new THREE.Raycaster();
  const hits: THREE.Intersection[] = [];
  const across = new THREE.Vector3(0, 0, -1);
  function width(x: number, y: number) {
    ray.ray.origin.set(x, y, 1);
    ray.ray.direction.copy(across);
    hits.length = 0;
    ray.intersectObjects(surface, false, hits);
    return hits.length ? hits[0].point.z : 0;
  }
  const seat = contour([
    [-0.44, 1.843, 1.82, 0.065], [-0.34, 1.915, 1.79, 0.226], [-0.20, 1.91, 1.76, 0.25],
    [0.055, 1.88, 1.76, 0.19], [0.22, 1.92, 1.785, 0.19], [0.29, 1.88, 1.8, 0.11],
  ], 18);
  // On the inside the flap lies on the number cloth; ahead of the cloth it
  // drapes onto the shoulder. Its head is tucked beneath the saddle skirt.
  const flap = new THREE.PlaneGeometry(1, 1, 14, 10);
  const p = flap.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, t = p.getY(i) + 0.5;
    const base = 1.604 + 0.039 * (2 * u - 1) ** 2 + 0.011 * u;
    const x = THREE.MathUtils.lerp(0.040 + 0.303 * u, -0.052 + 0.320 * u, t);
    const y = THREE.MathUtils.lerp(base, 1.851 + 0.014 * u, t);
    // Ease over the exposed edge of the cloth rather than reproducing its
    // abrupt step in a piece of leather which spans both surfaces.
    const mantle = Math.max(width(x, y), width(x - 0.022, y) - 0.004,
      width(x, y - 0.016) - 0.012);
    const z = Math.max(mantle + 0.005, (0.150 + 0.019 * Math.sin(Math.PI * u)) * t ** 2);
    p.setXYZ(i, x, y, z);
  }
  flap.computeVertexNormals();

  const { x, y, z } = STIRRUP_TREAD;
  const pitch = 0.28, yaw = 0.035;
  const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, pitch, "YXZ"));
  const center = new THREE.Vector3(x, y, z);
  const fitting = (dx: number, dy: number, dz: number): Point =>
    new THREE.Vector3(dx, dy, dz).applyQuaternion(orientation).add(center).toArray() as Point;
  const hanger = fitting(0, 0.099, -0.011);
  const strap = new THREE.PlaneGeometry(1, 1, 2, 10);
  const ends = strap.getAttribute("position");
  for (let i = 0; i < ends.count; i++) {
    const u = ends.getX(i), t = 0.5 - ends.getY(i);
    const xx = THREE.MathUtils.lerp(0.164, hanger[0], t) + u * 0.029;
    const yy = THREE.MathUtils.lerp(1.887, hanger[1], t) + 0.012 * u;
    const zz = THREE.MathUtils.lerp(0.158, Math.abs(hanger[2]), t);
    ends.setXYZ(i, xx, yy, Math.max(zz, width(xx, yy) + 0.010));
  }
  strap.computeVertexNormals();

  const branches = piping([fitting(0, -0.004, -0.059), fitting(0, 0.011, -0.060),
    fitting(0, 0.056, -0.050), fitting(0, 0.094, -0.025), hanger,
    fitting(0, 0.089, 0.018), fitting(0, 0.056, 0.050), fitting(0, 0.011, 0.060),
    fitting(0, -0.004, 0.059)], 0.0058, 8);
  const tread = contour([
    [-0.026, -0.002, -0.008, 0.039], [-0.021, 0, -0.010, 0.058],
    [-0.015, 0, -0.010, 0.062], [0.016, 0, -0.010, 0.062],
    [0.022, 0, -0.008, 0.058], [0.026, -0.002, -0.006, 0.040],
  ], 16).applyQuaternion(orientation).translate(x, y, z);
  // A flat girth passes under the flaps and around the actual ribs. Its
  // thickness stays small even where the shoulder curves in above the heel.
  const band = new THREE.PlaneGeometry(1, 1, 4, 48);
  const vertices = band.getAttribute("position"), radial = new THREE.Vector3();
  for (let i = 0; i < vertices.count; i++) {
    const bandX = 0.253 - vertices.getX(i) * 0.074;
    const angle = 2 * Math.PI * (vertices.getY(i) + 0.5);
    radial.set(0, Math.cos(angle), Math.sin(angle));
    ray.ray.origin.set(bandX, 1.397, 0).add(radial);
    ray.ray.direction.copy(radial).negate();
    hits.length = 0;
    ray.intersectObject(surface[0], false, hits);
    const edge = hits[0].point.addScaledVector(radial, 0.007);
    vertices.setXYZ(i, edge.x, edge.y, edge.z);
  }
  band.computeVertexNormals();
  surface.forEach(piece => piece.geometry.dispose());
  material.dispose();
  return { seat, flap, strap, branches, tread, band };
}
let saddlePattern: ReturnType<typeof cutSaddle> | undefined;

function cutForSide(pattern: THREE.BufferGeometry, side: number) {
  const copy = pattern.clone();
  if (side < 0) {
    copy.scale(1, 1, -1);
    // Mirroring reverses winding. Restore the exposed side before batching.
    const index = copy.getIndex()!.array;
    for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  }
  return copy;
}

export function fitSaddle(body: THREE.Group, mesh: MeshFactory, leather: THREE.Material, iron: THREE.Material) {
  const pattern = saddlePattern ??= cutSaddle();
  body.add(mesh(pattern.seat.clone(), leather));
  for (const side of [-1, 1]) {
    body.add(mesh(cutForSide(pattern.flap, side), leather), mesh(cutForSide(pattern.strap, side), leather),
      mesh(cutForSide(pattern.branches, side), iron), mesh(cutForSide(pattern.tread, side), iron));
  }
  body.add(mesh(pattern.band.clone(), leather));
}

/** All the rigid pieces sharing a material and a joint can use one draw call.
 * Each input geometry belongs exclusively to its mesh. */
export function batchRigidMeshes(group: THREE.Object3D, preserve: Set<THREE.Object3D>) {
  const batches = new Map<THREE.Material, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>();
  for (const child of group.children) {
    if (child instanceof THREE.Group || child instanceof THREE.Bone) batchRigidMeshes(child, preserve);
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.SkinnedMesh ||
      preserve.has(child) || !child.visible || Array.isArray(child.material)) continue;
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

  pose(neck: THREE.Group, head: THREE.Group, hands: readonly [THREE.Vector3, THREE.Vector3]) {
    neck.updateMatrix(); head.updateMatrix();
    for (let k = 0; k < 2; k++) {
      const side = k * 2 - 1;
      this.bit.set(0.515, -0.078, 0.124 * side).applyMatrix4(head.matrix).applyMatrix4(neck.matrix);
      const hand = hands[k];
      for (let row = 0; row < 9; row++) {
        const t = row / 8, sag = 4 * t * (1 - t);
        const x = THREE.MathUtils.lerp(hand.x, this.bit.x, t);
        const y = THREE.MathUtils.lerp(hand.y, this.bit.y, t) - 0.058 * sag;
        const z = THREE.MathUtils.lerp(hand.z, this.bit.z, t) + 0.047 * sag * side;
        for (let j = 0; j < 4; j++) {
          this.positions.setXYZ((k * 9 + row) * 4 + j, x, y + 0.009 * Math.cos(j * Math.PI / 2), z + 0.005 * Math.sin(j * Math.PI / 2));
        }
      }
    }
    this.positions.needsUpdate = true;
  }
}
