import * as THREE from "three";
import { DIRT_1200_TURF_END, DIRT_ENTRY_SKEW } from "../../../utils/trackPath";
import { createSandRelief, createSandWear } from "./courseRelief";
import { STALL_WEAR_GLSL } from "./stallWear";
import { HOOF_MARKS_GLSL } from "./hoofMarks";
import { getNoise3D, NOISE3D_GLSL } from "./noise3d";
import { createSandHarrow, HARROW_LENGTH, HARROW_SPAN } from "./sandHarrow";
import { SAND_VERGE_GLSL } from "./sandVerge";
import { SURFACE_GLSL, type CourseUniforms } from "./surfaceCommon";
import { surfaceShadow } from "./surfaceShadow";
import { TURF_PATCH_COORD_GLSL } from "./turfCover";
import type { WetMirror } from "./wetMirror";

const SAND = /* glsl */ `
  vec2 xz = vWorld.xz;
  // Broad sand beds, broken-up clumps and the traces of a harrow
  // use independent phases so two adjacent lanes do not tile together.
  mat2 skew = mat2(0.82, -0.57, 0.57, 0.82);
  vec3 earth = noise3(vec3(skew * xz * 0.042, 0.27 + dot(xz, vec2(0.012, -0.018)))).rgb;
  vec3 grit = noise3(vec3(xz * skew * 0.27 + 0.08 * (earth.gb - 0.5), 0.72 + dot(xz, vec2(0.088, 0.073)))).rgb;
  vec2 track = vRaceCoord.xy;
  // Compaction follows the tractor for several metres at a time. Sample
  // in course space, warping across a pass much less than along it. A
  // cross-track warp as large as the teeth breaks the furrows into spots.
  float steering = 0.23 * (earth.r - 0.5);
  vec2 graded = vec2(track.x, track.y + steering);
  vec2 rut = noise3(vec3(skew * (graded * vec2(0.005, 0.12)),
    0.61 + dot(graded, vec2(0.007, 0.027)))).rg;
  vec2 rake = noise3(vec3((graded * vec2(0.032, 0.33)) * skew + (earth.rg - 0.5) * vec2(0.047, 0.006),
    0.52 + dot(graded, vec2(0.014, -0.063)))).rg;
  vec2 drift = 0.11 * (earth.rg - 0.5) + 0.014 * (grit.rg - 0.5);
  vec3 fine = texture2D(map, xz / 1.83 + drift).rgb;
  vec3 coarse = texture2D(map, mat2(0.68, -0.73, 0.73, 0.68) * xz / 4.63 + 0.39 - drift.yx).rgb;
  vec3 dragged = texture2D(map, track * vec2(0.091, 0.18) + vec2(0.41, 0.93) + drift.yx).rgb;
  vec3 sand = mix(mix(fine, coarse, 0.27 + 0.12 * grit.r), dragged, 0.24);
  float grain = dot(sand, vec3(0.30, 0.55, 0.15));

  float edge = 1.0 - smoothstep(halfWidth - 1.14, halfWidth, abs(track.y));
  float line = (0.09 + 0.91 * smoothstep(-4.5, halfWidth - 4.1, track.y + 2.6 * (rut.r - 0.5))) * edge;
  float press = stallWear(xz, earth.rg) * edge;
  line += (1.0 - line) * press;
  float churn = smoothstep(0.30, 0.68, 0.37 * rut.r + 0.33 * rake.g + 0.30 * grit.g) * line;
  churn = max(churn, press * (0.54 + 0.46 * grit.g));
  // A roller pass survives in patches. Loose sand obscures the
  // grooves even in the lanes untouched by hooves.
  float intact = smoothstep(0.31, 0.73, 0.34 * earth.g + 0.45 * rake.g + 0.21 * grit.g);
  float imprint = (0.25 + 0.94 * intact) * (1.0 - 0.85 * churn) * edge;
  vec2 worked = graded + (rut - 0.5) * vec2(2.6, 0.12) + (grit.rg - 0.5) * vec2(0.025, 0.013);
  vec2 gradeUv = worked / vec2(${HARROW_LENGTH.toFixed(6)}, ${HARROW_SPAN.toFixed(1)}) + vec2(0.0, 0.5);
  vec2 harrow = (texture2D(uHarrow, gradeUv).rg - 128.0 / 255.0) * imprint;
  float closeDetail = 1.0 - smoothstep(0.085, 0.30, length(fwidth(track)));
  // The harrow leaves broken runs of older hoofprints. Keep the
  // depressions and displaced sand registered to the same course
  // coordinates as the new prints, including on the bends.
  vec3 toEye = normalize(cameraPosition - vWorld);
  vec2 wearUv = (graded + (earth.bg - 0.5) * vec2(0.51, 0.27)) / vec2(48.0,16.0);
  vec2 worn = texture2D(uSandWear, wearUv).rg;
  float traffic = min(1.0, 0.26 * edge + 0.67 * line + 0.74 * churn) * (1.0 - 0.40 * intact);
  // A low camera sees the near lip before it sees the pit. Follow
  // the tangent, preserving the footprint of the undisturbed surface.
  vec2 side = vec2(-vRaceCoord.w, vRaceCoord.z);
  vec2 sight = vec2(dot(toEye.xz, vRaceCoord.zw), dot(toEye.xz, side));
  vec2 offset = sight * ((0.022 * worn.g - 0.034 * worn.r) * traffic / (0.32 + abs(toEye.y)));
  worn = textureGrad(uSandWear, wearUv + offset / vec2(48.0,16.0), dFdx(wearUv), dFdy(wearUv)).rg;
  float pit = worn.r * traffic;
  float thrown = worn.g * traffic;
  vec3 strike = hoofMarks(track + (rake.rg - 0.5) * 0.18 + (earth.gb - 0.5) * 0.32,
    0.08 + 0.23 * line + 0.64 * churn, 2.1 * (grit.g - 0.5) + 1.7 * (grain - 0.35)) * edge;
  // Broken edges of kicked-up sand persist at distances where an
  // individual horseshoe would be subpixel. Vary the depth along each run.
  // The rolled grains and the gouges need different masks: their heights
  // have opposite signs. Fine sand detail breaks the edges of both.
  float chips = 0.26 * grit.b + 0.49 * grit.g + 0.25 * rake.g - 1.47 * (grain - 0.35);
  float gouge = smoothstep(0.54, 0.73, chips) * churn;
  float spill = (1.0 - smoothstep(0.24, 0.41, chips)) * churn;
  float clump = smoothstep(0.53, 0.72, 0.49 * grit.r + 0.51 * rake.g - 1.47 * (grain - 0.35))
    * (0.28 + 0.72 * churn);

  // Saturation changes gradually, with shallow ribbons of free water in the
  // low, compacted lanes. Keep grain visible beneath a thin film of water.
  float low = 0.36 * earth.r + 0.38 * rut.r + 0.26 * grit.r - 0.064 * line
    + 0.21 * (rut.g - 0.5) + 0.15 * (rake.r - 0.5) + 0.13 * (grit.g - 0.5) + 0.09 * spill
    + 0.26 * harrow.r + 0.43 * thrown - 0.32 * pit - 0.074 * gouge;
  float damp = (1.0 - smoothstep(0.21, 0.60, low)) * uWetness;
  // 重 (0.70) only weeps under pressure. Standing water in the exposed
  // low spots appears on 不良 (1.0), including the depressions left by shoes.
  float seep = smoothstep(0.35, 0.93, uWetness) * closeDetail * (0.54 * strike.x + 0.35 * strike.y);
  float water = smoothstep(0.70, 1.0, uWetness);
  // A damp rim where the water wicks into the rolled sand. Shallow
  // wheel ruts fill first and thin out across the raised sand.
  float sandLevel = low - 0.049 * line * (1.0 - intact) + 0.039 * (grit.g - 0.5) + 0.086 * clump;
  float film = max(seep, (1.0 - smoothstep(0.258, 0.390, sandLevel)) * water);
  // With less water, only the packed ridges and old footprints shine
  // at a grazing angle. Preserve the raised sand between these seams.
  float sheen = smoothstep(0.35, 0.70, uWetness) * (1.0 - water)
    * (1.0 - smoothstep(0.24, 0.48, sandLevel)) * (0.16 + 0.59 * line + 0.25 * rake.r);
  float rim = 4.0 * film * (1.0 - film);
  float puddle = film * clamp(0.56 + 0.58 * grit.r - 0.45 * strike.z * closeDetail - 0.31 * clump, 0.0, 1.0);
  // Sand grains and little clumps of damp sand stand proud of the furrows.
  // Disturb the bed with the longer ridges to break up periodic repeats.
  vec2 bedUv = xz * 0.78 + 0.038 * (grit.rg - 0.5);
  vec4 grains = texture2D(uSandRelief, bedUv);
  // Look past the top layer into the spaces between grains. Retain the
  // original mip gradients to avoid sparkling under a long, low lens.
  vec2 shift = toEye.xz * (0.0026 * (grains.b - 0.32) / (0.23 + abs(toEye.y)));
  grains = textureGrad(uSandRelief, bedUv + shift, dFdx(bedUv), dFdy(bedUv));
  float dryGrain = closeDetail * (1.0 - 0.63 * puddle);
  vec2 slope = (grains.rg - vec2(128.0 / 255.0)) * dryGrain;
  float occlusion = max(0.0, 0.15 - grains.b) * (0.84 + 0.43 * churn);
  float mineral = 1.0 + dryGrain * (0.96 * (grains.a - 0.50) + 0.36 * (grains.b - 0.15) - occlusion);
  // Deeper, darker sand comes up along the inside line. Leave ridges pale
  // where the surface has dried after rain.
  float relief = (1.46 * harrow.r + 0.14 * spill - 0.15 * gouge - 0.22 * clump
    + 0.62 * thrown - 0.64 * pit) * (1.0 - 0.57 * puddle)
    + closeDetail * (-strike.x * 0.42 - strike.y * 0.38 + strike.z * 0.30);
  float tone = 0.945 + dot(earth.rg - 0.5, vec2(0.33, 0.21)) + dot(rut - 0.5, vec2(0.20, 0.38))
    + dot(grit.rg - 0.5, vec2(0.39, 0.41)) + 0.20 * (rake.g - 0.5);
  float exposed = churn * smoothstep(0.28, 0.74, 0.48 * rake.r + 0.32 * grit.g + 0.20 * earth.g);
  // Clumps of dark subsoil break through in the inner lanes. Beyond the
  // track limit the rake leaves coarse sand banked up along the rail.
  float broken = smoothstep(0.42, 0.72, 0.41 * rake.g + 0.59 * grit.g + 0.18 * (earth.g - 0.5));
  float bank = 1.0 - edge;
  float compact = broken * (0.69 * exposed + 0.27 * line + 0.37 * bank);
  // The fines are cooler and darker where they collect under compressed
  // sand. Mix world-space deposits with the longer ribbons along the bend.
  float fines = smoothstep(0.26, 0.77, 0.33 * rut.r + 0.28 * earth.r + 0.39 * rake.r);
  vec3 sediment = mix(vec3(0.69, 0.63, 0.56), vec3(0.47, 0.48, 0.50), fines);
  sediment = mix(sediment, vec3(0.49, 0.39, 0.33), exposed);
  sediment *= 1.0 - 0.34 * compact + 0.22 * (grit.r - 0.50);
  sediment *= 1.0 - 0.23 * bank * (0.64 + 0.63 * grit.g);
  // Low rays in a long shot catch the shaded sides of the ridges. Fade
  // the broad roller passes by distance, independent of render resolution.
  float dryReach = smoothstep(116.0, 246.0, distance(cameraPosition, vWorld))
    * (1.0 - smoothstep(0.15, 0.70, uWetness));
  float rolled = 0.83 + dot(earth.rg - 0.5, vec2(0.105, 0.08)) + 0.075 * (rut.r - 0.5)
    + dot(grit.rg - 0.5, vec2(0.18, 0.41)) + 0.115 * (rake.g - 0.5);
  // The wear mip averages the depression and the thrown lip together.
  // As a pixel covers several cm of track, keep the darker pit most
  // visible on loose ground that has lost its roller imprint.
  vec2 trackDx = dFdx(track), trackDy = dFdy(track);
  float bedArea = abs(trackDx.x * trackDy.y - trackDx.y * trackDy.x);
  float unresolved = smoothstep(0.0007, 0.0022, bedArea);
  float shoeDepth = 0.64 + unresolved * (0.75 * (1.0 - intact) + 0.42 * broken);
  float furrows = 1.12 * harrow.r - shoeDepth * pit + 0.46 * thrown
    - 0.16 * gouge + 0.07 * spill - 0.13 * clump - 0.10 * churn;
  float bedTone = mix(tone + relief - churn * 0.15, rolled + furrows, dryReach);
  sediment = mix(sediment, vec3(0.56, 0.495, 0.428), 0.26 * dryReach);
  diffuseColor.rgb = sand * sediment * mineral * max(0.12, bedTone)
    * mix(vec3(1.0), vec3(0.53, 0.49, 0.43), uWetness) * (1.0 - 0.18 * damp - 0.10 * puddle - 0.09 * rim);
  // The raised sand drains at the sides, before it reaches the roots.
  float outward = abs(track.y) - halfWidth;
  vec3 rootsUv = turfPatchCoord(xz);
  vec3 rootsDx = dFdx(rootsUv), rootsDy = dFdy(rootsUv);
  if (outward > -sandReach) {
    vec2 growth = textureGrad(uNoise3D, rootsUv, rootsDx, rootsDy).rg;
    float runoff = sandVergeColor(diffuseColor.rgb, growth, outward, abs(trackDx.y) + abs(trackDy.y));
    puddle *= 1.0 - 0.91 * runoff;
  }
  // A broken lip of damp soil, with loose roots from the adjoining turf.
  float fromGrass = track.x + track.y * ${DIRT_ENTRY_SKEW} - (${DIRT_1200_TURF_END.toFixed(3)});
  float fringe = 1.0 - smoothstep(0.0, 0.16 + 0.92 * grit.g, abs(fromGrass));
  diffuseColor.rgb *= 1.0 - 0.34 * fringe;
  diffuseColor.rgb += vec3(0.025, 0.047, 0.010) * fringe * smoothstep(0.34, 0.62, rake.r);
  puddle *= 1.0 - fringe;
`;

/** Gives way between its textures, as each of them takes long. */
export function* createDirtMaterial(
  uniforms: CourseUniforms,
  options: {
    detail: THREE.Texture;
    trackHalfWidth: number;
    wetMirror: WetMirror;
  }
): Generator<void, THREE.MeshStandardMaterial> {
  const material = new THREE.MeshStandardMaterial({ map: options.detail, roughness: 0.95 });
  const grains = createSandRelief();
  yield;
  const wear = createSandWear();
  yield;
  const harrow = createSandHarrow();
  material.addEventListener("dispose", () => {
    grains.dispose();
    wear.dispose();
    harrow.dispose();
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, {
      halfWidth: { value: options.trackHalfWidth },
      uSandRelief: { value: grains },
      uSandWear: { value: wear },
      uHarrow: { value: harrow },
      uMirror: { value: options.wetMirror.texture },
      uMirrorUv: { value: options.wetMirror.transform },
      uMirrorEye: { value: options.wetMirror.eye },
      uNoise3D: { value: getNoise3D() },
    });
    shader.vertexShader =
      "attribute vec4 raceCoord;\nvarying vec4 vRaceCoord;\nvarying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vRaceCoord = raceCoord;
        vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader =
      `
      uniform float halfWidth;
      uniform sampler2D uSandRelief, uSandWear, uHarrow, uMirror;
      uniform vec3 uMirrorUv, uMirrorEye;
      varying vec4 vRaceCoord;
      varying vec3 vWorld;
    ` +
      NOISE3D_GLSL +
      SURFACE_GLSL +
      STALL_WEAR_GLSL +
      TURF_PATCH_COORD_GLSL +
      SAND_VERGE_GLSL +
      HOOF_MARKS_GLSL +
      surfaceShadow(shader.fragmentShader)
        .replace("#include <map_fragment>", SAND)
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(mix(0.97, 0.68, uWetness) - 0.12 * damp - 0.085 * fines - 0.15 * sheen,
            0.315, puddle);`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          // Differentiate the physical height, not the fwidth-filtered
          // colour above. Nested screen derivatives are undefined in GLSL.
          float height = grain * 0.022 + grit.g * 0.013 + compact * 0.012 + 0.037 * thrown - 0.044 * pit
            - strike.x * 0.019 - strike.y * 0.014 + strike.z * 0.009 + 0.014 * (spill - gouge) + 0.012 * clump;
          vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
          // The edges of kicked-up grains cannot stand vertically in
          // loose sand. Soften steep banks without losing the shadowed lip.
          vec3 bed = mix(n, bumpNormal(vWorld, n, height), 0.74 * closeDetail * (1.0 - 0.80 * puddle));
          vec2 tilt = slope * (0.94 - 0.27 * uWetness) + side * harrow.g * 0.50 * (1.0 - puddle);
          vec3 sandNormal = normalize(bed + vec3(tilt.x, 0.0, tilt.y));
          normal = normalize(mat3(viewMatrix) * sandNormal);`
        )
        .replace(
          "#include <opaque_fragment>",
          `// A thin sheet of water reflects less of the sand's microstructure than the diffuse layer.
          vec3 filmNormal = normalize(mix(n, sandNormal, 0.26 + 0.24 * rim));
          // Only the broadcast camera sees this projection. The photo-finish
          // and infield cameras have their own view of the same material.
          float visibility = 1.0;
          float release = 0.0;
          vec2 capillary = vec2(0.0);
          if (uWetness > 0.35) {
            // The wind moves only the thin skin of the puddle. Keep the
            // banks and all grit anchored, and filter short ripples out
            // when the grazing view covers several centimetres per pixel.
            vec2 acrossWind = vec2(-uWindDir.y, uWindDir.x);
            vec2 ripples = vec2(dot(xz, uWindDir) - 0.20 * uWindStrength * uTime,
              dot(xz, acrossWind)) * vec2(0.68, 0.31);
            capillary = noise3(vec3(ripples, dot(xz, vec2(0.073, 0.119)) + uTime * 0.064)).rg - 0.5;
            vec2 tiltFilm = (capillary.r * uWindDir + capillary.g * acrossWind)
              * (0.18 * puddle * min(1.0, uWindStrength));
            filmNormal = normalize(filmNormal + vec3(tiltFilm.x, 0.0, tiltFilm.y));
          }
          if (uMirrorUv.z > 0.0 && distance(cameraPosition, uMirrorEye) < 0.01) {
            vec2 uv = (vWorld.xz + (filmNormal.xz - n.xz) * 0.52) * uMirrorUv.z + uMirrorUv.xy;
            vec2 hoof = texture2D(uMirror, uv).rg;
            visibility -= hoof.r * (1.28 - 0.31 * hoof.r) * (0.61 + 0.39 * puddle);
            // Pressure brings buried water up between grains even on a
            // heavy track. In standing water the broken front moves out
            // from the shoe and exposes a darker patch of loosened silt.
            float surge = 1.18 + 1.14 * capillary.g + 0.83 * (grit.g - 0.5);
            float churned = min(1.0, hoof.g * clamp(surge, 0.0, 1.55));
            float crest = 4.0 * churned * (1.0 - churned);
            float froth = crest * clamp(0.42 + 1.67 * capillary.r + 1.35 * capillary.g, 0.0, 1.0);
            release = churned * (0.50 + 0.50 * water);
            float drained = puddle * (1.0 - 0.87 * release);
            puddle = max(drained, froth * (0.33 + 0.52 * water));
            vec2 ripple = capillary * (0.61 * release) + (grit.rg - 0.5) * (0.044 * rim + 0.28 * crest);
            filmNormal = normalize(filmNormal + vec3(ripple.x, 0.0, ripple.y));
          }
          // Project the reflection onto the opposite rail. Near the far
          // edge a grazing ray sees the turf and the dark bank instead of
          // open sky. A ray leaving a foreground puddle clears the rail.
          vec3 ray = reflect(-toEye, filmNormal);
          float across = dot(ray.xz, side);
          float run = (halfWidth - clamp(across * 9.0, -1.0, 1.0) * track.y) / max(0.11, abs(across));
          float altitude = dot(ray, n) * run;
          // The open infield (+lateral) leaves more sky visible between
          // the posts than the tree line and grandstand on the outer side.
          float infield = smoothstep(-0.16, 0.26, across);
          float bankShade = (1.0 - smoothstep(0.22, 2.34, altitude))
            * (1.0 - smoothstep(0.095, 0.22, dot(toEye, n))) * (1.0 - 0.73 * infield);
          vec3 verge = mix(vec3(0.042, 0.071, 0.044), vec3(0.129, 0.166, 0.132), earth.r);
          vec3 reflected = mix(skyColor(ray), verge, bankShade * (0.95 - 0.23 * puddle));
          float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(toEye, filmNormal), 0.0, 1.0), 5.0);
          float suspended = water * clamp(0.27 + 0.48 * (fines - 0.50) + 0.48 * rim
            + 0.56 * (grit.g - 0.50) + 0.16 * (rake.r - 0.50), 0.0, 1.0);
          reflected = mix(reflected, vec3(0.31, 0.24, 0.19), 0.48 * suspended);
          float gloss = puddle * (0.55 - 0.29 * suspended) + damp * 0.12 + uWetness * 0.024 + 0.089 * sheen;
          // The standard environment probe also sees an unobstructed sky.
          // Occlude its specular contribution, preserving the sand below.
          float blocked = 0.88 * uWetness * bankShade;
          blocked += (1.0 - blocked) * (1.0 - visibility) * (0.38 * damp + 0.55 * puddle);
          outgoingLight -= totalSpecular * blocked;
          outgoingLight *= vec3(1.0) - vec3(0.28, 0.34, 0.39) * release;
          outgoingLight = mix(outgoingLight, reflected, fresnel * gloss * visibility);
          outgoingLight *= 1.0 - 0.38 * puddle * (1.0 - visibility);
          #include <opaque_fragment>`
        );
  };
  return material;
}
