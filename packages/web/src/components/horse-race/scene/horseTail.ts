import * as THREE from "three";
import { gallopCadence, gallopElevation, gallopPitch } from "./horseGait";
import { HairSpring } from "./hairSpring";
import { MANE_LOCK_TILES } from "./maneAtlas";

// The dense dock and the loose hair share one articulated centreline.
const JOINTS = 11;
const LENGTH = 1.35;
const RINGS = 23;
const SIDES = 42;
const SAMPLE_HZ = 120;
const HISTORY_SIZE = 36;
const BACK = new THREE.Vector3(-1, 0, 0);

function makeSwitch(seed: number) {
  const positions: number[] = [], uvs: number[] = [], atlasUvs: number[] = [], indices: number[] = [];
  const flutterSin: number[] = [], flutterCos: number[] = [], fan: number[] = [];
  const joints: number[] = [], weights: number[] = [];
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  function vertex(along: number, angle: number, radius: number, across: number,
    u: number, v: number, atlasU: number, phase: number, loose: number, windLift = 0) {
    const c = Math.cos(angle), s = Math.sin(angle);
    positions.push(-along * LENGTH, radius * c * 0.90 - across * s, radius * s + across * c);
    uvs.push(u, v);
    const t = 1 - v;
    atlasUvs.push(atlasU, loose > 0 ? 1 - t * t : v);
    const joint = along * (JOINTS - 1), a = Math.min(Math.floor(joint), JOINTS - 2);
    joints.push(a, a + 1, 0, 0);
    weights.push(1 - (joint - a), joint - a, 0, 0);
    // Spread is radial in the rest pose so the whole fan travels with the bones.
    const free = loose * THREE.MathUtils.smoothstep(along, 0.18, 1) ** 1.5;
    fan.push(0, windLift * c * 0.90 + free * (0.047 * c - 0.068), windLift * s + free * 0.067 * s);
    flutterSin.push(0, free * 0.050 * Math.sin(phase), free * 0.059 * Math.cos(phase));
    flutterCos.push(0, free * 0.050 * Math.cos(phase), -free * 0.059 * Math.sin(phase));
  }

  function stripIndices(base: number, rows: number, across: number) {
    for (let row = 0; row < rows; row++) for (let col = 0; col < across; col++) {
      const v = base + row * (across + 1) + col, next = v + across + 1;
      indices.push(v, next, v + 1, v + 1, next, next + 1);
    }
  }

  // Only the dock and centre need a closed surface. The switch tapers away
  // inside the surrounding locks so its end never cuts across their silhouette.
  for (let j = 0; j <= RINGS; j++) for (let i = 0; i <= SIDES; i++) {
    const t = j / RINGS, u = i / SIDES, angle = u * 2 * Math.PI;
    const radius = 0.050 + 0.043 * Math.sin(Math.PI * t) - 0.038 * t ** 3;
    vertex(t * 0.86, angle, radius, 0, u, 1 - t, 0.001 + 0.498 * u, 0, 0);
  }
  stripIndices(0, RINGS, SIDES);

  const rows = 12, ribs = 2, halfAtlas = MANE_LOCK_TILES / 2;
  for (const outer of [false, true]) {
    const count = outer ? 46 : 66;
    for (let i = 0; i < count; i++) {
      const phi = (i + 0.6 * random()) * 2 * Math.PI / count;
      const parting = 7 * phi + seed * 0.02;
      const phase = 1.8 * Math.sin(3 * phi + seed * 0.02) + 0.7 * Math.cos(parting) + 0.6 * random();
      const start = random() * 0.08, end = (outer ? 0.83 : 0.76) + (outer ? 0.17 : 0.21) * random();
      const curl = 0.027 + 0.041 * random();
      const width = (outer ? 0.026 : 0.037) * (0.8 + 0.4 * random());
      const flyaway = outer && i % 3 !== 0;
      const tile = Math.floor(random() * halfAtlas) + (flyaway ? halfAtlas : 0);
      const base = positions.length / 3;
      for (let j = 0; j <= rows; j++) {
        const t = j / rows, along = start + (end - start) * t;
        const bend = Math.sin(4.3 * t + phase);
        const envelope = THREE.MathUtils.smoothstep(t, 0, 0.43);
        // Adjacent hairs gather into locks as they leave the dock. Slightly
        // different twist and radius keep their overlapping surfaces visible.
        const groove = parting + 1.8 * t + 0.35 * bend;
        const angle = phi + 0.11 * bend + t * (0.19 * Math.sin(phase) - 0.10 * Math.sin(groove));
        const radius = 0.045 + envelope * ((flyaway ? 0.087 : 0.063) + 0.018 * Math.cos(groove) + curl * bend * t) - 0.057 * t ** 2;
        const windLift = outer ? envelope * (0.035 - 0.013 * t) : 0;
        for (let k = 0; k <= ribs; k++) {
          const rib = k - 1;
          const cup = (1 - rib * rib) * 0.008 * Math.sin(t * Math.PI);
          const across = rib * width * (0.67 + 0.54 * envelope - 0.79 * t ** 3);
          vertex(along, angle, radius + cup - windLift, across, k / ribs, 1 - t,
            0.5 + (tile + 0.5 + 0.49 * rib) / (2 * MANE_LOCK_TILES), phase + 1.4 * t, flyaway ? 1 : 0.52, windLift);
        }
      }
      stripIndices(base, rows, ribs);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(atlasUvs, 2));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [flutterSin, flutterCos, fan].map(values => new THREE.Float32BufferAttribute(values, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.addGroup(0, indices.length, 0);
  geometry.addGroup(0, indices.length, 1);
  return geometry;
}

export class HorseTail {
  readonly mesh: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material[]>;
  private readonly bones: THREE.Bone[] = [];
  private readonly pitch = Array.from({ length: JOINTS }, () => new HairSpring());
  private readonly yaw = Array.from({ length: JOINTS }, () => new HairSpring());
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

  constructor(private readonly seed: number, hair: THREE.Material[], atlas: THREE.Texture) {
    this.offset = (seed % 503) * 0.043;
    this.mesh = new THREE.SkinnedMesh(makeSwitch(seed), hair);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaMap: atlas, alphaTest: 0.45, side: THREE.DoubleSide });
    depth.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <alphamap_fragment>",
        THREE.ShaderChunk.alphamap_fragment.replace(".g;", ".r;"));
    };
    this.mesh.customDepthMaterial = depth;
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
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.55, -0.48, 0), 1.25);
    // Embed the first part of the dock under the croup in every gait.
    this.mesh.position.set(-0.915, 1.66, 0);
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
    const reset = cut || !this.initialized || dt >= HISTORY_SIZE / SAMPLE_HZ;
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
    fringe[2] = air;
    let currentHeave = heave;
    this.previous.identity();
    for (let i = 0; i < JOINTS; i++) {
      const t = i / (JOINTS - 1);
      // The short dock points rearward. Hair below it hangs close to the
      // hocks at a walk and streams out under the relative wind at a gallop.
      const fall = 1 - Math.exp(-t * 8);
      const walkPitch = 0.35 + 1.22 * fall;
      const arch = Math.exp(-(((t - 0.46) / 0.32) ** 2));
      const freeEnd = THREE.MathUtils.smoothstep(t, 0.56, 1);
      const runPitch = 0.32 - 0.24 * arch + 0.19 * t * t + 0.67 * freeEnd;
      const walk = 0.016 * (1 - gallop) * t * Math.sin(phase - 4.2 * t + this.offset);
      const aim = THREE.MathUtils.lerp(walkPitch, runPitch, air) + walk;
      const sway = t * (side + (1 - gallop) * (0.055 * Math.sin(phase * 0.5 - 2.8 * t) + 0.22 * swish));
      // Successive hind-leg push-offs carry the free end across the hocks.
      // Accumulate this transverse motion downstream of the short dock.
      const lateral = gallop * Math.sin(t * 1.5) * (0.14 * Math.sin(phase * 0.5 - 1.9 * t + this.offset)
        + 0.045 * Math.sin(phase - 2.1 * t + this.offset * 0.3));
      // A passing wave has a displacement, not a succession of independent
      // angular oscillations. Take its slope across this fixed-length segment.
      // A rising croup thus lifts the dock first while the switch still trails.
      const nextT = (i + 1) / (JOINTS - 1);
      const lag = travelTime * nextT * (0.70 + 0.30 * nextT);
      const nextHeave = this.delayedHeave(lag);
      const slope = THREE.MathUtils.clamp((currentHeave - nextHeave) * excitation * (1 + 0.47 * freeEnd) * (JOINTS - 1) / LENGTH, -0.64, 0.64);
      currentHeave = nextHeave;
      // A stiffer dock carries the load; softer joints towards the switch retain angular momentum.
      const frequency = 42 - 16 * t;
      const pitch = this.pitch[i].advance(aim + slope, frequency, dt, reset);
      const yaw = this.yaw[i].advance(sway + lateral, frequency, dt, reset);
      const spread = Math.cos(yaw);
      this.direction.set(-Math.cos(pitch) * spread, -Math.sin(pitch) * spread, Math.sin(yaw));
      this.orientation.setFromUnitVectors(BACK, this.direction);
      this.bones[i].quaternion.copy(this.previous).invert().multiply(this.orientation);
      this.previous.copy(this.orientation);
    }
    this.initialized = true;
  }

  dispose() {
    this.mesh.skeleton.dispose();
    this.mesh.customDepthMaterial?.dispose();
  }
}
