import * as THREE from "three";

// パンで自然に生じる画素未満のずれを使う。投影行列は揺らさず、
// 画角の切り替えや停止後の再開時には直前の絵を持ち越さない。
export class LiveSampling {
  private history?: THREE.FramebufferTexture;
  private valid = false;

  reset() {
    this.valid = false;
  }

  begin(width: number, height: number, enabled: boolean) {
    if (this.history && (this.history.image.width !== width || this.history.image.height !== height)) this.dispose();
    if (!enabled) {
      this.dispose();
      return;
    }
    if (!this.history) {
      const texture = new THREE.FramebufferTexture(width, height);
      texture.type = THREE.HalfFloatType;
      texture.magFilter = texture.minFilter = THREE.LinearFilter;
      this.history = texture;
    }
  }

  get previous() {
    return this.valid ? this.history : undefined;
  }

  save(renderer: THREE.WebGLRenderer) {
    if (!this.history) return;
    renderer.copyFramebufferToTexture(this.history);
    this.valid = true;
  }

  dispose() {
    this.history?.dispose();
    this.history = undefined;
    this.reset();
  }
}

// The lens pass already maps each pixel to the last camera, compensating
// for every runner's velocity. Keep linear radiance in RGB and eye distance
// in A. Depth rejection handles reveals. Neighbourhood clipping limits
// history where the silhouette changes (a rein, flick of the tail or hoof).
export const LIVE_RESOLVE = /* glsl */ `
  uniform sampler2D tHistory;
  uniform bool uHasHistory;
  // A bilinear depth across a horse and a distant background belongs
  // to neither. Reconstruct the runner side only, retaining fractional
  // confidence for a hair that barely covered the previous pixel.
  vec4 runnerHistory(vec2 uv, float z, float tolerance) {
    ivec2 size = textureSize(tHistory, 0);
    vec2 at = uv * vec2(size) - 0.5;
    ivec2 base = ivec2(floor(at));
    vec2 f = fract(at);
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 4; ++i) {
      ivec2 corner = ivec2(i % 2, i / 2);
      vec4 tap = texelFetch(tHistory, clamp(base + corner, ivec2(0), size - 1), 0);
      vec2 w = mix(1.0 - f, f, vec2(corner));
      float dz = abs(tap.a - z) / tolerance;
      sum += vec4(tap.rgb, 1.0) * (w.x * w.y * (1.0 - smoothstep(0.2, 1.0, dz)));
    }
    return sum;
  }
  vec4 resolveExposure(vec3 current, float viewZ, vec2 oldUv, float oldZ, float motion, float runner) {
    if (!uHasHistory || oldZ < 0.1 || any(lessThan(oldUv, vec2(0.0))) || any(greaterThan(oldUv, vec2(1.0)))) {
      return vec4(current, viewZ);
    }
    vec4 previous = texture2D(tHistory, oldUv);
    float tolerance = max(0.18, oldZ * 0.006);
    float delta = abs(previous.a - oldZ) / tolerance;
    float confidence = 1.0 - smoothstep(0.2, 1.0, delta);
    if (runner > 0.0 && delta > 0.2) {
      vec4 side = runnerHistory(oldUv, oldZ, tolerance);
      if (side.a > 0.12) {
        float share = smoothstep(0.12, 0.97, side.a);
        previous.rgb = mix(previous.rgb, side.rgb / side.a, 1.0 - confidence);
        confidence = max(confidence, share);
      }
    }
    if (confidence <= 0.0) return vec4(current, viewZ);
    vec2 px = 1.0 / vec2(textureSize(tColor, 0));
    vec3 a = texture2D(tColor, vUv + vec2(px.x, 0.0)).rgb;
    vec3 b = texture2D(tColor, vUv - vec2(px.x, 0.0)).rgb;
    vec3 c = texture2D(tColor, vUv + vec2(0.0, px.y)).rgb;
    vec3 d = texture2D(tColor, vUv - vec2(0.0, px.y)).rgb;
    vec3 lo = min(current, min(min(a,b), min(c,d)));
    vec3 hi = max(current, max(max(a,b), max(c,d)));
    vec3 old = clamp(previous.rgb, lo, hi);
    const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
    float change = abs(dot(old - current, Y)) / (0.025 + dot(current + old, Y));
    float trust = confidence * (1.0 - smoothstep(0.07, 0.32, change));
    float fast = smoothstep(0.0006, 0.009, motion);
    // A tracking pan moves the turf by dozens of pixels, but the camera
    // transform still maps each blade back to the same spot. Integrate
    // that exposure when raw HDR samples agree, before the neighbourhood
    // clamp can hide a newly exposed edge. Keep the shorter history on
    // runners, and on dirt clods or rails that cross another surface.
    float difference = dot(abs(previous.rgb - current), Y) / (0.025 + dot(previous.rgb + current, Y));
    float aligned = (1.0 - runner) * (1.0 - smoothstep(0.02, 0.10, difference))
                  * (1.0 - smoothstep(0.08, 0.38, delta));
    float weight = mix(0.66, 0.22 + 0.43 * aligned, fast) * trust;
    return vec4(mix(current, old, weight), viewZ);
  }
`;
