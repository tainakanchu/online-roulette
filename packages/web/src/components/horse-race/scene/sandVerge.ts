// Use the same world-space deposits on both sides of the separate
// ribbons. The cut follows metres from the sand, independent of the
// survey stations and UVs used for the posts and harrow.
export const SAND_VERGE_GLSL = /* glsl */ `
  const float sandReach = 0.64;
  const float grassReach = 0.92;
  float sandVergeColor(inout vec3 base, vec2 patchiness, float outward, float footprint) {
    // Sand spills past the blade of the grader in small fans. Grass
    // returns in clumps through the older deposits. Filter the narrow
    // lip even at grazing angles under a long lens.
    vec2 bed = patchiness - 0.5;
    float blur = min(0.26, 0.50 * footprint);
    float sparse = 1.0 - smoothstep(0.32, 0.67, patchiness.r);
    float drift = -0.21 + 0.65 * sparse - 0.49 * bed.g;
    float cut = outward - drift;
    float roots = smoothstep(-0.08 - blur, 0.27 + blur, cut);
    float lip = 1.0 - smoothstep(0.01, 0.19 + blur, abs(cut));
    vec3 sand = vec3(0.189, 0.148, 0.099) * mix(vec3(1.0), vec3(0.49, 0.45, 0.39), uWetness);
    vec3 loam = vec3(0.103, 0.127, 0.036) * (1.0 - 0.42 * uWetness);
    vec3 fines = mix(sand, loam, roots) * (1.0 + 0.55 * bed.g + 0.27 * bed.r - 0.15 * lip);
    float reach = outward < 0.0 ? sandReach * (1.0 - 0.59 * sparse) : grassReach * (0.51 + 0.49 * sparse);
    float weight = 1.0 - smoothstep(0.035, reach, abs(outward));
    base = mix(base, fines, weight);
    return weight;
  }
`;
