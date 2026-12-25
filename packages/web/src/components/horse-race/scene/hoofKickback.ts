import * as THREE from "three";
import type { TrackSurface } from "../../../utils/raceCourse";
import type { RaceWind } from "../../../utils/raceWind";
import { SHOE_GLSL } from "./hoofMarks";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { NOISE_GLSL } from "./surfaceCommon";

// Each stamp is born at hoof height. Flight and fragment sizes use world
// units. Unresolved grains are grouped by their projected size below.
const ATTRIBUTES = /* glsl */ `
  attribute vec4 launch;
  attribute vec4 velocity;
  // Seed, radius, appearance, terrain rise per local unit of travel.
  attribute vec4 particle;
  uniform float clock;
`;

// A fresh mark stays fixed at the toe-off point as the horse moves away.
// The same compact pool can store the direction instead of a velocity.
const PRINT_VERTEX = /* glsl */ `
  ${ATTRIBUTES}
  uniform float waterFilm;
  varying vec2 sole;
  varying vec4 printData;
  varying vec3 water;
  void main() {
    float seconds = max(0.0, clock - launch.w);
    float age = seconds / velocity.w;
    float fade = 1.0 - smoothstep(0.68, 1.0, age);
    // The shoe leaves a compact stamp and a longer torn edge at the heel.
    sole = position.xy * vec2(2.02, 1.46) - vec2(0.70, 0.0);
    printData = vec4(particle.x, particle.z, fade, velocity.y);
    vec2 along = velocity.xz;
    // Reflect the overcast sky at grazing angles. The film lies on
    // the same grade as the impression and never covers a turf start.
    vec3 eye = normalize(cameraPosition - launch.xyz);
    float grazing = 1.0 - clamp(eye.y - particle.w * dot(eye.xz, along), 0.0, 1.0);
    water = vec3(seconds, waterFilm * (1.0 - particle.z), grazing * grazing * grazing);
    vec2 offset = mat2(along, vec2(along.y, -along.x)) * (sole * vec2(1.36, 1.0));
    vec3 center = launch.xyz + vec3(offset.x, particle.w * sole.x * 1.36, offset.y) * particle.y * step(age, 1.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(center, 1.0);
  }
`;

const PRINT_FRAGMENT = /* glsl */ `
  ${NOISE_GLSL}
  ${SHOE_GLSL}
  uniform float wet;
  varying vec2 sole;
  varying vec4 printData;
  varying vec3 water;
  void main() {
    float grain = valueNoise(sole * 6.1 + 91.0 * printData.x) - 0.5;
    vec3 mark = shoeProfile(sole, grain);
    float tear = smoothstep(-2.66, -0.85, sole.x) * (1.0 - smoothstep(-0.98, -0.35, sole.x))
      * (1.0 - smoothstep(0.09, 0.87, abs(sole.y) + 0.47 * grain));
    // The same impulse that tears the clump lengthens and deepens its scar.
    // Negative pressure indicates touchdown. Only toe-off tears the heel.
    float bite = max(0.0, printData.w);
    tear *= step(0.0, printData.w) * (0.39 + bite) * smoothstep(-2.55, -0.84, sole.x + bite);
    float ink = mark.x * 0.61 + mark.y * 0.62 + mark.z * 0.19 + tear * (0.53 + 0.48 * grain);
    float footprint = length(fwidth(sole));
    float opacity = min(0.88, ink) * printData.z * (1.0 - smoothstep(0.64, 2.1, footprint));
    vec3 soil = mix(vec3(0.092, 0.048, 0.020), vec3(0.035, 0.023, 0.010), printData.y);
    // The torn heel retains grass and shadow between the exposed grains.
    opacity *= mix(1.0, 0.77 + 0.38 * grain, printData.y);
    vec3 rim = mix(vec3(0.31, 0.20, 0.11), vec3(0.11, 0.14, 0.034), printData.y) * (0.72 + grain);
    vec3 imprint = mix(soil * (1.0 + grain), rim, mark.z) * (1.0 - 0.54 * wet);
    if (water.y > 0.0) {
      // A loaded shoe drives a broken lip outwards. The torn groove
      // then refills from the edges, reaching the deeper bite last.
      float press = max(0.0, -printData.w);
      float t = water.x;
      float wetEdge = max(mark.z, mark.y * 0.47) * (0.5 + grain);
      float crest = press * (1.0 - smoothstep(0.035, 0.145, t));
      float hollow = min(1.0, mark.x + 0.57 * mark.y + tear);
      float arrival = 0.095 + (0.12 + 0.21 * bite) * hollow - 0.11 * grain;
      float fill = smoothstep(arrival, arrival + 0.17, t);
      float exposed = (0.23 + 0.77 * bite) * hollow;
      float wash = crest * wetEdge + exposed * fill;
      vec3 reflected = vec3(0.36, 0.40, 0.46) * (0.23 + 0.77 * water.z);
      imprint = mix(imprint, reflected, min(0.78, wash * water.y));
      float pooled = (0.61 * exposed + 0.75 * crest * wetEdge) * water.y * printData.z;
      opacity = max(opacity, pooled * (1.0 - smoothstep(0.90, 2.45, footprint)));
    }
    gl_FragColor = vec4(imprint, opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// The compact core, torn blades, hanging roots and loose grains share one
// instanced draw. The core is indexed so each corner only spins once.
function fragmentShape() {
  const solid = new THREE.SphereGeometry(1, 8, 6);
  const vertices = Array.from(solid.getAttribute("position").array);
  const normals = Array.from(solid.getAttribute("normal").array);
  const triangles = Array.from(solid.index!.array);
  // 0 = soil, 1..2 = leaf, 3..4 = root, 5 = attached crumb, negative = loose grain.
  const root = new Array<number>(vertices.length / 3).fill(0);
  // Share the 194 vertices between the core, 13 torn ribbons, seven
  // attached crumbs and 15 independent specks.
  for (let i = 0; i < 13; i++) {
    const hair = i >= 9;
    const angle = i * 2.4;
    const u = Math.cos(angle),
      v = Math.sin(angle);
    const reach = 0.23 + 0.2 * Math.sin(3.9 * i);
    const top = (hair ? -1 : 1) * (0.94 + 0.33 * Math.sin(2.77 * i) + 0.21 * v);
    const start = vertices.length / 3;
    // Each ribbon starts inside the mass. Shredded leaves lie in the
    // direction of the tear, bending more sharply towards their tips.
    for (const edge of [-1, 1, -0.68, 0.68, 0]) {
      const t = edge === 0 ? 1 : Math.abs(edge) === 1 ? 0 : 0.5;
      const width = edge * (hair ? 0.023 : 0.066);
      vertices.push(
        u * (reach + 0.3 * t) + v * width + 0.66 * t * t,
        (hair ? -0.06 : 0.08) + top * t,
        v * (reach + 0.3 * t) - u * width
      );
      normals.push(u, hair ? -0.26 : 0.38, v);
      root.push((hair ? 3 : 1) + t);
    }
    triangles.push(start, start + 1, start + 2, start + 1, start + 3, start + 2, start + 2, start + 3, start + 4);
  }
  // The crumbs' normals are attachment directions on the tumbling core.
  for (let i = -7; i <= 15; i++) {
    if (i === 0) continue;
    const start = vertices.length / 3;
    const crumb = i < 0;
    const radius = crumb ? 0.195 + 0.065 * Math.sin(i * 1.92) : 0;
    const y = crumb ? 1 + ((i + 0.5) * 2) / 7 : 0;
    const r = Math.sqrt(1 - y * y);
    const angle = crumb ? i * 2.4 : 0;
    for (const [u, v] of [
      [-1.74, -1],
      [1.74, -1],
      [0, 2],
    ]) {
      vertices.push(u, v, radius);
      normals.push(r * Math.sin(angle), y, r * Math.cos(angle));
      root.push(crumb ? 5 : -i);
    }
    triangles.push(start, start + 1, start + 2);
  }
  solid.setIndex(triangles);
  solid.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  solid.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  solid.setAttribute("aRoot", new THREE.Float32BufferAttribute(root, 1));
  solid.deleteAttribute("uv");
  return solid;
}

const CLOD_VERTEX = /* glsl */ `
  ${ATTRIBUTES}
  attribute float aRoot;
  uniform vec3 sun;
  uniform vec2 turfWind;
  uniform float wet;
  uniform float waterFilm;
  centroid varying float glint;
  centroid varying float light;
  centroid varying float crown;
  varying float turf;
  centroid varying vec3 materialPoint;
  centroid varying vec3 splinter;
  centroid varying float coverage;
  // Rotation about a fixed, oblique axis in the plane of the strike.
  vec3 tumble(vec3 p, vec3 axis, vec2 cs) {
    return p * cs.x + cross(axis, p) * cs.y + axis * dot(axis, p) * (1.0 - cs.x);
  }
  void main() {
    float t = max(0.0, clock - launch.w);
    turf = particle.z;
    coverage = 1.0;
    bool crumb = aRoot == 5.0;
    bool ribbon = aRoot > 0.0 && !crumb;
    if (t >= velocity.w || (ribbon && (turf < 0.5 || particle.y < 0.009)) || (crumb && particle.y < 0.006)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    // Scatter across the contact area of the shoe.
    vec2 scatter = (fract(particle.x * vec2(17.39, 31.16)) - 0.5) * 0.084;
    float clearance = min(0.025, aRoot < 0.0 ? 0.004 : 0.86 * particle.y);
    vec3 origin = launch.xyz + vec3(scatter.x, clearance, scatter.y);
    materialPoint = position * 0.33 + particle.x;
    // Positive tags select loose grit (1) or the cracked edge of a clod (2).
    splinter = vec3(position.xy, crumb ? 2.0 : min(1.0, -aRoot));
    if (aRoot < 0.0) {
      // Sand, individual blades and droplets separate into a fan. Their
      // initial velocities are related to the mass they broke away from.
      vec3 seed = fract((particle.x - aRoot) * vec3(11.716, 19.412, 7.242));
      // Grit separates over the last part of breakover. The larger specks
      // do not necessarily launch the fastest or spread the widest.
      float water = (1.0 - turf) * wet;
      float film = (1.0 - turf) * waterFilm;
      seed = mix(seed, fract(seed + 7.31 * seed.yzx * seed.zxy), film);
      t -= seed.z * (0.021 + 0.022 * water);
      float grainSize = fract(seed.y * 7.38 + seed.z * 13.79);
      // Late droplets separate from the heel last. They must land
      // before the parent instance is reclaimed by the pool.
      float rise = min(velocity.y * (0.58 + seed.x * (0.68 + 0.33 * water)),
                       4.905 * (velocity.w - 0.045));
      float altitude = t * (rise - 4.905 * t);
      if (altitude < 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      float leaf = turf * step(0.72, seed.z);
      float release = 0.56 + seed.z * 0.92;
      vec2 speed = velocity.xz * release + (seed.yz - 0.5) * (2.76 - 0.81 * wet);
      // Water separates from the sand in a wider, faster fan. Keep the
      // individual arcs tied to the same clump through the entire stride.
      speed += vec2(-velocity.z, velocity.x) * (seed.y - 0.5) * film * (0.76 - 0.39 * grainSize);
      // A leaf quickly loses its launch speed and starts following the
      // wind. Soil grains are denser, especially when wet.
      float drag = 1.0 + t * (0.71 + 1.24 * (1.0 - grainSize) + leaf * 1.45);
      vec2 drift = turfWind * (0.12 * turf + 0.56 * leaf) * (1.0 - 0.56 * wet);
      vec2 delta = speed * (t / drag) + drift * (t - t / drag);
      altitude += particle.w * release * (t / drag);
      float tilt = seed.y * 6.28 + 28.0 * seed.z * t;
      // A torn blade shows its narrow edge on each turn.
      float blade = leaf * (0.48 + 0.52 * abs(cos(tilt * 0.73)));
      vec2 facet = position.xy * vec2(1.0 - 0.45 * (leaf - blade), 0.88 + blade * 1.23 + 0.34 * wet);
      vec4 mv = viewMatrix * vec4(origin + vec3(delta.x, altitude, delta.y), 1.0);
      // When individual grains drop below the TV camera's resolution,
      // the largest facets represent clusters still travelling together.
      // Preserve the true scale on close-ups and let the rest disperse.
      float distant = smoothstep(1.15, 4.5, -mv.z / projectionMatrix[1][1]);
      float cluster = smoothstep(0.28, 0.93, grainSize) * (1.0 - smoothstep(0.23, 0.65, t));
      float radius = mix(0.0009 + 0.0034 * grainSize * grainSize, 0.00165 + 0.0038 * grainSize, leaf)
        * (1.0 + wet * 0.31) * (1.0 + 1.64 * distant * cluster);
      radius *= mix(1.0, (1.37 - 0.28 * grainSize) * smoothstep(0.0, 0.03, altitude), film);
      vec2 flake = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * facet * radius;
      if (turf > 0.5) {
        // Stretch in the direction seen by the lens. As the same small
        // fragment sweeps more pixels, lower its coverage accordingly.
        vec2 v = drift + (speed - drift) / (drag * drag);
        vec2 streak = (mat3(viewMatrix) * vec3(v.x, rise - 9.81 * t, v.y)).xy;
        float span = length(streak);
        float stretch = min(2.65, span * 0.0022 / max(0.0018, radius));
        flake += streak * dot(flake, streak) * stretch / max(0.01, span * span);
        coverage = (0.94 - leaf * 0.13) / (1.0 + 0.70 * stretch);
      } else {
        // Draw out the fine spray along its projected velocity over a
        // short exposure. A head-on view only sees the vertical component.
        vec2 v = speed / (drag * drag);
        vec2 streak = (mat3(viewMatrix) * vec3(v.x, rise - 9.81 * t, v.y)).xy;
        // An exposure streak has a length in metres, independent of grit size.
        float smear = (0.00087 + 0.00102 * film) / max(0.0015, radius);
        float span = length(streak);
        flake += streak * dot(flake, streak) / max(0.1, span) * smear;
        coverage = 1.0 / (1.0 + 0.18 * film * smear * span);
      }
      mv.xy += flake;
      light = 0.43 + 0.82 * seed.x + 0.33 * leaf * cos(tilt);
      crown = leaf * (0.59 + 0.32 * seed.x);
      glint = water * (0.12 + 0.45 * seed.x * seed.x) * smoothstep(0.0, 0.12, altitude);
      // Do not couple sky reflection to launch speed: otherwise every
      // droplet at the top of the arc flashes along the same bright line.
      float bead = fract(7.56 * seed.y + 4.01 * seed.z + particle.x);
      float sheen = 0.09 + 0.67 * smoothstep(0.18, 0.94, bead);
      glint = mix(glint, sheen * smoothstep(0.0, 0.074, altitude), film);
      gl_Position = projectionMatrix * mv;
      return;
    }

    // After impact only a fraction of the horizontal speed is left. For
    // heavy wet soil the first hop is short and the rotation damps rapidly.
    float hit = 2.0 * velocity.y / 9.81;
    float flight = min(t, hit);
    float afterHit = t - flight;
    float bounce = velocity.y * (0.20 - 0.16 * wet);
    float settle = smoothstep(hit, velocity.w, t);
    float drag = 0.52 - 0.30 * smoothstep(0.006, 0.028, particle.y);
    float skip = afterHit * (0.26 - 0.17 * wet) * (1.0 - 0.42 * settle);
    float travel = flight / (1.0 + drag * flight) + skip;
    vec3 offset = velocity.xyz * travel;
    offset.y = flight * (velocity.y - 4.905 * flight)
      + max(0.0, afterHit * (bounce - 4.905 * afterHit)) - clearance * settle;
    float radius = particle.y * (1.0 - settle) * smoothstep(0.0, 0.011, t);

    // Launch nearly horizontal with the grass facing up. Spin predominantly
    // across the trajectory, with a different amount of yaw for each chunk.
    vec2 along = normalize(velocity.xz + vec2(0.00001));
    float skew = fract(9.31 * particle.x) - 0.5;
    vec3 axis = normalize(vec3(-along.y + along.x * skew, 1.18 * skew, along.x + along.y * skew));
    float spinRate = (13.0 + 26.0 * particle.x) * (1.0 - wet * 0.22 - 5.6 * particle.y);
    // The hoof drags the upper face backwards. A few chips tumble the
    // opposite way when the underside catches on the lip of the divot.
    float spin = skew + (flight + skip) * spinRate * (skew < -0.32 ? 1.0 : -1.0);
    vec2 cs = vec2(cos(spin), sin(spin));
    vec3 scale = vec3(1.02 + 0.42 * particle.x, 0.72 - turf * 0.34, 0.84 + 0.24 * skew);
    vec3 shell = crumb ? normal : position;
    // A low, uneven fracture follows the mass. Large displacements of
    // individual corners produce sharp spikes when seen against the sky.
    float rough = sin(dot(shell, vec3(2.8, 2.1, 3.1)) + 22.0 * particle.x);
    float mud = wet * (1.0 - turf);
    vec3 local = shell * scale * (0.94 + (0.115 + 0.085 * mud) * rough);
    local.y *= 1.0 - 0.23 * mud * particle.x;
    local.x += 0.11 * sin(dot(shell, vec3(2.8, 4.1, 3.1)) + particle.x * 9.0);
    if (crumb) local *= 0.92;
    if (ribbon) {
      float tip = aRoot > 2.0 ? aRoot - 3.0 : aRoot - 1.0;
      local = position * vec3(scale.x, 1.0 + 0.35 * skew, scale.z);
      local.xz += tip * vec2(0.38 * skew, 0.31 * rough);
    }
    mat3 basis = mat3(along.x, 0.0, along.y, 0.0, 1.0, 0.0, -along.y, 0.0, along.x);
    local = tumble(basis * local, axis, cs);
    vec3 n = tumble(basis * normalize(normal / scale), axis, cs);
    float facing = dot(n, sun);
    float diffuse = ribbon ? 0.52 + 0.74 * abs(facing) : 0.31 + 0.96 * max(facing, 0.0);
    light = diffuse * (0.64 + particle.x * 0.70) * (0.64 + 0.36 * smoothstep(0.0, 0.13, offset.y));
    crown = turf * (ribbon ? smoothstep(1.0, 1.51, aRoot) : 0.61 * smoothstep(0.03, 0.72, shell.y));
    if (ribbon && aRoot > 2.0) crown = -0.46;
    offset.y += particle.w * travel;
    vec3 world = origin + offset + local * radius;
    vec3 halfVector = normalize(sun + normalize(cameraPosition - world));
    glint = wet * mud * (0.09 + 0.17 * particle.x) * pow(max(0.0, dot(n, halfVector)), 22.0);
    vec4 view = viewMatrix * vec4(world, 1.0);
    if (turf > 0.5 || waterFilm > 0.0) {
      // On the larger chunks, drag the outline a little without losing
      // the rotation of the roots and the exposed underside. Dense wet
      // clods keep a sharper edge than a spray of individual grains.
      vec3 speed = velocity.xyz / ((1.0 + drag * flight) * (1.0 + drag * flight));
      speed.y = velocity.y - 9.81 * flight;
      vec2 streak = (mat3(viewMatrix) * speed).xy;
      float span = length(streak);
      float exposure = mix(waterFilm * 0.00165, 0.0035, turf);
      float stretch = min(1.15, span * exposure / particle.y) * (1.0 - smoothstep(0.84 * hit, hit, t));
      vec2 facet = (mat3(viewMatrix) * local).xy * radius;
      view.xy += streak * dot(facet, streak) * stretch / max(0.01, span * span);
      coverage = (ribbon ? 0.75 : 1.0) / (1.0 + stretch);
    }
    if (crumb) {
      // Depth against the core hides the far side of every aggregate.
      view.xy += position.xy * vec2(1.0 + 0.23 * rough, 0.79) * position.z * radius;
      materialPoint = shell * 0.33 + particle.x + position * 0.145;
    }
    gl_Position = projectionMatrix * view;
  }
`;
const CLOD_FRAGMENT = /* glsl */ `
  ${NOISE3D_GLSL}
  uniform float waterFilm;
  uniform vec3 earthColor;
  uniform vec3 sandColor;
  uniform vec3 grassColor;
  centroid varying float glint;
  centroid varying float light;
  centroid varying float crown;
  varying float turf;
  centroid varying vec3 materialPoint;
  centroid varying vec3 splinter;
  centroid varying float coverage;
  void main() {
    vec4 grain = noise3(materialPoint);
    float mottling = max(0.0, 1.0 + 0.85 * (grain.r - 0.5) + 1.24 * (grain.g - 0.5) - 0.47 * (grain.b - 0.5));
    vec3 base = mix(sandColor, earthColor, turf);
    vec3 color = mix(base, grassColor, max(0.0, crown));
    color = mix(color, vec3(0.28, 0.20, 0.08), max(0.0, -crown));
    float reflection = glint;
    float opacity = coverage;
    if (splinter.z > 0.0) {
      // Round, shaded droplets on sand. On turf, fragments taper at the tip.
      vec2 p = splinter.xy;
      bool crumb = splinter.z > 1.5;
      if (!crumb) p.x *= 1.0 + crown * (1.18 + 0.83 * p.y);
      float r2 = dot(p, p);
      float edge = crumb ? 0.78 + 0.96 * (grain.g - 0.5) + 0.44 * (grain.b - 0.5)
                         : 0.62 + 0.43 * grain.r + 0.32 * (grain.g - 0.5);
      if (r2 > edge) discard;
      opacity *= 1.0 - mix(0.72 * waterFilm, 1.0, turf) * smoothstep(edge * 0.28, edge, r2);
      reflection *= smoothstep(0.10, 0.86, p.y - 0.21 * p.x) * grain.b;
      if (!crumb) {
        float bead = waterFilm * (1.0 - turf) * smoothstep(0.06, 0.68, glint);
        color = mix(color, vec3(0.15, 0.17, 0.18), bead);
        reflection += 0.042 * bead;
      }
      mottling *= 1.15 + 0.46 * p.y - 0.44 * r2;
    } else if (splinter.z == 0.0) {
      // Pitted, shadowed seams between grains of compacted soil.
      mottling *= 0.62 + 0.60 * smoothstep(0.19, 0.66, grain.b + 0.23 * grain.g);
    }
    if (opacity < 0.04) discard;
    // Damp earth, root fibres and muted leaves share a broken face.
    mottling = mix(mottling, clamp(0.23 + 0.65 * mottling, 0.45, 1.26), turf);
    gl_FragColor = vec4(color * light * mottling + reflection, opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
// A second quad follows the same kick, with its own drag and dispersion.
// Draw only the first quad unless the track has standing water.
function plumeShape() {
  const shape = new THREE.BufferGeometry();
  const positions = [];
  for (const layer of [0, 1]) positions.push(-1, 1, layer, 1, 1, layer, -1, -1, layer, 1, -1, layer);
  shape.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  shape.setIndex([0, 2, 1, 2, 3, 1, 4, 6, 5, 6, 7, 5]);
  return shape;
}

const CLOUD_VERTEX = /* glsl */ `
  ${ATTRIBUTES}
  uniform float waterFilm;
  uniform vec3 sun;
  uniform vec2 turfWind;
  uniform float wet;
  varying vec2 field;
  varying float opacity;
  varying float backlight;
  varying float seed;
  varying float jet;
  varying float sag;
  void main() {
    sag = 0.0;
    float t = max(0.0, clock - launch.w);
    if (t >= velocity.w) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float age = clamp(t / velocity.w, 0.0, 1.0);
    field = position.xy;
    seed = particle.x * 37.0 + 0.26 * age;
    if (particle.y < 0.0) {
      // Fine loam released between the roots. Follow the kick at first,
      // then drift with the wind below the knees instead of billowing up.
      float travel = (1.0 - exp(-4.8 * t)) / 4.8;
      vec2 trail = velocity.xz * travel + turfWind * (t - travel) * 0.69;
      float height = (velocity.y + particle.w) * travel - 0.11 * age * age;
      vec4 mv = viewMatrix * vec4(launch.xyz + vec3(trail.x, height, trail.y), 1.0);
      vec2 axis = (mat3(viewMatrix) * vec3(trail.x, 0.0, trail.y)).xy;
      mv.xy += field * vec2(0.17 + 1.05 * t + 0.40 * abs(axis.x), 0.10 + 0.58 * t) * -particle.y;
      mv.y += field.x * axis.x * (0.26 - 0.34 * age);
      gl_Position = projectionMatrix * mv;
      seed = particle.x * 37.0 + 0.085 * age;
      jet = -2.0;
      opacity = particle.z * smoothstep(0.0, 0.09, age) * (1.0 - smoothstep(0.16, 1.0, age));
      backlight = 0.88 + 0.71 * max(dot(normalize(launch.xyz - cameraPosition), sun), 0.0);
      return;
    }
    if (position.z > 0.5) {
      // Water atomised by the heel decelerates rapidly. It trails the
      // coarser ballistic spray, drifting apart over the following legs.
      seed = particle.x * 37.0 + 0.078 * age;
      float lift = smoothstep(0.65, 3.6, velocity.y);
      float drift = (1.0 - exp(-4.7 * t)) / 4.7;
      vec2 travel = velocity.xz * drift;
      travel += vec2(-travel.y, travel.x) * (particle.x - 0.5) * 0.80;
      float height = drift * (0.93 + 1.38 * lift + particle.w) - 0.085 * age * age;
      vec4 mv = viewMatrix * vec4(launch.xyz + vec3(travel.x, height, travel.y), 1.0);
      vec2 trail = (mat3(viewMatrix) * vec3(travel.x, 0.0, travel.y)).xy;
      float width = 0.14 + (1.99 + 1.09 * particle.x) * t + 0.86 * length(trail);
      float depth = 0.09 + (1.06 + 0.63 * lift) * t;
      mv.xy += field * vec2(width, depth);
      mv.y += field.x * trail.x * (0.17 - 0.26 * age);
      gl_Position = projectionMatrix * mv;
      float distant = smoothstep(1.5, 4.6, -mv.z / projectionMatrix[1][1]);
      opacity = waterFilm * lift * (0.166 + 0.095 * distant) * sqrt(particle.z)
        * smoothstep(0.02, 0.20, age) * (1.0 - smoothstep(0.49, 1.0, age));
      backlight = 0.88 + 0.32 * max(dot(normalize(launch.xyz - cameraPosition), sun), 0.0);
      jet = -1.0;
      return;
    }
    // Dense spray starts as a narrow fan from the heel. Project the axis
    // into view space so it foreshortens when seen head-on. As it slows the
    // shape diffuses into the lighter, rising wake.
    // Moisture shortens both lifetimes. Only the fine haze has a spread
    // over one metre, even on the boundary between soft and dry conditions.
    float fine = step(1.0, particle.y);
    float friction = mix(2.24, 1.72, fine);
    float drift = (1.0 - exp(-friction * t)) / friction;
    vec3 travel = velocity.xyz * drift;
    // The short-lived spray follows the same ballistic arc as the grit.
    // Shortening its lifetime on a wet track must not accelerate gravity.
    float arc = t * (velocity.y - 4.905 * t);
    float sprayHeight = mix(travel.y - 0.95 * age * age, arc, wet);
    travel.y = mix(sprayHeight, travel.y + 0.20 * age - 0.38 * wet * age * age, fine) + particle.w * drift;
    float spread = particle.y * (0.17 + 1.97 * pow(age, 0.69)) * (1.0 - 0.13 * wet);
    vec2 axis = (mat3(viewMatrix) * travel).xy;
    float lengthInView = length(axis);
    float yaw = particle.x * 6.28 + age * (0.42 + 0.51 * particle.x);
    float spray = (1.0 - fine) * (1.0 - smoothstep(0.32, 0.97, age));
    vec2 direction = fine > 0.5 ? vec2(cos(yaw), sin(yaw)) : axis / max(lengthInView, 0.00001);
    vec3 center = launch.xyz + travel * (1.0 - 0.42 * spray);
    vec4 mv = viewMatrix * vec4(center, 1.0);
    float fan = mix(0.72, 0.88 + 0.69 * particle.x, wet);
    // The dense part of the kick follows a short parabola between
    // heel and leading edge. Project gravity across the fan, so the
    // bend changes sign when the camera sees the other side.
    sag = waterFilm * spray * direction.x * min(0.72, 4.905 * t * t / (spread * fan));
    vec2 shape = position.xy * spread * vec2(1.0, mix(1.0, fan, spray));
    shape.x += position.x * lengthInView * 0.64 * spray;
    mv.xy += mat2(direction.x, direction.y, -direction.y, direction.x) * shape;
    gl_Position = projectionMatrix * mv;
    // The upper part of a deep kick still carries wet grit at the
    // apex. Keep the grains distinct until they start falling, without
    // changing the path or reviving the suspended dry haze.
    float load = waterFilm * (1.0 - fine) * smoothstep(1.5, 3.6, velocity.y);
    float apex = min(0.71, velocity.y / (9.81 * velocity.w));
    jet = mix(spray, 1.0 - smoothstep(apex, 1.0, age), load);
    opacity = smoothstep(0.0, 0.05, age) * pow(1.0 - age, 1.48 - wet * (1.0 - fine) * 0.61) * particle.z;
    opacity *= 1.0 + 1.72 * load * age * jet;
    // When a grain covers less than a pixel, carry its missing coverage
    // in the jet. Use projected size so a long lens retains the fine spray.
    float unresolved = smoothstep(1.6, 4.8, -mv.z / projectionMatrix[1][1]);
    opacity *= 0.63 + 0.37 * unresolved + wet * spray * (0.12 + 0.15 * unresolved);
    float forward = max(dot(normalize(center - cameraPosition), sun), 0.0);
    backlight = (0.77 + 0.19 * fine + 0.78 * forward * forward) * (1.0 - 0.18 * wet);
  }
`;
const CLOUD_FRAGMENT = /* glsl */ `
  ${NOISE3D_GLSL}
  uniform vec3 dustColor;
  uniform float wet;
  uniform float waterFilm;
  varying vec2 field;
  varying float opacity;
  varying float backlight;
  varying float seed;
  varying float jet;
  varying float sag;
  void main() {
    vec2 p = field;
    if (jet < 0.0) {
      // A translucent, uneven veil catches the overcast sky. The denser
      // low part still carries sand. A stable noise field moves with it.
      float r = dot(p,p);
      if (r >= 1.0 || opacity <= 0.0) discard;
      vec3 drift = vec3(field * vec2(0.59, 0.31), seed);
      vec4 roll = noise3(drift);
      vec4 beads = noise3(vec3(2.86 * drift.xy, seed) + 0.14 * roll.rgb);
      float wisps = smoothstep(0.31, 0.70, 0.56 * roll.r + 0.26 * beads.r + 0.18 * beads.g);
      float veil = (1.0 - smoothstep(0.0, 0.54 + 0.46 * roll.r, r)) * (0.22 + 0.78 * wisps);
      vec3 sky = mix(vec3(0.29, 0.24, 0.21), vec3(0.72, 0.75, 0.78), smoothstep(-0.64, 0.46, field.y + 0.4 * roll.b));
      if (jet < -1.5) {
        sky = mix(vec3(0.024, 0.016, 0.009), vec3(0.21, 0.16, 0.10),
          smoothstep(-0.73, 0.85, field.y + 0.64 * (roll.b - wisps)));
        veil *= 0.62 + 0.71 * smoothstep(0.3, 0.7, beads.g);
      }
      gl_FragColor = vec4(sky * backlight, opacity * veil);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }
    p.y -= sag * (0.31 - field.x * field.x);
    vec2 flow = p;
    p.y *= 1.0 + jet * (0.35 - 0.74 * field.x + waterFilm * (0.38 - 0.32 * field.x));
    float r = length(p);
    if (r >= 1.0 || opacity <= 0.0) discard;
    vec3 drift = vec3(flow * vec2(0.53 + 0.67 * jet, 0.56), seed);
    vec4 roll = noise3(drift);
    vec4 grit = noise3(drift * 3.2 + roll.rgb * 0.23);
    float wisps = 0.58 * roll.r + 0.16 * roll.g + 0.26 * grit.r;
    float density = (1.0 - smoothstep(0.05, 0.50 + wisps * 0.50, r)) * (0.23 + 0.77 * smoothstep(0.19, 0.66, wisps));
    // Sub-pixel grit shares the spray instead of adding thousands of meshes.
    float debris = smoothstep(0.36, 0.76, grit.g) * jet;
    vec3 color = dustColor * backlight * (0.94 + wisps * 0.44);
    // The dense, damp grains leave the hoof dark against the loose surface.
    // The sunlit powder around that core catches the light as it disperses.
    color *= mix(vec3(1.0), vec3(0.24, 0.19, 0.13), jet * (1.0 - smoothstep(0.15, 0.83, r)));
    color *= 1.0 - 0.64 * debris * (1.0 - wet);
    float coverage = opacity * density * (1.0 + 0.87 * debris);
    // Dense streaks split into thinning, backlit edges. Keep the noise in
    // the coordinates of the ejecta, so it follows the kick through a pan.
    if (wet > 0.0 && jet > 0.0) {
      // Stretch the beads along their flight and open the fan towards
      // its tip. Fine grit should break up the sheet, not warp it.
      vec2 mist = flow * vec2(4.1, 6.3) + roll.rg * 0.58;
      vec2 fan = flow * vec2(5.1, 10.6 - 3.8 * flow.x) + roll.rb * 0.13;
      vec4 spray = noise3(vec3(mix(mist, fan, waterFilm), seed));
      float drops = 0.64 * (0.49 - spray.b) + 0.25 * (spray.a - 0.5);
      float beads = smoothstep(0.28, 0.76, spray.r + 0.46 * (grit.b - 0.5) + waterFilm * drops);
      // Wet sand separates into small groups. Treat these as partial
      // coverage so even the dense centre reveals gaps between grains.
      float depth = coverage * (0.14 + beads * (1.22 + 1.36 * roll.b));
      coverage = mix(coverage, 1.0 - exp(-depth), wet * jet);
      color *= 1.0 - 0.43 * wet * jet * beads;
      // Highlight only the broken, upward facing spray, leaving holes
      // through to the legs behind it even in the densest patch.
      float glints = smoothstep(0.49, 0.81, spray.g + 0.21 * field.x + waterFilm * 0.17 * (spray.a - 0.5));
      color += vec3(0.48, 0.54, 0.63) * wet * jet * beads * glints;
    }
    gl_FragColor = vec4(color, min(1.0, coverage));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// The sole first pushes out a thin muddy sheet. These radial strips sit in
// the plane of the track, unlike the higher camera-facing spray at toe-off.
// Extra triangles on the rim detach and fall back under gravity.
function splashShape() {
  const spokes = 36;
  const positions: number[] = [],
    corners: number[] = [],
    triangles: number[] = [];
  // The dark impression already covers the centre. Use its former ring
  // of vertices for a second, finer spray without enlarging the mesh.
  for (let i = 0; i < spokes; i++) {
    const angle = (i * 2 * Math.PI) / spokes;
    const j = i * 3,
      next = ((i + 1) % spokes) * 3;
    for (const r of [0.21, 0.64, 1]) {
      positions.push(Math.cos(angle), Math.sin(angle), r);
      corners.push(0, 0);
    }
    for (let k = 0; k < 2; k++) triangles.push(j + k, next + k, j + k + 1, next + k, next + k + 1, j + k + 1);
  }
  // Use the same launch direction as the fold they separate from.
  // Negative radii bound the cross-section in metres before exposure.
  const drop = (angle: number, radius: number) => {
    const j = positions.length / 3;
    for (let i = 0; i < 3; i++) positions.push(Math.cos(angle), Math.sin(angle), -radius);
    corners.push(-1.73, -1, 1.73, -1, 0, 2);
    triangles.push(j, j + 1, j + 2);
  };
  for (let i = 0; i < spokes; i++) {
    const angle = (i * 2 * Math.PI) / spokes;
    drop(angle, 0.0075);
    if (i % 3 === 1) drop(angle, 0.0026);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(corners, 2));
  geometry.setIndex(triangles);
  return geometry;
}

const SPLASH_VERTEX = /* glsl */ `
  ${ATTRIBUTES}
  uniform float waterFilm;
  centroid varying vec4 wave;
  centroid varying vec2 detail;
  void main() {
    float t = max(0.0, clock - launch.w);
    if (t >= velocity.w) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    bool detached = position.z < 0.0;
    vec2 axis = position.xy;
    vec2 seed = fract(sin(vec2(dot(axis, vec2(31.62, 9.14)), dot(axis, vec2(9.25, 11.36))) + particle.x) * 873.34);
    float r = detached ? 1.0 : position.z;
    // Neighbouring parts of the crest rise together. Rotate the pressure
    // variation at each strike, leaving fine grit on its edge.
    vec2 twice = vec2(2.0 * axis.x * axis.x - 1.0, 2.0 * axis.x * axis.y);
    vec2 fold = vec2(2.0 * twice.x * twice.x - 1.0, 2.0 * twice.x * twice.y);
    float phase = particle.x * 6.283;
    float peak = 0.5 + 0.5 * dot(fold, vec2(cos(phase), sin(phase)));
    float push = particle.y * (0.77 - 0.31 * axis.x + 0.23 * peak + 0.11 * seed.x);
    // The loaded sole drives the surface film out past the two heels.
    float flank = waterFilm * smoothstep(0.18, 0.94, abs(axis.y)) * (1.0 - 0.33 * axis.x);
    float speed = (1.48 + 0.72 * peak + 0.69 * seed.y) * push * (1.0 + 0.61 * flank);
    float lift = (0.65 + 0.58 * peak + 0.62 * seed.x) * push * (1.0 + 0.45 * flank);
    float flight = detached ? t : min(t, 2.0 * lift / 9.81);
    float grit = 0.0;
    float h = flight * (lift - 4.905 * flight);
    vec2 q = axis * vec2(0.085, 0.069) * min(1.0, 2.78 * r);
    vec2 drive = (axis - vec2(0.29, 0.0)) * speed;
    float drag = 1.0 + 2.6 * flight;
    q += drive * (r * flight / drag);
    mat2 basis = mat2(velocity.xz, vec2(-velocity.z, velocity.x));
    float breakUp = smoothstep(0.026, 0.159, t);
    float fade = 1.0 - smoothstep(0.14, velocity.w, t);
    vec2 offset = vec2(0.0);
    detail = axis * r;
    if (detached) {
      // Split at the moving rim, not at the centre of the sole. Dense
      // sediment stays low. Fine droplets overtake it and slow down.
      float fine = step(-0.003, position.z);
      float age = max(0.0, t - 0.010 - 0.014 * seed.y);
      grit = (1.0 - fine) * smoothstep(0.35, 0.87, seed.y + 0.14 * flank);
      float jet = (0.22 + 0.43 * seed.x + 0.31 * fine - 0.18 * grit) * waterFilm;
      float resistance = 1.0 + age * (1.7 + 2.9 * fine);
      vec2 extra = drive * jet + vec2(-axis.y, axis.x) * speed * (seed.x - 0.5) * (0.19 + 0.33 * fine);
      q += extra * (age / resistance);
      h += lift * jet * age;
      // Only the projected velocity makes an exposure streak. A bead
      // heading directly towards the lens has no long sideways tail.
      vec2 speedXZ = drive / (drag * drag) + extra / (resistance * resistance);
      vec2 v = basis * speedXZ;
      float rise = lift * (1.0 + jet) - 9.81 * t + speedXZ.x * velocity.y;
      vec2 streak = (mat3(viewMatrix) * vec3(v.x, rise, v.y)).xy;
      float span = length(streak);
      vec2 dir = span > 0.001 ? streak / span : vec2(0.0, 1.0);
      float radius = -position.z * particle.y * (0.62 + 0.25 * seed.x + 0.13 * grit);
      float smear = min(2.7 * radius, 0.00165 * span);
      detail = uv;
      offset = vec2(-dir.y, dir.x) * uv.x * radius + dir * uv.y * (radius + smear);
      fade *= smoothstep(0.0, 0.012, age) * smoothstep(0.0, 0.018, h)
        * radius / max(0.0001, radius + 0.17 * smear);
    } else {
      h *= 1.0 - 0.67 * smoothstep(0.055, 0.18, t);
      fade *= (1.0 - smoothstep(0.145, 0.253, t)) * smoothstep(0.0, 0.014, h);
    }
    vec2 d = basis * q;
    float height = 0.005 + q.x * velocity.y + max(0.0, h) * r * r;
    vec4 mv = viewMatrix * vec4(launch.xyz + vec3(d.x, height, d.y), 1.0);
    mv.xy += offset;
    wave = vec4(detached ? -1.0 - grit : r, detached ? seed.x : particle.x, breakUp, fade * particle.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const SPLASH_FRAGMENT = /* glsl */ `
  ${NOISE3D_GLSL}
  uniform float waterFilm;
  centroid varying vec4 wave;
  centroid varying vec2 detail;
  void main() {
    bool bead = wave.x < 0.0;
    float grit = max(0.0, -wave.x - 1.0);
    // The texture must follow the moving sheet. Sampling dozens of
    // cells per droplet averages them all into the same smooth sphere.
    vec4 grain = noise3(vec3(detail * (bead ? 0.135 : 1.07), wave.y + 0.046 * wave.z));
    vec2 facet = detail;
    facet.x *= 1.0 - 0.31 * facet.y + 0.48 * grit * (grain.b - 0.5);
    float r = bead ? length(facet) : wave.x;
    float lip = smoothstep(0.29, 0.85, r);
    float pores = 0.71 * grain.r + 0.29 * grain.g + 0.33 * (grain.a - 0.5);
    float coverage = 1.0;
    float froth = 0.0;
    if (!bead) {
      // Pinholes gather into narrow rivulets, breaking up the broad
      // reflection before the film falls back into the wet sand.
      vec4 spray = noise3(vec3(detail * 3.14 + (grain.rg - 0.5) * 0.15, wave.y + 0.072 * wave.z));
      pores += 0.31 * (spray.g - 0.5) + 0.50 * (0.50 - spray.b);
      float gaps = smoothstep(0.29 + wave.z * 0.23, 0.51 + wave.z * 0.20, pores);
      coverage = mix(0.88 - 0.46 * wave.z, gaps, 0.26 + 0.74 * lip);
      froth = smoothstep(0.48, 0.71, spray.g + 0.58 * (0.5 - spray.b));
    }
    float edge = clamp(0.95 + (pores - 0.5) * (bead ? 0.43 : 0.38), 0.65, 1.02);
    coverage *= wave.w * (1.0 - smoothstep((bead ? 0.61 : 0.76) * edge, edge, r));
    if (coverage < 0.015) discard;
    vec3 mud = vec3(0.053, 0.037, 0.026) * (0.46 + 1.15 * grain.g);
    // Slivers of sky caught along the broken edge of the sheet.
    float glint = bead ? smoothstep(0.08, 0.7, facet.y - 0.3 * facet.x + (grain.r - 0.5))
      : lip * (0.34 * smoothstep(0.37, 0.72, grain.b + 0.75 * (grain.g - 0.5)) + 0.76 * froth);
    vec3 color = mix(mud, vec3(0.26, 0.32, 0.39), glint * (0.41 + 0.47 * grain.r));
    color += waterFilm * vec3(0.51, 0.55, 0.57) * (bead ? 0.15 + 0.78 * glint : glint * lip);
    color = mix(color, mud * (1.0 + 1.6 * glint), grit * 0.85);
    gl_FragColor = vec4(color, coverage);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

class StampPool {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly launch: THREE.InstancedBufferAttribute;
  private readonly velocity: THREE.InstancedBufferAttribute;
  private readonly particle: THREE.InstancedBufferAttribute;
  private readonly stamps: THREE.InstancedBufferAttribute[];
  private cursor = 0;
  private expiresAt = 0;
  private nextSweep = 0;

  constructor(
    shape: THREE.BufferGeometry,
    material: THREE.ShaderMaterial,
    private readonly capacity: number
  ) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    const attribute = (name: string, count: number) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * count), count);
      data.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, data);
      return data;
    };
    this.launch = attribute("launch", 4);
    this.velocity = attribute("velocity", 4);
    this.particle = attribute("particle", 4);
    this.stamps = [this.launch, this.velocity, this.particle];
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.reset();
  }

  emit(
    t: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    appearance: number,
    terrainRise: number,
    seed = Math.random()
  ) {
    const i = this.cursor;
    this.launch.setXYZW(i, x, y, z, t);
    this.velocity.setXYZW(i, vx, vy, vz, life);
    this.particle.setXYZW(i, seed, size, appearance, terrainRise);
    for (const data of this.stamps) {
      // A strike fills consecutive slots. Extend one range instead of keeping
      // one per slot. While nothing is drawn, it can only grow by one per lap.
      const last = data.updateRanges.at(-1);
      if (last && last.start + last.count === 4 * i) last.count += 4;
      else data.addUpdateRange(4 * i, 4);
      data.needsUpdate = true;
    }
    this.mesh.geometry.instanceCount = Math.max(this.mesh.geometry.instanceCount, i + 1);
    this.mesh.visible = true;
    this.expiresAt = Math.max(this.expiresAt, t + life);
    this.cursor = (i + 1) % this.capacity;
  }

  update(time: number) {
    if (!this.mesh.visible) return;
    if (time > this.expiresAt) return this.reset();
    // Even invisible instances pay the vertex cost for each blade and root.
    // Repack the depth-writing fragment pool periodically, leaving transparent
    // prints and dust in their original blend order.
    if (!this.mesh.material.depthWrite || time < this.nextSweep) return;
    this.nextSweep = time + 0.25;
    const count = this.mesh.geometry.instanceCount;
    let write = 0;
    for (let i = 0; i < count; i++) {
      if (this.launch.getW(i) + this.velocity.getW(i) < time) continue;
      if (write < i) {
        this.launch.copyAt(write, this.launch, i);
        this.velocity.copyAt(write, this.velocity, i);
        this.particle.copyAt(write, this.particle, i);
      }
      write++;
    }
    if (write < count) {
      this.mesh.geometry.instanceCount = this.cursor = write;
      for (const data of this.stamps) {
        data.clearUpdateRanges();
        data.addUpdateRange(0, 4 * write);
        data.needsUpdate = true;
      }
    }
  }

  reset() {
    this.expiresAt = 0;
    this.nextSweep = 0;
    this.cursor = 0;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export class HoofKickback {
  readonly points = new THREE.Group();
  readonly rate = 8.5;
  private readonly clock = { value: 0 };
  private readonly clods: StampPool;
  private readonly cloud: StampPool;
  private readonly prints: StampPool;
  private readonly splash: StampPool;
  private surface: TrackSurface = "turf";
  private readonly wet = { value: 0 };
  private readonly waterFilm = { value: 0 };
  private readonly turfWind = { value: new THREE.Vector2() };
  private readonly earthColor = new THREE.Color();
  private readonly sandColor = new THREE.Color();
  private readonly dustColor = new THREE.Color();
  private readonly wetEarth = new THREE.Color("#493b2b");

  constructor(sun: THREE.Vector3) {
    const shared = {
      clock: this.clock,
      waterFilm: this.waterFilm,
      sun: { value: sun.clone().normalize() },
      ...noise3DUniform(),
    };
    this.clods = new StampPool(
      fragmentShape(),
      new THREE.ShaderMaterial({
        vertexShader: CLOD_VERTEX,
        fragmentShader: CLOD_FRAGMENT,
        side: THREE.DoubleSide,
        transparent: true,
        forceSinglePass: true,
        uniforms: {
          ...shared,
          turfWind: this.turfWind,
          wet: this.wet,
          earthColor: { value: this.earthColor },
          sandColor: { value: this.sandColor },
          grassColor: { value: new THREE.Color("#626634") },
        },
      }),
      1152
    );
    this.cloud = new StampPool(
      plumeShape(),
      new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERTEX,
        fragmentShader: CLOUD_FRAGMENT,
        transparent: true,
        depthWrite: false,
        uniforms: { ...shared, turfWind: this.turfWind, dustColor: { value: this.dustColor }, wet: this.wet },
      }),
      384
    );
    this.prints = new StampPool(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: PRINT_VERTEX,
        fragmentShader: PRINT_FRAGMENT,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetUnits: -2,
        uniforms: { ...shared, wet: this.wet },
      }),
      384
    );
    const water = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERTEX,
      fragmentShader: SPLASH_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: shared,
    });
    water.forceSinglePass = true;
    this.splash = new StampPool(splashShape(), water, 80);
    this.splash.mesh.name = "hoof-splash";
    this.prints.mesh.name = "hoof-impressions";
    this.clods.mesh.name = "hoof-fragments";
    this.cloud.mesh.name = "sand-plume";
    this.prints.mesh.renderOrder = -2;
    this.clods.mesh.renderOrder = -3;
    this.points.add(this.clods.mesh, this.cloud.mesh, this.prints.mesh, this.splash.mesh);
    this.setStyle("turf", 0);
  }

  setWind(wind: RaceWind) {
    const angle = THREE.MathUtils.degToRad(wind.directionDeg);
    this.turfWind.value.set(Math.cos(angle), Math.sin(angle)).multiplyScalar(wind.speedMps);
  }

  setStyle(surface: TrackSurface, wetness: number) {
    this.surface = surface;
    const wet = THREE.MathUtils.clamp(wetness, 0, 1);
    this.wet.value = wet;
    // Match the threshold for standing water on the dirt material.
    this.waterFilm.value = THREE.MathUtils.smoothstep(wet, 0.7, 1);
    this.cloud.mesh.geometry.setDrawRange(0, this.waterFilm.value > 0 ? 12 : 6);
    this.earthColor.set("#4e4128").lerp(this.wetEarth, wet);
    this.sandColor.set("#a78665").lerp(this.wetEarth, wet);
    this.dustColor.set("#e0c8a2").lerp(this.wetEarth, wet * 0.7);
    this.reset();
  }

  land(
    x: number,
    groundY: number,
    z: number,
    speed: number,
    dirX: number,
    dirZ: number,
    grade: number,
    surface: TrackSurface
  ) {
    if (surface !== "dirt" || this.wet.value <= 0.35 || speed <= 1.5) return;
    // Fix the variation at the point of contact, independent of frame rate.
    const seed = THREE.MathUtils.euclideanModulo(12.37 * x + 5.71 * z, 1);
    const water = THREE.MathUtils.smoothstep(this.wet.value, 0.35, 1);
    const press = THREE.MathUtils.smoothstep(speed, 1.5, 15) * (0.52 + 0.48 * water);
    // A short, compact bruise below the sheet. Do not add a long tear until toe-off.
    const pressure = press * this.waterFilm.value;
    this.prints.emit(this.clock.value, x, groundY + 0.006, z, dirX, -pressure, dirZ, 0.68, 0.089, 0, grade, seed);
    this.splash.emit(
      this.clock.value,
      x,
      groundY,
      z,
      dirX,
      grade,
      dirZ,
      0.32,
      press * (0.76 + 0.24 * seed),
      water * (0.68 + 0.28 * seed),
      0,
      seed
    );
  }

  emit(
    x: number,
    groundY: number,
    z: number,
    speed: number,
    dirX: number,
    dirZ: number,
    surface = this.surface,
    grade = 0
  ) {
    const onGrass = surface === "turf";
    const film = onGrass ? 0 : this.waterFilm.value;
    const wet = this.wet.value;
    const t = this.clock.value;
    const impulse = THREE.MathUtils.smoothstep(speed, 1.5, 15);
    // A strike can tear one substantial slice of sod and several chips.
    const tear = Math.random();
    const sod = onGrass && tear > 0.58 - wet * 0.24;
    const energy = (0.29 + 0.71 * impulse) * (0.82 + 0.18 * tear);
    this.prints.emit(
      t,
      x,
      groundY + 0.007,
      z,
      dirX,
      tear * impulse,
      dirZ,
      3.4,
      0.077 + Math.random() * 0.018,
      onGrass ? 1 : 0,
      grade
    );
    const pieces = onGrass ? 8 : 14;
    for (let i = 0; i < pieces; i++) {
      const tuft = sod && i === 0;
      const speedFraction = Math.random();
      const spread = (Math.random() - 0.5) * (onGrass ? 2.72 : 3.32 + 1.1 * film) * energy;
      const rise = tuft
        ? 2.62 + Math.random() * 1.34
        : 0.85 + speedFraction * 0.92 + Math.random() * (onGrass ? 2.45 : 2.56);
      const scale = Math.random() ** 2;
      const throwback = speed * (0.11 + 0.37 * speedFraction) * (tuft ? 0.78 : 1) * (1 - 0.19 * wet - 0.1 * scale);
      const lift = rise * energy * (1 - 0.15 * wet - 0.1 * scale);
      const radius =
        (tuft
          ? 0.026 + scale * 0.016
          : onGrass
            ? 0.005 + scale * 0.013
            : 0.0024 + scale * (0.008 + 0.0024 * wet * impulse)) *
        (0.58 + 0.42 * impulse) *
        (1 + wet * 0.17) *
        (1 + 0.49 * film * impulse * scale);
      this.clods.emit(
        t,
        x,
        groundY,
        z,
        -dirX * throwback - dirZ * spread,
        lift,
        -dirZ * throwback + dirX * spread,
        (2 * lift) / 9.81 + 0.19,
        radius,
        onGrass ? 1 : 0,
        -grade * throwback
      );
    }
    // The short turf chute in a dirt race never feeds the sand plume.
    // On a dry grass course share that draw for fine soil (negative size).
    if (onGrass && this.surface === "turf" && wet < 0.7 && impulse > 0.09) {
      const kick = speed * (0.14 + 0.13 * tear);
      const density = (0.39 + 0.52 * tear) * impulse * (1 - wet / 0.7);
      const lifetime = (0.55 + 0.27 * tear) * (1 - 0.45 * wet);
      this.cloud.emit(
        t,
        x,
        groundY + 0.032,
        z,
        -dirX * kick,
        energy * (1.12 + 0.72 * tear),
        -dirZ * kick,
        lifetime,
        -0.86 - 0.32 * tear,
        density,
        -grade * kick,
        tear
      );
    } else if (!onGrass) {
      // Dry sand hangs in the air. Wet grit produces a shorter splash
      // that settles close to the point of impact.
      // A shallow scrape leaves a low, thin wake. A deeper bite throws
      // a denser fan up and back, with less horizontal speed.
      const bite = wet * tear;
      const kick = speed * (0.33 + Math.random() * 0.14) * (1 - 0.05 * wet - 0.24 * bite);
      // Mud escapes to either side as the loaded edge breaks through.
      // Use the existing strike seed so other particles keep their timing.
      const cross = wet * energy * Math.sin(tear * 19.7) * 1.82;
      const flight = (0.57 + Math.random() * 0.21) * (1.0 - 0.39 * wet);
      // At racing speed, atomised water stays visible after the grit has
      // landed but settles within half a second, unlike suspended dry dust.
      const life = flight + film * impulse * (0.493 - flight) * 0.63;
      const rise = (1.97 + Math.random() * 1.22) * (1 - wet * 0.21 + bite * 0.71) * energy;
      const liftedWater = this.waterFilm.value * THREE.MathUtils.smoothstep(rise, 1.5, 3.6);
      const density = (0.84 - 0.12 * wet + 0.55 * bite) * (0.52 + 0.48 * impulse) * (1 + 0.46 * liftedWater);
      this.cloud.emit(
        t,
        x,
        groundY + 0.035,
        z,
        -dirX * kick - dirZ * cross,
        rise,
        -dirZ * kick + dirX * cross,
        life,
        0.42 + Math.random() * 0.22,
        density,
        -grade * kick
      );
      const suspension = (1 - wet) * (1 - wet) * impulse;
      if (suspension > 0.04) {
        const drift = (Math.random() - 0.5) * 1.65;
        const lift = (1.39 + Math.random() * 1.32) * (1 - 0.5 * wet);
        this.cloud.emit(
          t,
          x,
          groundY + 0.073,
          z,
          -dirX * kick * 0.31 - dirZ * drift,
          lift,
          -dirZ * kick * 0.31 + dirX * drift,
          (1.55 + Math.random() * 0.4) * (1 - 0.53 * wet),
          1.04 + Math.random() * 0.69,
          0.48 * suspension,
          -grade * kick * 0.31
        );
      }
    }
  }

  update(dt: number) {
    this.clock.value += dt;
    this.clods.update(this.clock.value);
    this.cloud.update(this.clock.value);
    this.prints.update(this.clock.value);
    this.splash.update(this.clock.value);
  }

  reset() {
    this.clods.reset();
    this.cloud.reset();
    this.prints.reset();
    this.splash.reset();
    this.clock.value = 0;
  }

  dispose() {
    this.clods.dispose();
    this.cloud.dispose();
    this.prints.dispose();
    this.splash.dispose();
  }
}
