import { RAIL_SHADOW_GLSL } from "./railShadow";

// Split the shadow into a tight core at the feet and a broader component
// cast by the body, rider and rails. Evaluate both on the same light-space
// grid. The map only answers comparisons: how much of 2 x 2 texels lies
// nearer to the sun than a given depth, never the depth itself. Ask again
// further up the light ray to learn how high above the ground a blocker is.
const FILTER = /* glsl */ `
  #if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && !defined(USE_REVERSED_DEPTH_BUFFER)
    uniform vec2 uShadowSpan;
    ${RAIL_SHADOW_GLSL}

    float courseBlocked(sampler2DShadow map, vec2 at, float depth) {
      return 1.0 - textureLod(map, vec3(at, depth), 0.0);
    }

    // The corners of the square between at.xy and at.zw, each with its own depth.
    vec4 courseCorners(sampler2DShadow map, vec4 at, vec4 depth) {
      return vec4(courseBlocked(map, at.xy, depth.x), courseBlocked(map, at.zy, depth.y),
                  courseBlocked(map, at.xw, depth.z), courseBlocked(map, at.zw, depth.w));
    }

    float courseShadow(sampler2DShadow map, vec2 size, float power, float bias, float radius, vec4 coord) {
      vec3 p = coord.xyz / coord.w;
      p.z += bias;
      // Crossfade in light space. Do not add the projected pipe to its
      // own live shadow where the two representations overlap.
      vec2 edge = min(p.xy, 1.0 - p.xy) * uShadowSpan.x;
      float live = smoothstep(0.0, 1.6, min(edge.x, edge.y));
      // The hemisphere already supplies blue skylight in full shade.
      // Only let the broader, cloud-scattered sun wrap around a blocker.
      float overcast = smoothstep(0.20, 0.93, uCloudCover);
      float indirect = 0.025 + 0.57 * overcast;
      float shade = live < 1.0 ? distantRailShade() * (1.0 - indirect) : 0.0;
      if (live > 0.0 && p.z >= 0.0 && p.z <= 1.0) {
        // Widen the bilinear footprint with a symmetric three-tap kernel.
        // Keep it constant in metres when the shadow camera widens,
        // limited by the available 4 x 4 texels.
        float texel = uShadowSpan.x / size.x;
        float shoulder = mix(clamp(0.0068 / texel, 0.115, 0.31), 0.333, overcast);
        // A tap between texels blends them by its distance to each, so one
        // near each corner covers all sixteen. Lower is the weight of the
        // first two of the four columns and rows.
        vec2 f = fract(p.xy * size - 0.5);
        vec2 lower = mix(1.0 - f, f, shoulder);
        vec4 corners = p.xyxy + vec4(-f - (1.0 - f) * shoulder / lower,
                                     1.0 - f + f * shoulder / (1.0 - lower)) / size.xyxy;
        // The ground itself is not in the map, so one depth does for all
        // four. Most of the course lies in the open sun and is done here.
        vec4 blocked = courseCorners(map, corners, p.zzzz);
        float nearby = 0.0;
        if (blocked != vec4(0.0)) {
          // Metres along the ray at which smoothstep(0.055, 1.26) passes
          // 1/8, 3/8, 5/8 and 7/8. Testing one of them at each corner
          // gives the share of the blockers that hang above the ground.
          vec4 high = courseCorners(map, corners, p.z - vec4(0.321, 0.759, 0.994, 0.556) / uShadowSpan.y);
          float share = dot(high, vec4(1.0)) / dot(blocked, vec4(1.0));
          float core = courseBlocked(map, p.xy, p.z);
          vec4 columns = vec4(lower.x, 1.0 - lower.x, lower.x, 1.0 - lower.x);
          float broad = dot(blocked, columns * vec4(lower.yy, 1.0 - lower.yy));
          nearby = mix(core, (1.0 - indirect) * broad, share);
        }
        shade = mix(shade, nearby, live);
      }
      return 1.0 - power * shade;
    }
    #define getShadow courseShadow
  #endif
`;

// Only the sun casts a shadow on the course. Scope the substitution to
// the light accumulation of the ribbons, their verges and the grass.
export function surfaceShadow(fragment: string) {
  return fragment
    .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + FILTER)
    .replace("#include <lights_fragment_begin>", "#include <lights_fragment_begin>\n#undef getShadow");
}
