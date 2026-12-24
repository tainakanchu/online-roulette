import * as THREE from "three";
import { NECK_ANGLE, NECK_LENGTH, NECK_ROOT } from "./horseAnatomy";
import { projectNeck } from "./neckSurface";

// A small elevation map of one side of the actual neck in the bind pose.
// Store the skin normal in RGB and half-width in A. It is shared by every
// runner at the same LOD. Sample in the plane of the nod, not in view space.
const SIZE = 128;
const SPAN = 0.5;
const WIDTH = 0.25;
const c = Math.cos(NECK_ANGLE),
  s = Math.sin(NECK_ANGLE);
const profiles = new WeakMap<THREE.BufferGeometry, THREE.DataTexture>();

/** The texels of the map. For the authored skin a worker samples them along with the sculpt. */
export function samplePoll(geometry: THREE.BufferGeometry) {
  const n = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("neckProjection");
  const data = new Uint8Array(SIZE * SIZE * 8);
  const normal = new THREE.Vector3(),
    term = new THREE.Vector3();
  projectNeck(geometry, SIZE, SPAN, NECK_LENGTH, (i, z, ia, ib, id, u, v, w) => {
    const offset = i * 4;
    const depth = Math.round(Math.min(1, z / WIDTH) * 255);
    if (depth <= data[offset + 3]) return;
    normal
      .fromBufferAttribute(n, ia)
      .multiplyScalar(u)
      .addScaledVector(term.fromBufferAttribute(n, ib), v)
      .addScaledVector(term.fromBufferAttribute(n, id), w)
      .normalize();
    data[offset] = Math.round((normal.x * c + normal.y * s + 1) * 127.5);
    data[offset + 1] = Math.round((normal.y * c - normal.x * s + 1) * 127.5);
    data[offset + 2] = Math.round((normal.z + 1) * 127.5);
    data[offset + 3] = depth;
    // Store the corresponding UVs in the lower half of the same
    // texture. This preserves the shape of the jugular groove.
    const texel = offset + SIZE * SIZE * 4;
    for (let k = 0; k < 3; ++k) {
      data[texel + k] = Math.round(
        255 * (u * uv.getComponent(ia, k) + v * uv.getComponent(ib, k) + w * uv.getComponent(id, k))
      );
    }
  });
  // The first occupied texel in each column locates the underside of
  // this LOD. Store a short running average in the unused UV alpha row
  // to guide the fold under the jaw even as the head changes pitch.
  const underside = new Float32Array(SIZE);
  for (let x = 0; x < SIZE; x++) {
    let y = 0;
    while (y < SIZE / 2 && !data[(y * SIZE + x) * 4 + 3]) y++;
    underside[x] = 1 - (y * 2) / SIZE;
  }
  for (let x = 2; x < SIZE - 2; x++) {
    const sum = underside[x - 2] + underside[x - 1] + underside[x] + underside[x + 1] + underside[x + 2];
    data[(SIZE * SIZE + x) * 4 + 3] = Math.round((255 * sum) / 5);
  }
  return data;
}

export function pollProfile(geometry: THREE.BufferGeometry, texels?: Uint8Array<ArrayBuffer>) {
  const existing = profiles.get(geometry);
  if (existing) return existing;
  const map = new THREE.DataTexture(texels ?? samplePoll(geometry), SIZE, SIZE * 2);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  profiles.set(geometry, map);
  // The skins return with the next scene. Keep the map for it, instead of stopping to sample the neck once more.
  geometry.addEventListener("dispose", () => map.dispose());
  return map;
}

export const POLL_NORMAL = /* glsl */ `
  uniform vec4 uHeadToNeck;
  uniform sampler2D uPoll;
  varying vec4 vPoll;
  varying vec3 vNeckUV;
  vec3 pollShift;
  vec3 turnHead(vec4 q, vec3 v) {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
  }
  const mat2 neckFrame = mat2(${c}, ${s}, ${-s}, ${c});
  vec3 pollNormal(vec3 p, vec3 sculpt) {
    vec3 local = turnHead(uHeadToNeck, p);
    vec4 toFace = vec4(-uHeadToNeck.xyz, uHeadToNeck.w);
    pollShift = vec3(0.0);
    // Round the sharp intersection of the throat and lower jaw with a
    // quadratic bend in the nodding plane. The fold moves with the actual
    // neck outline and dies away before the lateral strap or the chin.
    if (local.y < -0.10 && local.x > -0.40 && local.x < -0.09 && abs(local.z) < 0.088) {
      vec2 lookup = vec2(local.x / ${SPAN} + 1.0, ${0.5 + 0.25 / SIZE});
      float bottom = -${SPAN / 2} * textureLod(uPoll, lookup, 0.0).a;
      float gap = bottom - local.y;
      float flank = 1.0 - smoothstep(0.012, 0.088, abs(local.z));
      float throat = smoothstep(-0.40, -0.33, local.x) * (1.0 - smoothstep(-0.15, -0.09, local.x));
      // Move along the actual windpipe. A fixed diagonal offset ends
      // below the rising neck, leaving a small ledge as the head nods.
      const float R = 0.061;
      float t = clamp((R - gap) / (2.0 * R), 0.0, 1.0);
      float fold = t * t * flank * throat * smoothstep(-2.0 * R, -R, gap)
        * smoothstep(0.10, 0.135, -local.y);
      float back = -0.034 * fold;
      lookup.x += back / ${SPAN};
      float under = -${SPAN / 2} * textureLod(uPoll, lookup, 0.0).a;
      // A quadratic meets the straight jaw at +R. Bury its tangent
      // at -R just inside the skin to absorb the quantised contour.
      vec3 move = vec3(back, (under - bottom) - 0.96 * R * fold, 0.0);
      local += move;
      pollShift = turnHead(toFace, move);
      vec3 down = turnHead(toFace, vec3(-0.10, -0.995, 0.0));
      sculpt = normalize(mix(sculpt, down, min(0.72, 1.65 * fold)));
    }
    vec2 uv = local.xy / ${SPAN} + vec2(1.0, 0.5);
    vec2 bind = neckFrame * (local.xy + vec2(${NECK_LENGTH}, 0.0)) + vec2(${NECK_ROOT[0]}, ${NECK_ROOT[1]});
    vPoll = vec4(bind, local.z, 0.0);
    vNeckUV = vec3(0.0);
    if (p.x > 0.25 || uv.x > 1.0 || uv.x < 0.0 || abs(uv.y - 0.5) > 0.5) return sculpt;
    uv.y = clamp(uv.y, ${0.5 / SIZE}, ${1 - 0.5 / SIZE}) * 0.5;
    vec4 skin = textureLod(uPoll, uv, 0.0);
    float width = skin.a * ${WIDTH};
    float distanceToNeck = abs(local.z) - width;
    float cheek = smoothstep(0.010, 0.055, width) * (1.0 - smoothstep(0.16, 0.25, p.x));
    float overlap = (1.0 - smoothstep(0.010, 0.080, distanceToNeck)) * cheek;
    vec3 axis = (2.0 * skin.rgb - 1.0) * vec3(1.0, 1.0, sign(local.z));
    // Ease the cheek towards the tangent plane of the neck on both
    // sides of the join. Retain a little slope for depth separation.
    float shift = -0.89 * distanceToNeck * (1.0 - smoothstep(0.0, 0.043, abs(distanceToNeck)));
    float slip = sign(local.z) * shift * cheek;
    pollShift += turnHead(toFace, vec3(0.0, 0.0, slip));
    vPoll.z += slip;
    vec3 target = turnHead(toFace, axis);
    vPoll.w = overlap;
    vNeckUV = textureLod(uPoll, uv + vec2(0.0, 0.5), 0.0).rgb;
    return normalize(mix(sculpt, target, overlap));
  }
`;
