import { Color, MathUtils, Vector3, Vector4, type Object3D } from "three";
import type { JockeyRig } from "./horseRider";

// Sample the visible hemisphere at the quarters, shoulder, poll and muzzle.
// Store the direction and solid angle separately for each side: the two
// flanks of a boxed-in runner must not cancel out on the home straight.
// There is no per-pixel loop over the field and no history across cuts.
const stations = [
  [-0.67, 1.41, 0.36],
  [0.52, 1.45, 0.36],
  [0.11, -0.06, 0.18],
  [0.57, 0, 0.12],
];

export class PackLight {
  readonly lobes = Array.from({ length: stations.length * 2 }, () => new Vector4(0, 0, 0, 0));
  readonly returnLight = this.lobes.map(() => new Vector3());
  private readonly coat = new Color(0);
  private readonly silk = new Color(0);
  private readonly back = new Vector3();
  private readonly shoulders = new Vector3();
  private mounted = false;
  private readonly centres = stations.map(() => new Vector3());
  private readonly delta = new Vector3();
  private readonly axis = new Vector3();
  private readonly across = new Vector3();

  // Average the two main dyes once, in linear colour. White sleeves
  // and pale greys return more sky light than a dark bay.
  setColours(body: string, silks: { cloth: string; sleeve: string }) {
    this.coat.set(body);
    this.silk.set(silks.cloth).lerp(new Color(silks.sleeve), 0.36);
  }

  place(body: Object3D, head: Object3D, rider?: Pick<JockeyRig, "hips" | "sides">) {
    this.mounted = !!rider;
    if (rider) {
      this.back.copy(rider.hips).applyMatrix4(body.matrixWorld);
      this.shoulders
        .lerpVectors(rider.sides[0].shoulder.position, rider.sides[1].shoulder.position, 0.5)
        .applyMatrix4(body.matrixWorld);
    }
    for (const light of this.returnLight) light.set(0, 0, 0);
    this.across.set(0, 0, 1).transformDirection(body.matrixWorld);
    for (const lobe of this.lobes) lobe.set(0, 0, 0, 0);
    for (let i = 0; i < stations.length; i++) {
      const [x, y] = stations[i];
      this.centres[i].set(x, y, 0).applyMatrix4((i < 2 ? body : head).matrixWorld);
    }
  }

  // A longer, wider capsule covers the barrel and a tapered one the neck.
  // Smooth attenuation through the last metre keeps passes free of pops.
  block(other: PackLight) {
    if (this === other || this.centres[1].distanceToSquared(other.centres[1]) > 36) return;
    const [quarters, chest, poll, nose] = other.centres;
    this.blockSegment(quarters, chest, other.coat, 0.48);
    this.blockSegment(chest, poll, other.coat, 0.26, 0.056);
    this.blockSegment(poll, nose, other.coat, 0.154);
    // Follow the rider's back through the drive. In the paddock the
    // sky is open above the saddle.
    if (other.mounted) this.blockSegment(other.back, other.shoulders, other.silk, 0.23);
  }

  private blockSegment(start: Vector3, end: Vector3, pigment: Color, radius: number, taper = 0) {
    const { delta, axis } = this;
    axis.subVectors(end, start);
    const invLengthSq = 1 / Math.max(0.0001, axis.lengthSq());
    for (let i = 0; i < stations.length; i++) {
      delta.subVectors(start, this.centres[i]);
      const t = MathUtils.clamp(-delta.dot(axis) * invLengthSq, 0, 1);
      delta.addScaledVector(axis, t);
      const d = delta.length();
      if (d >= 3.4 || d < 0.001) continue;
      const r = radius - taper * t;
      const gap = Math.max(d - stations[i][2], r);
      const weight = ((1 - MathUtils.smoothstep(d, 2.3, 3.4)) * r * r) / (gap * gap + 0.24 * r * r);
      const side = MathUtils.smoothstep(delta.dot(this.across), -0.35, 0.35);
      delta.multiplyScalar(1 / d);
      if (side < 1) this.add(i, weight * (1 - side), pigment);
      if (side > 0) this.add(i + stations.length, weight * side, pigment);
    }
  }

  private add(index: number, weight: number, pigment: Color) {
    const fill = this.returnLight[index];
    fill.x += weight * pigment.r;
    fill.y += weight * pigment.g;
    fill.z += weight * pigment.b;
    const lobe = this.lobes[index];
    lobe.x += this.delta.x * weight;
    lobe.y += this.delta.y * weight;
    lobe.z += this.delta.z * weight;
    lobe.w += weight;
  }
}

export const PACK_LIGHT_VERTEX = /* glsl */ `
  uniform vec4 uPack[8];
  uniform vec3 uPackReturn[8];
  varying float vPackSky;
  varying vec3 vPackBounce;
  // Project the neighbouring coats and silks onto the same hemisphere
  // as the shadow. A grey on the left must not light the right cheek.
  vec4 packSide(vec3 p, vec3 n, int side) {
    #ifdef COAT_SKIN
      float chest = smoothstep(-0.71, 0.54, p.x);
      float poll = smoothstep(0.58, 1.36, p.x);
      float reach = smoothstep(0.34, 1.09, p.y);
      vec4 blocked = mix(mix(uPack[side], uPack[side+1], chest), uPack[side+2], poll);
      vec3 tint = mix(mix(uPackReturn[side], uPackReturn[side+1], chest), uPackReturn[side+2], poll);
    #else
      float nose = smoothstep(0.09, 0.61, p.x);
      float reach = 1.0;
      vec4 blocked = mix(uPack[side+2], uPack[side+3], nose);
      vec3 tint = mix(uPackReturn[side+2], uPackReturn[side+3], nose);
    #endif
    float cosine = max(0.0, dot(n, blocked.xyz) / max(0.0001, blocked.w) + 0.21);
    return vec4(tint, blocked.w) * (reach * cosine);
  }
  float packSky(vec3 p, vec3 n) {
    vec4 obscured = 0.96 * (packSide(p, n, 0) + packSide(p, n, 4));
    float sky = 1.0 / (1.0 + obscured.w);
    // tint is already weighted by solid angle. Multiplying by sky
    // bounds the total return by the fraction of sky that was lost.
    vPackBounce = obscured.rgb * (0.74 * sky);
    return sky;
  }
`;
