import * as THREE from "three";
import { HairSpring } from "./hairSpring";
import { MANE_LOCK_TILES } from "./maneAtlas";

/** Cards beneath the lip of the helmet. The tied style also has a separate
 * bundle emerging from the elastic at the back of the head. */
export function handlerHairGeometry(tied: boolean) {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const fore: number[] = [], side: number[] = [], lift: number[] = [];
  const rows = 6, nape = 58, count = nape + (tied ? 48 : 0);
  for (let lock = 0; lock < count; lock++) {
    const pony = lock >= nape;
    const angle = pony ? (lock - nape) * 2.39996 : 1.18 + 3.92 * lock / (nape - 1);
    const c = Math.cos(angle), s = Math.sin(angle), variation = Math.sin(lock * 37.3);
    const length = (pony ? 0.148 : 0.087 + 0.046 * Math.max(0, -c)) + 0.014 * variation;
    const width = pony ? 0.008 : 0.0095;
    const first = positions.length / 3;
    for (let j = 0; j <= rows; j++) {
      const t = j / rows, free = t ** 1.8;
      const radius = pony ? 0.018 + 0.010 * Math.sin(t * Math.PI) - 0.014 * free :
        0.093 - 0.011 * t + 0.003 * Math.sin(t * Math.PI + lock);
      const cx = pony ? -0.102 - 0.055 * Math.sin(t * Math.PI * 0.78) + c * radius : c * radius - 0.013 * free;
      const cz = s * radius + (pony ? 0.013 * free : variation * 0.003 * t);
      const y = (pony ? 1.589 : 1.628) - 1.437 - length * t;
      for (let k = 0; k < 3; k++) {
        const across = (k - 1) * width * (1 - 0.66 * free);
        positions.push(cx - across * s, y, cz + across * c);
        uvs.push(0.5 + (lock % MANE_LOCK_TILES + 0.04 + 0.46 * k) / (2 * MANE_LOCK_TILES), 1 - t);
        const travel = (pony ? 0.072 : 0.023) * free;
        // Side locks bend mostly along the scalp; the tied ends can swing freely.
        const radial = pony ? 1 : 0.19;
        fore.push(travel * (s*s + radial*c*c), 0, travel * (radial - 1) * s*c);
        side.push(travel * (radial - 1) * s*c, 0, travel * (c*c + radial*s*s));
        lift.push(travel * (pony ? -0.35 : 0.2 * c), travel * 0.43, travel * 0.18 * s);
        if (k < 2 && j < rows) {
          const a = first + 3 * j + k;
          indices.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [fore, side, lift].map(values => new THREE.Float32BufferAttribute(values, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.addGroup(0, indices.length, 0);
  geometry.addGroup(0, indices.length, 1);
  return geometry;
}

export class HandlerHair {
  readonly mesh: THREE.Mesh;
  private readonly fore = new HairSpring();
  private readonly side = new HairSpring();
  private readonly lift = new HairSpring();
  private readonly last = new THREE.Vector3();
  private readonly anchor = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly previousVelocity = new THREE.Vector3();
  private readonly acceleration = new THREE.Vector3();
  private readonly air = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private initialized = false;

  constructor(private readonly head: THREE.Object3D, geometry: THREE.BufferGeometry, materials: THREE.Material[], tied: boolean) {
    this.mesh = new THREE.Mesh(geometry, materials);
    this.mesh.name = "HandlerHair";
    if (tied) this.mesh.scale.set(0.96, 1.60 / 1.72, 0.94);
    this.mesh.receiveShadow = true;
    head.add(this.mesh);
  }

  update(dt: number, windAt: (p: THREE.Vector3) => THREE.Vector3) {
    this.mesh.localToWorld(this.anchor.set(-0.095, 0.16, 0));
    const cut = !this.initialized || dt <= 0 || dt > 0.25 || this.anchor.distanceToSquared(this.last) > 0.5;
    this.initialized = true;
    this.velocity.subVectors(this.anchor, this.last).multiplyScalar(cut ? 0 : 1 / dt);
    this.acceleration.subVectors(this.velocity, this.previousVelocity).multiplyScalar(cut ? 0 : 1 / dt);
    this.last.copy(this.anchor);
    this.previousVelocity.copy(this.velocity);
    this.head.getWorldQuaternion(this.orientation).invert();
    this.air.copy(windAt(this.anchor)).sub(this.velocity).applyQuaternion(this.orientation);
    this.acceleration.applyQuaternion(this.orientation);
    const values = this.mesh.morphTargetInfluences!;
    values[0] = this.fore.advance(Math.tanh(this.air.x * 0.105 - this.acceleration.x * 0.095), 13, dt, cut);
    values[1] = this.side.advance(Math.tanh(this.air.z * 0.105 - this.acceleration.z * 0.095), 14, dt, cut);
    const upward = 0.045 * this.air.length() + 0.15 * this.air.y - 0.20 * this.acceleration.y;
    values[2] = this.lift.advance(Math.tanh(upward), 16, dt, cut);
  }
}
