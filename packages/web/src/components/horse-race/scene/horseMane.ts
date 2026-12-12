import * as THREE from "three";
import { HEAD_SECTIONS, NECK_SECTIONS, maneLocks } from "./horseAnatomy";

const STEP = 1 / 60;
const SEGMENTS = 4;
const ROWS = 2 * SEGMENTS;

// Sample the actual head/neck sections once. Contact queries then cost the
// same for every lock, even when the whole field is galloping.
class HairCollider {
  private readonly rings: { mid: number; invY: number; invZ: number }[] = [];
  private readonly min: number;
  private readonly scale: number;

  constructor(profile: typeof NECK_SECTIONS) {
    this.min = profile[0][0];
    this.scale = 256 / (profile[profile.length - 1][0] - this.min);
    let j = 1;
    for (let i = 0; i <= 256; i++) {
      const x = this.min + i / this.scale;
      while (j < profile.length - 1 && x > profile[j][0]) j++;
      const a = profile[j - 1], b = profile[j];
      const t = (x - a[0]) / (b[0] - a[0]);
      const top = THREE.MathUtils.lerp(a[1], b[1], t), bottom = THREE.MathUtils.lerp(a[2], b[2], t);
      this.rings.push({ mid: (top + bottom) / 2, invY: 1 / ((top - bottom) / 2 + 0.007),
        invZ: 1 / (THREE.MathUtils.lerp(a[3], b[3], t) + 0.009) });
    }
  }

  project(p: THREE.Vector3) {
    const ring = this.rings[Math.round((p.x - this.min) * this.scale)];
    if (!ring) return false;
    const dy = p.y - ring.mid;
    const d = (dy * ring.invY) ** 2 + (p.z * ring.invZ) ** 2;
    if (d >= 1) return false;
    const k = 1 / Math.sqrt(Math.max(d, 1e-12));
    p.y = d < 1e-12 ? ring.mid + 1 / ring.invY : ring.mid + dy * k;
    p.z *= k;
    return true;
  }
}

const neckCollider = new HairCollider(NECK_SECTIONS), headCollider = new HairCollider(HEAD_SECTIONS);

interface Particle {
  rest: THREE.Vector3;
  position: THREE.Vector3;
  previous: THREE.Vector3;
  segment: THREE.Vector3;
  length: number;
  direction: THREE.Vector3;
  minForward: number;
  maxLateral: number;
}

interface Strand {
  first: number;
  stride: number;
  width: number;
  exposure: number;
  layerGroup: number;
  particles: Particle[];
}

interface RiderContact {
  parent: THREE.Object3D;
  center: THREE.Vector3;
  radius: number;
}

class StrandMesh {
  readonly mesh: THREE.Mesh;
  readonly pose = new THREE.Matrix4();
  readonly otherPose = new THREE.Matrix4();
  private readonly rest: THREE.BufferAttribute;
  private readonly normals: THREE.BufferAttribute;
  private readonly strands: Strand[] = [];
  private readonly distantStrands: Strand[] = [];
  private readonly followers: { strand: Strand; guide: Strand }[] = [];
  private active = this.strands;
  private readonly nearCount: number;
  private readonly farCount: number;
  private readonly lastPose = new THREE.Matrix4();
  private readonly deltaPose = new THREE.Matrix4();
  private readonly inversePose = new THREE.Matrix4();
  private readonly toOther = new THREE.Matrix4();
  private readonly fromOther = new THREE.Matrix4();
  private readonly contacts: THREE.Sphere[] = [];
  private readonly riderToLocal = new THREE.Matrix4();
  private readonly contactPose = new THREE.Matrix4();
  private readonly localGravity = new THREE.Vector3();
  private readonly force = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly restCenter = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();

  constructor(material: THREE.Material | THREE.Material[], private readonly forelock: boolean, seed: number) {
    const { geometry, strips, nearCount, farCount } = maneLocks(forelock, seed);
    this.nearCount = nearCount;
    this.farCount = farCount;
    const position = geometry.getAttribute("position") as THREE.BufferAttribute;
    const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
    this.rest = position.clone();
    this.normals = normal.clone();
    position.setUsage(THREE.DynamicDrawUsage);
    normal.setUsage(THREE.DynamicDrawUsage);
    for (const strip of strips) {
      const stride = strip.across + 1;
      // Each tuft has its own spine. The continuous undercoat needs a spine
      // at every column, otherwise one anchor would drag the whole sheet.
      const columns = strip.undercoat ? stride : 1;
      for (let col = 0; col < columns; col++) {
        const first = strip.first + col, width = strip.undercoat ? 1 : stride;
        const particles: Particle[] = [];
        for (let j = 0; j <= SEGMENTS; j++) {
          const rest = new THREE.Vector3().fromBufferAttribute(position, first + j * 2 * stride + (width >> 1));
          const segment = j ? rest.clone().sub(particles[j - 1].rest) : new THREE.Vector3();
          const length = segment.length();
          // A lock can fan out at the tip. Near the crest its neighbours and
          // the stiffness of the short hairs restrict how far it can fold.
          const maxAngle = strip.undercoat ? 0.10 + 0.08 * j : (forelock ? 0.12 + 0.12 * j : 0.16 + 0.20 * j);
          particles.push({ rest, position: rest.clone(), previous: rest.clone(), segment, length,
            direction: segment.clone().normalize(), minForward: length * Math.cos(maxAngle), maxLateral: length * Math.sin(maxAngle) });
        }
        const strand = { first, stride, width, particles, layerGroup: strip.side * (strip.undercoat ? 4 : 1 + strip.layer),
          exposure: strip.undercoat ? 0.25 : 0.55 + 0.23 * strip.layer };
        this.strands.push(strand);
        const visibleAtDistance = strip.distantColumns.includes(col);
        if (visibleAtDistance) this.distantStrands.push(strand);
      }
    }
    for (const strand of this.strands) {
      if (this.distantStrands.includes(strand)) continue;
      const candidates = this.distantStrands.filter(s => s.layerGroup === strand.layerGroup);
      const root = strand.particles[0].rest;
      const guide = candidates.reduce((a, b) => root.distanceToSquared(a.particles[0].rest) < root.distanceToSquared(b.particles[0].rest) ? a : b);
      this.followers.push({ strand, guide });
    }
    if (Array.isArray(material)) material.forEach((_, i) => geometry.addGroup(0, geometry.index!.count, i));
    geometry.computeBoundingSphere();
    geometry.boundingSphere!.radius += 0.6;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;
  }

  setDetail(near: boolean) {
    const active = near ? this.strands : this.distantStrands;
    if (this.active === active) return false;
    this.active = active;
    this.mesh.geometry.setDrawRange(near ? 0 : this.nearCount, near ? this.nearCount : this.farCount);
    // On a cut to a close-up, recover displacement and velocity from a
    // neighbouring live lock on the same side and layer of the parting.
    if (near) for (const { strand, guide } of this.followers) {
      for (let i = 1; i <= SEGMENTS; i++) {
        const p = strand.particles[i], g = guide.particles[i];
        const scale = THREE.MathUtils.clamp(p.length / Math.max(1e-8, g.length), 0.5, 2);
        p.position.subVectors(g.position, g.rest).multiplyScalar(scale).add(p.rest);
        p.previous.subVectors(g.previous, g.rest).multiplyScalar(scale).add(p.rest);
      }
    }
    return true;
  }

  reset() {
    this.lastPose.copy(this.pose);
    for (const { particles } of this.strands) for (const p of particles) {
      p.position.copy(p.rest);
      p.previous.copy(p.rest);
    }
  }

  prepare(air: THREE.Vector3, contacts: readonly RiderContact[], rootInverse: THREE.Matrix4) {
    this.inversePose.copy(this.pose).invert();
    this.deltaPose.multiplyMatrices(this.inversePose, this.lastPose);
    this.lastPose.copy(this.pose);
    this.toOther.copy(this.otherPose).invert().multiply(this.pose);
    this.fromOther.copy(this.toOther).invert();
    // Rotate free-stream acceleration into the moving attachment frame.
    this.force.copy(air).applyQuaternion(this.rotation.setFromRotationMatrix(this.inversePose));
    this.riderToLocal.multiplyMatrices(this.inversePose, rootInverse);
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i], s = this.contacts[i] ??= new THREE.Sphere();
      this.contactPose.multiplyMatrices(this.riderToLocal, c.parent.matrixWorld);
      s.center.copy(c.center).applyMatrix4(this.contactPose);
      s.radius = c.radius * this.contactPose.getMaxScaleOnAxis();
    }
    this.contacts.length = contacts.length;
  }

  private collide(p: THREE.Vector3) {
    const own = this.forelock ? headCollider : neckCollider;
    let hit = own.project(p);
    if (this.forelock || p.x > 0.68) {
      const other = this.forelock ? neckCollider : headCollider;
      const test = this.scratch.copy(p).applyMatrix4(this.toOther);
      if (other.project(test)) {
        p.copy(test).applyMatrix4(this.fromOther);
        hit = true;
      }
    }
    for (const sphere of this.contacts) {
      const distanceSq = p.distanceToSquared(sphere.center);
      if (distanceSq < sphere.radius ** 2) {
        hit = true;
        if (distanceSq < 1e-12) p.copy(sphere.center).y += sphere.radius;
        else p.sub(sphere.center).multiplyScalar(sphere.radius / Math.sqrt(distanceSq)).add(sphere.center);
      }
    }
    return hit;
  }

  step(gravity: THREE.Vector3) {
    const g = this.localGravity.copy(gravity).applyQuaternion(this.rotation.setFromRotationMatrix(this.inversePose));
    for (const { particles, exposure } of this.active) {
      for (let j = 1; j <= SEGMENTS; j++) {
        const p = particles[j], parent = particles[j - 1].position;
        const predicted = this.axis.copy(p.position).sub(p.previous).multiplyScalar(0.90).add(p.position);
        p.previous.copy(p.position).applyMatrix4(this.deltaPose);
        predicted.applyMatrix4(this.deltaPose).addScaledVector(g, STEP * STEP)
          .addScaledVector(this.force, STEP * STEP * exposure);
        // Elastic bending favours the groomed segment direction. Length is a
        // separate constraint, so force cannot stretch a lock like a spring.
        const bend = (this.forelock ? 780 : 320) * (1.4 - 0.19 * j) / exposure;
        predicted.lerp(this.tangent.copy(parent).add(p.segment), Math.min(0.65, bend * STEP * STEP));
        for (let pass = 0; pass < 2; pass++) {
          predicted.sub(parent);
          const distance = predicted.length();
          if (distance < 1e-8) predicted.copy(p.segment);
          else predicted.multiplyScalar(p.length / distance);
          const forward = predicted.dot(p.direction);
          const beyondBendLimit = forward < p.minForward;
          if (beyondBendLimit) {
            predicted.addScaledVector(p.direction, -forward);
            const foldedBack = predicted.lengthSq() < 1e-14;
            if (foldedBack) predicted.copy(p.segment);
            else predicted.setLength(p.maxLateral).addScaledVector(p.direction, p.minForward);
          }
          predicted.add(parent);
          const hit = this.collide(predicted);
          if (!hit) break;
        }
        p.position.copy(predicted);
      }
    }
  }

  writeMesh() {
    const position = this.mesh.geometry.getAttribute("position"), normal = this.mesh.geometry.getAttribute("normal");
    for (const { first, stride, width, particles } of this.active) {
      for (let row = 1; row <= ROWS; row++) {
        const j = Math.min(SEGMENTS - 1, row >> 1), t = row / 2 - j;
        const a = particles[j], b = particles[j + 1];
        this.center.lerpVectors(a.position, b.position, t);
        this.restCenter.lerpVectors(a.rest, b.rest, t);
        const dir = this.axis.subVectors(b.position, a.position).normalize();
        this.rotation.setFromUnitVectors(b.direction, dir);
        for (let rib = 0; rib < width; rib++) {
          const i = first + row * stride + rib;
          const v = this.scratch.fromBufferAttribute(this.rest, i).sub(this.restCenter).applyQuaternion(this.rotation).add(this.center);
          position.setXYZ(i, v.x, v.y, v.z);
          v.fromBufferAttribute(this.normals, i).applyQuaternion(this.rotation);
          normal.setXYZ(i, v.x, v.y, v.z);
        }
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
}

const gravity = new THREE.Vector3(0, -9.81, 0);

export class HorseMane {
  readonly neck: THREE.Mesh;
  readonly forelock: THREE.Mesh;
  private readonly locks: StrandMesh[];
  private readonly rootInverse = new THREE.Matrix4();
  private readonly air = new THREE.Vector3();
  private readonly contacts: RiderContact[] = [];
  private rider?: THREE.Object3D;
  private remainder = 0;
  private initialized = false;
  private readonly rotations = [new THREE.Quaternion(), new THREE.Quaternion()];
  private readonly origins = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly lastRotations = [new THREE.Quaternion(), new THREE.Quaternion()];
  private readonly lastOrigins = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly origin = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly unitScale = new THREE.Vector3(1, 1, 1);
  private simulatedSpeed = 0;
  private near = true;

  constructor(material: THREE.Material | THREE.Material[], seed = 0) {
    this.locks = [new StrandMesh(material, false, seed), new StrandMesh(material, true, seed + 1)];
    [this.neck, this.forelock] = this.locks.map(l => l.mesh);
  }

  setProjectedHeight(pixels: number) {
    this.near = pixels >= (this.near ? 380 : 440);
  }

  bindRider(rider: THREE.Object3D, upperBody: THREE.Object3D, cropHand: THREE.Object3D) {
    this.rider = rider;
    this.contacts.length = 0;
    this.contacts.push(
      { parent: upperBody, center: new THREE.Vector3(0.20, 0.34, 0), radius: 0.19 },
      { parent: upperBody, center: new THREE.Vector3(0.58, 0.16, -0.19), radius: 0.052 },
      { parent: cropHand, center: new THREE.Vector3(0.58, 0.16, 0.19), radius: 0.052 });
  }

  update(dt: number, speed: number, wind: THREE.Vector3, horse: THREE.Object3D, cut = false) {
    horse.updateWorldMatrix(true, false);
    this.rootInverse.copy(horse.matrixWorld).invert();
    const reset = cut || !this.initialized || dt >= 0.25;
    const contacts = this.rider?.visible ? this.contacts : [];
    let changedDetail = false;
    for (const c of contacts) c.parent.updateWorldMatrix(true, false);
    for (let i = 0; i < this.locks.length; i++) {
      const l = this.locks[i];
      changedDetail = l.setDetail(this.near) || changedDetail;
      l.mesh.updateWorldMatrix(true, false);
      l.pose.multiplyMatrices(this.rootInverse, l.mesh.matrixWorld);
      this.origins[i].setFromMatrixPosition(l.pose);
      this.rotations[i].setFromRotationMatrix(l.pose);
      if (reset) l.reset();
    }
    const elapsed = reset ? 0 : Math.max(0, dt);
    const span = this.remainder + elapsed;
    const steps = reset ? 1 : Math.floor((span + 1e-9) / STEP);
    const accel = reset || steps === 0 ? 0 : THREE.MathUtils.clamp((speed - this.simulatedSpeed) / span, -20, 20);
    this.air.copy(wind);
    this.air.x -= speed;
    this.air.multiplyScalar(2.6).x -= accel;
    for (let n = 0; n < steps; n++) {
      const t = reset ? 1 : Math.min(1, ((n + 1) * STEP - this.remainder) / elapsed);
      for (let i = 0; i < this.locks.length; i++) {
        this.origin.lerpVectors(this.lastOrigins[i], this.origins[i], t);
        this.rotation.slerpQuaternions(this.lastRotations[i], this.rotations[i], t);
        this.locks[i].pose.compose(this.origin, this.rotation, this.unitScale);
      }
      for (let i = 0; i < this.locks.length; i++) {
        const l = this.locks[i];
        l.otherPose.copy(this.locks[1 - i].pose);
        l.prepare(this.air, contacts, this.rootInverse);
        // A seek can start in the middle of a gallop. Settle the locks into
        // that airflow at the new pose without carrying velocity across the cut.
        const iterations = reset ? (speed > 4 ? 12 : 1) : 1;
        for (let pass = 0; pass < iterations; pass++) l.step(gravity);
      }
    }
    if (steps || changedDetail) for (const l of this.locks) l.writeMesh();
    this.remainder = reset ? 0 : Math.max(0, span - steps * STEP);
    if (steps) this.simulatedSpeed = speed;
    for (let i = 0; i < this.locks.length; i++) {
      this.lastOrigins[i].copy(this.origins[i]);
      this.lastRotations[i].copy(this.rotations[i]);
    }
    this.initialized = true;
  }
}
