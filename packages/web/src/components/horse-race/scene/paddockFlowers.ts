import * as THREE from "three";
import { lapLength, stadiumPoint, type StadiumShape } from "../../../utils/paddock";

interface Plant {
  x: number; y: number; z: number;
  width: number; height: number; slot: number; phase: number; shade: number;
}

// The paddock, finish and infield beds share one uploaded alpha-tested atlas.
// The holders may be destroyed in any order as a course or paddock is rebuilt.
let flowerMaterial: THREE.MeshStandardMaterial | undefined;
let owners = 0;
function acquireFlowerMaterial() {
  if (!flowerMaterial) {
    const texture = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/paddock-flora.webp`);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    flowerMaterial = new THREE.MeshStandardMaterial({
      map: texture, alphaTest: 0.40, side: THREE.DoubleSide, vertexColors: true, roughness: 0.92,
    });
  }
  owners++;
  return {
    material: flowerMaterial,
    dispose() {
      if (--owners === 0) {
        flowerMaterial?.map?.dispose();
        flowerMaterial?.dispose();
        flowerMaterial = undefined;
      }
    },
  };
}

/** Two bent leaf clusters per plant read both along and across a flower bed.
 * Batch them into one mesh, with independent petal colours and variation. */
function flowerGeometry(plants: Plant[]) {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = [];
  for (const plant of plants) {
    for (let side = 0; side < 2; side++) {
      const angle = plant.phase + side * Math.PI / 2;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const start = positions.length / 3;
      for (let h = 0; h < 2; h++) {
        for (let k = 0; k <= 2; k++) {
          const along = (k - 1) * plant.width * 0.5;
          const curve = (1 - Math.abs(k - 1)) * plant.width * 0.14 + h * plant.width * 0.10;
          positions.push(plant.x + along * dx - curve * dz, plant.y + h * plant.height, plant.z + along * dz + curve * dx);
          normals.push(-dz * 0.26, 0.966, dx * 0.26);
          const shade = plant.shade * (h ? 1 : 0.68);
          colors.push(shade, shade, shade);
          uv.push((plant.slot % 4 + 0.01 + 0.98 * k / 2) / 4, (1 - Math.floor(plant.slot / 4) + 0.02 + 0.96 * h) / 2);
        }
      }
      for (let k = 0; k < 2; k++) {
        const i = start + k;
        indices.push(i, i + 1, i + 3, i + 3, i + 1, i + 4);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, data, size] of [["position", positions, 3], ["normal", normals, 3], ["color", colors, 3], ["uv", uv, 2]] as const) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  }
  geometry.setIndex(indices);
  return geometry;
}

export function createPaddockFlowers(shape: StadiumShape, entranceX: number, random: () => number) {
  const plants: Plant[] = [];
  for (let row = 0; row < 2; row++) {
    const ring = { ...shape, radius: shape.radius + 3.38 + row * 0.35 };
    const perimeter = lapLength(ring);
    for (let station = random(); station < perimeter; station += 0.38 + random() * 0.18) {
      const point = stadiumPoint(ring, station, (random() - 0.5) * 0.12);
      const atGate = point.z > 0 && Math.abs(point.x - entranceX) < 3.30;
      const atTunnel = point.x < -shape.straightHalf && Math.abs(point.z) < 3.85;
      if (atGate || atTunnel) continue;
      const slot = (Math.floor(station / 5.4) + (random() < 0.14 ? 1 : 0)) % 7;
      const width = 0.38 + random() * 0.10;
      plants.push({x: point.x, y: 0.076, z: point.z, slot, width, height: width * 0.61,
        phase: random() * Math.PI, shade: 0.87 + random() * 0.17});
    }
  }
  const lease = acquireFlowerMaterial();
  const mesh = new THREE.Mesh(flowerGeometry(plants), lease.material);
  mesh.receiveShadow = true;
  return { mesh, dispose: lease.dispose };
}

/** Plants stay inside the existing stone border, including their outer leaves. */
export function createCourseFlowers(width: number, depth: number, elevation: number, palette: number[]) {
  const plants: Plant[] = [];
  const rows = Math.max(2, Math.round(depth / 0.30));
  const cols = Math.round(width / 0.30);
  const pad = 0.25;
  let seed = 2741;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const plantWidth = 0.33 + random() * 0.075;
      const x = (col / (cols - 1) - 0.5) * (width - 2 * pad) + (random() - 0.5) * 0.055;
      const z = (row / (rows - 1) - 0.5) * (depth - 2 * pad) + (random() - 0.5) * 0.055;
      const cluster = Math.floor((col + row * 0.51) / 4);
      const slot = palette[(cluster + (random() < 0.13 ? 1 : 0)) % palette.length];
      plants.push({x, y: elevation, z, width: plantWidth, height: plantWidth * (0.57 + random() * 0.13),
        slot, phase: Math.PI * random(), shade: 0.83 + 0.17 * random()});
    }
  }
  const lease = acquireFlowerMaterial();
  const geometry = flowerGeometry(plants);
  return { geometry, material: lease.material, dispose() { geometry.dispose(); lease.dispose(); } };
}
