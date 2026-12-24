import * as THREE from "three";
import { DIRT_1200_TURF_END, DIRT_ENTRY_SKEW, type CoursePath } from "../../../utils/trackPath";
import type { GroundContact } from "./groundContact";
import { TurfContact } from "./turfContact";
import { surfaceShadow } from "./surfaceShadow";
import { createBladeAtlas } from "./courseRelief";
import { STALL_WEAR_GLSL } from "./stallWear";
import { HOOF_MARKS_GLSL } from "./hoofMarks";
import { getNoise3D, NOISE3D_GLSL } from "./noise3d";
import {
  COURSE_UNIFORMS_GLSL,
  SKY_GLSL,
  SURFACE_GLSL,
  WET_REFLECTION_GLSL,
  WIND_GLSL,
  type CourseUniforms,
} from "./surfaceCommon";
import { CUT_PIGMENT_GLSL, MOWING_GLSL, TURF_COVER_GLSL } from "./turfCover";
import { submitTo } from "./viewCulling";

// Ten to twenty centimetres of neighbouring stems share a growth centre.
// The lower surface and the tips must agree on where dense and sparse
// groups lie. Use world coordinates so a camera cut can't move the roots.
const SWARD_GLSL = /* glsl */ `
  ${STALL_WEAR_GLSL}
  uniform sampler2D uTurfWear;
  // On a long lens the tips merge into a patch of light. Project the
  // moving nap onto both the physical leaves and the cut surface, with
  // the same direction and attenuation on flattened or waterlogged sod.
  float windSheen(float gust, vec2 eye, float worn, float cover) {
    float sway = (gust - 0.44) * min(1.45, uWindStrength) * (1.0 - 0.64 * uWetness);
    float facing = dot(uWindDir, eye - 0.57 * uSunDir.xz);
    return sway * (0.055 + 0.27 * facing) * (0.42 + 0.58 * cover) * (1.0 - 0.83 * worn);
  }
  // Course station wraps at different points on the inner and outer
  // loops. Keep the prints still using the dominant world axis along
  // the track, easing between the two projections on the bends.
  vec2 oldStrikes(vec2 xz, float lateral, vec2 forward, vec2 growth) {
    // Offset each return of the print map along both axes. Keep this
    // drift much slower than a stride so a single shoe stays coherent.
    float lane = lateral + 0.22 * (growth.r - 0.5) + 0.39 * sin(dot(xz, vec2(0.087, -0.069)));
    float axis = smoothstep(0.24, 0.75, forward.y * forward.y);
    vec2 s = (xz + 0.17 * (growth - 0.5) + vec2(-0.31, 0.23) * lateral) / 48.0;
    // Keep the torn toe ahead of the heel on both straights. Each
    // component changes sign only while its projection has zero weight.
    s *= sign(forward);
    vec2 a = texture2D(uTurfWear, vec2(s.x, lane / 16.0)).rg;
    vec2 b = texture2D(uTurfWear, vec2(s.y, lane / 16.0 + 0.37)).rg;
    // Footfalls on soft going part the sod; a drier leaf springs back.
    return mix(a, b, axis) * mix(vec2(1.0), vec2(1.14, 1.42), uWetness);
  }

  // On the right-handed course the field bunches towards the inside from
  // turns three and four (-Z) onto the home straight (+X). Keep intact
  // grass between groups of tracks, especially on the wide outside.
  float laneLoad(float lateral, float growth, vec2 forward, vec3 runs) {
    float home = smoothstep(-0.46, 0.94, forward.x - forward.y);
    // The field spreads as it straightens up. Keep older, lighter
    // tracks several horses wide of the dark line around the bend.
    float drift = lateral + 3.7 * (runs.r - 0.5);
    float inside = smoothstep(4.6, 10.7, drift);
    float fan = home * smoothstep(-4.2, 7.6, drift);
    float pressure = racingTraffic(lateral, growth) * (0.63 + 0.37 * inside)
      + (0.18 + 0.18 * inside) * fan;
    return min(1.0, pressure * (0.32 + 1.36 * runs.g));
  }

  // An isolated footprint survives outside the compressed inner lane.
  // Keep the disturbed roots and bent leaves together, even where the
  // horses have spread across the full width after the start.
  float survivingPrint(float load) {
    float lightTraffic = 1.0 - load;
    return load + 0.39 * lightTraffic * lightTraffic;
  }

  // A run of overlapping prints is a few strides long, not an unbroken
  // stripe. Anchor it in world space so the cut doesn't jump between laps.
  // The fourth channel breaks the wear into groups of neighbouring roots.
  vec3 hoofRuns(vec2 xz, float lateral, vec2 patchGrowth) {
    float drift = dot(vec2(0.63, 0.14), patchGrowth - 0.5);
    vec2 bed = mat2(0.79, -0.61, 0.61, 0.79) * xz;
    vec4 run = noise3(vec3(bed * 0.031 + vec2(0.013, -0.026) * lateral,
      0.19 * (lateral + drift)));
    return vec3(run.r, mix(run.g, run.a, 0.26), run.b);
  }

  float pressedLane(vec3 runs, float roots) {
    return smoothstep(0.24, 0.68, 0.49 * runs.r
      + 0.34 * (1.0 - runs.b) + 0.17 * (1.0 - roots));
  }

  // Mow along the rail, overlapping return passes by slightly different
  // amounts. Tip lean and reflected light must reverse at the same place.
  vec2 finishingPass(float lateral, float roots, float wear, vec3 runs, float facing) {
    float across = lateral + 0.35 * (runs.r - 0.5) + 0.07 * (runs.b - 0.5);
    float swath = across * (2.5 / uStripePeriod);
    float drift = 0.22 * abs(fract(swath * 0.62) - 0.5);
    float lay = 1.0 - 4.0 * abs(fract(swath + 0.25 + drift) - 0.5);
    float roller = 2.0 * smoothstep(-0.32, 0.32, lay) - 1.0;
    float pressure = (1.0 - 0.77 * wear) * (0.58 + 0.42 * roots) * (0.40 + 0.86 * runs.r);
    // A narrow strip cut twice exposes a darker root with pale ends on
    // one shoulder. Break it where the runner has already lifted the sod.
    float overlap = 1.0 - smoothstep(0.01, 0.16, abs(lay));
    float lip = 1.0 - smoothstep(0.01, 0.10, abs(lay - 0.14));
    // A head-on lens sees both the dark sides and the pale cut ends.
    // Keep the pressure change legible without a solid dark stripe.
    float aligned = clamp(facing, -1.0, 1.0);
    float bounce = roller * (0.026 + aligned * (0.21 - 0.096 * abs(aligned))) * (1.0 - 0.41 * uCloudCover);
    float light = bounce + (0.10 * lip - 0.15 * overlap) * (0.28 + runs.g);
    return pressure * vec2(roller, light);
  }

  vec3 stemGroup(vec2 xz, vec2 growth) {
    vec3 clump = noise3(vec3(xz * 0.77 + (growth - 0.5)*0.046,
      0.17 + dot(xz, vec2(0.24,-0.27)))).rgb;
    // Distance alone produces a field of identical hemispheres. Keep the
    // growth centres, breaking up their edges with the finer stems.
    float crown = smoothstep(0.23, 0.72, 0.32 * (1.0 - clump.b) + 0.68 * clump.g);
    return vec3(crown,clump.rg);
  }
`;

const TURF_COLOR = /* glsl */ `
  vec2 xz = vTurfWorld.xz;
  vec2 track = vRaceCoord.xy;
  TurfCover cover = cutTurf(map, xz, vRaceCoord.z, vRaceCoord.w);
  // A hoof leaves a narrow trail of flattened, reflective stems. Follow
  // the course through turns but let successive runners drift off line.
  vec3 runs = hoofRuns(xz, track.y, cover.patchiness);
  vec2 lane = track + (cover.growth - 0.5) * vec2(1.8, 0.64) + (runs.rb - 0.5) * vec2(0.32, 0.13);
  // Resolve thin fibres across the course and longer strips of thatch
  // in the direction of travel with one sample, including on bends.
  vec2 fibres = mat2(0.83, 0.56, -0.56, 0.83) * xz * 0.091 + 0.042 * (cover.patchiness - 0.5);
  vec4 thatch = noise3(vec3(fibres, 0.36 + 0.44 * lane.y));
  vec3 swath = texture2D(map, lane * vec2(0.074, 0.21) + vec2(0.22, 0.37)).rgb;
  float grain = dot(swath, vec3(0.26, 0.59, 0.15)) - 0.20;
  float grit = 1.6 * (thatch.g - 0.5) + 1.9 * grain;

  float traffic = turfMargin(vRaceCoord.z, cover.patchiness.g) * (1.0 - vRaceCoord.w);
  float line = laneLoad(track.y, cover.patchiness.r, vRaceTangent, runs);
  float press = stallWear(xz, cover.patchiness);
  line += (1.0 - line) * press;
  vec2 strikes = oldStrikes(xz, track.y, vRaceTangent, cover.patchiness) * survivingPrint(line);
  float wear = line * (0.08 + 0.92 * pressedLane(runs, cover.rootDensity));
  float trampled = wear * smoothstep(0.23, 0.69, 0.47 * thatch.r + 0.30 * runs.g + 0.23 * (1.0 - thatch.b));
  wear = max(wear, press);
  trampled = max(trampled, press * (0.52 + 0.48 * thatch.g));
  // Filter out the narrow shoe groove before the larger depression.
  // Only a broken lip or a fresh cut through the roots exposes soil.
  vec2 span = fwidth(track);
  float footprint = length(span);
  // At grazing angles even a focused pixel integrates over several
  // stems. Preserve the colour of the mown swath beneath those tips.
  float stems = 1.0 - smoothstep(0.009, 0.060, footprint);
  float closeDetail = 1.0 - smoothstep(0.073, 0.23, footprint);
  // Looking along the course, a pixel can cover 25 cm in depth but only
  // 1 cm across. Keep the narrow axis of laid grass and longer impressions
  // until they merge too. The shoe groove still needs both axes resolved.
  float fibreDetail = 1.0 - smoothstep(0.042, 0.21, length(span * vec2(0.20, 1.0)));
  float shoeDetail = 1.0 - smoothstep(0.073, 0.23, length(span * vec2(0.57, 1.0)));
  float groove = 1.0 - smoothstep(0.016, 0.074, footprint);
  vec3 mark = hoofMarks(track + (runs.rg - 0.5) * 0.16 + (cover.patchiness - 0.5) * 0.21,
    0.026 + 0.43 * wear + 0.49 * trampled, grit);
  float divot = min(1.0, mark.x + mark.y * 0.42 * groove);
  // Repeated strikes leave longer scuffs than a single shoe. The broad
  // exposed roots stay visible after individual grooves drop below a pixel.
  float abrasion = 0.37 * (1.0 - thatch.b) + 0.29 * thatch.g + 0.19 * runs.r
    + 0.15 * (1.0 - cover.crown) + 0.14 * grit;
  // Concentrate exposed soil in the thin patches and elongated hoof runs.
  // A smooth transition avoids painting the whole inside lane brown.
  float rubbed = smoothstep(0.51, 0.75, abrasion + 0.09 * (cover.dry - 0.30)) * wear;
  float torn = trampled * smoothstep(0.18, 0.58, grit);
  float stubble = smoothstep(0.38, 0.72, 0.44 * (1.0 - cover.rootDensity)
    + 0.29 * (1.0 - cover.crown) + 0.27 * runs.g);

  vec3 base = cover.color * (1.0 + grain * (0.38 + 0.32 * closeDetail));
  vec3 sight = normalize(cameraPosition - vTurfWorld);
  vec2 eye = sight.xz;
  // Flattened leaves point down the course. The highlight changes sign
  // between the approaching field and a camera following it away.
  float nap = dot(eye, vRaceTangent);
  vec2 pass = finishingPass(track.y, cover.rootDensity, wear, runs, dot(eye - 0.52 * uSunDir.xz, vRaceTangent));
  base *= 1.0 + (runs.g - 0.5) * (0.13 + 0.17 * line) + 0.22 * (thatch.g - 0.5) * stems;
  base *= 1.0 + 0.27 * (runs.r - 0.5) * (1.0 - wear);
  // Healthy clumps retain cool green pigment. The repeated footfalls
  // expose straw under the canopy in discontinuous runs along the rail.
  float faded = clamp(0.41 * cover.dry + 0.65 * wear + 0.27 * trampled, 0.0, 1.0);
  base *= mix(vec3(0.96, 1.0, 0.93), vec3(1.20, 0.93, 0.76), faded);
  base *= 1.0 + trampled * (nap * 0.16 - 0.11) * (1.0 - uWetness * 0.5);
  // Between the visible tips, read the root mat in the direction that
  // the stems lean. Compressed stems cast a shorter shadow and show a
  // narrow band of silver along the direction of travel. The second
  // sample faces the sun, so a clump shades only the side away from it.
  vec2 stemLay = cover.lay + vRaceTangent * (0.82*trampled + 0.45*pass.x);
  vec3 tuft = stemGroup(xz, cover.patchiness);
  vec3 overhang = stemGroup(xz + (uSunDir.xz - stemLay * 0.51) * 0.052, cover.patchiness);
  float healthy = (1.0 - 0.68*trampled) * (0.57 + 0.43*cover.rootDensity);
  float raised = (tuft.x-0.5)*0.64 + (tuft.y-0.5)*0.36;
  float shade = max(0.0, overhang.x - tuft.x);
  float skylight = 1.0 - 0.73*uCloudCover;
  // The hollows between clumps are wider than the individual stalks.
  // Retain this relief when a low angle averages several stalks together.
  float tuftDetail = healthy * (closeDetail * (0.86 + 0.14 * stems)
    + 0.43 * fibreDetail * (1.0 - closeDetail));
  float crest = max(0.0, tuft.x - overhang.x);
  // Diffuse skylight still reaches the deepest gaps between the stems.
  base *= max(0.33, 1.0 + tuftDetail * (0.58*raised + 0.32*(tuft.z-0.5)
    + (0.76*crest - 1.06*shade)*skylight - 0.058));
  // Flattened leaves form ribbons along the running line. The two
  // frequencies share a sample: resolve the blades up close and carry
  // the broader, uneven streaks through a telephoto pan.
  float shaft = smoothstep(0.30, 0.72, thatch.g) - 0.5;
  float streak = smoothstep(0.28, 0.73, 0.68 * thatch.r + 0.32 * runs.r) - 0.5;
  base *= 1.0 + (shaft * 0.21 * stems + streak * 0.42 * fibreDetail) * (0.55 + trampled);
  base += vec3(0.025,0.032,0.014) * max(0.0,dot(eye-uSunDir.xz,stemLay))
    * (0.33 + 0.65*tuft.x + 0.54*shaft) * skylight * closeDetail;
  // Pale cut stems surround the exposed root mat. Avoid an abrupt jump
  // from green to bare soil as the lens resolves the individual tracks.
  base = mix(base, vec3(0.156, 0.164, 0.059), stubble * (0.11 + 0.30 * wear));
  vec3 exposed = mix(vec3(0.102, 0.067, 0.029), vec3(0.204, 0.141, 0.059), cover.dry);
  // A handful of darker, broken runs on the well-used inside line.
  // Raised roots along the edge of a scuff are lighter than its centre.
  // Strikes break up a scuff into dents and tufts. The sampled fraction
  // of pressed grass survives when the heel shape is smaller than a pixel.
  float scuff = 0.31 * runs.g + 0.24 * (1.0 - runs.b) + 0.30 * thatch.r
    + 0.15 * (1.0 - cover.rootDensity) + 0.33 * strikes.r;
  float cut = wear * smoothstep(0.50, 0.72, scuff);
  // A torn edge lifts a tuft with its pale underside facing out. Only
  // parts of a rim survive the next pass, so no complete ring forms.
  float frayed = smoothstep(0.32, 0.78, 0.67 * thatch.a + 0.33 * thatch.g);
  float clipped = wear * frayed * smoothstep(0.41, 0.57, scuff) * (1.0 - smoothstep(0.57, 0.71, scuff));
  // Unbroken stems screen the soil between isolated scuffs. The blade
  // tips hide more of the soil as the camera looks across the course.
  // Deeper holes punched through the roots remain visible below.
  float viewHeight = sight.y;
  float exposedArea = max(rubbed, cut) * mix(0.39, 0.77, smoothstep(0.0, 0.51, viewHeight));
  base = mix(base, exposed, exposedArea);
  base = mix(base, vec3(0.265, 0.231, 0.081), clipped * (0.56 - 0.29 * uWetness));
  base *= 1.0 - 0.23 * cut;
  base = mix(base, vec3(0.072, 0.048, 0.021), torn * (0.27 + 0.43 * closeDetail));
  base = mix(base, vec3(0.043, 0.028, 0.013), divot * (0.37 + 0.43 * wear) * shoeDetail);
  base += vec3(0.097, 0.079, 0.036) * mark.z * groove;
  float moisture = uWetness * (1.0 + traffic * (0.18 * trampled - 0.35 * runs.r));
  // Average the unresolved tip/soil mixture at telephoto distance.
  // The mowing bands are shared by both layers and retain their shape.
  float coverage = 0.54 + 0.14 * closeDetail + 0.32 * stems;
  vec3 pitch = mix(cover.color, base, coverage);
  float layLight = pass.y * (1.0 - 0.73 * cut) * (1.0 - smoothstep(0.25, 1.3, span.y));
  // Across the nap, glossy stems show a cooler green. Towards the cut
  // ends more of the pale straw underneath contributes to the swath.
  pitch *= 1.0 + vec3(1.08, 0.82, 0.51) * layLight;
  // Smooth, pale cut ends around a short dark tear. Preserve the
  // fraction of disturbed ground through the telephoto mip levels.
  float pressureMark = min(1.0, strikes.r * (0.65 + 0.69 * wear + 0.45 * trampled));
  float hole = min(1.0, strikes.g * (0.72 + 0.54 * wear + 0.42 * stubble + 0.83 * trampled));
  // The laid stems reflect the sky along the direction of travel.
  // Keep that silver edge off the bare roots at the toe of each print.
  float silver = clamp(0.41 + 0.43 * nap + 0.52 * streak, 0.0, 1.0);
  // Only the fringe of a loaded hoof can light up. The centre stays
  // low and bruised, even when looking straight into the flattened nap.
  float bruised = smoothstep(0.07, 0.44, pressureMark + 0.26 * hole);
  float rim = max(0.0, pressureMark - hole) * (1.0 - 0.81 * bruised);
  pitch *= 1.0 - pressureMark * (0.61 - 0.31 * silver);
  // Hooves turn up the pale underside of the turf beside the bruise.
  // A group of laid stems is large enough to survive a telephoto pan.
  float bent = smoothstep(0.26, 0.74, 0.47 * frayed + 0.53 * runs.g);
  float ends = (0.26 + 0.74 * silver) * (0.89 * rim + 0.62 * bent * clipped);
  pitch += vec3(0.173, 0.173, 0.086) * ends * (1.0 - 0.62 * uWetness);
  // The broken root mat in the depression is the same soil as the
  // broad scuff above, shaded by its depth and slower to dry.
  vec3 rootShade = exposed * (0.39 + 0.26 * thatch.r) * (1.0 - 0.31 * uWetness);
  float screened = healthy * (1.0 - smoothstep(0.08, 0.46, viewHeight));
  // Successive prints part the roots in short, connected runs. Gate
  // this by the actual print coverage so intact turf stays undisturbed.
  float abraded = smoothstep(0.39, 0.71, 0.58 * runs.g + 0.42 * thatch.r + 0.31 * streak);
  float rootDepth = hole + (1.0 - hole) * wear * bruised * (0.29 + 0.57 * abraded);
  pitch = mix(pitch, rootShade, rootDepth * (1.0 - 0.43 * screened));
  float breeze = windSheen(windStrength(xz), eye, wear, cover.rootDensity);
  pitch *= 1.0 + vec3(0.81, 1.0, 1.24) * breeze * (1.0 - rootDepth);
  diffuseColor.rgb = wetTurf(mix(cover.color, pitch, traffic), moisture);
  // The end of the chute collects sand dragged back onto the short grass.
  // Work in ribbon coordinates so the crossed turf loops stay untouched.
  float toSand = ${DIRT_1200_TURF_END.toFixed(3)} - track.x - track.y * ${DIRT_ENTRY_SKEW};
  if (abs(toSand) < 2.0) {
    float fringe = 0.61 * thatch.g + 0.39 * runs.b;
    float spill = 1.0 - smoothstep(0.0, 0.29 + 1.45 * fringe, abs(toSand));
    float gritCover = spill * smoothstep(0.07, 0.75, fringe + 1.37 * grain);
    vec3 loose = mix(vec3(0.25, 0.18, 0.12), vec3(0.102, 0.071, 0.045), uWetness);
    diffuseColor.rgb = mix(diffuseColor.rgb, loose * (0.63 + 0.65 * thatch.r), gritCover);
  }
`;

export function createTurfMaterial(
  map: THREE.Texture,
  uniforms: CourseUniforms,
  stripePeriod: number,
  wear: THREE.Texture
) {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.84 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, {
      uNoise3D: { value: getNoise3D() },
      uStripePeriod: { value: stripePeriod },
      uTurfWear: { value: wear },
    });
    const turfVaryings = "varying vec4 vRaceCoord;\nvarying vec2 vRaceTangent;\nvarying vec3 vTurfWorld;\n";
    shader.vertexShader =
      "attribute vec4 raceCoord;\nattribute float crossCut;\n" +
      turfVaryings +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        // UV.y spans the actual ribbon width, including the narrower chute.
        vRaceCoord = vec4(raceCoord.xy, uv.y * 2.0 - 1.0, crossCut);
        vRaceTangent = raceCoord.zw;
        vTurfWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader =
      turfVaryings +
      NOISE3D_GLSL +
      SURFACE_GLSL +
      HOOF_MARKS_GLSL +
      TURF_COVER_GLSL +
      SWARD_GLSL +
      surfaceShadow(shader.fragmentShader)
        .replace("#include <map_fragment>", TURF_COLOR)
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          // Differentiate the physical heights before fading the smallest
          // detail. Divot and groove colours contain screen derivatives.
          float bladeHeight = cover.height + traffic * (0.013 * cover.crown + 0.011 * cover.rootDensity
            + 0.014 * raised * healthy + 0.007 * shaft * trampled + 0.009 * streak
            - 0.013 * rubbed - 0.013 * torn - mark.x * 0.016 - mark.y * 0.006 + mark.z * 0.005
            + 0.012 * clipped - 0.018 * cut - 0.023 * strikes.x - 0.029 * strikes.y);
          vec3 n = normalize(cross(dFdx(vTurfWorld), dFdy(vTurfWorld)));
          // Bent stems tilt the average reflecting surface even after fine
          // relief has filtered away. Do not mute that sheen on long lenses.
          vec2 tilt = traffic * stemLay * (0.18 + 0.16*trampled) * coverage;
          vec3 turfNormal = normalize(mix(n, bumpNormal(vTurfWorld, n, bladeHeight), closeDetail * (0.50 + 0.26 * stems))
            + vec3(tilt.x, 0.0, tilt.y));
          normal = normalize(mat3(viewMatrix) * turfNormal);`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.59, moisture)
            - traffic * (0.09 * trampled + 0.10 * rim - 0.12 * hole);`
        )
        .replace(
          "#include <opaque_fragment>",
          `
          outgoingLight = canopyLight(outgoingLight, totalSpecular, reflectedLight.indirectDiffuse,
            vTurfWorld, pressureMark * traffic);
          // The sun picks out swaths of bent stems along the direction
          // of mowing. Light from the whole sky fills in these furrows
          // in the shadow of the grandstand and of the running field.
          float glancing = traffic * (1.0 - 0.72 * rootDepth) * (1.0 - 0.66 * uWetness);
          float cutLight = (pass.x * (0.48 + 0.40 * nap) + 0.63 * streak) * (1.0 - wear);
          // The sunlight just misses the bottom of individual shallow
          // prints. In a continuous churn the exposed soil already
          // carries that shadow. Fade before the lens loses each dent.
          float scuffShade = smoothstep(0.034, 0.16, pressureMark + 0.46 * hole)
            * (1.0 - line) * (1.0 - smoothstep(0.08, 0.32, footprint));
          outgoingLight += min(outgoingLight, reflectedLight.directDiffuse) * glancing
            * (0.24 * cutLight - 0.66 * scuffShade);
          if (uWetness > 0.0) {
            // The sky is reflected by many damp leaves within one
            // pixel. Average their normals as the blades merge, keeping
            // a brighter sheen on the flattened edges of the prints.
            vec3 wetNormal = normalize(mix(turfNormal, n, traffic * (0.71 - 0.40 * stems)));
            float gloss = 0.13 + traffic * (0.021 * trampled + 0.038 * rim - 0.034 * hole);
            outgoingLight = wetReflection(outgoingLight, vTurfWorld, wetNormal, uWetness * gloss);
          }
          #include <opaque_fragment>`
        );
  };
  return material;
}

// ----- 芝の葉 -----
// A short, sampled strip follows the leader through bends, chutes and lap changes.
// Interpolate the same centreline and elevation used by the hoof and the ground mesh.
const TRACK_GLSL = /* glsl */ `
  uniform sampler2D uLeafShadow;
  uniform vec3 uContactTransform;
  uniform vec3 uTrackSamples[33];
  uniform vec2 uTrackTangent[33];
  uniform float uStripStart;
  uniform float uTurfEnd;
  vec3 trackToWorld(vec3 p, out vec2 forward) {
    float u = clamp((p.x - uStripStart) * 0.25, 0.0, 31.9999);
    int i = int(u);
    vec3 a = uTrackSamples[i];
    vec3 b = uTrackSamples[i + 1];
    // Interpolate both endpoints' tangents. Using the chord for a whole four
    // metres leaves bare wedges in bends and doubles up adjacent tufts.
    forward = normalize(mix(uTrackTangent[i], uTrackTangent[i + 1], fract(u)));
    return mix(a, b, fract(u)) + vec3(-forward.y * p.z, p.y, forward.x * p.z);
  }
`;
const BLADE_VERTEX = /* glsl */ `
  vec2 root = vec2(aBlade.x, sign(aBlade.y) * mix(uZone.x, uZone.y, abs(aBlade.y)));
  // 周期 uPeriod で並べた芝を、注視点に一番近い周期へ折り返す（芝自体は地面に対して動かない）
  root.x += uPeriod * floor((uCenter - root.x) / uPeriod + 0.5);
  float fromCenter = abs(root.x - uCenter) / (uPeriod * 0.5);
  // 帯の端へ向かって背を低くして、芝が生えている範囲の境目を見せない
  // Ease into the shorter under-rail cut over a metre of grass.
  float margin = 1.0 - smoothstep(0.855 + 0.064 * aBlade.w + 0.024 * uFullTurf, 1.0, abs(aBlade.y));
  float endOfGrass = uTurfEnd - root.y * ${DIRT_ENTRY_SKEW};
  float coverage = margin * (1.0 - smoothstep(0.35, 1.0, fromCenter)) * (1.0 - step(endOfGrass, root.x));
  vec2 forward;
  vec3 anchor = trackToWorld(vec3(root.x, 0.0, root.y), forward);
  // The moving field has no static bounds. Cull a whole tuft before
  // fetching its growth, wear and contact maps. All four vertices use
  // the same anchor. Half the fan spans at most 0.5 * 19.6 * 1.12
  // widths. The nap (<= 3.11 lengths) and height together fit within
  // 3.5 lengths, plus wind and the buried base.
  vec4 clip = projectionMatrix * (modelViewMatrix * vec4(anchor, 1.0));
  float reach = 11.0 * uBladeWidth + 1.52 * uBladeHeight * (3.5 + 0.255 * uWindStrength) + 0.006;
  vec2 lens = abs(vec2(projectionMatrix[0][0], projectionMatrix[1][1])) + abs(projectionMatrix[2].xy);
  if (coverage == 0.0 || any(greaterThan(abs(clip.xy), clip.w + reach * (lens + 1.0)))) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Carry changes in grass growth from the surface up through the leaves.
  vec3 patchGrowth = turfPatch(anchor.xz);
  float clump = rootCover(patchGrowth);
  vec3 groupGrowth = stemGroup(anchor.xz, patchGrowth.rg);
  float rise = (groupGrowth.x-0.5)*0.64 + (groupGrowth.y-0.5)*0.36;
  float edgeCover = turfMargin(aBlade.y, patchGrowth.g);
  float worn;
  vec2 strikes = vec2(0.0);
  vec2 pass = vec2(0.0);
  vec3 eye = normalize(cameraPosition - anchor);
  if (uFullTurf > 0.0) {
    vec3 runs = hoofRuns(anchor.xz, root.y, patchGrowth.rg);
    float load = laneLoad(root.y, patchGrowth.r, forward, runs);
    float traffic = load * edgeCover;
    strikes = oldStrikes(anchor.xz, root.y, forward, patchGrowth.rg) * survivingPrint(load) * edgeCover;
    worn = traffic * (0.08 + 0.92 * pressedLane(runs, clump));
    pass = finishingPass(root.y, clump, worn, runs, dot(eye.xz - 0.52 * uSunDir.xz, forward)) * edgeCover;
  } else {
    worn = racingTraffic(root.y, patchGrowth.r) * edgeCover * (0.22 + 0.78 * (1.0 - clump));
  }
  worn = max(worn, stallWear(anchor.xz, patchGrowth.rg) * edgeCover);
  float angle = aBlade.w * 6.28318;
  vec2 axis = vec2(cos(angle), sin(angle));
  vec2 across = axis * position.x * uBladeWidth * (13.3 + 6.3 * aBlade.z) * smoothstep(0.0, 0.50, coverage);
  across *= 1.0 - (0.14 - 0.24 * rise) * uFullTurf;
  // A tuft can span a whole hoof. Sample the load at each end of the
  // tuft so grass touching the shoe bends before the rest of the clump.
  vec2 contactUv = (anchor.xz + across) * uContactTransform.z + uContactTransform.xy;
  float occlusion = texture2D(uLeafShadow, contactUv).r;
  float pressed = smoothstep(0.49, 0.79, occlusion);
  float lengthAtRest = uBladeHeight * (0.46 + 0.70 * aBlade.z) * coverage * (0.71 + 0.60 * clump - 0.38 * worn);
  // Vary which end is taller and let the central shoots rise above the
  // cropped edges. Keep the dirt chute, height cap and contact plane.
  float taper = position.x * (fract(aBlade.z * 23.79) - 0.5);
  lengthAtRest *= 1.0 + (0.73 * rise + 0.09 + 0.92 * taper) * uFullTurf;
  lengthAtRest *= 1.0 - min(0.94, 0.77 * strikes.r + 1.43 * strikes.g);
  lengthAtRest = min(lengthAtRest, 1.52*uBladeHeight*coverage);
  float height = lengthAtRest * (1.0 - 0.83 * pressed);
  float t = position.y;
  // 濡れた葉は重くてあまりなびかない
  float gust = windStrength(anchor.xz);
  float wind = gust * (1.0 - 0.5 * uWetness);
  // 先端ほど風下へ倒し、倒れた分だけ背を縮める
  vec2 nap = vec2(-axis.y, axis.x) * (0.18 + 0.47 * fract(aBlade.z * 41.73));
  // Stems are bent along the local path, which reverses on the back stretch.
  nap += 1.13 * (patchGrowth.gb - 0.5) + 0.66 * worn * forward;
  nap += uFullTurf * ((groupGrowth.yz-0.5)*0.82 + forward * mix(0.35 * pass.x, 0.42, worn));
  vec2 lean = (nap + uWindDir * (0.045 + 0.21 * wind) * uWindStrength) * t * height;
  // The flattened part of each stem lies along the running line.
  lean += forward * (0.84 * pressed * lengthAtRest * t);
  vec3 transformed = anchor + vec3(across.x + lean.x, t * height * (1.0 - 0.16 * wind) - 0.005 * (1.0 - t), across.y + lean.y);
  vBladeWorld = transformed;
  float tuft = floor(fract(aBlade.w * 17.83) * 8.0);
  vBladeUv = (vec2(mod(tuft, 2.0), floor(tuft * 0.5)) + vec2(position.x + 0.5, t)) * vec2(0.5, 0.25);
  float transmitted = max(0.0, -dot(eye, uSunDir)) * (1.0 - uCloudCover);
  // The tip of a blade transmits more light than the root. Keep the
  // mean colour of the tuft close to the surface under it as it recedes.
  float light = mix(0.49, 1.43 + transmitted * 0.69, t) * (0.76 + 0.48 * fract(aBlade.z * 7.0));
  // GroundContact will shade both the turf and the leaf tips. Its map
  // is only needed here to bend the stems underneath a planted hoof.
  float lawn = mix(mowingLight(anchor.xz, patchGrowth, projectionMatrix[1][1]), 1.0, edgeCover);
  float fieldLight = mix(1.0, 0.74, uWetness) * lawn * (1.0 - 0.44 * pressed);
  fieldLight *= 1.0 + windSheen(gust, eye.xz, worn, clump) * (1.0 - pressed) * edgeCover;
  fieldLight *= tuftLight(patchGrowth, edgeCover, uFullTurf) * (1.0 + pass.y);
  vBladeShade = mix(1.0, light, coverage) * fieldLight * (0.89 + 0.26 * clump - 0.22 * worn);
  // The shoe holds the leaves flat. As each tip springs up it flashes
  // in the direction of travel, then returns to the surrounding growth.
  vec2 direction = mix(nap, forward, pressed);
  float caught = clamp(dot(eye.xz-uSunDir.xz,direction), -1.2, 1.2) * (1.0-0.62*uCloudCover);
  float spring = 4.0*pressed*(1.0-pressed);
  // A short wet tuft is only a few pixels high in the head-on start
  // shot. Keep its dark base and pale cut edge without extending any
  // tip into the hoof wall. Use the same growth centres as the ground.
  float cutLight = 1.0 + (1.0 - uFullTurf) * max(-0.85, 0.82 * rise + 0.66 * (t - 0.46)
    + 0.34 * (patchGrowth.g - 0.5) - 0.12 * worn);
  vBladeShade *= cutLight;
  vBladeShade *= 1.0 + uFullTurf * (0.31*rise + (0.23 + 0.29*spring)*caught*t
    + 0.43*(t-0.50) - 0.09*worn);
  // The raised side of a tuft facing the sun is brighter than the
  // stems packed in its lee. Shade across the whole fan of leaves,
  // independently of the camera and the folds of individual blades.
  float edge = position.x * dot(axis, uSunDir.xz);
  float openSky = (1.0 - uCloudCover) * (1.0 - pressed);
  vBladeShade *= 1.0 + uFullTurf * openSky * (0.76 * edge * t + 0.21 * (groupGrowth.x - 0.5));
  // Low-frequency colour of the tuft when the camera can no longer
  // resolve its individual faces. Keep the hoof shadow in both bands.
  vBladeMean = (0.91 + 0.21 * clump - 0.22 * worn + 0.21 * rise
    - uFullTurf * (0.085 + 0.12 * clump)) * fieldLight * cutLight;
  // At long focal lengths the leaf edges merge well before the tuft
  // itself. Retain its shaded base and the shoulder facing the sky,
  // without carrying single-blade glints through the mip chain.
  // A grazing view sees several raised tufts through one another.
  // Their exposed tips receive light from the same hemisphere. Keep
  // the contact under the hoof, but average their light through depth.
  float overlap = uFullTurf * (1.0 - smoothstep(0.05, 0.41, eye.y));
  float rootLight = (t - 0.32) * (0.44 + 0.14 * openSky);
  vBladeMean *= 1.0 + uFullTurf * (rootLight + 0.12 * rise + 0.18 * edge * openSky);
  float sharedLight = fieldLight * (1.01 - 0.18 * worn);
  vBladeMean = mix(vBladeMean, sharedLight, 0.52 * overlap);
  vBladeShade = mix(vBladeShade, vBladeMean, 0.34 * overlap);
  float compression = 1.0 - min(0.78, 0.31 * strikes.r + 0.94 * strikes.g
    + 0.25 * worn * smoothstep(0.07, 0.44, strikes.r + 0.26 * strikes.g));
  vBladeShade *= compression;
  vBladeMean *= compression;
  vBladeStraw = 0.45 * (1.0 - clump) + (0.27 + 0.12 * uFullTurf) * worn
    - 0.49 * rise + 0.62 * max(0.0, strikes.r - strikes.g);
  vBladeFold = dot(axis, eye.xz + uSunDir.xz) * t;
`;

export interface GrassFieldOptions {
  /** 葉の本数 */
  count: number;
  contact: GroundContact;
  wear: THREE.Texture;
  /** x 方向の周期。この長さの帯を注視点の近くへ折り返して使う */
  period: number;
  /** 芝の面と葉で共有する刈り込みの縞の周期（m） */
  stripePeriod: number;
  bladeHeight: THREE.IUniform<number>;
  bladeWidth: number;
  color: THREE.ColorRepresentation;
}

/** Slices across the track in which the tufts are stored. */
const COLUMNS = 64;
/** How far a tuft can lean over its slice in the strongest wind, with room for the bend between two samples of the track. */
const OVERHANG = 0.65;

// Adjacent instances are likely to run in the same SIMD group. Keep
// them close in space so the frustum test in BLADE_VERTEX can skip
// growth and wear sampling for the entire group. Preserve the draw
// order within each patch because leaves do not write depth.
function groupTufts(blades: Float32Array, period: number) {
  const rows = 16;
  const offsets = new Uint32Array(COLUMNS * rows);
  const patch = (i: number) => {
    // The very last root can round up to the end of the strip in float32.
    const x = Math.min(COLUMNS - 1, Math.floor((blades[i] * COLUMNS) / period));
    const y = Math.min(rows - 1, Math.floor((1 + blades[i + 1]) * rows * 0.5));
    return x * rows + y;
  };
  for (let i = 0; i < blades.length; i += 4) offsets[patch(i)] += 4;
  let next = 0;
  for (let i = 0; i < offsets.length; i++) {
    const size = offsets[i];
    offsets[i] = next;
    next += size;
  }
  const grouped = new Float32Array(blades.length);
  for (let i = 0; i < blades.length; i += 4) {
    const cell = patch(i);
    const start = offsets[cell];
    for (let j = 0; j < 4; j++) grouped[start + j] = blades[i + j];
    offsets[cell] += 4;
  }
  // By now every offset has moved on to the end of its patch.
  const columns = Uint32Array.from({ length: COLUMNS + 1 }, (_, x) => (x ? offsets[x * rows - 1] / 4 : 0));
  return { grouped, columns };
}

/**
 * カメラの近くだけに生やす芝の葉。コース全長に生やすと本数が膨大になるので、
 * 一定の周期で並べた帯を頂点シェーダーで注視点の近くへ折り返す。
 */
export class GrassField {
  readonly mesh: THREE.Mesh;
  /** The rest of the tufts in view, where the strip in view passes the end of the buffer. */
  private readonly wrapped: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  /** The same buffers, read from the first tuft of each slice onwards. */
  private readonly slices: THREE.InstancedBufferGeometry[] = [];
  /** The first tuft of every slice, and the number of tufts. */
  private readonly columns: Uint32Array;
  private readonly period: number;
  /** Both ends of the lines between the slices, for as long as `firstSlice` holds. */
  private readonly edges = Array.from({ length: 2 * (COLUMNS + 2) }, () => new THREE.Vector3());
  private readonly forward = new THREE.Vector2();
  private firstSlice?: number;
  private readonly material: THREE.MeshStandardMaterial;
  /** Also sampled by the uncut clumps beneath the rail. Owned by this field. */
  readonly atlas = createBladeAtlas();
  private readonly shadow = new TurfContact();
  private readonly field = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  private readonly contact: GroundContact;
  private readonly clock: CourseUniforms["uTime"];
  private readonly center = { value: 0 };
  /** 葉を生やす |z| の範囲（内側, 外側） */
  private readonly zone = { value: new THREE.Vector2(0, 1) };

  private readonly samples = Array.from({ length: 33 }, () => new THREE.Vector3());
  private readonly tangents = Array.from({ length: 33 }, () => new THREE.Vector2());
  private readonly stripStart = { value: Infinity };
  private readonly turfEnd = { value: 1e8 };
  private readonly fullTurf = { value: 1 };
  private path?: CoursePath;

  constructor(uniforms: CourseUniforms, options: GrassFieldOptions) {
    this.period = options.period;
    this.contact = options.contact;
    this.clock = uniforms.uTime;
    // A randomly oriented tuft covers several centimetres of the sward.
    // Only its tips move with the wind, the roots stay fixed in world space.
    const shape = [-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0];
    this.geometry.setAttribute("position", new THREE.Float32BufferAttribute(shape, 3));
    this.geometry.setIndex([0, 1, 2, 1, 3, 2]);
    // x は周期内の位置、y は -1..1（符号で内外どちら側か、絶対値で zone 内の位置）
    const blades = new Float32Array(options.count * 4);
    // Re-entering the race or constructing a shorter mobile buffer keeps the
    // same plants in the same positions, independent of the race RNG.
    let seed = 1729;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < options.count; i += 1) {
      // Jitter a low-discrepancy sequence to keep gaps short even on mobile.
      // Bias density towards the inner rail where horses usually run.
      const along = (i * 0.754877666 + random() * 0.00084) % 1;
      const across = (i * 0.569840291 + random() * 0.0035) % 1;
      blades[i * 4] = along * options.period;
      blades[i * 4 + 1] = across * (2 + 1.21 * (1 - across)) - 1;
      blades[i * 4 + 2] = random();
      blades[i * 4 + 3] = random();
    }
    const { grouped, columns } = groupTufts(blades, options.period);
    const roots = new THREE.InstancedInterleavedBuffer(grouped, 4);
    this.columns = columns;
    this.geometry.setAttribute("aBlade", new THREE.InterleavedBufferAttribute(roots, 4, 0));
    this.geometry.instanceCount = options.count;

    this.material = new THREE.MeshStandardMaterial({
      color: options.color,
      roughness: 0.8,
      alphaToCoverage: true,
      // Test the blades against the runners, but keep the continuous
      // ground depth for contact shading and camera motion. At grazing
      // angles a few centimetres of grass otherwise produce dark pits.
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms, {
        uCenter: this.center,
        uBladeAtlas: { value: this.atlas },
        uTurfWear: { value: options.wear },
        uLeafShadow: { value: this.shadow.texture },
        uContactTransform: { value: this.shadow.transform },
        uNoise3D: { value: getNoise3D() },
        uZone: this.zone,
        uPeriod: { value: options.period },
        uStripePeriod: { value: options.stripePeriod },
        uBladeHeight: options.bladeHeight,
        uFullTurf: this.fullTurf,
        uBladeWidth: { value: options.bladeWidth },
        uTurfEnd: this.turfEnd,
        uTrackSamples: { value: this.samples },
        uTrackTangent: { value: this.tangents },
        uStripStart: this.stripStart,
      });
      // Under MSAA a pixel centre can lie far outside a subpixel triangle.
      // Interpolate at a covered sample to avoid black/white pinpricks.
      const leafVaryings = `
        uniform float uFullTurf;
        centroid varying float vBladeShade;
        centroid varying float vBladeMean;
        centroid varying float vBladeFold;
        varying float vBladeStraw;
        centroid varying vec2 vBladeUv;
        centroid varying vec3 vBladeWorld;
      `;
      shader.vertexShader =
        leafVaryings +
        "attribute vec4 aBlade;\nuniform float uCenter;\nuniform vec2 uZone;\nuniform float uPeriod;\nuniform float uBladeHeight;\nuniform float uBladeWidth;\n" +
        // 頂点シェーダーでは風の関数だけ使う（SURFACE_GLSL の凹凸関数はフラグメント専用の dFdx を含む）
        COURSE_UNIFORMS_GLSL +
        NOISE3D_GLSL +
        WIND_GLSL +
        TRACK_GLSL +
        MOWING_GLSL +
        SWARD_GLSL +
        shader.vertexShader
          // 葉は細いので向きどおりに陰影をつけるとちらつく。地面と同じ上向きの法線で照らす
          .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
          .replace("#include <begin_vertex>", BLADE_VERTEX);
      shader.fragmentShader =
        "uniform sampler2D uBladeAtlas;\n" +
        leafVaryings +
        COURSE_UNIFORMS_GLSL +
        CUT_PIGMENT_GLSL +
        SKY_GLSL +
        WET_REFLECTION_GLSL +
        surfaceShadow(shader.fragmentShader)
          .replace(
            "#include <color_fragment>",
            `#include <color_fragment>
              vec4 leaf = texture2D(uBladeAtlas, vBladeUv);
              // Filter the last few pixels before a whole tuft would collapse
              // to one texel. Coverage is used by MSAA, with a cutout fallback.
              float footprint = length(fwidth(vBladeUv));
              float visible = 1.0 - smoothstep(0.052 + 0.032*uFullTurf, 0.20 + 0.08*uFullTurf, footprint);
              // Premultiplied mip levels have the mean coverage of the
              // entire tuft. A fixed alpha test would cut away all tips
              // well before the long lens loses sight of the roots.
              float coverage = leaf.a * visible;
              float filtered = smoothstep(0.008,0.057,footprint) * (0.78 + 0.22*uFullTurf);
              if (coverage < 0.22 - 0.116*filtered) discard;
              // A tuft is still several pixels tall after its blades have
              // merged. A second layer of leaves shows through gaps in
              // the first, without thickening the cutout silhouette.
              float tuft = filtered * (1.0 - smoothstep(0.053, 0.145, footprint));
              coverage += 0.72 * tuft * coverage * (1.0 - coverage);
              diffuseColor.a = smoothstep(0.19-0.136*filtered,0.77-0.225*filtered,coverage);
              vec3 fiber = leaf.rgb / leaf.a;
              vec3 pigment = mix(vec3(0.63, 0.94, 0.94), vec3(1.44, 1.13, 0.68), max(fiber.g, vBladeStraw));
              // The two faces of a folded leaf catch the light differently.
              // Turn that contrast down as it shrinks below a pixel.
              float curl = (0.67+0.48*uFullTurf) * vBladeFold * (fiber.b - 0.5);
              float detail = 1.0 - smoothstep(0.012, 0.062, footprint);
              // A single fan may still fill ten pixels after each leaf
              // has become subpixel. Carry its mean in that band. Do not
              // light the whole fan like a single face pointing at the sun.
              float relief = mix(0.06 + 0.07 * tuft, 1.0, detail);
              float shade = mix(vBladeMean, vBladeShade, relief)
                * max(0.18, 1.0 + ((0.94+0.44*uFullTurf) * (fiber.r - 0.58) + curl) * visible * detail);
              vec3 tips = cutPigment(diffuseColor.rgb * pigment);
              // Preserve the dark contact at the foot (in both shading
              // terms), while averaging narrow transmitted glints.
              float unresolved = 1.0 - detail;
              float glint = max(0.0, shade - vBladeMean);
              float narrow = max(unresolved, uFullTurf * (1.0 - coverage) * 0.56);
              shade -= narrow * glint * (1.0 - 1.0 / (1.0 + 3.8 * glint));
              vec3 average = mix(vec3(0.69, 1.02, 0.84), vec3(1.04, 0.99, 0.66), clamp(vBladeStraw, 0.0, 1.0));
              tips = mix(tips, cutPigment(diffuseColor.rgb * average), 0.69 * unresolved);
              diffuseColor.rgb = tips * max(0.12 * uFullTurf, shade);`
          )
          // 裏面でも法線を反転させない（両面とも地面と同じ明るさにする）
          .replace(
            "#include <normal_fragment_begin>",
            "#include <normal_fragment_begin>\n  normal = viewMatrix[1].xyz; nonPerturbedNormal = normal;"
          )
          .replace(
            "#include <opaque_fragment>",
            `
            outgoingLight = canopyLight(outgoingLight, totalSpecular, reflectedLight.indirectDiffuse, vBladeWorld, 0.0);
            if (uWetness > 0.0) {
              outgoingLight = wetReflection(outgoingLight, vBladeWorld, vec3(0.0, 1.0, 0.0), uWetness * 0.13);
            }
            #include <opaque_fragment>`
          );
    };

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.wrapped = new THREE.Mesh(this.geometry, this.material);
    // 葉は深度を書かないので、バッファの順のまま描く。終わりをまたいだ残りは必ず後
    this.mesh.renderOrder = 1;
    this.wrapped.renderOrder = 1.001;
    this.mesh.receiveShadow = this.wrapped.receiveShadow = true;
    // 位置は頂点シェーダーで決まるので、境界球ではなく、コースを輪切りにした帯ごとに画に入るかを調べる
    this.wrapped.frustumCulled = false;
    this.mesh.add(this.wrapped);
    submitTo(this.mesh, view => this.select(view));
    this.mesh.onBeforeRender = renderer => this.shadow.upload(renderer);
  }

  /** The stations of the slices around the centre, in the same steps as trackToWorld. */
  private survey() {
    const width = this.period / COLUMNS;
    const from = Math.floor((this.center.value - this.period / 2) / width);
    const reach = this.zone.value.y;
    for (let i = 0; i < this.edges.length; i += 2) {
      const u = THREE.MathUtils.clamp(((from + i / 2) * width - this.stripStart.value) / 4, 0, 31.9999);
      const k = Math.floor(u);
      const forward = this.forward.lerpVectors(this.tangents[k], this.tangents[k + 1], u - k).normalize();
      const left = this.edges[i].lerpVectors(this.samples[k], this.samples[k + 1], u - k);
      this.edges[i + 1].set(left.x - forward.y * reach, left.y, left.z + forward.x * reach);
      left.x += forward.y * reach;
      left.z -= forward.x * reach;
    }
    return from;
  }

  private isInView(slice: number, view: THREE.Frustum) {
    for (const plane of view.planes) {
      let corner = 2 * slice;
      const end = corner + 4;
      while (corner < end && plane.distanceToPoint(this.edges[corner]) < -OVERHANG) corner++;
      if (corner === end) return false;
    }
    return true;
  }

  /**
   * Three quarters of the tufts used to run through the vertex shader only to
   * be thrown away. Draw the stretch of track from the first to the last slice
   * in the view instead.
   */
  private select(view: THREE.Frustum) {
    const from = (this.firstSlice ??= this.survey());
    // Both ends of the strip cut through the same slice. Its tufts are on either side.
    let first = 0,
      last = COLUMNS;
    while (first <= last && !this.isInView(first, view)) first++;
    while (first < last && !this.isInView(last, view)) last--;
    this.wrapped.visible = false;
    const count = last - first + 1;
    if (count >= COLUMNS) this.draw(this.mesh, 0, COLUMNS);
    else {
      const a = THREE.MathUtils.euclideanModulo(from + first, COLUMNS),
        rest = a + count - COLUMNS;
      if (rest > 0) {
        this.draw(this.mesh, 0, rest);
        this.draw(this.wrapped, a, COLUMNS);
        this.wrapped.visible = true;
      } else this.draw(this.mesh, a, a + count);
    }
    return count > 0;
  }

  /** Bind the slices from `first` up to, but not including, `end`. */
  private draw(mesh: THREE.Mesh, first: number, end: number) {
    const start = this.columns[first];
    let geometry = first ? this.slices[first] : this.geometry;
    if (!geometry) {
      const { data } = this.geometry.getAttribute("aBlade") as THREE.InterleavedBufferAttribute;
      geometry = this.slices[first] = new THREE.InstancedBufferGeometry();
      geometry.setAttribute("position", this.geometry.getAttribute("position"));
      geometry.setIndex(this.geometry.index);
      geometry.setAttribute("aBlade", new THREE.InterleavedBufferAttribute(data, 4, 4 * start));
    }
    geometry.instanceCount = this.columns[end] - start;
    mesh.geometry = geometry;
  }

  /** 芝を生やす帯の中心（コース上の位置 s） */
  setCenter(x: number, path: CoursePath, turfEnd: number) {
    this.center.value = x;
    this.firstSlice = undefined;
    const field = path.pointAt(x - 9, 0, this.field);
    this.shadow.update(this.contact, field.x, field.z, this.clock.value);
    this.turfEnd.value = Math.min(1e8, turfEnd);
    this.fullTurf.value = Number(!Number.isFinite(turfEnd));
    const start = Math.floor((x - 60) / 4) * 4;
    if (this.path === path && this.stripStart.value === start) return;
    this.path = path;
    this.stripStart.value = start;
    this.samples.forEach((sample, i) => {
      const p = path.pointAt(start + i * 4);
      sample.set(p.x, p.y, p.z);
      this.tangents[i].set(p.dirX, p.dirZ);
    });
  }

  /** 芝を生やす |z| の範囲 */
  setZone(inner: number, outer: number) {
    this.zone.value.set(inner, outer);
    this.firstSlice = undefined;
  }

  dispose() {
    this.shadow.texture.dispose();
    this.atlas.dispose();
    this.geometry.dispose();
    this.slices.forEach(slice => slice.dispose());
    this.material.dispose();
  }
}
