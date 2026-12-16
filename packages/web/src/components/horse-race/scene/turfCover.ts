// Both sides of the rail use the same world-space cuts, leaf texture and
// growth. Only wear from the runners needs the course's local coordinates.
export const TURF_PATCH_COORD_GLSL = /* glsl */ `
  vec3 turfPatchCoord(vec2 xz) {
    return vec3(xz * 0.086, 0.32 + dot(xz, vec2(0.031, 0.017)));
  }
`;

export const MOWING_GLSL =
  TURF_PATCH_COORD_GLSL +
  /* glsl */ `
  uniform float uStripePeriod;
  // Sample this field for the visible leaf tips and the roots beneath.
  vec3 turfPatch(vec2 xz) {
    return noise3(turfPatchCoord(xz)).rgb;
  }
  // The first runners often pass a metre off the inside rail. Protect
  // just the verge beneath it, on both the grass mesh and the cut surface.
  float turfMargin(float lateralFraction, float growth) {
    return 1.0 - smoothstep(0.924 + 0.024 * (growth - 0.5), 0.996, abs(lateralFraction));
  }
  float racingTraffic(float lateralMetres, float growth) {
    float lane = lateralMetres + (growth - 0.5) * 0.78;
    return 0.08 + 0.36 * smoothstep(-3.5, 7.5, lane) + 0.56 * smoothstep(6.2, 11.4, lane);
  }
  // Sparse patches show the shorter grass underneath the fresh tips.
  // Evaluate at both the tuft anchor and the underlying cut surface.
  float rootCover(vec3 patchGrowth) {
    return smoothstep(0.24, 0.78, dot(patchGrowth, vec3(0.23, 0.38, 0.39)));
  }
  // At a low angle individual blades merge. Preserve the contrast
  // between taller patches and the shaded stems around them on both layers.
  float tuftLight(vec3 patchGrowth, float running, float fullTurf) {
    float rise = 0.78 * patchGrowth.g + 0.22 * patchGrowth.b;
    // Raised and sparse patches can be a metre or more across even
    // when a single stem is invisible. Both layers share this light.
    float groupRise = 0.68 * patchGrowth.r + 0.32 * (1.0 - patchGrowth.b);
    // The mower leaves a taller, uninterrupted mat under and behind
    // the rail. The short dirt start shows less of that relief.
    return 1.0 + (0.27 - 0.11 * uCloudCover) * (rise - 0.5)
      + fullTurf * (mix(0.52, 0.42, running) * (groupRise - 0.5) + 0.19 * running * (rise - 0.5));
  }
  // The lawn is rolled across the infield, nearly perpendicular to the
  // home straight. Keep the coordinates continuous across track strips.
  vec2 lawnAxes(vec2 xz) {
    return vec2(xz.x + 0.106 * xz.y, xz.y - 0.106 * xz.x);
  }
  float mowingLight(vec2 xz, vec3 roots, float focalScale) {
    vec2 lane = lawnAxes(xz);
    float across = lane.x + 0.48 * sin(lane.y * 0.039) + 0.23 * (roots.r - 0.5);
    float phase = across / uStripePeriod;
    float band = sin(6.283185 * phase + 0.45 * abs(fract(0.35 * phase) - 0.5));
    float nap = 1.0 - 2.0 * smoothstep(-0.16, 0.16, band);
    float overlap = 1.0 - smoothstep(0.0, 0.11, abs(band));
    vec2 eye = cameraPosition.xz - xz;
    float distanceToEye = length(eye);
    // The roller lays the fibres down in alternating directions. At
    // grazing angles one pass catches more sky and the other more sun.
    float direction = dot(eye, vec2(-0.106, 0.994)) / max(8.0, distanceToEye);
    float sunward = 1.0 - uCloudCover;
    float pass = nap * (0.012 + direction * (0.061 + 0.023 * sunward));
    // The stand camera can fill the frame with a strip of grass 300 m
    // away. Fade by projected width, first the small overlap between
    // rolls and then the broader change in the lie of the leaves.
    float projected = uStripePeriod * focalScale * (0.12 + abs(direction)) / max(16.0, distanceToEye);
    float rolled = pass * smoothstep(0.012, 0.087, projected);
    float edge = overlap * smoothstep(0.065, 0.31, projected);
    return 1.0 + (rolled - edge * 0.074) * (0.35 + roots.r + 0.30 * roots.b);
  }
`;

export const CUT_PIGMENT_GLSL = /* glsl */ `
  uniform mat4 projectionMatrix;
  // At a shallow angle each line of sight crosses several leaves.
  // Their waxy surfaces scatter the sky reflection and the green
  // fibres absorb some of the light transmitted through them. A thin
  // film of water brings back the reflection on flattened patches.
  vec3 canopyLight(vec3 light, vec3 specular, vec3 skyDiffuse, vec3 world, float flattened) {
    vec3 eye = normalize(cameraPosition - world);
    float low = 1.0 - smoothstep(0.02, 0.20, eye.y);
    float through = low * (1.0 - uWetness * 0.24) * (1.0 - 0.54 * flattened);
    float backlight = max(0.0, -dot(eye, uSunDir)) * (1.0 - uCloudCover);
    // At a shallow angle only the outer leaves glint. The darker mass
    // behind them must not light up as a continuous reflective sheet.
    vec3 filtered = light - specular * through * 0.90;
    // In the forward-scattering lobe a solid ground plane reflects much
    // more sunlight than a stand of leaves. Only the tips catch that
    // return. They scatter it through the blades underneath, retaining
    // a brighter reflection on wet or pressed grass.
    float sunward = smoothstep(0.18, 0.58, backlight) * (1.0 - 0.80 * uWetness) * (1.0 - 0.56 * flattened);
    if (sunward > 0.0) {
      vec3 diffuse = max(vec3(0.0), light - specular);
      vec3 reflection = specular * (1.0 - through * 0.90);
      float green = max(0.001, diffuse.g);
      vec3 tips = reflection * (green / (green + 7.8 * reflection.g)) * vec3(0.73, 0.99, 0.43);
      // Keep indirect light in the shadow of a moving horse. Only the
      // sunlit part passes through the extra layer of leaf pigment.
      vec3 sunlit = max(diffuse - skyDiffuse, vec3(0.0));
      filtered -= sunward * (reflection - tips + sunlit * vec3(0.46, 0.40, 0.30));
    }
    // Straw between the blades returns warm diffuse light. In the
    // stand's shadow the exposed leaf tips see a clear blue sky but no
    // sun. A grazing ray catches more of that sky between the stems.
    float skyShare = clamp(skyDiffuse.g / max(light.g - specular.g, 0.001), 0.0, 1.0);
    float scatter = (0.36 + 0.64 * skyShare) * (1.0 - 0.69 * uWetness) * (1.0 - 0.52 * flattened);
    float clearShade = smoothstep(0.43, 0.96, skyShare) * (1.0 - smoothstep(0.2, 0.89, uCloudCover));
    vec3 straw = vec3(0.56, 0.23, -0.32);
    // Between several unresolved blades some of the sky light comes
    // from the surrounding canopy. Keep the deeper gaps and prints.
    // A zoom restores the separation of neighbouring leaves even when
    // the stand camera hasn't moved. Estimate the ground span of the
    // frame in the direction of view rather than using range alone.
    float fieldHeight = 2.0 / (gl_FragCoord.w * projectionMatrix[1][1]);
    float span = fieldHeight / max(0.12, eye.y);
    float distant = smoothstep(6.0, 39.0, span);
    float unresolved = distant * (1.0 - flattened) * smoothstep(0.0, 0.067, skyDiffuse.g);
    // At grazing angles a bank of upright leaves breaks up the sky
    // reflected by a flat surface. The shaded stems reflect light from
    // the grass beside them. Soil, wet leaves and pressed tracks keep
    // their own colour.
    float canopy = clearShade * (1.0 - uWetness) * (1.0 - flattened);
    vec3 leafLight = mix(skyDiffuse, vec3(0.067, 0.104, 0.041), unresolved * 0.38);
    vec3 sky = leafLight * vec3(0.48, 0.04, -0.19) + uSkyHorizon * (0.092 * leafLight.g + 0.002 * through);
    sky += leafLight - skyDiffuse;
    filtered += mix(skyDiffuse * straw, sky, clearShade) * scatter;
    filtered -= specular * (1.0 - through * 0.90) * canopy * vec3(0.22, 0.14, 0.51);
    return filtered * (1.0 - vec3(0.29, 0.22, 0.23) * through * (0.35 + backlight));
  }

  // The pale undersides and cut ends return diffuse sky light. Treat
  // both layers together, including the blades in front of the runners.
  // Avoid adjusting other greens (silks, rails and the starting gate).
  vec3 cutPigment(vec3 leaf) {
    float y = dot(leaf, vec3(0.23, 0.68, 0.09));
    // Fresh cut ends show pale yellow-green flesh. On an overcast
    // course the sky already supplies a cool sheen to each wet blade.
    vec3 tip = y * vec3(0.88, 1.16, 0.71);
    vec3 cut = mix(leaf, tip, 0.44 - 0.14 * uWetness);
    return cut * mix(vec3(0.97, 1.01, 1.04), vec3(1.12, 0.96, 0.72), uWetness);
  }
`;

export const TURF_COVER_GLSL =
  MOWING_GLSL +
  CUT_PIGMENT_GLSL +
  /* glsl */ `
  struct TurfCover {
    vec3 color;
    vec2 growth;
    vec2 patchiness;
    float dry;
    float height;
    float rootDensity;
    float crown;
    vec2 lay;
  };

  TurfCover cutTurf(sampler2D grassMap, vec2 xz, float lateralFraction, float crossCut) {
    // A swath dries together along the roll. Drift through the third
    // dimension so the same patch does not return on the next pass.
    vec2 lane = lawnAxes(xz);
    vec3 growth = noise3(vec3(lane * vec2(0.032, 0.008), 0.58 + dot(lane, vec2(0.009, -0.003)))).rgb;
    vec3 patchGrowth = turfPatch(xz);
    float cover = rootCover(patchGrowth);
    vec2 patchiness = patchGrowth.rg;
    vec3 stubble = noise3(vec3(xz * 0.53 + 0.047 * (patchiness - 0.5),
      0.74 + dot(xz, vec2(-0.157, 0.228)))).rgb;
    // Tangle two scales of real blade detail with the local direction
    // of growth. Offset slowly to preserve the fine mip gradients.
    vec2 warp = 0.37 * (growth.rg - 0.5) + 0.058 * (patchiness - 0.5);
    vec3 fine = texture2D(grassMap, mat2(0.8, 0.6, -0.6, 0.8) * xz / 1.72 + warp).rgb;
    vec3 coarse = texture2D(grassMap, xz.yx * vec2(-0.22, 0.22) - warp.yx + vec2(2.13, 3.48)).rgb;
    vec3 blades = mix(fine, coarse, 0.24 + patchiness.r * 0.20);
    float grain = dot(blades, vec3(0.26, 0.59, 0.15));
    float density = 0.29 * patchiness.r + 0.16 * patchiness.g + 0.55 * growth.r;
    // Vary the cut inside each patch. The same irregular fine growth
    // breaks up its edge as on the standing stems above.
    float crown = smoothstep(0.28, 0.72, dot(stubble, vec3(0.37, 0.49, 0.14)));
    // Sparse roots expose the straw between tufts. Keep the larger,
    // greener stands legible through the mip chain during a fast pan.
    float dry = 1.0 - smoothstep(0.21, 0.62, 0.35 * growth.r + 0.19 * patchiness.r
      + 0.30 * cover + 0.16 * crown);
    float height = grain * 0.014 + 0.006 * stubble.g;
    // Dense, closely cut grass has a shared root colour. Preserve the
    // photographed fibres without amplifying every island of noise.
    vec3 base = blades * vec3(0.58, 0.76, 0.67) + grain * vec3(0.040, 0.046, 0.048);
    // At a shallow look angle several rows of leaves overlap. A pixel
    // can span a tuft in depth but still resolve the individual tips
    // across the course. Use its area for colour and its long dimension
    // for self-shadowing, independent of the direction of the camera.
    vec2 dx = dFdx(xz), dy = dFdy(xz);
    float area = abs(dx.x * dy.y - dx.y * dy.x);
    float broad = smoothstep(0.000045, 0.0016, area);
    float overlap = smoothstep(0.014, 0.106, max(length(dx), length(dy)));
    vec3 roots = mix(vec3(0.051, 0.116, 0.035), vec3(0.134, 0.150, 0.045), dry);
    base = mix(base, roots, 0.09 + 0.11 * broad);
    base *= 1.0 + 0.22 * (density - 0.5) + 0.12 * (cover - 0.5)
      + (0.25 - 0.16 * overlap) * (crown - 0.5);
    // Dense growth reads cooler than the sparse, faded cut ends. Keep
    // the colour change on the scale of the roots, not individual leaves.
    float straw = smoothstep(0.08, 0.94, dry * 0.68 + 0.32 * (1.0 - growth.g));
    base *= mix(vec3(0.76, 0.93, 1.08), vec3(1.11, 1.03, 0.86), straw);
    // A long lens averages away the individual tips. Keep larger
    // areas with different root coverage legible across the whole bend.
    float stand = smoothstep(0.29, 0.72, growth.g * 0.78 + cover * 0.22);
    // Broad changes in root density remain visible when individual
    // scuffs merge into a single pixel. Let dry patches warm towards
    // straw without turning every small thin tuft yellow.
    float fading = smoothstep(0.33, 0.74, 1.0 - growth.r * 0.71 - patchiness.r * 0.29);
    base *= mix(vec3(0.92, 0.96, 1.04), vec3(1.08, 1.04, 0.94), fading);
    // On the running lanes the last cut follows the rail. Blend it back
    // into the cross-cut lawn at the verge without stacking both stripes.
    float running = turfMargin(lateralFraction, patchGrowth.g) * (1.0 - crossCut);
    float tuft = tuftLight(patchGrowth, running, 1.0);
    base *= (0.90 + 0.16 * stand) * tuft;
    // Short cut fibres catch the sun when viewed against the nap. Scatter
    // light along the local lay of the grass on both sides of the rail.
    vec2 lay = (stubble.rg - 0.5) + 0.46 * (patchGrowth.gr - 0.5);
    vec2 eye = normalize(cameraPosition.xz - xz + vec2(0.0001, 0.0));
    float sheen = max(0.0, dot(eye - uSunDir.xz, lay));
    float rim = max(0.0, -dot(eye, uSunDir.xz));
    base *= 1.0 + 0.14 * (stubble.g - 0.5) + 0.09 * dot(lay, uSunDir.xz);
    base += vec3(0.026, 0.036, 0.018) * (0.32 + dry) * (sheen + 0.21 * rim) * (1.0 - uCloudCover);
    // Smooth individual leaves at range, but retain the colour of the
    // mower-width swath and the groups of roots within it. Using one
    // average for the infield makes the grass stop at the white rail.
    float clippings = smoothstep(0.27, 0.71, 0.55 * straw + 0.28 * (1.0 - patchGrowth.r) + 0.17 * growth.b);
    vec3 canopy = mix(vec3(0.081, 0.148, 0.055), vec3(0.141, 0.174, 0.052), clippings)
      * (0.88 + 0.24 * stand);
    // Keep field-scale colour while averaging individual leaves. Grass
    // in a hollow holds a cooler green than the sunlit cut ends alongside
    // it. Read both from the same mip-filtered sample.
    float pale = smoothstep(0.28, 0.73, 0.48 * growth.b + 0.29 * straw + 0.23 * (1.0 - cover));
    vec3 standColor = mix(vec3(0.072, 0.194, 0.043), vec3(0.193, 0.215, 0.059), pale);
    canopy = mix(canopy, standColor * (0.83 + 0.34 * stand), running);
    float canopyWeight = 0.16 + 0.32 * broad + 0.25 * overlap;
    base = mix(base, canopy * tuft, canopyWeight);
    // A low lens sees many blades in depth while resolving a strip only
    // a few millimetres wide across the screen. Restore contrast between
    // the neighbouring fans, using the two anisotropically filtered cuts
    // above. Their difference cancels the average grass colour, even in
    // the last mip. Fade once the pixel spans a whole group of tips.
    float width = area / max(0.0001, max(length(dx), length(dy)));
    float fans = overlap * (1.0 - smoothstep(0.018, 0.068, width));
    float ridges = dot(coarse - fine, vec3(0.26, 0.59, 0.15));
    float relief = clamp(2.8 * ridges + 0.26 * (cover - 0.5), -0.36, 0.41);
    base *= 1.0 + fans * relief * (0.92 + 0.22 * running);
    // Adjacent ranks of stems bend the same way, even if the tips
    // themselves disappear in the mip levels. Keep this directional
    // change on the scale of a roll rather than each patch of roots.
    float layContrast = (0.70 + 0.60 * growth.g) * (1.0 - 0.27 * dry);
    base *= mix(1.0 + (mowingLight(xz, patchGrowth, projectionMatrix[1][1]) - 1.0) * layContrast, 1.0, running);
    return TurfCover(cutPigment(base), growth.rg, patchiness, dry, height, cover, crown, lay);
  }

  TurfCover cutTurf(sampler2D grassMap, vec2 xz) {
    return cutTurf(grassMap, xz, 1.0, 0.0);
  }

  vec3 wetTurf(vec3 color, float moisture) {
    return color * mix(vec3(1.0), vec3(0.67, 0.78, 0.57), moisture);
  }
`;
