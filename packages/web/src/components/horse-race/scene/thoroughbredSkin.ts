import * as THREE from "three";
import { neckReach } from "./horseBuild";
import { gatherHamstring, glideShoulder, glideThigh, muscleTension, rollLimbJoint, rollUpperLeg } from "./horseMuscles";
import { prepareSkin, sculptAuthoredSkins, skinMesh, unpackSkin } from "./horseSkinSculpt";
import { sculptHorseSkin } from "./horseSkinStore";
import type { PackedLevels } from "./meshLevels";
import { orderLevels } from "./meshLevelStore";
import { setLevels } from "./runnerDetail";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { barrel, neckShape, cannon, pastern, upperLeg, NECK_ANGLE, NECK_ROOT } from "./horseAnatomy";

// Rest-pose anatomy, shared by the geometry bake and the animated joints.
export { NECK_ANGLE };
export const HIP_HEIGHT = 1.265;
export const UPPER_LENGTH = 0.64;
export const CANNON_LENGTH = 0.485;
export const LIMBS = [
  { x: -0.64, z: -0.23, front: false },
  { x: -0.64, z: 0.23, front: false },
  { x: 0.62, z: -0.225, front: true },
  { x: 0.62, z: 0.225, front: true },
];

/** Sample the contoured cross sections (including their asymmetric muscles)
 * as an implicit solid, so the shoulder, barrel, neck and legs share one skin. */
function volume(geometry: THREE.BufferGeometry, sides: number) {
  const pos = geometry.getAttribute("position");
  const rows = pos.count / sides;
  const profiles = Array.from({ length: rows }, (_, i) => {
    const n = i * sides;
    const top = pos.getY(n),
      bottom = pos.getY(n + sides / 2);
    const widths = Array.from({ length: sides / 2 + 1 }, (_, j) => {
      const at = Math.max(1, Math.min(sides / 2 - 1, j));
      return pos.getZ(n + at) / Math.sin((at * Math.PI * 2) / sides);
    });
    return { x: pos.getX(n), center: (top + bottom) / 2, height: (top - bottom) / 2, widths };
  });
  geometry.dispose();
  return (x: number, y: number, z: number) => {
    const first = profiles[0],
      last = profiles[rows - 1];
    const excess = Math.max(first.x - x, x - last.x, 0);
    if (excess > 0.13) return excess;
    let low = 0,
      high = rows - 1;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (x >= profiles[mid].x) low = mid;
      else high = mid;
    }
    const a = profiles[low],
      b = profiles[high];
    const t = THREE.MathUtils.clamp((x - a.x) / (b.x - a.x), 0, 1);
    const cy = THREE.MathUtils.lerp(a.center, b.center, t),
      ry = THREE.MathUtils.lerp(a.height, b.height, t);
    const ny = (y - cy) / ry;
    const sample = (Math.acos(THREE.MathUtils.clamp(ny, -1, 1)) * sides) / (2 * Math.PI);
    const j = Math.min(sides / 2 - 1, Math.floor(sample));
    const aw = THREE.MathUtils.lerp(a.widths[j], a.widths[j + 1], sample - j);
    const bw = THREE.MathUtils.lerp(b.widths[j], b.widths[j + 1], sample - j);
    const rz = Math.max(0.005, THREE.MathUtils.lerp(aw, bw, t));
    const radius = Math.hypot(ny, z / rz);
    const dist = (radius - 1) * Math.min(ry, rz);
    return excess > 0 ? Math.hypot(Math.max(0, dist), excess) : dist;
  };
}

function blend(a: number, b: number, radius: number) {
  const h = Math.max(0, radius - Math.abs(a - b)) / radius;
  return Math.min(a, b) - h * h * radius * 0.25;
}

export function bakeHorseSkin(resolution: number) {
  const body = volume(barrel(), 42),
    neck = volume(neckShape(), 30);
  const fore = volume(upperLeg(true).rotateZ(Math.PI / 2), 18);
  const hind = volume(upperLeg(false).rotateZ(Math.PI / 2), 18);
  const lower = volume(cannon().rotateZ(Math.PI / 2), 16);
  const ankle = volume(pastern().rotateZ(Math.PI / 2), 14);
  const material = new THREE.MeshBasicMaterial();
  const mc = new MarchingCubes(resolution, material, false, false, Math.max(32000, 6 * resolution * resolution));
  // At the lower resolution, place samples on the cannon bones' centre lines.
  // A half-voxel offset would otherwise miss the narrowest part of the leg.
  const center = new THREE.Vector3(resolution === 36 ? 0.2 : 0.24, 1.26, 0);
  const size = new THREE.Vector3(1.51, 1.4, 0.55);
  const cos = Math.cos(NECK_ANGLE),
    sin = Math.sin(NECK_ANGLE);
  mc.isolation = 0;
  // The rest pose is bilaterally symmetric. A scalar field per half-width
  // saves the same work for the other flank, and this runs once per app.
  for (let k = 0; k <= resolution / 2; k++) {
    const z = (1 - (2 * k) / resolution) * size.z;
    for (let j = 0; j < resolution; j++) {
      const y = center.y + ((2 * j) / resolution - 1) * size.y;
      for (let i = 0; i < resolution; i++) {
        const x = center.x + ((2 * i) / resolution - 1) * size.x;
        let d = body(x, y, z);
        const nx = x - NECK_ROOT[0],
          ny = y - NECK_ROOT[1];
        d = blend(d, neck(nx * cos + ny * sin, ny * cos - nx * sin, z), 0.19);
        if (y < 1.55) {
          const front = x > 0;
          const dx = x - (front ? LIMBS[2].x : LIMBS[0].x),
            dz = z - Math.abs(front ? LIMBS[2].z : LIMBS[0].z);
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
  raw.dispose();
  mc.geometry.dispose();
  material.dispose();
  g.normalizeNormals();
  const p = g.getAttribute("position");
  const ids: number[] = [],
    weights: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const limb = (x > 0 ? 2 : 0) + (z > 0 ? 1 : 0);
    const leg = 2 + limb * 3;
    const upperInfluence = 1 - THREE.MathUtils.smoothstep(y, 0.92, 1.52);
    const upper = upperInfluence * (1 - THREE.MathUtils.smoothstep(Math.abs(x - LIMBS[limb].x), 0.21, 0.46));
    const lowerInfluence = 1 - THREE.MathUtils.smoothstep(y, 0.54, 0.73);
    const foot = 1 - THREE.MathUtils.smoothstep(y, 0.09, 0.19);
    const neckWeight = THREE.MathUtils.smoothstep((x - NECK_ROOT[0]) * cos + (y - NECK_ROOT[1]) * sin, -0.04, 0.4);
    if (upper > 0) {
      ids.push(0, leg, leg + 1, leg + 2);
      weights.push(
        1 - upper,
        upper * (1 - lowerInfluence),
        upper * lowerInfluence * (1 - foot),
        upper * lowerInfluence * foot
      );
    } else {
      ids.push(0, 1, 0, 0);
      weights.push(1 - neckWeight, neckWeight, 0, 0);
    }
  }
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(ids, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  return g;
}

let fallback: THREE.BufferGeometry | undefined;
let detailed: THREE.BufferGeometry | undefined;
let distant: THREE.BufferGeometry | undefined;
let pending: Promise<void> | undefined;
let horsesUsingFallback = 0;

/** Settles once the authored skin is in place, or is unavailable for now and the
 * procedural one stays in use. Horses built before that switch over by themselves. */
export function loadHorseSkin() {
  pending ??= sculptHorseSkin()
    .then(skins => skins.map(unpackSkin))
    .catch(error => {
      // This thread does the same work, so the picture would never tell that the worker is of no use.
      console.warn("Sculpting the horse on the main thread", error);
      return sculptAuthoredSkins();
    })
    .then(([high, low]) => {
      detailed = high;
      distant = low;
      // The whole field shares them. The distant one takes the worker a quarter of the time, so it comes first.
      for (const skin of [low, high]) {
        const deliver = (built: PackedLevels[]) => built.forEach(levels => setLevels(skin, levels));
        orderLevels(() => [skinMesh(skin)], deliver);
      }
    })
    .catch(() => {
      // The small procedural skin also works if the authored asset is unavailable.
      pending = undefined;
    });
  return pending;
}

/** Call at the end of a scene. The skins wait in memory for the next one. They would keep the old renderer there too,
 * as it listens for the end of every geometry it has drawn, and after a shader warm-up it refers to the whole scene. */
export function releaseHorseSkin() {
  detailed?.dispose();
  distant?.dispose();
}

export function fitSkin(
  body: THREE.Group,
  neck: THREE.Group,
  legs: {
    shoulder: THREE.Group;
    upper: THREE.Group;
    lower: THREE.Group;
    foot: THREE.Group;
    shoe: THREE.Bone;
    load: number;
  }[],
  material: THREE.Material
) {
  loadHorseSkin();
  const usesFallback = !detailed;
  if (usesFallback) {
    fallback ??= prepareSkin(bakeHorseSkin(36));
    horsesUsingFallback++;
  }
  const skin = new THREE.SkinnedMesh(detailed ?? fallback!, material);
  // Keep the indices used by shapeRacehorse. Body and neck occupy 0–1,
  // four three-link chains 2–13, shoulders 14–17, caps 18–21, fetlocks
  // 22–25, the inner crease of each knee and hock 26–29, hamstrings 30–31,
  // and the same four shoe transforms used for the rigid hooves 32–35.
  const joints = [
    body,
    neck,
    ...legs.flatMap(leg => [leg.upper, leg.lower, leg.foot]),
    ...legs.map(leg => leg.shoulder),
  ];
  const bones = joints.map(joint => {
    const bone = new THREE.Bone();
    joint.add(bone);
    return bone;
  });
  // Separate guides carry the skin over the inside and outside of a
  // folded joint. Neither changes the pose of the cannon or the shoe.
  const hingeBones = () =>
    legs.map(({ upper, lower }) => {
      const cap = new THREE.Bone();
      cap.position.copy(lower.position);
      upper.add(cap);
      bones.push(cap);
      return cap;
    });
  const caps = hingeBones();
  const fetlocks = legs.map(({ lower, foot }) => {
    const cap = new THREE.Bone();
    cap.position.copy(foot.position);
    lower.add(cap);
    bones.push(cap);
    return cap;
  });
  const creases = hingeBones();
  const hamstrings = [new THREE.Bone(), new THREE.Bone()];
  hamstrings.forEach((bone, i) => {
    bones[14 + i].add(bone);
    bones.push(bone);
  });
  for (const leg of legs) bones.push(leg.shoe);
  body.add(skin);
  body.updateWorldMatrix(true, true);
  skin.bind(new THREE.Skeleton(bones));
  skin.castShadow = true;
  skin.receiveShadow = true;
  // The animated hind limbs can reach beyond the bounds of the rest pose.
  skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.1, 1.28, 0), 2.2);
  const targets = skin.morphTargetDictionary!;
  return {
    skin,
    setBuild(volume: number, frame: number) {
      skin.morphTargetInfluences![targets.volume] = volume;
      skin.morphTargetInfluences![targets.frame] = frame;
    },
    poseJoints(gallop: number, breath: number) {
      skin.morphTargetInfluences![targets.breath] = breath;
      skin.morphTargetInfluences![targets.neckReach] = neckReach(gallop, neck.rotation.z);
      for (let i = 0; i < caps.length; i++) {
        const { upper, lower, load, foot, shoulder } = legs[i];
        if (LIMBS[i].front) skin.morphTargetInfluences![2 + i] = glideShoulder(bones[14 + i], upper.rotation.z, gallop);
        else {
          glideThigh(bones[14 + i], shoulder.rotation.z, gallop);
          gatherHamstring(hamstrings[i], upper.rotation.z, lower.rotation.z, gallop);
        }
        const roll = rollUpperLeg(
          bones[2 + 3 * i],
          UPPER_LENGTH,
          LIMBS[i].front,
          upper.rotation.z,
          gallop,
          lower.rotation.z
        );
        rollLimbJoint(caps[i], creases[i], UPPER_LENGTH, LIMBS[i].front, roll, lower.rotation.z);
        if (LIMBS[i].front) {
          // Measure the fold between the two skin bones. Each cannon
          // opens independently, well before the foot takes weight.
          skin.morphTargetInfluences![4 + i] = THREE.MathUtils.smoothstep(roll - lower.rotation.z, 0.39, 2.08);
        }
        // The pastern counters body bank and adduction as well as pitch.
        fetlocks[i].quaternion.identity().slerp(foot.quaternion, 0.5);
        skin.morphTargetInfluences![i] =
          gallop * muscleTension(LIMBS[i].front, upper.rotation.z, lower.rotation.z, load);
      }
    },
    setProjectedHeight(pixelHeight: number) {
      if (detailed && distant)
        skin.geometry = pixelHeight < (skin.geometry === distant ? 225 : 188) ? distant : detailed;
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
