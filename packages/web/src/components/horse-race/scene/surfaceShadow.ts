import { RAIL_SHADOW_GLSL } from "./railShadow";

// Split the shadow into a tight core at the feet and a broader component
// cast by the body, rider and rails. Evaluate both on the same light-space
// grid. The taps stay on texel centres as the ground moves under the lens.
const FILTER = /* glsl */ `
  #if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF_SOFT) && !defined(USE_REVERSED_DEPTH_BUFFER)
    uniform vec2 uShadowSpan;
    ${RAIL_SHADOW_GLSL}

    // The difference in depth along the light ray gives the distance
    // from the ground to the occluder. Approximate the receiver by its
    // tangent plane to avoid counting the far side of the disc as shade.
    vec2 courseBlocker(sampler2D map, vec3 receiver, vec2 d, float slope) {
      float z = unpackRGBAToDepth(texture2D(map, receiver.xy + d));
      float gap = (receiver.z - z) * uShadowSpan.y + d.y * slope;
      float blocked = step(0.0, gap);
      float high = blocked * smoothstep(0.055, 1.26, gap);
      return vec2(blocked - high, high);
    }

    // Convolve the subtexel weights with a symmetric three-tap kernel.
    // This keeps the sum at one and an entering/leaving tap at zero,
    // including when a thin leg straddles two rows of the shadow map.
    vec4 courseKernel(float f, float shoulder) {
      float outer = (1.0 - f) * shoulder;
      return vec4(outer, (1.0 - f) + shoulder - 3.0 * outer,
                  f - 2.0 * shoulder + 3.0 * outer, shoulder - outer);
    }

    float courseShadow(sampler2D map, vec2 size, float power, float bias, float radius, vec4 coord) {
      if (uShadowSpan.x <= 0.0) return getShadow(map, size, power, bias, radius, coord);
      vec3 p = coord.xyz / coord.w;
      p.z += bias;
      // Crossfade in light space. Do not add the projected pipe to its
      // own live shadow where the two representations overlap.
      vec2 edge = min(p.xy, 1.0 - p.xy) * uShadowSpan.x;
      float live = smoothstep(0.0, 1.6, min(edge.x, edge.y));
      float overcast = smoothstep(0.20, 0.93, uCloudCover);
      float indirect = 0.025 + 0.57 * overcast;
      float farShade = live < 1.0 ? distantRailShade() * (1.0 - indirect) : 0.0;
      if (live <= 0.0 || p.z < 0.0 || p.z > 1.0) return 1.0 - power * farShade;
      float slope = uShadowSpan.x * length(uSunDir.xz) / max(uSunDir.y, 0.1);
      vec2 f = fract(p.xy * size - 0.5);
      // Share all sixteen reads between the bilinear contact core and
      // the wider body filter. Keep its footprint in metres when the
      // shadow camera widens, limited by the available 4 x 4 samples.
      float texel = uShadowSpan.x / size.x;
      float shoulder = mix(clamp(0.0068 / texel, 0.115, 0.31), 0.333, overcast);
      vec4 wx = courseKernel(f.x, shoulder), wy = courseKernel(f.y, shoulder);
      vec4 cx = vec4(0.0, 1.0 - f.x, f.x, 0.0);
      vec4 cy = vec4(0.0, 1.0 - f.y, f.y, 0.0);
      vec2 stepUV = 1.0 / size;
      vec2 start = (-1.0 - f) * stepUV;
      vec2 shade = vec2(0.0);
      for (int i = 0; i < 4; ++i) {
        vec2 d = start + vec2(0.0, float(i) * stepUV.y);
        vec2 row = courseBlocker(map, p, d, slope) * vec2(cx.x, wx.x)
          + courseBlocker(map, p, d + vec2(stepUV.x, 0.0), slope) * vec2(cx.y, wx.y)
          + courseBlocker(map, p, d + vec2(2.0 * stepUV.x, 0.0), slope) * vec2(cx.z, wx.z)
          + courseBlocker(map, p, d + vec2(3.0 * stepUV.x, 0.0), slope) * vec2(cx.w, wx.w);
        shade += row * vec2(cy[i], wy[i]);
      }
      // The hemisphere already supplies blue skylight in full shade.
      // Only let the broader, cloud-scattered sun wrap around a blocker.
      float blocked = shade.x + (1.0 - indirect) * shade.y;
      return 1.0 - power * mix(farShade, min(1.0, blocked), live);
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
