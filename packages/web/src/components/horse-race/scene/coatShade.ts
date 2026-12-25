import { Vector3, type Matrix4, type Mesh, type Object3D } from "three";
import { SOLE_CENTER, SOLE_DEPTH } from "./hoofSupport";
import type { JockeySide } from "./jockeyPose";

// The printed panel has 26 regular columns, with extra loops at the
// binding. Every other column resolves the travelling folds in the hem.
const HEM_SAMPLES = 14;

// The jockey's bones and the posed skin share the horse-body frame.
// Retain references to the joint positions so a cut or a replay cannot
// leave a frame of shading at the previous pose.
export class CoatShade {
  readonly uMounted = { value: false };
  readonly uRider = { value: Array.from({ length: 12 }, () => new Vector3()) };
  readonly uReins = { value: Array.from({ length: 12 }, () => new Vector3()) };
  // Each row holds the knee/hock, fetlock and hoof. The skin and instanced
  // shoes both use these body-local matrices before banking on a turn.
  readonly uLegs = { value: Array.from({ length: 12 }, () => new Vector3()) };
  readonly uForehand = { value: Array.from({ length: 4 }, () => new Vector3()) };
  readonly uHem = { value: Array.from({ length: 2 * HEM_SAMPLES }, () => new Vector3()) };

  /** Follow the actual pleats, including their independent left/right phases.
   * Read the lower stitches once per pose, never from a previous camera frame. */
  bindHem(panel: Mesh) {
    const { position, uv } = panel.geometry.attributes;
    const stitches = new Uint16Array(this.uHem.value.length);
    const closest = new Float32Array(stitches.length).fill(Infinity);
    for (let i = 0; i < uv.count; i++) {
      if (uv.getY(i) > 1e-5) continue;
      const s = (HEM_SAMPLES - 1) * (position.getZ(i) < 0 ? 1 - uv.getX(i) : uv.getX(i));
      const slot = (position.getZ(i) < 0 ? 0 : HEM_SAMPLES) + Math.round(s);
      const error = Math.abs(s - Math.round(s));
      if (error < closest[slot]) {
        stitches[slot] = i;
        closest[slot] = error;
      }
    }
    const update = () => {
      for (let i = 0; i < stitches.length; i++) panel.getVertexPosition(stitches[i], this.uHem.value[i]);
    };
    update();
    return update;
  }

  // Before the renderer updates matrixWorld, take the moving jaw and
  // the tops of the two forearms into the same frame as the knees.
  setForehand(neck: Object3D, head: Object3D, near: Vector3, far: Vector3) {
    const [cheek, chin, left, right] = this.uForehand.value;
    cheek.set(0.19, -0.062, 0);
    chin.set(0.59, -0.039, 0);
    for (let i = 0; i < 2; i++) {
      this.uForehand.value[i]
        .applyQuaternion(head.quaternion)
        .add(head.position)
        .applyQuaternion(neck.quaternion)
        .add(neck.position);
    }
    left.copy(near);
    right.copy(far);
  }

  setCannon(index: number, joint: Matrix4, foot: Matrix4) {
    const points = this.uLegs.value;
    points[3 * index].setFromMatrixPosition(joint);
    points[3 * index + 1].setFromMatrixPosition(foot).applyMatrix4(joint);
  }

  setHoof(index: number, shoe: Matrix4) {
    this.uLegs.value[3 * index + 2].set(SOLE_CENTER, -SOLE_DEPTH + 0.048, 0).applyMatrix4(shoe);
  }

  bind(sides: readonly [JockeySide, JockeySide]) {
    this.uRider.value = sides.flatMap(({ hip, knee, ankle, shoulder, elbow, grip }) => [
      hip.position,
      knee.position,
      ankle.position,
      shoulder.position,
      elbow.position,
      grip.position,
    ]);
    this.uMounted.value = true;
  }
}

// Project nearby volumes onto the hemisphere seen by each vertex. The
// finite radius softens the horizon as a limb grazes a patch of fur. This
// affects diffuse sky light and environment reflections, never direct sun.
export const COAT_SHADE_VERTEX = /* glsl */ `
  uniform bool uMounted;
  uniform vec3 uRider[12];
  uniform vec3 uLegs[12];
  uniform vec3 uForehand[4];
  uniform vec3 uReins[12];
  uniform vec3 uHem[${2 * HEM_SAMPLES}];
  varying vec4 vCoatSky;
  varying vec3 vReinGap;

  // Signed margins to the edge of the number cloth, then the clearance
  // over the breathing rib cage. Keep distances linear across triangles.
  vec3 hemGap(vec3 p) {
    if (p.x < -0.82 || p.x > 0.51 || p.y < 1.08) return vec3(-0.33, -0.33, 0.05);
    int first = p.z < 0.0 ? 0 : ${HEM_SAMPLES};
    float rear = uHem[first].x, front = uHem[first + ${HEM_SAMPLES - 1}].x;
    float x = p.x + 0.085 * max(0.0, p.y - 1.41);
    float column = clamp((x - rear) / max(0.001, front - rear), 0.0, 1.0) * ${HEM_SAMPLES - 1}.0;
    int i = first + min(${HEM_SAMPLES - 2}, int(column));
    vec3 a = uHem[i], b = uHem[i + 1];
    vec3 hem = mix(a, b, clamp((x - a.x) / max(0.001, b.x - a.x), 0.0, 1.0));
    return vec3(min(x - rear, front - x), p.y - hem.y, abs(hem.z) - abs(p.z));
  }

  // The 16 mm leather can be smaller than a shadow texel. Interpolate
  // the signed separation, not the occlusion: a rein often falls well
  // between two rows of skin vertices, even on a medium shot.
  vec3 reinGap(vec3 p) {
    vec3 gap = vec3(0.0, 0.0, 0.25);
    if (!uMounted || p.x < 0.43 || p.y < 1.30) return gap;
    int start = p.z < 0.0 ? 0 : 6;
    for (int i = 0; i < 5; ++i) {
      vec3 a = uReins[start + i];
      vec3 axis = uReins[start + i + 1] - a;
      float t = clamp(dot(p - a, axis) / max(dot(axis, axis), 0.0001), 0.0, 1.0);
      vec3 offset = a + axis * t - p;
      if (dot(offset, offset) < dot(gap, gap)) gap = offset;
    }
    gap.z = abs(gap.z);
    return gap;
  }

  float blocked(vec3 p, vec3 n, vec3 a, vec3 b, float radius) {
    vec3 axis = b - a;
    float t = clamp(dot(p - a, axis) / max(dot(axis, axis), 0.0001), 0.0, 1.0);
    vec3 ray = a + axis * t - p;
    float r2 = radius * radius;
    float invDist = inversesqrt(max(dot(ray, ray), r2));
    float projected = clamp((dot(n, ray) + 0.46 * radius) * invDist, 0.0, 1.0);
    return projected * r2 * invDist * invDist;
  }

  // A static crease map cannot follow the jaw tucking into the throat
  // or a knee coming up against the brisket. Measure the intervening
  // space on the posed skin. Apply the masks in the rest pose so they
  // never switch sides as the forelegs cross in a bend.
  float forehandSky(vec3 p, vec3 n, vec3 rest) {
    if (rest.x <= 0.12 || rest.y <= 0.33) return 1.0;
    float shade = 0.0;
    if (rest.y > 0.94 && rest.x > 0.44) {
      float face = blocked(p, n, uForehand[0], uForehand[1], 0.149);
      shade += 0.81 * face * smoothstep(0.44, 0.81, rest.x) * smoothstep(0.94, 1.31, rest.y);
    }
    if (rest.y < 1.57) {
      // On the upper foreleg only the opposite arm casts this shade.
      // Both arms can shade the sternum between them.
      float arm = smoothstep(0.045, 0.16, abs(rest.z)) * (1.0 - smoothstep(0.83, 1.07, rest.x));
      float left = blocked(p, n, uForehand[2], uLegs[6], 0.126);
      float right = blocked(p, n, uForehand[3], uLegs[9], 0.126);
      float gap = left + right - arm * (rest.z < 0.0 ? left : right);
      shade += 0.86 * gap * smoothstep(0.12, 0.39, rest.x) * smoothstep(0.33, 0.64, rest.y)
        * (1.0 - smoothstep(1.19, 1.57, rest.y));
    }
    return max(0.20, 1.0 - shade);
  }

  float coatSky(vec3 p, vec3 n, vec3 rest) {
    float openSky = forehandSky(p, n, rest);
    if (p.y < 1.18) {
      // When a hoof folds towards the belly, skylight falls off on the
      // upper side of the cannon. Warm light reflected from the track remains.
      float belly = blocked(p, n, vec3(-0.61,1.37,0.0), vec3(0.63,1.37,0.0), 0.38);
      // When the hind foot passes under a folded foreleg, both inner
      // surfaces lose sky. Identify the legs in the bind pose so their
      // occlusion doesn't flip as the feet cross. Fade near the belly,
      // where the bind-pose sign no longer identifies a single limb.
      float own = step(0.0, rest.z) + 2.0 * step(0.0, rest.x);
      float nearby = 0.0;
      for (int i = 0; i < 4; i++) {
        if (float(i) == own) continue;
        vec3 knee = uLegs[3*i];
        vec3 ankle = uLegs[3*i+1];
        float bone = blocked(p, n, knee, ankle, 0.073);
        float hoof = blocked(p, n, ankle, uLegs[3*i+2], 0.082);
        nearby += max(bone, hoof);
      }
      float leg = smoothstep(0.16, 0.35, abs(rest.x)) * smoothstep(0.04, 0.14, abs(rest.z));
      float occlusion = 0.72 * belly + 0.74 * nearby * leg;
      return openSky * (1.0 - min(0.89, occlusion) * (1.0 - smoothstep(0.84, 1.18, p.y)));
    }
    if (!uMounted || p.x < -0.71) return openSky;
    vec3 hips = 0.5 * (uRider[0] + uRider[6]);
    vec3 chest = 0.5 * (uRider[3] + uRider[9]);
    float torso = blocked(p, n, hips, chest, 0.209);
    float limbs = 0.0;
    for (int side = 0; side < 2; side++) {
      int i = side * 6;
      float thigh = blocked(p, n, uRider[i], uRider[i+1], 0.106);
      float boot = blocked(p, n, uRider[i+1], uRider[i+2], 0.087);
      float arm = blocked(p, n, uRider[i+3], uRider[i+4], 0.079);
      float hand = blocked(p, n, uRider[i+4], uRider[i+5], 0.070);
      limbs += max(thigh, boot) + max(arm, hand);
    }
    float coverage = (0.62 * torso + 0.78 * limbs)
      * smoothstep(-0.71, -0.32, p.x) * smoothstep(1.18, 1.53, p.y);
    return openSky * max(0.17, 1.0 - coverage);
  }
`;

export const COAT_INDIRECT = /* glsl */ `
  #include <aomap_fragment>
  // The residual fill beneath a rider comes mostly from the turf or dirt.
  float visibility = vPackSky;
  vec3 neighbour = vPackBounce;
  #ifdef COAT_SKIN
    // Integrate the narrow shadow over a pixel. Keep the unfiltered
    // gap for distance falloff so the band fades as the camera pulls out.
    vec3 footprint = fwidth(vReinGap);
    float r2 = dot(vReinGap, vReinGap) + 0.17 * dot(footprint, footprint);
    float leather = max(0.0, 0.00024 / (0.00024 + r2) - 0.004);
    // Each edge cuts off a fraction of the hemisphere. The shadow
    // widens as the corner lifts. Convolve with the pixel footprint
    // so a narrow contact does not blink in a distant tracking shot.
    vec2 margin = vCoatSky.yz;
    vec2 pixel = fwidth(margin);
    float gap = clamp(vCoatSky.w, 0.008, 0.098);
    vec2 solid = 0.5 + 0.5 * margin * inversesqrt(margin * margin + gap * gap + 0.20 * pixel * pixel);
    float skirt = solid.x * solid.y * smoothstep(1.13, 1.31, vCoatPart.y);
    float localSky = vCoatSky.x * (1.0 - 0.79 * leather) * (1.0 - 0.91 * skirt);
    visibility *= localSky;
    neighbour *= localSky;
  #endif
  // The horizon at the track is greener than the sky over the course.
  // Only downward-facing hairs pick up the reflected ground colour,
  // strongest underneath the chest and in the crook of the neck.
  vec3 bounce = vec3(0.058, 0.046, 0.027);
  #if defined(COAT_SKIN) || defined(COAT_MUZZLE)
    vec3 ground = mix(vec3(1.015, 1.0, 0.87), vec3(1.11, 0.94, 0.80), uSand.x);
    float underside = 1.0 - smoothstep(-0.56, 0.41, vCoatUp);
    reflectedLight.indirectDiffuse *= mix(vec3(1.0), ground, underside * shortCoat);
    bounce += ground * 0.16 * underside * shortCoat;
  #endif
  // Light returned from another horse replaces part of the residual
  // sky fill. Keep the underside and the cloth contact in local shade.
  reflectedLight.indirectDiffuse *= mix(bounce, vec3(1.0), visibility) + neighbour * (1.0 - bounce);
  reflectedLight.indirectSpecular *= visibility;
  #ifdef USE_SHEEN
    sheenSpecularIndirect *= visibility;
  #endif
`;
