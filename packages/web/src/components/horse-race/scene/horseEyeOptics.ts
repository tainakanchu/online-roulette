import * as THREE from "three";
import { COURSE_REFLECTION } from "./courseReflection";
import { EYE, EYE_CURVE, EYE_FRAME, EYE_SLOPE, LID } from "./horseAnatomy";
import type { CoatUniforms } from "./horseCoat";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";

// The walking ring is a stadium with two passages through its outer
// rail (tools/blender/paddock.py). Intersect the straight first. If its
// end has been passed, take the far root on that semicircle instead.
const paddockReflection = /* glsl */ `
  uniform vec4 uRing;
  float roundEnd(vec2 offset, vec2 direction, float radius) {
    float a = max(1e-6, dot(direction, direction));
    float b = dot(direction, offset);
    float c = dot(offset, offset) - radius * radius;
    return (sqrt(max(0.0, b*b - a*c)) - b) / a;
  }

  // Both straight sections and the west semicircle of the gallery
  // are 40 m from the ring axis. The east side opens onto the yard.
  vec3 paddockGallery(vec3 site, vec3 ray, float footprint) {
    vec2 from = site.xz - uRing.xy;
    float range = (40.0 - sign(ray.z) * from.y) / max(abs(ray.z), 1e-6);
    float x = from.x + ray.x * range;
    if (x < -uRing.z) {
      range = roundEnd(from + vec2(uRing.z, 0.0), ray.xz, 40.0);
    }
    vec3 hit = vec3(from.x, site.y, from.y) + range * ray;
    float blur = 0.08 + 0.5 * footprint * range;
    float end = (hit.z > 0.0 ? 65.0 : 13.25) - hit.x;
    float mask = smoothstep(-blur, blur, min(end, 13.36 - hit.y))
      * smoothstep(-2.0 - blur, blur, hit.y) * smoothstep(0.0, 1.0, range);
    float edge = abs(mod(hit.y - 0.96, 4.45) - 2.225);
    float trim = 1.0 - smoothstep(0.24, 0.54 + blur, 2.225 - edge);
    // Resolve reflections from separate bays only while the inter-row
    // openings are still wider than a pixel on the cornea.
    vec2 crowd = noise3(hit * vec3(0.021, 0.012, 0.022) + 0.47).rg;
    float detail = 1.0 - smoothstep(0.24, 2.2, blur);
    float lights = smoothstep(0.49, 0.78, crowd.g + 0.14 * crowd.r) * detail;
    return vec3(mask, (0.20 + 0.80 * lights) * trim * detail, lights);
  }

  float paddockRails(vec3 site, vec3 ray, float footprint) {
    vec2 from = site.xz - uRing.xy;
    float radius = uRing.w;
    float inset = radius - length(vec2(max(abs(from.x) - uRing.z, 0.0), from.y));
    if (inset <= 0.0) return 0.0;

    float range = (radius - sign(ray.z) * from.y) / max(abs(ray.z), 1e-6);
    float x = from.x + ray.x * range;
    if (abs(x) > uRing.z) {
      vec2 offset = from - vec2(sign(x) * uRing.z, 0.0);
      range = roundEnd(offset, ray.xz, radius);
    }
    vec2 hit = from + range * ray.xz;
    float blur = 0.03 + 0.5 * footprint * range;
    float gap = min(max(abs(hit.x - 22.0) - 2.5, -hit.y), max(hit.x + uRing.z, abs(hit.y) - 3.0));
    float visibility = smoothstep(-blur, blur, gap) * smoothstep(0.0, 0.45, inset);
    float invRange = 1.0 / max(0.02, range);
    float pixel = 0.003 + 0.54 * footprint;
    return visibility * (reflectedTube(ray.y, site.y - 1.60, 0.065, invRange, pixel)
                       + reflectedTube(ray.y, site.y - 0.90, 0.065, invRange, pixel));
  }
`;

const orbit = /* glsl */ `
  uniform float uLid;
  uniform float uFlare;
  uniform vec4 uRestingEye;
  uniform float uSilver;
  centroid varying vec2 vOrbit;
  centroid varying vec2 vIris;
  centroid varying vec3 vCornea;
  centroid varying float vFringe;

  // A small amount of tension at speed, superimposed on each horse's
  // resting aperture. A full blink still reaches the original shut line.
  float upperTravel(float u) {
    float rest = uRestingEye.x * (1.0 + uRestingEye.y * u);
    return mix(rest + 0.031 * smoothstep(0.32, 0.98, uFlare), 1.0, uLid);
  }

  // The raised edges and the clipping of reflections follow the same
  // curves as the roots of the lashes, even midway through a blink.
  vec2 lidProfile(float u) {
    float span = max(0.0, 1.0 - u * u);
    float curve = (${LID.round} - ${LID.lateral} * u) * u * u;
    vec2 edges = vec2(${LID.arch} + curve, -${LID.bowl} - curve) - ${LID.tilt} * u;
    edges.y += uRestingEye.z * (1.0 - 0.55 * u * u);
    return span * mix(edges, vec2(${LID.shut}), vec2(upperTravel(u), uLid));
  }
`;

// The lids are fixed to the skull. The pupil rolls within them as the horse
// pitches its head. https://vcresearch.berkeley.edu/news/pupil-shape-linked-animals-place-ecological-web
const vertex = /* glsl */ `
  #include <begin_vertex>
  vOrbit = ${EYE_FRAME} * (position.xy - vec2(${EYE.x}, ${EYE.y}));
  vFringe = 0.0;
  vCornea = vec3(0.0, 0.0, 1.0);
  vIris = vec2(0.0);
  if (uv.x < -0.5) {
    float drop = -uv.x - 1.0;
    // The lid travel is constant along one lash. The longer whiskers
    // below the nose pick up a thin glint against the shaded chest.
    float silver = uSilver * smoothstep(0.28, 0.89, fract(1121.0 * drop));
    if (position.x > 0.5) {
      vec3 view = normalize(-(modelViewMatrix * vec4(position, 1.0)).xyz);
      float sky = dot(reflect(-view, normalize(normalMatrix * normal)), viewMatrix[1].xyz);
      float facing = max(0.0, dot(view, modelViewMatrix[0].xyz));
      silver = 0.15 + 0.26 * uSilver + (0.57 + 1.58 * facing) * smoothstep(-0.4, 0.5, sky);
    }
    vFringe = position.x > 0.5 ? -(1.0 + uv.y * (1.0 + 6.0 * silver)) : 1.0 + uv.y * (0.54 + 2.2 * silver);
    // Follow the curved cornea on the way down and brush the long
    // ends of the lashes forward. Whiskers have zero lid travel.
    float closure = upperTravel(vOrbit.x / 0.036);
    transformed.xy += vec2(${Math.sin(EYE.angle)}, -${Math.cos(EYE.angle)}) *
      drop * (closure + uv.y * (0.16 + 0.39 * closure));
    // Evaluate z(open - travel) - z(open) on the same surface
    // as the visible lid. The lash tips turn down during closure.
    float travel = drop * closure;
    float height = vOrbit.y - uv.y * 0.004;
    transformed.z += sign(position.z) * travel * (${EYE_CURVE} * (2.0 * height - travel) - ${EYE_SLOPE});
    transformed += lipPull * uFlare + chinDrop * uJaw;
  } else {
    vec2 p = vOrbit / vec2(0.036, 0.020);
    vec2 lids = lidProfile(p.x);
    float lip = smoothstep(-0.12, 0.10, max(p.y - lids.x, lids.y - p.y));
    transformed.z += sign(position.z) * lip * 0.0014 * (1.0 - smoothstep(0.92, 1.21, length(p)));

    // Use the gradient of corneaDepth in the orbital plane. Interpolating
    // the *unnormalised* gradient keeps the highlight off the triangle edges.
    float side = sign(position.z);
    vCornea = normalMatrix * (normal / abs(normal.z));

    // Project world up onto the orbit, compensating for the changing pitch
    // of the neck as well as the poll. Mirrored eyes use the same horizon.
    vec2 up = ${EYE_FRAME} * vec2(modelMatrix[0].y, modelMatrix[1].y);
    vec2 horizon = normalize(vec2(up.y, -up.x) + vec2(0.055, 0.0));

    // Follow a refracted ray into the anterior chamber. The iris lies
    // below the tear film at the centre and meets it at the limbus.
    vec3 view = normalize(-(modelViewMatrix * vec4(position, 1.0)).xyz) * mat3(modelViewMatrix);
    vec3 incident = -vec3(${EYE_FRAME} * view.xy, side * view.z);
    vec3 n = vec3(${EYE_FRAME} * normal.xy, abs(normal.z));
    vec3 ray = refract(normalize(incident), n, 1.0 / 1.336);
    vec2 r = vOrbit / vec2(0.033, 0.020);
    float chamber = 0.0053 * max(0.0, 1.0 - dot(r, r));
    vec2 point = vOrbit + ray.xy * (chamber / max(0.52, -ray.z)) - vec2(0.0022, 0.0003);
    vIris = mat2(horizon.x, -horizon.y, horizon.y, horizon.x) * point;
  }
`;

// Dark pigment at the upper pupillary margin, fine radial fibres through
// the stroma and a darker ring where the iris runs under the sclera.
const iris = /* glsl */ `
  uniform vec3 uGroom;
  uniform vec3 uLidCoat;
  uniform vec3 uIrisPigment;
  vec3 irisLight(vec2 uv, float width, float daylight) {
    vec2 oval = uv / vec2(0.0202 + 0.0021 * uGroom.x, 0.0091 * uRestingEye.w);
    vec4 grain = noise3(vec3(uv * vec2(4.7, 7.2), 0.28) + uGroom);
    float radius = length(oval);
    vec2 spoke = oval / max(radius, 0.01);
    vec4 streaks = noise3(vec3(0.73 * spoke, radius * 0.037) + uGroom.zyx);
    vec4 fibres = noise3(vec3(1.67 * spoke, radius * 0.058) + uGroom);
    float resolved = 1.0 - smoothstep(0.00026, 0.0015, width);
    float fibre = (streaks.g + 0.45 * streaks.r + 0.77 * fibres.g - 1.11) * resolved;
    float clumps = smoothstep(0.15, 0.76, oval.y) * (1.0 - smoothstep(0.26, 0.87, abs(oval.x)));
    float lobes = 0.5 + 0.5 * cos(19.0 * oval.x + 3.5 * grain.r + uGroom.x * 6.28);
    // Corpora nigra interrupt the upper edge of the pupil.
    float border = radius + clumps * (0.17 + 0.22 * lobes + 0.23 * grain.b) + 0.09 * fibre;
    float aa = clamp(0.063 + fwidth(radius) * 0.54, 0.063, 0.62);
    float pupil = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, border);
    // Pigment gathers at the limbus and along the pupillary ruff. The
    // broken amber collarette remains visible between the two, even when
    // the finer radial fibres are below the resolution of the lens.
    float rim = 1.0 - smoothstep(0.72, 1.09, length(uv / vec2(0.032, 0.019)));
    float ridge = border + 0.27 * (grain.r - 0.5) + 0.14 * fibre;
    float amber = smoothstep(1.02, 1.27, ridge) * (1.0 - smoothstep(1.31, 1.68, ridge));
    float fleck = smoothstep(0.35, 0.74, grain.r + 0.38 * fibre);
    float structure = max(0.17, 0.52 + 0.57 * grain.r + 0.92 * fibre + 0.35 * fleck);
    float light = 0.32 + 0.82 * (1.0 - smoothstep(-0.010, 0.011, uv.y));
    vec3 pigment = uIrisPigment * (1.0 + vec3(0.49,0.69,0.28) * amber);
    vec3 iris = pigment * light * structure * rim * (1.0 - 0.64 * clumps);
    return vec3(0.0023, 0.0020, 0.0019) + iris * (1.0 - 0.967 * pupil) * daylight;
  }
`;

// Reflections belong to directions in the world, not to the camera. The
// sky probe and direct sun also respond to changes in track conditions.
const fragment = /* glsl */ `
  if (abs(vFringe) > 0.5) {
    vec3 hair = vFringe < 0.0 ? vec3(0.015, 0.014, 0.013) : vec3(0.018, 0.012, 0.010);
    outgoingLight = hair * abs(vFringe) + 0.019 * reflectedLight.directDiffuse;
  } else {
    vec3 n = normalize(vCornea);
    vec3 view = normalize(vViewPosition);
    vec3 ray = inverseTransformDirection(reflect(-view, n), viewMatrix);
    float pixel = length(fwidth(vOrbit));
    float fresnel = 0.021 + 0.20 * pow(1.0 - clamp(dot(view, n), 0.0, 1.0), 4.0);
    float footprint = length(fwidth(ray));
    vec3 radiance = vec3(0.53, 0.68, 0.88);
    #ifdef ENVMAP_TYPE_CUBE_UV
      radiance = getIBLRadiance(view, n, 0.064 + 0.23 * min(1.0, footprint));
    #endif
    float daylight = 0.75;
    vec3 specularSun = vec3(0.0);
    #if NUM_DIR_LIGHTS > 0
      vec3 sun = directionalLights[0].direction;
      float power = dot(directionalLights[0].color, vec3(0.2126, 0.7152, 0.0722));
      daylight += 0.28 * max(0.0, dot(sun, n)) * min(1.0, power * 0.38);
      float spread = 0.0011 + min(0.65, 0.16 * footprint * footprint);
      float hotspot = exp((min(1.0, dot(reflect(-view, n), sun)) - 1.0) / spread);
      specularSun = directionalLights[0].color * (0.0020 / spread) * hotspot;
    #endif
    vec2 cover = noise3(ray * 0.21).rg;
    float treeLine = 0.027 + 0.60 * (cover.r - 0.5) + 0.084 * sin(9.0 * ray.x + ray.z * 4.0);
    float sky = smoothstep(treeLine - 0.12 - footprint * 0.32, treeLine + 0.094 + footprint * 0.32, ray.y);
    // The cornea catches a narrow band of open sky below the upper lashes.
    float brow = 1.0 - smoothstep(0.48, 0.91, ray.y + 0.61 * uRestingEye.x);
    // Resolve the white rail below the horizon at its actual distance.
    // Include both eyes' offsets as the head turns or dips in a stride.
    vec3 site = cameraPosition - vViewPosition * mat3(viewMatrix);
    float rail = uRing.w > 0.0 ? paddockRails(site, ray, footprint) : trackRail(site, ray, footprint);
    float turf = smoothstep(0.19, 0.64, -ray.y);
    vec3 ground = uRing.w > 0.0 ? vec3(0.12,0.10,0.076) : vec3(0.084,0.094,0.061);
    vec3 field = mix(vec3(0.19,0.22,0.27), ground, turf) * (0.17 + 1.71 * cover.r);
    vec3 clouds = mix(radiance, vec3(dot(radiance, vec3(0.25, 0.55, 0.20))), 0.52);
    vec3 skylight = min(4.24 * clouds, vec3(8.2)) + vec3(0.23, 0.32, 0.41);
    // The sky must not reappear under the foot of a building.
    sky *= smoothstep(-0.085 - footprint * 0.4, 0.05 + footprint * 0.4, ray.y);
    vec3 reflected = mix(field, skylight, sky);
    // On the stand side the roof cuts into the sky. Only the narrow
    // glazed tier catches a second, broken strip of bright cloud.
    StandLight stand = standLight(site, ray, footprint);
    vec3 grandstand = vec3(0.14, 0.17, 0.21) * (0.36 + 1.42 * cover.g)
      + skylight * (0.03 + 0.12 * stand.glass) * (0.28 + 1.8 * stand.tier);
    reflected = mix(reflected, grandstand, stand.mask);
    float blocked = stand.mask;
    if (uRing.w > 0.0) {
      vec3 gallery = paddockGallery(site, ray, footprint);
      vec3 decks = vec3(0.14, 0.16, 0.17) * (0.19 + cover.r + 0.81 * gallery.z)
        + skylight * (0.02 + 0.15 * gallery.y + 0.05 * gallery.z);
      reflected = mix(reflected, decks, gallery.x);
      blocked = max(blocked, gallery.x);
    }
    reflected = mix(reflected, vec3(1.85, 1.94, 1.91) * (0.38 + cover.r), min(1.0, rail) * (0.54 + 0.41 * cover.g));
    vec3 reflection = (reflected * fresnel + specularSun * (1.0 - blocked)) * brow;
    // Both lids travel over the convex cornea. Clip its moving
    // highlights too, leaving a moist line at the aperture.
    vec2 p = vOrbit / vec2(0.036, 0.020);
    float halfSpan = max(0.0, 1.0 - p.x * p.x);
    vec2 lids = lidProfile(p.x);
    float upper = lids.x, lower = lids.y;
    // The lid shades the iris behind the cornea. The wet outer surface
    // already sees the brow in reflection, right up to the moving margin.
    float shade = 0.28 + 0.72 * smoothstep(0.01, 0.48, upper - p.y);
    // The lower lid screens the iris behind the tear film. Keep the
    // waterline outside that shadow as it follows the lid through a blink.
    float lowerGap = p.y - lower;
    shade *= 0.28 + 0.72 * smoothstep(0.01, 0.32, lowerGap);
    // The lid and the outer fold occlude the wide band of sky towards
    // either corner. Expose the curved central reflection between them.
    float opening = smoothstep(0.0, 0.35, upper - p.y + 0.04);
    float aperture = opening * (1.0 - smoothstep(0.066, 0.72, abs(p.x + 0.07)));
    // A comb of shadows from the lashes breaks the sky at the upper
    // margin. Average over the lid when the eye is only a few pixels.
    float lashes = smoothstep(0.43, 0.74, noise3(vec3(0.81 * p.x + 0.07 * ray.x, 0.035 * ray.y, uGroom.z)).g)
      * smoothstep(0.17, 0.61, ray.y) * (1.0 - smoothstep(0.0004, 0.0024, pixel));
    // Concentrate the corneal highlight where a gap in the lashes
    // exposes the brightest cloud. Keep the dark pupil legible beneath.
    float brightCloud = smoothstep(0.35, 1.09, clouds.g) * sky * (1.0 - blocked);
    float glint = (0.12 + (1.04 + 2.51 * brightCloud) * aperture) * (1.0 - 0.49 * lashes)
      * (0.28 + 0.72 * smoothstep(0.0, 0.19, lowerGap));
    outgoingLight = irisLight(vIris, pixel, daylight) * shade + reflection * glint;
    float gap = min(upper - p.y, p.y - lower) - 1.5 * max(abs(p.x) - 1.0, 0.0);
    float aa = clamp(fwidth(gap), 0.025, 0.38);
    float edgeLight = 1.0 - smoothstep(0.015, 0.10 + aa, abs(gap + 0.09));
    float arch = max(0.0, 1.0 - 0.76 * dot(p, p));
    float furrow = 1.0 - smoothstep(0.012, 0.098 + aa, abs(p.y - upper));
    // The lower waterline catches the sky in a broken bright arc.
    // Keep the tear duct warm and taper the reflection at both ends.
    float tears = 1.0 - smoothstep(0.005, 0.032 + aa, abs(p.y - lower - 0.032));
    // The pigmented third lid cuts a shallow crescent across the
    // cornea next to the tear duct. The waterline passes over it.
    float corner = p.x + 0.42 * p.y * p.y + 0.08 * p.y;
    float membrane = smoothstep(0.76 - 0.34 * aa, 0.86 + 0.34 * aa, corner + 0.18 * uLid * uLid);
    vec4 grain = noise3(vec3(vOrbit * vec2(16.0, 31.0), 0.47) + uGroom);
    float glisten = smoothstep(0.55, 0.79, grain.r + 0.16 * grain.g);
    float moist = tears * (1.0 - uLid) * smoothstep(0.0, 0.40, halfSpan);
    outgoingLight = mix(outgoingLight, vec3(0.028, 0.012, 0.009) * (0.52 + grain.r) * daylight, membrane);
    outgoingLight += vec3(0.061, 0.068, 0.077) * moist * (0.14 + glisten) * min(1.0, 0.049 / aa);
    // The upper fold unrolls as the lid descends. Wrinkles stretch
    // vertically and the short hair above them moves with the skin.
    float lift = max(0.0, p.y - upper);
    float pull = lift / (0.57 + 0.59 * uLid);
    vec4 fibres = noise3(vec3(0.14 * p.x, 0.66 * pull + 0.21 * p.y, uGroom.x));
    float wrinkle = (fibres.g + 0.42 * grain.g) * (1.0 - smoothstep(0.05, 0.20, aa))
      * smoothstep(0.0, 0.33, lift);
    vec3 lid = vec3(0.018, 0.014, 0.013) * (0.48 + 0.32 * uGroom.z + 0.12 * p.y + 0.58 * arch);
    lid *= 0.51 + 0.73 * grain.g + 0.36 * wrinkle;
    lid += vec3(0.014, 0.015, 0.017) * edgeLight * (0.38 - 0.24 * p.y + 0.39 * grain.r);
    float fold = smoothstep(0.0, 0.18, lower - p.y) * (1.0 - smoothstep(0.23, 0.52, lower - p.y));
    lid += vec3(0.016, 0.017, 0.019) * fold * (0.28 + grain.b) * halfSpan * daylight;
    // Softer, diffuse falloff across the skin, independent of the sky
    // reflected in the eye. Follow the fold as the lid rolls shut.
    float rolled = smoothstep(0.01, 0.26, p.y - upper);
    float radius = length(p) + 0.07 * (grain.r - 0.5);
    float margin = smoothstep(0.67, 0.88, radius) * (1.0 - smoothstep(0.89, 1.15, radius));
    vec3 skin = mix(vec3(0.036, 0.025, 0.019), vec3(0.045, 0.052, 0.063), uSilver);
    float relief = 0.33 + 0.50 * grain.b + 0.24 * grain.g + 0.23 * wrinkle;
    float dome = rolled * uLid * (0.23 + 0.77 * arch) * smoothstep(-0.87, 0.03, p.y);
    // Fade to pigmented skin and short fur at the outer rim. The lower
    // fold sees the sky, while the upper one stays tucked under the brow.
    float falloff = smoothstep(0.96, 1.26, radius) * (0.61 - 0.26 * p.y);
    // Recover the irradiance on the curved skin, including the shadows
    // of the bridle and the stand. The rolled edge stays pigmented.
    vec3 diffuseLight = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(0.001));
    float coat = smoothstep(0.11, 0.65, lift + 0.14 * (fibres.r - 0.5));
    // The convex part of the lid catches the sky. The outer edge
    // tucks back into the dark orbital crease, above the lash line.
    float tuck = smoothstep(0.45, 0.99, radius) * rolled;
    vec3 tissue = mix(skin, uLidCoat, coat * (1.0 - 0.71 * tuck));
    lid += tissue * diffuseLight * relief * (0.77 * dome + 0.45 * margin + falloff);
    lid += vec3(0.024, 0.025, 0.028) * daylight * arch * rolled * (0.36 + 0.57 * wrinkle);
    lid *= 1.0 - 0.18 * tuck;
    lid *= 1.0 - 0.55 * furrow;
    outgoingLight = mix(lid, outgoingLight, smoothstep(-aa, aa, gap) * (1.0 - smoothstep(0.88, 1.0, uLid)));
  }
  #include <opaque_fragment>
`;

export function eyeMaterial(
  { uGroom, uLid, uFlare, uJaw }: Pick<CoatUniforms, "uGroom" | "uLid" | "uFlare" | "uJaw">,
  { body, dapple }: { body: string; dapple: boolean },
  track: THREE.Vector4,
  ring: THREE.Vector4
) {
  const material = new THREE.MeshStandardMaterial({ color: "#16100e", roughness: 0.16 });
  // Keep the iris brown even on a grey. Copper coats bias it towards
  // chestnut, with a stable value shared by both eyes of each runner.
  const coat = new THREE.Color(body);
  const warm = dapple ? 0 : THREE.MathUtils.smoothstep(coat.r - coat.b, 0.01, 0.27);
  const { x, y, z } = uGroom.value;
  const pigment = new THREE.Color(0.023, 0.011, 0.0059)
    .lerp(new THREE.Color(0.071, 0.028, 0.0078), warm)
    .multiply(new THREE.Color(0.66 + 0.79 * y, 0.72 + 0.48 * y + 0.22 * z, 0.79 + 0.49 * x));
  // Upper travel and rake, lower lid lift, vertical pupil scale.
  const restingEye = new THREE.Vector4(0.012 + 0.098 * x, 0.63 * (z - 0.5), 0.012 + 0.076 * y, 0.88 + 0.24 * z);
  material.customProgramCacheKey = () => "horse-eye";
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), {
      uTrack: { value: track },
      uRing: { value: ring },
      uGroom,
      uLid,
      uFlare,
      uJaw,
      uSilver: { value: dapple ? 1 : 0 },
      uLidCoat: { value: coat.clone().multiplyScalar(dapple ? 0.42 : 0.72) },
      uIrisPigment: { value: pigment },
      uRestingEye: { value: restingEye },
    });
    shader.vertexShader =
      "attribute vec3 lipPull, chinDrop; uniform float uJaw;\n" +
      orbit +
      shader.vertexShader.replace("#include <begin_vertex>", vertex);
    shader.fragmentShader =
      NOISE3D_GLSL +
      COURSE_REFLECTION +
      paddockReflection +
      orbit +
      iris +
      shader.fragmentShader.replace("#include <opaque_fragment>", fragment);
  };
  return material;
}
