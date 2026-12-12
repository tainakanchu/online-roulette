import * as THREE from "three";
import type { TrackSurface } from "../../../utils/raceCourse";

// Each stamp is born at hoof height. Ballistic fragments use world units, so
// a telephoto lens magnifies the grit by exactly as much as the horse.
const ATTRIBUTES = /* glsl */ `
  attribute vec4 launch;
  attribute vec4 velocity;
  attribute vec3 particle;
  uniform float clock;
`;

const CLOD_VERTEX = /* glsl */ `
  ${ATTRIBUTES}
  uniform vec3 sun;
  varying float light;
  varying float crown;
  varying float turf;
  void main() {
    float t = max(0.0, clock - launch.w);
    vec3 offset = velocity.xyz * t;
    offset.y -= 4.905 * t * t;
    float radius = particle.y * step(0.0, offset.y + 0.015) * step(t, velocity.w);
    float spin = particle.x * 6.28 + t * (7.0 + particle.x * 12.0);
    mat2 rotate = mat2(cos(spin), sin(spin), -sin(spin), cos(spin));
    vec3 local = position * vec3(1.42, 0.60 + particle.x * 0.35, 0.74);
    local.xy = rotate * local.xy;
    local.xz = rotate * local.xz;
    vec3 n = normal;
    n.xy = rotate * n.xy;
    n.xz = rotate * n.xz;
    light = (0.47 + 0.65 * max(dot(n, sun), 0.0)) * (0.68 + particle.x * 0.62);
    turf = particle.z;
    crown = smoothstep(-0.15, 0.8, position.y) * particle.z;
    gl_Position = projectionMatrix * viewMatrix * vec4(launch.xyz + offset + local * radius, 1.0);
  }
`;
const CLOD_FRAGMENT = /* glsl */ `
  uniform vec3 earthColor;
  uniform vec3 sandColor;
  uniform vec3 grassColor;
  varying float light;
  varying float crown;
  varying float turf;
  void main() {
    gl_FragColor = vec4(mix(mix(sandColor, earthColor, turf), grassColor, crown) * light, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const CLOUD_VERTEX = /* glsl */ `
  ${ATTRIBUTES}
  attribute vec2 drift;
  uniform vec3 sun;
  varying vec2 field;
  varying float opacity;
  varying float backlight;
  varying float seed;
  void main() {
    float t = max(0.0, clock - launch.w);
    float age = clamp(t / velocity.w, 0.0, 1.0);
    float drag = (1.0 - exp(-2.2 * t)) / 2.2;
    vec3 center = launch.xyz + velocity.xyz * drag;
    // Dust starts at hoof velocity, then approaches the local wind velocity.
    center.xz += drift * (t - drag);
    center.y += 0.15 * age;
    float size = particle.y * (0.23 + 1.55 * age);
    float yaw = particle.x * 6.28 + age * 0.64;
    vec4 mv = viewMatrix * vec4(center, 1.0);
    mv.xy += mat2(cos(yaw), sin(yaw), -sin(yaw), cos(yaw)) * position.xy * size;
    gl_Position = projectionMatrix * mv;
    field = uv * 2.0 - 1.0;
    seed = particle.x * 37.0;
    opacity = smoothstep(0.0, 0.08, age) * pow(1.0 - age, 1.65) * particle.z;
    backlight = 0.88 + 0.47 * pow(max(dot(normalize(center - cameraPosition), sun), 0.0), 3.0);
  }
`;
const CLOUD_FRAGMENT = /* glsl */ `
  uniform vec3 dustColor;
  varying vec2 field;
  varying float opacity;
  varying float backlight;
  varying float seed;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f *= f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
  }
  void main() {
    float r = length(field);
    if (r >= 1.0 || opacity <= 0.0) discard;
    float wisps = 0.66 * noise(field * 3.2 + seed) + 0.34 * noise(field * 8.5 - seed);
    float density = (1.0 - smoothstep(0.08, 0.68 + wisps * 0.30, r)) * (0.23 + 0.77 * smoothstep(0.19, 0.83, wisps));
    gl_FragColor = vec4(dustColor * backlight * (0.87 + wisps * 0.23), opacity * density);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

class StampPool {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly launch: THREE.InstancedBufferAttribute;
  private readonly velocity: THREE.InstancedBufferAttribute;
  private readonly particle: THREE.InstancedBufferAttribute;
  private cursor = 0;
  private lastStamp = -10;

  constructor(shape: THREE.BufferGeometry, material: THREE.ShaderMaterial, private readonly capacity: number) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    const attribute = (name: string, count: number) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * count), count);
      data.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, data);
      return data;
    };
    this.launch = attribute("launch", 4);
    this.velocity = attribute("velocity", 4);
    this.particle = attribute("particle", 3);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.reset();
  }

  emit(t: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, appearance: number) {
    const i = this.cursor;
    this.launch.setXYZW(i, x, y, z, t);
    this.velocity.setXYZW(i, vx, vy, vz, life);
    this.particle.setXYZ(i, Math.random(), size, appearance);
    this.launch.needsUpdate = this.velocity.needsUpdate = this.particle.needsUpdate = true;
    this.mesh.geometry.instanceCount = Math.max(this.mesh.geometry.instanceCount, i + 1);
    this.mesh.visible = true;
    this.lastStamp = t;
    this.cursor = (i + 1) % this.capacity;
    return i;
  }

  update(time: number) {
    if (this.mesh.visible && time - this.lastStamp > 1.8) this.reset();
  }

  reset() {
    this.cursor = 0;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export class HoofKickback {
  readonly points = new THREE.Group();
  readonly rate = 8.5;
  private readonly clock = { value: 0 };
  private readonly clods: StampPool;
  private readonly cloud: StampPool;
  private readonly cloudWind: THREE.InstancedBufferAttribute;
  private surface: TrackSurface = "turf";
  private wet = 0;
  private readonly earthColor = new THREE.Color();
  private readonly sandColor = new THREE.Color();
  private readonly dustColor = new THREE.Color();
  private readonly wetEarth = new THREE.Color("#493b2b");

  constructor(sun: THREE.Vector3) {
    const shared = { clock: this.clock, sun: { value: sun.clone().normalize() } };
    this.clods = new StampPool(new THREE.IcosahedronGeometry(1, 0), new THREE.ShaderMaterial({
      vertexShader: CLOD_VERTEX, fragmentShader: CLOD_FRAGMENT,
      uniforms: { ...shared, earthColor: { value: this.earthColor }, sandColor: { value: this.sandColor }, grassColor: { value: new THREE.Color("#647745") } },
    }), 1152);
    this.cloud = new StampPool(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { ...shared, dustColor: { value: this.dustColor } },
    }), 384);
    this.cloudWind = new THREE.InstancedBufferAttribute(new Float32Array(this.cloud.mesh.geometry.getAttribute("launch").count * 2), 2);
    this.cloudWind.setUsage(THREE.DynamicDrawUsage);
    this.cloud.mesh.geometry.setAttribute("drift", this.cloudWind);
    this.points.add(this.clods.mesh, this.cloud.mesh);
    this.setStyle("turf", 0);
  }

  setStyle(surface: TrackSurface, wetness: number) {
    this.surface = surface;
    this.wet = THREE.MathUtils.clamp(wetness, 0, 1);
    this.earthColor.set("#766044").lerp(this.wetEarth, this.wet);
    this.sandColor.set("#b49b76").lerp(this.wetEarth, this.wet);
    this.dustColor.set("#c5b69b").lerp(this.wetEarth, this.wet * 0.65);
    this.reset();
  }

  emit(x: number, groundY: number, z: number, speed: number, dirX: number, dirZ: number, surface = this.surface, wind?: THREE.Vector3) {
    const onGrass = surface === "turf";
    const t = this.clock.value;
    const side = (Math.random() - 0.5) * 0.3;
    const atX = x - dirZ * side, atZ = z + dirX * side;
    const pieces = onGrass ? 3 : 6;
    for (let i = 0; i < pieces; i++) {
      const throwback = speed * (0.05 + 0.24 * Math.random());
      const spread = (Math.random() - 0.5) * (onGrass ? 1.4 : 2);
      const lift = 0.8 + Math.random() * (onGrass ? 2.1 : 2.7);
      const radius = (onGrass ? 0.019 : 0.011) + Math.pow(Math.random(), 2) * (onGrass ? 0.045 : 0.027) * (1 + this.wet * 0.7);
      this.clods.emit(t, atX, groundY + 0.035, atZ, -dirX * throwback - dirZ * spread, lift,
        -dirZ * throwback + dirX * spread, 2 * lift / 9.81 + 0.05, radius, onGrass ? 1 : 0);
    }
    if (!onGrass && this.wet < 0.83) {
      const kick = speed * (0.10 + Math.random() * 0.09);
      const i = this.cloud.emit(t, atX, groundY + 0.08, atZ, -dirX * kick, 0.7 + Math.random() * 0.8,
        -dirZ * kick, 0.85 + Math.random() * 0.87, 0.52 + Math.random() * 0.48, 0.74 * (1 - this.wet));
      this.cloudWind.setXY(i, wind?.x ?? 0, wind?.z ?? 0);
      this.cloudWind.needsUpdate = true;
    }
  }

  update(dt: number) {
    this.clock.value += dt;
    this.clods.update(this.clock.value);
    this.cloud.update(this.clock.value);
  }

  reset() {
    this.clods.reset();
    this.cloud.reset();
    this.clock.value = 0;
  }

  dispose() {
    this.clods.dispose();
    this.cloud.dispose();
  }
}
