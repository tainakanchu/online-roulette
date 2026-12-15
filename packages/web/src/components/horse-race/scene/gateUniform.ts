// Lit, opaque geometry carries the silhouette in both the beauty and shadow
// passes. Pigment comes from the trouser photo and the neutral portraits.
export const attendantUniform = /* glsl */ `
  if (vGuide.w < 1.5) {
    if (vGuide.w > 0.5) {
      vec3 cloth = texture2D(map, vMapUv).rgb;
      diffuseColor.rgb *= clamp(0.61 + 4.5*cloth.g, 0.66, 1.31);
    }
  } else if (vGuide.w < 2.5) {
    vec3 portrait = texture2D(uStaffFaces, vMapUv).rgb;
    vec3 skin = mix(vec3(0.46,0.236,0.139),portrait,smoothstep(0.03,0.45,vGuide.y));
    diffuseColor.rgb *= skin;
  } else if (vGuide.w < 3.5) {
    // Stitch the nine protector panels into their matching padded ribs.
    float y = vGuide.z;
    float chan = (1.359 - y)*(9.0/0.447);
    float seam = abs(fract(chan + 0.5)-0.5);
    float filterWidth = fwidth(chan);
    float trim = 1.0-smoothstep(0.21,0.84,filterWidth);
    float edge = 1.0-smoothstep(0.03,0.11,seam);
    float zip = (1.0-smoothstep(0.017,0.057,abs(vGuide.x))) * smoothstep(0.6,0.92,vGuide.y);
    float pad = trim * (0.11*sin(chan*6.283)-0.26*edge)*step(y,1.36);
    vec3 weave = texture2D(map,vMapUv).rgb;
    diffuseColor.rgb *= (1.0+pad)*(1.0-0.72*zip)*clamp(0.73+weave.g*3.41,0.73,1.24);
    float welt = 1.0 - smoothstep(0.012,0.042,abs(abs(vGuide.x)-0.78));
    float bound = smoothstep(1.15,1.27,y)*welt;
    diffuseColor.rgb *= 1.0 - 0.45*bound;
    // Chin and sleeve occlusion on the vest. The folds at the armholes
    // remain readable from the long lens even as the rib detail fades.
    float chest = max(vGuide.y,0.0);
    float throat = smoothstep(1.31,1.46,y)*chest*chest*chest;
    float sleeve = smoothstep(0.66,1.0,abs(vGuide.x))*smoothstep(0.92,1.26,y);
    diffuseColor.rgb *= 1.0 - 0.48*throat - 0.39*sleeve;
  } else if (vGuide.w < 4.5) {
    vec3 trouser = texture2D(map,vMapUv).rgb;
    float fold = clamp(2.1*sqrt(trouser.g)+0.30,0.54,1.21);
    float knee = vGuide.z + 0.028*vGuide.x + 0.032*vGuide.y;
    float crease = smoothstep(0.36,0.46,knee)*(1.0-smoothstep(0.46,0.57,knee));
    fold *= 1.0 - crease*(0.16-0.11*sin(82.0*knee));
    fold *= 1.0 - 0.19*smoothstep(0.59,0.82,vGuide.z);
    vec3 boot = mix(vec3(0.017,0.014,0.013),trouser,0.33);
    boot *= 0.53 + 0.47*smoothstep(0.014,0.021,vGuide.z);
    diffuseColor.rgb *= mix(boot,vec3(0.9,0.69,0.24)*fold,smoothstep(0.108,0.118,vGuide.z));
  } else {
    float brim = smoothstep(1.624,1.641,vGuide.z);
    diffuseColor.rgb *= 0.65 + 0.32*brim;
  }
`;
