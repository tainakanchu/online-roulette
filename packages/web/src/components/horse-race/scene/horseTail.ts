import * as THREE from "three";
import { gallopCadence, gallopElevation, gallopPitch } from "./horseGait";

// The dock, switch and feathered ends form one continuous, camera-independent
// surface. Each ring is weighted to the same centreline, including its fringe.
const JOINTS = 11;
const LENGTH = 1.35;
const RINGS = 23;
const SIDES = 42;
const SAMPLE_HZ = 120;
const HISTORY_SIZE = 36;
const BACK = new THREE.Vector3(-1, 0, 0);

function makeSwitch(seed: number) {
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [];
  const flutterSin: number[] = [], flutterCos: number[] = [];
  const joints: number[] = [], weights: number[] = [], indices: number[] = [];
  const seedAngle = (seed % 617) * 0.01;
  // The inner hair stays dense behind the transparent ends of the longer
  // outer locks. Both shells attach inside the rump, without an exposed cap.
  for (const outer of [false, true]) {
    const offset = positions.length / 3;
    for (let row = 0; row <= RINGS; row++) for (let col = 0; col <= SIDES; col++) {
      const u = col / SIDES, t = row / RINGS, phi = u * Math.PI * 2;
      const wave = Math.sin(7 * phi + seedAngle + 0.63 * t) + 0.42 * Math.sin(13 * phi + 2 * t);
      const tip = Math.pow(t, 3);
      const feather = 0.054 + 0.030 * Math.sin(5 * phi + seedAngle) + 0.022 * Math.sin(11 * phi - seedAngle);
      const along = t * (outer ? 1 : 0.91) - tip * feather;
      const radius = 0.062 + 0.064 * THREE.MathUtils.smoothstep(t, 0, 0.29)
        - 0.027 * THREE.MathUtils.smoothstep(t, 0.44, 0.89)
        - 0.043 * THREE.MathUtils.smoothstep(t, 0.77, 1);
      const width = radius * (outer ? 1 : 0.70) * (1 + (outer ? 0.052 : 0.025) * wave);
      const angle = phi + 0.11 * Math.sin(3.6 * t + seedAngle) * t;
      positions.push(-along * LENGTH, Math.cos(angle) * width * 0.82, Math.sin(angle) * width);
      // A few neighbouring locks share their motion. Toward the cut ends,
      // the translucent guard hairs can lag independently of the dense core.
      const fringe = outer ? THREE.MathUtils.smoothstep(t, 0.54, 1) ** 2 : 0;
      const lag = 1.28 * Math.sin(3 * phi + seedAngle) + 0.27 * Math.sin(5 * phi + 1.2 * t);
      flutterSin.push(0.009 * fringe * Math.sin(lag), 0.057 * fringe * Math.cos(lag), 0.030 * fringe * Math.sin(lag + 0.45));
      flutterCos.push(-0.009 * fringe * Math.cos(lag), 0.057 * fringe * Math.sin(lag), -0.030 * fringe * Math.cos(lag + 0.45));
      uvs.push(u, 1 - (outer ? t * t : t * 0.70));
      const shade = (outer ? 0.99 : 0.72) + 0.10 * wave + 0.13 * t;
      colors.push(shade, shade * (1 - 0.025 * t), shade * (1 - 0.055 * t));
      const joint = along * (JOINTS - 1), a = Math.min(Math.floor(joint), JOINTS - 2);
      joints.push(a, a + 1, 0, 0);
      weights.push(1 - (joint - a), joint - a, 0, 0);
      if (row < RINGS && col < SIDES) {
        const v = offset + row * (SIDES + 1) + col, w = v + SIDES + 1;
        indices.push(v, w, v + 1, v + 1, w, w + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(flutterSin, 3), new THREE.Float32BufferAttribute(flutterCos, 3)];
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Average the normal on the UV seam without joining the different UVs.
  const normals = geometry.getAttribute("normal"), n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let row = 0; row < 2 * (RINGS + 1); row++) {
    const a = row * (SIDES + 1), b = a + SIDES;
    n.fromBufferAttribute(normals, a).add(m.fromBufferAttribute(normals, b)).normalize();
    normals.setXYZ(a, n.x, n.y, n.z); normals.setXYZ(b, n.x, n.y, n.z);
  }
  return geometry;
}

export class HorseTail {
  readonly mesh: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  private readonly bones: THREE.Bone[] = [];
  private readonly pitch = new Float32Array(JOINTS);
  private readonly yaw = new Float32Array(JOINTS);
  private readonly direction = new THREE.Vector3();
  private readonly previous = new THREE.Quaternion();
  private readonly orientation = new THREE.Quaternion();
  private readonly offset: number;
  private draft = 0;
  private crosswind = 0;
  private initialized = false;
  private readonly heaveHistory = new Float32Array(HISTORY_SIZE);
  private newest = 0;
  private remainder = 0;
  private lastHeave = 0;

  constructor(private readonly seed: number, color: string, map: THREE.Texture) {
    this.offset = (seed % 503) * 0.043;
    const material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color).lerp(new THREE.Color("#7c6c62"), 0.31),
      vertexColors: true, map, roughness: 0.74, specularIntensity: 0.21,
      sheen: 0.22, sheenRoughness: 0.80,
      sheenColor: new THREE.Color(color).lerp(new THREE.Color("#8b7967"), 0.32),
      alphaTest: 0.32, alphaToCoverage: true,
    });
    this.mesh = new THREE.SkinnedMesh(makeSwitch(seed), material);
    for (let i = 0; i < JOINTS; i++) {
      const joint = new THREE.Bone();
      if (i === 0) this.mesh.add(joint);
      else {
        joint.position.x = -LENGTH / (JOINTS - 1);
        this.bones[i - 1].add(joint);
      }
      this.bones.push(joint);
    }
    this.mesh.bind(new THREE.Skeleton(this.bones));
    this.mesh.name = "Horse tail";
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.55, -0.53, 0), 0.94);
    // Embed the first part of the dock under the croup in every gait.
    this.mesh.position.set(-0.925, 1.635, 0);
    this.update(0, 0, 0, 0);
  }

  setWind(world: THREE.Vector3, heading: number) {
    const c = Math.cos(heading), s = Math.sin(heading);
    this.draft = -(world.x * c - world.z * s);
    this.crosswind = world.x * s + world.z * c;
  }

  /** Sample the rise and fall of the actual tail attachment at fixed time
   * intervals. The same stored movement reaches each joint a little later. */
  private recordHeave(height: number, dt: number, cut: boolean) {
    if (cut || !this.initialized || dt >= HISTORY_SIZE / SAMPLE_HZ) {
      this.heaveHistory.fill(height);
      this.remainder = 0;
    } else if (dt > 0) {
      const span = this.remainder + dt;
      const samples = Math.floor(span * SAMPLE_HZ);
      for (let k = 1; k <= samples; k++) {
        this.newest = (this.newest + 1) % HISTORY_SIZE;
        const fraction = (k / SAMPLE_HZ - this.remainder) / dt;
        this.heaveHistory[this.newest] = THREE.MathUtils.lerp(this.lastHeave, height, fraction);
      }
      this.remainder = span - samples / SAMPLE_HZ;
    }
    this.lastHeave = height;
  }

  private delayedHeave(seconds: number) {
    if (seconds <= this.remainder) {
      return THREE.MathUtils.lerp(this.lastHeave, this.heaveHistory[this.newest], seconds / Math.max(1e-8, this.remainder));
    }
    const age = (seconds - this.remainder) * SAMPLE_HZ;
    const i = Math.floor(age), a = (this.newest + HISTORY_SIZE - i) % HISTORY_SIZE;
    return THREE.MathUtils.lerp(this.heaveHistory[a], this.heaveHistory[(a + HISTORY_SIZE - 1) % HISTORY_SIZE], age - i);
  }

  attachmentHeight(elevation: number, pitch: number) {
    const dock = this.mesh.position;
    return elevation + dock.x * Math.sin(pitch) + dock.y * (Math.cos(pitch) - 1);
  }

  private strideHeight(phase: number, speedFraction: number) {
    return this.attachmentHeight(gallopElevation(phase, speedFraction), gallopPitch(phase, speedFraction));
  }

  update(dt: number, speed: number, phase: number, time: number, cut = false, croupHeight?: number) {
    const gallop = THREE.MathUtils.smoothstep(speed, 2.2, 16);
    const air = THREE.MathUtils.clamp(gallop + this.draft * 0.011, 0, 1);
    const speedFraction = THREE.MathUtils.clamp(speed / 16, 0, 1);
    const heave = croupHeight ?? this.strideHeight(phase, speedFraction);
    this.recordHeave(heave, Math.max(0, dt), cut);
    if (cut && gallop > 0) {
      // A replay may seek straight from a halted result pose into a gallop.
      // Restore the preceding fraction of this stride before drawing its tip.
      const rate = gallopCadence(speedFraction, this.seed) * Math.PI * 2;
      const rest = heave - this.strideHeight(phase, speedFraction);
      for (let age = 1; age < HISTORY_SIZE; age++) {
        this.heaveHistory[(this.newest + HISTORY_SIZE - age) % HISTORY_SIZE] =
          rest + this.strideHeight(phase - rate * age / SAMPLE_HZ, speedFraction);
      }
    }
    const travelTime = 0.175 - 0.018 * air + 0.008 * Math.sin(this.offset);
    const excitation = gallop * (1.35 + 0.10 * Math.sin(this.offset));
    const side = Math.tanh(this.crosswind * 0.067) * (0.24 - gallop * 0.09);
    const swish = Math.max(0, Math.sin(time * 0.62 + this.offset)) ** 6 * Math.sin(time * 2.3 + this.offset);
    const fringePhase = phase - 1.9 + 0.38 * Math.sin(time * 1.9 + this.offset) + 0.18 * side;
    const fringe = this.mesh.morphTargetInfluences!;
    fringe[0] = gallop * Math.sin(fringePhase);
    fringe[1] = gallop * Math.cos(fringePhase);
    let currentHeave = heave;
    this.previous.identity();
    for (let i = 0; i < JOINTS; i++) {
      const t = i / (JOINTS - 1);
      // The short dock points rearward. Hair below it hangs close to the
      // hocks at a walk and streams out under the relative wind at a gallop.
      const fall = 1 - Math.exp(-t * 8);
      const walkPitch = 0.35 + 1.22 * fall;
      const arch = Math.exp(-(((t - 0.46) / 0.32) ** 2));
      const freeEnd = THREE.MathUtils.smoothstep(t, 0.68, 1);
      const runPitch = 0.43 - 0.53 * arch + 0.17 * t * t - 0.32 * freeEnd;
      const walk = 0.016 * (1 - gallop) * t * Math.sin(phase - 4.2 * t + this.offset);
      const aim = THREE.MathUtils.lerp(walkPitch, runPitch, air) + walk;
      const sway = t * (side + (1 - gallop) * (0.055 * Math.sin(phase * 0.5 - 2.8 * t) + 0.22 * swish));
      // Successive hind-leg push-offs carry the free end across the hocks.
      // Accumulate this transverse motion downstream of the short dock.
      const lateral = gallop * Math.sin(t * 1.5) * (0.14 * Math.sin(phase * 0.5 - 1.9 * t + this.offset)
        + 0.045 * Math.sin(phase - 2.1 * t + this.offset * 0.3));
      // Leave the root fixed to the rump. Inertia increases smoothly towards
      // the tip, independent of camera cuts, world position and physics loading.
      const blend = this.initialized && !cut ? -Math.expm1(-dt / (0.065 + 0.175 * t)) : 1;
      this.pitch[i] += (aim - this.pitch[i]) * blend;
      this.yaw[i] += (sway - this.yaw[i]) * blend;
      // A passing wave has a displacement, not a succession of independent
      // angular oscillations. Take its slope across this fixed-length segment.
      // A rising croup thus lifts the dock first while the switch still trails.
      const nextT = (i + 1) / (JOINTS - 1);
      const lag = travelTime * nextT * (0.70 + 0.30 * nextT);
      const nextHeave = this.delayedHeave(lag);
      const slope = THREE.MathUtils.clamp((currentHeave - nextHeave) * excitation * (1 + 0.47 * freeEnd) * (JOINTS - 1) / LENGTH, -0.64, 0.64);
      currentHeave = nextHeave;
      const pitch = this.pitch[i] + slope, yaw = this.yaw[i] + lateral, spread = Math.cos(yaw);
      this.direction.set(-Math.cos(pitch) * spread, -Math.sin(pitch) * spread, Math.sin(yaw));
      this.orientation.setFromUnitVectors(BACK, this.direction);
      this.bones[i].quaternion.copy(this.previous).invert().multiply(this.orientation);
      this.previous.copy(this.orientation);
    }
    this.initialized = true;
  }

  dispose() {
    this.mesh.skeleton.dispose();
    this.mesh.material.dispose();
  }
}
