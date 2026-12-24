import * as THREE from "three";
import { fitCoatUV } from "./coatProjection";
import { addBuildTargets } from "./horseBuild";
import { refineLimbJoints, shapeRacehorse } from "./horseMuscles";
import { loadModel } from "./models";
import { measureNeck, reinProfile } from "./neckSurface";
import { pollProfile, samplePoll } from "./pollProfile";

// The sculpt depends on nothing but the authored mesh, so it can run in a
// worker (horseSkin.worker.ts). Pack only what the main thread needs to
// put the same geometry together again.

export function prepareSkin(geometry: THREE.BufferGeometry) {
  return addBuildTargets(fitCoatUV(shapeRacehorse(geometry)));
}

/** The close and the distant skin, in this order. */
export async function sculptAuthoredSkins() {
  const { scene } = await loadModel("thoroughbred.glb");
  const [high, low] = ["Thoroughbred", "ThoroughbredLOD"].map(
    name => (scene.getObjectByName(name) as THREE.Mesh).geometry
  );
  refineLimbJoints(high);
  return [prepareSkin(high), prepareSkin(low)];
}

type PackedAttribute = Pick<THREE.BufferAttribute, "name" | "array" | "itemSize" | "normalized">;
type PackedAttributes<T> = [key: string, attribute: T][];
export interface PackedSkin {
  index: PackedAttribute;
  attributes: PackedAttributes<PackedAttribute>;
  morphs: PackedAttributes<PackedAttribute[]>;
  // Typed, like all numbers from a worker. V8 clones a plain array into its slowest format, and the first one that went
  // through Vector3.fromArray() would put the elements of every matrix in the scene into that format too.
  box: Float64Array;
  sphere: Float64Array;
  poll: Uint8Array<ArrayBuffer>;
  neck: Float32Array;
}

function pack(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): PackedAttribute {
  // Its array would hold the neighbouring attributes too. Let the page sculpt such a model by itself.
  if (attribute instanceof THREE.InterleavedBufferAttribute) throw new TypeError("Interleaved horse skin");
  const { name, array, itemSize, normalized } = attribute;
  return { name, array, itemSize, normalized };
}
const unpack = ({ name, array, itemSize, normalized }: PackedAttribute) =>
  Object.assign(new THREE.BufferAttribute(array, itemSize, normalized), { name });

export function packSkin(geometry: THREE.BufferGeometry): PackedSkin {
  const { min, max } = geometry.boundingBox!;
  const { center, radius } = geometry.boundingSphere!;
  return {
    index: pack(geometry.index!),
    attributes: Object.entries(geometry.attributes).map(([key, attribute]) => [key, pack(attribute)]),
    morphs: Object.entries(geometry.morphAttributes).map(([key, targets]) => [key, targets!.map(pack)]),
    box: Float64Array.of(...min.toArray(), ...max.toArray()),
    sphere: Float64Array.of(...center.toArray(), radius),
    poll: samplePoll(geometry),
    neck: measureNeck(geometry),
  };
}

/** The buffers behind a packed skin, to be moved to the page instead of copied. */
export function packedBuffers({ index, attributes, morphs, poll, neck }: PackedSkin) {
  const packed = [index, ...attributes.map(([, attribute]) => attribute), ...morphs.flatMap(([, targets]) => targets)];
  const arrays = [poll, neck, ...packed.map(({ array }) => array)];
  return [...new Set(arrays.map(({ buffer }) => buffer as ArrayBuffer))];
}

export function unpackSkin(packed: PackedSkin) {
  const geometry = new THREE.BufferGeometry().setIndex(unpack(packed.index));
  for (const [key, attribute] of packed.attributes) geometry.setAttribute(key, unpack(attribute));
  for (const [key, targets] of packed.morphs)
    geometry.morphAttributes[key as keyof typeof geometry.morphAttributes] = targets.map(unpack);
  geometry.morphTargetsRelative = true;
  const { box, sphere } = packed;
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3().fromArray(box), new THREE.Vector3().fromArray(box, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(sphere), sphere[3]);
  // Hand over the profiles as well, or the first close-up and the first distant view would stop to sample them.
  pollProfile(geometry, packed.poll);
  reinProfile(geometry, packed.neck);
  return geometry;
}
