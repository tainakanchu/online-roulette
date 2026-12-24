import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { gallopCadence, gallopElevation, gallopPitch } from "./horseGait";
import { computeVertexNormals } from "./vertexNormals";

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
  const positions: number[] = [],
    uvs: number[] = [],
    colors: number[] = [];
  const fibres: number[] = [];
  const flutterSin: number[] = [],
    flutterCos: number[] = [],
    draft: number[] = [];
  const joints: number[] = [],
    weights: number[] = [],
    indices: number[] = [];
  const seedAngle = (seed % 617) * 0.01;
  function bind(along: number) {
    const joint = along * (JOINTS - 1),
      a = Math.min(Math.floor(joint), JOINTS - 2);
    joints.push(a, a + 1, 0, 0);
    weights.push(1 - (joint - a), joint - a, 0, 0);
  }
  // The inner hair stays dense behind the transparent ends of the longer
  // outer locks. Both shells attach inside the rump, without an exposed cap.
  for (const outer of [false, true]) {
    const offset = positions.length / 3;
    for (let row = 0; row <= RINGS; row++)
      for (let col = 0; col <= SIDES; col++) {
        const u = col / SIDES,
          t = row / RINGS,
          phi = u * Math.PI * 2;
        const wave = Math.sin(7 * phi + seedAngle + 0.63 * t) + 0.42 * Math.sin(13 * phi + 2 * t);
        const tip = Math.pow(t, 3);
        const feather = 0.054 + 0.03 * Math.sin(5 * phi + seedAngle) + 0.022 * Math.sin(11 * phi - seedAngle);
        const along = t * (outer ? 0.956 : 0.89) - tip * feather;
        const radius =
          0.051 +
          0.046 * THREE.MathUtils.smoothstep(t, 0, 0.3) +
          0.017 * (1 - THREE.MathUtils.smoothstep(t, 0.045, 0.31)) -
          0.035 * THREE.MathUtils.smoothstep(t, 0.36, 0.88) -
          0.042 * THREE.MathUtils.smoothstep(t, 0.73, 1);
        const width = radius * (outer ? 1 : 0.7) * (1 + (outer ? 0.078 : 0.03) * wave);
        const angle = phi + 0.11 * Math.sin(3.6 * t + seedAngle) * t;
        positions.push(-along * LENGTH, Math.cos(angle) * width * 0.82, Math.sin(angle) * width);
        // Reduce the stroke as the shell tapers so the two sides of the
        // switch don't fold through one another at the tips.
        const fringe = outer ? THREE.MathUtils.smoothstep(t, 0.33, 1) ** 2 * Math.min(1, radius / 0.068) : 0;
        // Separate a few ridges along the outer layer as air reaches the
        // switch. Keep the underside continuous where the tail is attached.
        const ridge = outer ? THREE.MathUtils.smoothstep(t, 0.17, 0.62) * (1 - 0.68 * tip) * wave : 0;
        draft.push(0, 0.022 * ridge * Math.cos(angle), 0.016 * ridge * Math.sin(angle));
        const lag = 1.28 * Math.sin(3 * phi + seedAngle) + 0.27 * Math.sin(5 * phi + 1.2 * t);
        flutterSin.push(
          0.009 * fringe * Math.sin(lag),
          0.057 * fringe * Math.cos(lag),
          0.03 * fringe * Math.sin(lag + 0.45)
        );
        flutterCos.push(
          -0.009 * fringe * Math.cos(lag),
          0.057 * fringe * Math.sin(lag),
          -0.03 * fringe * Math.cos(lag + 0.45)
        );
        uvs.push(u, 1 - (outer ? t * t : t * 0.7));
        fibres.push(0, outer ? 0 : -127);
        const shade = (outer ? 0.99 : 0.72) + 0.1 * wave + 0.13 * t;
        colors.push(shade, shade * (1 - 0.025 * t), shade * (1 - 0.055 * t));
        bind(along);
        if (row < RINGS && col < SIDES) {
          const v = offset + row * (SIDES + 1) + col,
            w = v + SIDES + 1;
          indices.push(v, w, v + 1, v + 1, w, w + 1);
        }
      }
  }
  // Short hairs fan out from the top and sides of the dock, then turn
  // into the longer hair. Start below the skin and share the first few
  // bones so that lifting the switch never exposes a line of cut ends.
  const guards = 64,
    bends = 12;
  for (let k = 0; k < guards; k++) {
    const first = positions.length / 3;
    const phase = k * 2.39996 + seedAngle;
    const angle = 2.36 * ((2 * (k + 0.5)) / guards - 1) + 0.04 * Math.sin(phase);
    const end = 0.254 + 0.071 * Math.cos(phase);
    const width = 0.0055 + 0.003 * Math.cos(3.1 * phase);
    const tex = 0.46 + 0.44 * Math.sin(7.3 * phase);
    for (let j = 0; j <= bends; j++) {
      const t = j / bends,
        along = 0.008 + t * end;
      const spread = THREE.MathUtils.smoothstep(t, 0, 0.59);
      const a = angle * (0.73 + 0.33 * spread) + 0.16 * Math.sin(phase + t * 4);
      const radius =
        0.038 +
        (0.053 + 0.007 * Math.sin(phase * 5)) * (1 - (1 - t) ** 6) -
        0.013 * THREE.MathUtils.smoothstep(t, 0.55, 1);
      const shade = (1.07 + 0.39 * Math.cos(phase * 4)) * (0.79 + 0.33 * spread);
      const sway = 0.006 * spread * Math.sin(phase);
      // At speed the guard hairs grow out over the sloping croup above
      // the dock. Their short, curved roots remain embedded in the skin.
      const crest = Math.max(0, Math.cos(a));
      const shoulder = crest * (1 - THREE.MathUtils.smoothstep(t, 0.1, 0.7));
      for (const edge of [-1, 1]) {
        const w = edge * width * (1 - 0.96 * t * t);
        const arch = 0.012 * (1 - spread);
        positions.push(
          -along * LENGTH,
          radius * Math.cos(a) * 0.89 - w * Math.sin(a) + arch,
          radius * Math.sin(a) + w * Math.cos(a)
        );
        uvs.push(tex + (edge + 1) * 0.008, 0.98 - 0.82 * t);
        fibres.push(127 * edge, 127);
        colors.push(shade, shade * 0.986, shade * 0.978);
        draft.push(0.052 * shoulder, (0.015 + 0.013 * spread) * shoulder, 0.015 * spread * Math.sin(a));
        flutterSin.push(0, sway * Math.cos(a), 0);
        flutterCos.push(0, 0, sway * Math.sin(a));
        bind(along);
      }
      if (j < bends) {
        const i = first + 2 * j;
        indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
      }
    }
  }
  // Individual switches peel away from the body of the tail. Each shares
  // the same moving centreline but catches air at a slightly different
  // phase. Their uneven falling ends are visible against both sky and turf.
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const locks = 52,
    steps = 14;
  for (let k = 0; k < locks; k++) {
    const angle = (2 * Math.PI * (k + random() * 0.5)) / locks;
    const start = 0.06 + 0.21 * random(),
      end = 0.68 + 0.32 * random();
    const loose = random(),
      phase = random() * 2 * Math.PI;
    const tex = random() * 0.93,
      shade = 0.89 + 0.66 * random();
    const spread = 0.009 + 0.01 * random();
    // A finer filament branches off each lock. They share a root,
    // centreline and wave until the hair begins to separate downstream.
    for (const fine of [false, true]) {
      const first = positions.length / 3;
      const branch = fine ? Math.sin(2.4 * k + phase) : 0;
      const length = fine ? Math.min(1, end + 0.082 * branch) : end;
      for (let j = 0; j <= steps; j++) {
        const t = j / steps,
          tip = t * t;
        const split = branch * THREE.MathUtils.smoothstep(t, 0.21, 0.93);
        const along = THREE.MathUtils.lerp(start, end, t) + tip * (length - end);
        const radius = 0.039 + 0.063 * Math.sin(Math.PI * t) + 0.045 * loose * tip + 0.016 * split;
        const a = angle + 0.22 * Math.sin(3.6 * t + phase) + 0.16 * split;
        const lift = 0.02 * Math.sin(7.2 * t + phase) * t + 0.019 * split;
        // A lock clears the dense switch before its tip catches air.
        // Fine filaments trail their parent and share its exact root.
        const release = THREE.MathUtils.smoothstep(t, 0.06 + 0.18 * loose, 0.78);
        const fan = release * (0.022 + 0.067 * loose * loose) * (1 - 0.36 * tip);
        const sway = (0.072 * tip + 0.034 * release * (1 - tip)) * (0.48 + 0.52 * loose);
        const flutter = phase - (2.68 + 1.24 * loose) * t - (fine ? 0.36 * release : 0) + 0.22 * split;
        for (const edge of [-1, 1]) {
          const w = edge * spread * (fine ? 0.24 : 0.87) * (1 - 0.95 * tip);
          const b = a + 0.78 * Math.sin(phase + 3.2 * t) + 0.9 * split;
          positions.push(
            -along * LENGTH,
            radius * Math.cos(a) - w * Math.sin(b) + lift,
            radius * Math.sin(a) + w * Math.cos(b)
          );
          uvs.push(tex + (edge + 1) * (fine ? 0.005 : 0.016), 1 - t);
          fibres.push(127 * edge, fine ? 127 : 64);
          colors.push(shade, shade * 0.974, shade * 0.953);
          draft.push(0, fan * Math.cos(a), 0.78 * fan * Math.sin(a));
          flutterSin.push(0, sway * Math.cos(flutter) - 0.03 * tip, 0.58 * sway * Math.sin(flutter));
          flutterCos.push(0, sway * Math.sin(flutter), -0.58 * sway * Math.cos(flutter));
          bind(along);
        }
        if (j < steps) {
          const i = first + 2 * j;
          indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("fibre", new THREE.Int8BufferAttribute(fibres, 2, true));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(joints, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [flutterSin, flutterCos, draft].map(
    shape => new THREE.Float32BufferAttribute(shape, 3)
  );
  geometry.setIndex(indices);
  computeVertexNormals(geometry);
  // Average the normal on the UV seam without joining the different UVs.
  const normals = geometry.getAttribute("normal"),
    n = new THREE.Vector3(),
    m = new THREE.Vector3();
  for (let row = 0; row < 2 * (RINGS + 1); row++) {
    const a = row * (SIDES + 1),
      b = a + SIDES;
    n.fromBufferAttribute(normals, a).add(m.fromBufferAttribute(normals, b)).normalize();
    normals.setXYZ(a, n.x, n.y, n.z);
    normals.setXYZ(b, n.x, n.y, n.z);
  }
  return geometry;
}

function shadeSwitch(shader: THREE.WebGLProgramParametersWithUniforms) {
  centroidColors(shader);
  const varying = "centroid varying vec2 vFibre, vSwitchUv; varying float vAcross;\n";
  shader.vertexShader =
    varying +
    "attribute vec2 fibre;\n" +
    shader.vertexShader.replace(
      "#include <begin_vertex>",
      `
      #include <begin_vertex>
      vFibre = fibre; vSwitchUv = vMapUv; vAcross = fibre.x;
      // On the two solid shells the lateral ribbon coordinate is unused.
      // Measure emergence along the sloping surface of the croup instead.
      if (fibre.y <= 0.0) vFibre.x = -position.x + 0.74 * max(0.0, position.y);
    `
    );
  shader.fragmentShader =
    varying +
    shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        `
    // Sample the covered part of the ribbon. Keep derivatives at the pixel
    // centre so changing MSAA coverage doesn't change the mip or lock width.
    vec4 sampledDiffuseColor = textureGrad(map, vSwitchUv, dFdx(vMapUv), dFdy(vMapUv));
    diffuseColor *= sampledDiffuseColor;
  `
      )
      .replace(
        "#include <alphatest_fragment>",
        `
    // Integrate the loose ends separately from the dense core. Small
    // coverage changes survive a pan instead of crossing a binary cutoff.
    float loose = step(0.25, vFibre.y);
    float fine = step(0.75, vFibre.y);
    float footprint = fwidth(vAcross);
    float area = min(1.0, 1.60 / max(0.001, footprint));
    float roll = 0.36 + 0.64 * (1.0 - smoothstep(0.11, 1.0, abs(vFibre.x)));
    float density = sampledDiffuseColor.a * mix(1.0, roll, loose) * mix(1.0, 0.71, fine);
    float tip = smoothstep(0.03, 0.69, vSwitchUv.y);
    float cover = density * area * mix(1.0, 0.43 + 0.52 * tip, loose);
    diffuseColor.a = vFibre.y < 0.0 ? smoothstep(0.29, 0.47, vSwitchUv.y) : clamp(cover, 0.0, 1.0);
    float fibreLight = sampledDiffuseColor.g;
    if (loose < 0.5) {
      float undercoat = smoothstep(0.082, 0.151, vFibre.x + 0.115 * (fibreLight - 0.42));
      diffuseColor.a *= mix(0.34, 1.0, undercoat);
    }
    diffuseColor.rgb *= 0.73 + 0.80 * fibreLight;
    // Reconstruct the fibre direction *after* skinning and flutter.
    vec3 axis = dFdx(vViewPosition) * dFdy(vMapUv.x) - dFdy(vViewPosition) * dFdx(vMapUv.x);
    axis *= inversesqrt(max(dot(axis, axis), 1e-19));
    if (diffuseColor.a < 0.04) discard;
  `
      )
      .replace(
        "#include <opaque_fragment>",
        `
    vec3 eye = normalize(vViewPosition);
    float along = dot(axis, eye);
    float reflection = dot(eye - 2.0 * along * axis, viewMatrix[1].xyz);
    float sky = smoothstep(-0.17, 0.66, reflection);
    float strandLight = (0.25 + fibreLight) * (0.6 + 0.4 * area);
    outgoingLight += vec3(0.011, 0.013, 0.017) * sky * strandLight;
    #if NUM_DIR_LIGHTS > 0
      vec3 h = normalize(directionalLights[0].direction + eye);
      float slope = dot(axis, h);
      float glint = pow(max(0.0, 1.0 - slope * slope), 19.0);
      outgoingLight += reflectedLight.directDiffuse * (glint * strandLight * 0.92);
    #endif
    #include <opaque_fragment>
  `
      );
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

  constructor(
    private readonly seed: number,
    color: string,
    map: THREE.Texture
  ) {
    this.offset = (seed % 503) * 0.043;
    const material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color).lerp(new THREE.Color("#7c6c62"), 0.31),
      vertexColors: true,
      map,
      roughness: 0.63,
      specularIntensity: 0.28,
      side: THREE.DoubleSide,
      sheen: 0.22,
      sheenRoughness: 0.8,
      sheenColor: new THREE.Color(color).lerp(new THREE.Color("#8b7967"), 0.32),
      alphaTest: 0.32,
      transparent: true,
      forceSinglePass: true,
    });
    material.onBeforeCompile = shadeSwitch;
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
    // Cover both the hanging tips and the high, windblown locks at
    // full stretch, so the last hairs don't pop out at the frame edge.
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.64, -0.45, 0), 1.07);
    // Embed the first part of the dock under the croup in every gait.
    this.mesh.position.set(-0.925, 1.635, 0);
    this.update(0, 0, 0, 0);
  }

  setWind(world: THREE.Vector3, heading: number) {
    const c = Math.cos(heading),
      s = Math.sin(heading);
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
      return THREE.MathUtils.lerp(
        this.lastHeave,
        this.heaveHistory[this.newest],
        seconds / Math.max(1e-8, this.remainder)
      );
    }
    const age = (seconds - this.remainder) * SAMPLE_HZ;
    const i = Math.floor(age),
      a = (this.newest + HISTORY_SIZE - i) % HISTORY_SIZE;
    return THREE.MathUtils.lerp(
      this.heaveHistory[a],
      this.heaveHistory[(a + HISTORY_SIZE - 1) % HISTORY_SIZE],
      age - i
    );
  }

  attachmentHeight(elevation: number, pitch: number) {
    const dock = this.mesh.position;
    return elevation + dock.x * Math.sin(pitch) + dock.y * (Math.cos(pitch) - 1);
  }

  private strideHeight(phase: number, speedFraction: number, cadence?: number) {
    return this.attachmentHeight(
      gallopElevation(phase, speedFraction, this.seed, cadence),
      gallopPitch(phase, speedFraction, this.seed)
    );
  }

  update(dt: number, speed: number, phase: number, time: number, cut = false, croupHeight?: number, cadence?: number) {
    const gallop = THREE.MathUtils.smoothstep(speed, 2.2, 16);
    const air = THREE.MathUtils.clamp(gallop + this.draft * 0.011, 0, 1);
    const speedFraction = Math.max(0, speed / 16);
    const heave = croupHeight ?? this.strideHeight(phase, speedFraction, cadence);
    this.recordHeave(heave, Math.max(0, dt), cut);
    if (cut && gallop > 0) {
      // A replay may seek straight from a halted result pose into a gallop.
      // Restore the preceding fraction of this stride before drawing its tip.
      const rate = (cadence ?? gallopCadence(speedFraction, this.seed)) * Math.PI * 2;
      const rest = heave - this.strideHeight(phase, speedFraction, cadence);
      for (let age = 1; age < HISTORY_SIZE; age++) {
        this.heaveHistory[(this.newest + HISTORY_SIZE - age) % HISTORY_SIZE] =
          rest + this.strideHeight(phase - (rate * age) / SAMPLE_HZ, speedFraction, cadence);
      }
    }
    const travelTime = 0.175 - 0.018 * air + 0.008 * Math.sin(this.offset);
    const excitation = gallop * (1.35 + 0.1 * Math.sin(this.offset));
    const side = Math.tanh(this.crosswind * 0.067) * (0.24 - gallop * 0.09);
    const swish = Math.max(0, Math.sin(time * 0.62 + this.offset)) ** 6 * Math.sin(time * 2.3 + this.offset);
    const fringePhase = phase - 1.9 + 0.38 * Math.sin(time * 1.9 + this.offset) + 0.18 * side;
    const fringe = this.mesh.morphTargetInfluences!;
    fringe[0] = gallop * Math.sin(fringePhase);
    fringe[1] = gallop * Math.cos(fringePhase);
    fringe[2] = gallop * air;
    let currentHeave = heave;
    this.previous.identity();
    for (let i = 0; i < JOINTS; i++) {
      const t = i / (JOINTS - 1);
      const fall = 1 - Math.exp(-t * 8);
      const walkPitch = 0.35 + 1.22 * fall;
      const arch = Math.exp(-(((t - 0.46) / 0.32) ** 2));
      const freeEnd = THREE.MathUtils.smoothstep(t, 0.68, 1);
      // At speed the short dock follows the descending croup while
      // the rest streams back. Wind alone leaves the walk unchanged.
      const dock = gallop * (1 - THREE.MathUtils.smoothstep(t, 0, 0.36));
      const trailing =
        0.34 +
        0.27 * fall -
        (0.35 + 0.04 * gallop) * arch -
        0.25 * t -
        0.12 * freeEnd +
        0.075 * Math.sin(this.offset + t * 4.5);
      const runPitch = THREE.MathUtils.lerp(trailing, 0.67 + 0.045 * Math.sin(this.offset), dock);
      const walk = 0.016 * (1 - gallop) * t * Math.sin(phase - 4.2 * t + this.offset);
      const aim = THREE.MathUtils.lerp(walkPitch, runPitch, air) + walk;
      const sway = t * (side + (1 - gallop) * (0.055 * Math.sin(phase * 0.5 - 2.8 * t) + 0.22 * swish));
      // Successive hind-leg push-offs carry the free end across the hocks.
      // Accumulate this transverse motion downstream of the short dock.
      const lateral =
        gallop *
        Math.sin(t * 1.5) *
        (0.14 * Math.sin(phase * 0.5 - 1.9 * t + this.offset) + 0.045 * Math.sin(phase - 2.1 * t + this.offset * 0.3));
      // Leave the root fixed to the rump. Inertia increases smoothly towards
      // the tip, independent of camera cuts, world position and physics loading.
      const blend = this.initialized && !cut ? -Math.expm1(-dt / (0.065 + 0.175 * t)) : 1;
      this.pitch[i] += (aim - this.pitch[i]) * blend;
      this.yaw[i] += (sway - this.yaw[i]) * blend;
      // A passing wave has a displacement, not a succession of independent
      // angular oscillations. Take its slope across this fixed-length segment.
      // A rising croup thus lifts the dock first while the switch still trails.
      const nextT = (i + 1) / (JOINTS - 1);
      // Near the dock the wave follows the pelvis closely. Keep the
      // original transit time at the end of the freely swinging hair.
      const lag = travelTime * nextT * (0.34 + 0.66 * nextT);
      const nextHeave = this.delayedHeave(lag);
      const slope = THREE.MathUtils.clamp(
        ((currentHeave - nextHeave) * excitation * (1 + 0.47 * freeEnd) * (JOINTS - 1)) / LENGTH,
        -0.64,
        0.64
      );
      currentHeave = nextHeave;
      const pitch = this.pitch[i] + slope,
        yaw = this.yaw[i] + lateral,
        spread = Math.cos(yaw);
      this.direction.set(-Math.cos(pitch) * spread, -Math.sin(pitch) * spread, Math.sin(yaw));
      this.orientation.setFromUnitVectors(BACK, this.direction);
      this.bones[i].quaternion.copy(this.previous).invert().multiply(this.orientation);
      this.previous.copy(this.orientation);
    }
    this.initialized = true;
  }

  /** Sample the skinned centreline before updating scene matrices. */
  sampleSwitch(middle: THREE.Vector3, end: THREE.Vector3) {
    middle.set(0, 0, 0);
    end.set(0, 0, 0);
    for (let i = JOINTS - 1; i >= 0; i--) {
      const bone = this.bones[i];
      if (i <= (JOINTS - 1) / 2) middle.applyQuaternion(bone.quaternion).add(bone.position);
      end.applyQuaternion(bone.quaternion).add(bone.position);
    }
    middle.add(this.mesh.position);
    end.add(this.mesh.position);
  }

  dispose() {
    this.mesh.skeleton.dispose();
    this.mesh.material.dispose();
  }
}
