import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { lapLength, stadiumPoint, type StadiumShape } from "../../../utils/paddock";

interface Plant {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  slot: number;
  phase: number;
  shade: number;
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
      map: texture,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.92,
    });
    // The shared upward normals describe the entire crown. Turning them over
    // on the reverse of each card creates black wedges as the camera moves.
    flowerMaterial.onBeforeCompile = shader => {
      centroidColors(shader);
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <normal_fragment_begin>",
        "#include <normal_fragment_begin>\n normal *= faceDirection;"
      );
    };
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
function flowerGeometry(plants: Plant[], planes = 2) {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  for (const plant of plants) {
    for (let side = 0; side < planes; side++) {
      const angle = plant.phase + (side * Math.PI) / 2;
      const dx = Math.cos(angle),
        dz = Math.sin(angle);
      const start = positions.length / 3;
      for (let h = 0; h < 2; h++) {
        for (let k = 0; k <= 2; k++) {
          const along = (k - 1) * plant.width * 0.5;
          const curve = (1 - Math.abs(k - 1)) * plant.width * 0.14 + h * plant.width * 0.1;
          positions.push(
            plant.x + along * dx - curve * dz,
            plant.y + h * plant.height,
            plant.z + along * dz + curve * dx
          );
          const lateral = (k - 1) * 0.28;
          normals.push(-dz * 0.21 + lateral * dx, 0.94, dx * 0.21 + lateral * dz);
          const shade = plant.shade * (h ? 1 : 0.32);
          colors.push(shade * (h ? 1 : 0.84), shade, shade * (h ? 0.97 : 1.16));
          uv.push(
            ((plant.slot % 4) + 0.01 + (0.98 * k) / 2) / 4,
            (1 - Math.floor(plant.slot / 4) + 0.02 + 0.96 * h) / 2
          );
        }
      }
      for (let k = 0; k < 2; k++) {
        const i = start + k;
        indices.push(i, i + 1, i + 3, i + 3, i + 1, i + 4);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, data, size] of [
    ["position", positions, 3],
    ["normal", normals, 3],
    ["color", colors, 3],
    ["uv", uv, 2],
  ] as const) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  }
  geometry.setIndex(indices);
  return geometry;
}

/** Break up the smooth silhouette of the clipped shrubs. Sample the source
 * triangles once per model and instance the result along with the hedge. */
export function createLeafTips(source: THREE.BufferGeometry, shrub: boolean, random: () => number) {
  const plants: Plant[] = [];
  const position = source.getAttribute("position");
  const triangle = new THREE.Triangle(),
    normal = new THREE.Vector3(),
    center = new THREE.Vector3();
  const count = source.index?.count ?? position.count;
  for (let i = 0; i < count; i += 3) {
    triangle.a.fromBufferAttribute(position, source.index?.getX(i) ?? i);
    triangle.b.fromBufferAttribute(position, source.index?.getX(i + 1) ?? i + 1);
    triangle.c.fromBufferAttribute(position, source.index?.getX(i + 2) ?? i + 2);
    triangle.getNormal(normal);
    if (normal.y < (shrub ? -0.4 : -0.12)) continue;
    if (random() > triangle.getArea() * (shrub ? 16 : 3.5)) continue;
    // Vary the attachment within each triangle. Using the face centres
    // exposes the icosphere grid as evenly spaced tufts at the outline.
    const u = Math.sqrt(random()),
      v = random();
    center
      .copy(triangle.a)
      .multiplyScalar(1 - u)
      .addScaledVector(triangle.b, u * (1 - v))
      .addScaledVector(triangle.c, u * v);
    if (center.y < 0.24) continue;
    const width = (shrub ? 0.21 : 0.33) + random() * 0.32;
    const sky = THREE.MathUtils.smoothstep(normal.y, -0.22, 0.82);
    center.addScaledVector(normal, (0.012 - 0.18 * sky) * width);
    plants.push({
      x: center.x,
      y: center.y - width * 0.28,
      z: center.z,
      slot: 7,
      width,
      height: width * (0.43 + random() * 0.42),
      shade: (0.24 + random() * 0.28) * (0.61 + 0.59 * sky),
      phase: Math.atan2(-normal.x, normal.z) + (random() - 0.5) * (1.16 + sky),
    });
  }
  const lease = acquireFlowerMaterial();
  const geometry = flowerGeometry(plants, 1);
  return {
    geometry,
    material: lease.material,
    dispose() {
      geometry.dispose();
      lease.dispose();
    },
  };
}

export function createPaddockFlowers(shape: StadiumShape, random: () => number, dense: boolean) {
  const plants: Plant[] = [];
  for (let row = 0; row < 4; row++) {
    const hedge = row >= 2;
    const ring = { ...shape, radius: 12.88 + row * 0.51 };
    const perimeter = lapLength(ring);
    for (let station = random(); station < perimeter; station += (dense ? 0.47 : 0.53) + random() * 0.26) {
      const point = stadiumPoint(ring, station, (random() - 0.5) * 0.27);
      if (point.z > 11.5 && Math.abs(point.x) < 2.2) continue;
      const slot = hedge ? 7 : (Math.floor(station / 3.4) + row + (random() < 0.23 ? 1 : 0)) % 7;
      const width = (hedge ? 0.79 : 0.67) * (0.82 + random() * 0.43);
      plants.push({
        x: point.x,
        y: 0.063,
        z: point.z,
        slot,
        width,
        height: width * (hedge ? 0.89 : 0.64),
        phase: random() * Math.PI,
        shade: 0.87 + random() * 0.17,
      });
    }
  }
  const lease = acquireFlowerMaterial();
  const mesh = new THREE.Mesh(flowerGeometry(plants), lease.material);
  mesh.receiveShadow = true;
  return { mesh, dispose: lease.dispose };
}

export function createFlowerBed(plants: Plant[]) {
  const lease = acquireFlowerMaterial();
  const geometry = flowerGeometry(plants);
  return {
    geometry,
    material: lease.material,
    dispose() {
      geometry.dispose();
      lease.dispose();
    },
  };
}
