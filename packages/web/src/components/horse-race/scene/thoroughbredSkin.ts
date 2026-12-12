import * as THREE from "three";
import { loadModel } from "./models";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { barrel, neckShape, cannon, pastern, upperLeg } from "./horseAnatomy";
import { NECK_ROOT, NECK_ANGLE, LIMBS, HIP_HEIGHT, UPPER_LENGTH, CANNON_LENGTH, type HorseRig } from "./horseRig";

import { volume, blend } from "./anatomyVolume";

export function bakeHorseSkin(resolution: number) {
  const body = volume(barrel(), 42), neck = volume(neckShape(), 30);
  const fore = volume(upperLeg(true).rotateZ(Math.PI / 2), 18);
  const hind = volume(upperLeg(false).rotateZ(Math.PI / 2), 18);
  const lower = volume(cannon().rotateZ(Math.PI / 2), 16);
  const ankle = volume(pastern().rotateZ(Math.PI / 2), 14);
  const material = new THREE.MeshBasicMaterial();
  const mc = new MarchingCubes(resolution, material, false, false, 32000);
  // At the lower resolution, place samples on the cannon bones' centre lines.
  // A half-voxel offset would otherwise miss the narrowest part of the leg.
  const center = new THREE.Vector3(resolution === 36 ? 0.20 : 0.24, 1.26, 0);
  const size = new THREE.Vector3(1.51, 1.40, 0.55);
  const cos = Math.cos(NECK_ANGLE), sin = Math.sin(NECK_ANGLE);
  mc.isolation = 0;
  // The rest pose is bilaterally symmetric. A scalar field per half-width
  // saves the same work for the other flank, and this runs once per app.
  for (let k = 0; k <= resolution / 2; k++) {
    const z = (1 - 2 * k / resolution) * size.z;
    for (let j = 0; j < resolution; j++) {
      const y = center.y + (2 * j / resolution - 1) * size.y;
      for (let i = 0; i < resolution; i++) {
        const x = center.x + (2 * i / resolution - 1) * size.x;
        let d = body(x, y, z);
        const nx = x - NECK_ROOT[0], ny = y - NECK_ROOT[1];
        d = blend(d, neck(nx * cos + ny * sin, ny * cos - nx * sin, z), 0.19);
        if (y < 1.55) {
          const front = x > 0;
          const dx = x - (front ? LIMBS[2].x : LIMBS[0].x), dz = z - Math.abs(front ? LIMBS[2].z : LIMBS[0].z);
          const down = HIP_HEIGHT - y;
          let limb = (front ? fore : hind)(down, dx, dz);
          limb = blend(limb, lower(down - UPPER_LENGTH, dx, dz), 0.032);
          limb = blend(limb, ankle(down - UPPER_LENGTH - CANNON_LENGTH, dx, dz), 0.024);
          d = blend(d, limb, 0.14);
        }
        mc.setCell(i, j, k, -d);
        if (k > 0) mc.setCell(i, j, resolution - k, -d);
      }
    }
  }
  mc.update();
  const raw = new THREE.BufferGeometry();
  raw.setAttribute("position", new THREE.BufferAttribute(mc.positionArray.slice(0, mc.count * 3), 3));
  raw.setAttribute("normal", new THREE.BufferAttribute(mc.normalArray.slice(0, mc.count * 3), 3));
  raw.scale(size.x, size.y, size.z).translate(center.x, center.y, center.z);
  const g = mergeVertices(raw);
  raw.dispose(); mc.geometry.dispose(); material.dispose();
  g.normalizeNormals();
  const p = g.getAttribute("position");
  const ids: number[] = [], weights: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const limb = (x > 0 ? 2 : 0) + (z > 0 ? 1 : 0);
    const leg = 2 + limb * 3;
    const upperInfluence = 1 - THREE.MathUtils.smoothstep(y, 0.92, 1.52);
    const upper = upperInfluence * (1 - THREE.MathUtils.smoothstep(Math.abs(x - LIMBS[limb].x), 0.21, 0.46));
    const lowerInfluence = 1 - THREE.MathUtils.smoothstep(y, 0.54, 0.73);
    const foot = 1 - THREE.MathUtils.smoothstep(y, 0.09, 0.19);
    const neckWeight = THREE.MathUtils.smoothstep((x - 0.78) * cos + (y - 1.58) * sin, -0.04, 0.40);
    if (upper > 0) {
      ids.push(0, leg, leg + 1, leg + 2);
      weights.push(1 - upper, upper * (1 - lowerInfluence), upper * lowerInfluence * (1 - foot), upper * lowerInfluence * foot);
    } else {
      ids.push(0, 1, 0, 0); weights.push(1 - neckWeight, neckWeight, 0, 0);
    }
  }
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(ids, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  return g;
}

let fallback: THREE.BufferGeometry | undefined;
let detailed: THREE.BufferGeometry | undefined;
let distant: THREE.BufferGeometry | undefined;
let motions: THREE.AnimationClip[] = [];
let pending: Promise<void> | undefined;
let horsesUsingFallback = 0;

function loadHorseSkin() {
  pending ??= loadModel("thoroughbred.glb").then(({ scene, animations }) => {
    const high = scene.getObjectByName("Thoroughbred") as THREE.Mesh;
    const low = scene.getObjectByName("ThoroughbredLOD") as THREE.Mesh;
    motions = animations;
    detailed = high.geometry;
    distant = low.geometry;
  }).catch(() => {
    // The small procedural skin also works if the authored asset is unavailable.
    pending = undefined;
  });
}

export function fitSkin(rig: HorseRig, material: THREE.Material) {
  const { body, bones } = rig;
  loadHorseSkin();
  const usesFallback = !detailed;
  if (usesFallback) {
    fallback ??= bakeHorseSkin(36);
    horsesUsingFallback++;
  }
  const skin = new THREE.SkinnedMesh(detailed ?? fallback!, material);
  body.add(skin);
  body.updateWorldMatrix(true, true);
  skin.bind(new THREE.Skeleton(bones));
  skin.castShadow = true;
  skin.receiveShadow = true;
  // The animated hind limbs can reach beyond the bounds of the rest pose.
  skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.1, 1.28, 0), 2.2);
  return {
    skin,
    get clips() { return motions; },
    setProjectedHeight(pixelHeight: number) {
      if (detailed && distant) skin.geometry = pixelHeight < (skin.geometry === distant ? 85 : 65) ? distant : detailed;
    },
    dispose() {
      skin.skeleton.dispose();
      if (usesFallback && --horsesUsingFallback === 0) {
        fallback?.dispose();
        fallback = undefined;
      }
    },
  };
}
