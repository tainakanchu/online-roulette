// Course-space hoofprint: compressed soil, horseshoe groove, loose lip.
// Reuse the same outline for fresh strikes and eroded older impressions.
export const SHOE_GLSL = /* glsl */ `
  vec3 shoeProfile(vec2 p, float grit) {
    // The curved toe continues into two straighter heel branches.
    // Less soil is compressed inside the arch than under the iron.
    float soil = clamp(grit, -0.65, 0.65);
    float back = min(p.x, 0.0);
    float r = length(vec2(max(p.x, 0.0), p.y * (1.0 + 0.25 * back * back))) + soil * 0.23;
    float heel = smoothstep(-0.87, -0.51, p.x + soil * 0.26 + p.y * 0.087);
    float arch = smoothstep(-0.54, 0.31, p.x + abs(p.y) * 0.41);
    float pit = (1.0 - smoothstep(0.31, 0.99, r)) * (0.18 + 0.58 * arch) * heel;
    float shoe = (1.0 - smoothstep(0.061, 0.20, abs(r - 0.69))) * heel;
    // The toe piles up an irregular ridge. Torn sides fall back into
    // the groove instead of surrounding each print with a closed ring.
    float lip = (1.0 - smoothstep(0.02, 0.22, abs(r - 0.95))) * heel
      * clamp(0.64 + 0.52 * p.x + 0.87 * soil, 0.0, 1.0);
    return vec3(pit, shoe, lip);
  }
`;

export const HOOF_MARKS_GLSL =
  SHOE_GLSL +
  /* glsl */ `
  vec3 hoofMarks(vec2 course, float density, float grit) {
    vec2 uv = course / vec2(0.79, 0.52);
    vec2 cell = floor(uv);
    vec2 seed = vec2(hash21(cell + 1.3), hash21(cell + 43.0));
    float pick = hash21(cell + 87.3);
    vec2 p = (fract(uv) - 0.5 - (seed - 0.5) * 0.56) * vec2(6.6, 6.2);
    p.y += (seed.x - 0.5) * p.x * 0.78;
    p *= 0.94 + 0.46 * seed.y;
    float mask = smoothstep(pick - 0.06, pick + 0.06, density);
    float erosion = smoothstep(0.04, 0.84, seed.x + 0.56 * grit);
    return shoeProfile(p, grit) * mask * mix(vec3(0.38, 0.05, 0.03), vec3(0.98, 0.93, 0.78), erosion);
  }
`;
