// The same tree atlas supplies both the distant skyline and the branches
// above the infield. Break up the silhouette at the vertices. The lobes
// remain fixed to the branch as its viewing direction changes.
export const TREE_CROWN_GLSL = /* glsl */ `
  vec3 crownRelief(vec2 uv, float seed) {
    vec2 c = uv * 2.0 - 1.0;
    float spread = smoothstep(0.16, 0.76, uv.y);
    float shoulder = sin(4.32 * c.x + 2.14 * c.y + 68.2 * seed);
    float bud = sin(7.41 * c.x - 3.21 * c.y + 41.2 * seed);
    float side = sin(4.72 * c.y + 1.37 * c.x + 55.0 * seed);
    return vec3(0.055 * side, 0.071 * shoulder + 0.033 * bud, 0.67 * shoulder + 0.33 * side) * spread;
  }
`;

// Let the MSAA target resolve small gaps against the sky. The cutout is
// still opaque at its centre. Cap the filter width so a lone, fully
// covered leaf in front of a bright sky keeps its colour.
export const LEAF_EDGE_GLSL = /* glsl */ `
  float width = clamp(fwidth(diffuseColor.a), 0.04, 0.74);
  float cover = smoothstep(alphaTest - 0.32 * width, alphaTest + 0.68 * width, diffuseColor.a);
  diffuseColor.a = mix(step(alphaTest, diffuseColor.a), cover, vCrown);
  if (diffuseColor.a < 0.1) discard;
`;
