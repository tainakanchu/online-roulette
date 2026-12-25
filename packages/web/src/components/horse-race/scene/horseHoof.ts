import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { HEEL, TOE, SOLE_DEPTH } from "./hoofSupport";
import { racingCoat } from "./horseCoat";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { computeVertexNormals } from "./vertexNormals";

// +X is forward. Depth is measured downwards from the fetlock. Rings run
// from the toe towards +Z. The skin covers the first ring at the coronet.
export function hoof() {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    surface: number[] = [];
  const horn = new THREE.Color("#49453f"),
    sole = new THREE.Color("#65513d");
  const plate = new THREE.Color("#adaca7"),
    frog = new THREE.Color("#49392e");
  const vertex = (x: number, depth: number, z: number, tint: THREE.Color, value: number, recess = 0) => {
    positions.push(x, -depth, z);
    colors.push(tint.r * value, tint.g * value, tint.b * value);
    // The plate, underside and dirt-catching recesses share three bytes.
    surface.push(tint === plate ? 255 : 0, tint === sole || tint === frog ? 255 : 0, Math.round(255 * recess));
  };
  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, b, d, c);
  const sides = 44;
  // depth, toe, heel, half-width, ambient occlusion
  const rings = [
    [0.065, 0.067, 0.004, 0.031, 0.26],
    [0.074, 0.079, -0.012, 0.039, 0.44],
    [0.086, 0.088, -0.024, 0.044, 0.72],
    [0.092, 0.091, -0.03, 0.046, 0.84],
    [0.098, 0.094, -0.034, 0.048, 0.92],
    [0.106, 0.098, -0.037, 0.05, 1.0],
    [0.119, 0.106, -0.036, 0.052, 1.0],
    [0.136, 0.119, -0.028, 0.056, 0.98],
    [0.155, 0.129, -0.018, 0.063, 0.95],
    [0.161, 0.13, -0.017, 0.063, 0.82],
    [0.164, 0.128, -0.017, 0.062, 0.58],
    [0.165, 0.123, -0.014, 0.057, 0.41],
    [0.163, 0.105, -0.011, 0.044, 0.68],
    [0.156, 0.091, -0.006, 0.031, 0.97],
    [0.151, 0.078, 0.011, 0.018, 0.62],
  ];
  rings.forEach(([depth, toe, heel, width, ao], i) => {
    for (let j = 0; j < sides; j++) {
      const t = (j * 2 * Math.PI) / sides,
        c = Math.cos(t),
        s = Math.sin(t);
      const cleft = Math.max(0, -c) ** 32;
      // Paired heel bulbs and a wider quarter merging into a rounded toe.
      const bulb = Math.exp(-(((depth - 0.111) / 0.019) ** 2));
      const quarter = Math.max(0, -c);
      // Round the quarter back over the end of each shoe branch, while
      // keeping the cleft between the bulbs and the bearing points open.
      const seat = THREE.MathUtils.smoothstep(depth, 0.119, 0.161);
      // Give the coronary band a soft roll above the harder wall. It
      // rises towards the toe and divides into two cushions at the heel.
      // Keep the lower wall, the sole and both bearing rails unchanged.
      const crown = depth - 0.101 + 0.014 * c;
      const roll = i < 8 ? 0.0021 * Math.exp(-((crown / 0.01) ** 2)) * (1 - Math.max(0, c) ** 6) : 0;
      const x =
        THREE.MathUtils.lerp(heel, toe, (1 + c) / 2) +
        c * roll +
        (0.007 + 0.013 * bulb) * cleft -
        0.03 * seat * quarter ** 4 * s * s;
      const z = s * (width + roll) * (1 + (0.15 + 0.41 * bulb) * quarter ** 5);
      const grain = 1 + 0.046 * Math.sin(7 * t) + 0.039 * Math.cos(5 * t);
      vertex(x, depth - (0.003 + 0.008 * bulb) * cleft, z, i < 11 ? horn : sole, ao * grain * (1 - 0.6 * cleft));
      const a = i * sides + j,
        b = i * sides + ((j + 1) % sides);
      if (i) quad(a - sides, b - sides, a, b);
    }
  });
  const end = (rings.length - 1) * sides;
  for (let j = 1; j < sides - 1; j++) indices.push(0, j + 1, j, end, end + j, end + j + 1);

  // Across the sole: bar, collateral groove, the two cushions of the
  // frog and the central sulcus. The bars turn in from the heels and
  // disappear into the sole before the two cushions merge at the apex.
  const start = positions.length / 3;
  for (let i = 0; i <= 10; i++) {
    const u = i / 10;
    const width = 0.002 + (0.021 + 0.0026 * Math.sin(u * 8)) * (1 - u) ** 0.78;
    const bar = 1 - THREE.MathUtils.smoothstep(u, 0.28, 0.74);
    for (let j = -7; j <= 7; j++) {
      const step = Math.abs(j),
        v = Math.min(1, step / 4);
      const split = Math.exp(-21 * v * v) * (1 - THREE.MathUtils.smoothstep(u, 0.1, 0.62));
      const x = HEEL + 0.094 * u + 0.011 * split * (1 - u) ** 4;
      const bottom = 0.153 + 0.011 * (1 - u) ** 4;
      const ridge = (1 - v ** 3) * (0.016 - 0.011 * (1 - u) ** 3 - 0.009 * u - 0.011 * split);
      const rise = step <= 4 ? ridge : -0.005 + Math.max(0, 1 - 0.25 * (step - 5) ** 2) * 0.011 * bar;
      const recess = step > 4 ? 0 : Math.max(split, v ** 5);
      const z = Math.sign(j) * (width * v + 0.004 * Math.max(0, step - 4));
      const taper = i === 0 ? 0.007 : 0.01 * u ** 14;
      const tone = step <= 4 ? 1.19 - 0.83 * recess : 0.76 + 0.34 * bar;
      vertex(x, bottom + rise - taper, z, step <= 4 ? frog : sole, tone, recess);
      const k = start + i * 15 + j + 7;
      if (i && j > -7) quad(k - 16, k - 1, k - 15, k);
    }
  }

  // From the wall, round the outer shoulder of the aluminium plate to
  // the two fixed bearing strips either side of the recessed nail channel.
  const section = [
    [-0.001, 0.011, 0.19],
    [-0.002, 0.0095, 0.3],
    [-0.002, 0.0077, 0.74],
    [-0.002, 0.003, 0.56],
    [-0.0013, 0.0014, 0.92],
    [0, 0, 0.95],
    [0.004, 0, 0.86],
    [0.006, 0.003, 0.21],
    [0.01, 0.003, 0.23],
    [0.011, 0, 0.86],
    [0.015, 0, 0.79],
    [0.017, 0.002, 0.49],
    [0.017, 0.011, 0.24],
  ];
  const n = section.length,
    first = positions.length / 3;
  for (let i = -16; i <= 16; i++) {
    const run = Math.max(0, Math.abs(i) - 10) / 6;
    const angle = (THREE.MathUtils.clamp(i, -10, 10) * Math.PI) / 20;
    for (let j = 0; j < n; j++) {
      const [inset, lift, value] = section[j];
      const x = 0.051 + (TOE - 0.051 - inset) * Math.cos(angle) + (HEEL - 0.051) * run;
      const z = (0.06 - 0.028 * run ** 2 - inset * (1 - 0.3 * run ** 2)) * Math.sin(angle);
      const channel = j === 7 || j === 8;
      const nail = channel && [4, 7, 10, 13].includes(Math.abs(i));
      const k = positions.length / 3;
      vertex(
        x,
        SOLE_DEPTH - (nail ? 0.0004 : lift),
        z,
        plate,
        nail ? 1 : value * (0.89 + 0.13 * Math.cos(i * 4)),
        channel ? 1 : 0
      );
      if (i > -16 && j) quad(k - n - 1, k - 1, k - n, k);
    }
  }
  // A fan across the recessed nail channel folds back on itself and
  // casts a black wedge on the heel. Close each end around the recess.
  const last = positions.length / 3 - n;
  const profile = section.map(([inset, lift]) => new THREE.Vector2(inset, lift));
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(profile, [])) {
    indices.push(first + a, first + b, first + c, last + a, last + c, last + b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("plate", new THREE.Uint8BufferAttribute(surface, 3, true));
  geometry.setIndex(indices);
  computeVertexNormals(geometry);
  return geometry;
}

// Keep all four hooves in one instanced draw. Grow the horn streaks down
// the tapered wall in hoof space so they stay put during breakover.
export function hoofMaterial(socks: number, sand: { value: THREE.Vector2 }, sweat: { value: number }, seed: number) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.56 });
  const coat = racingCoat(seed);
  const hair = new THREE.Color(coat.body);
  if (coat.darkPoints) hair.multiply(new THREE.Color(0.24, 0.29, 0.34));
  if (coat.dapple) {
    // Match the darker roots on a grey's pastern. A true stocking is
    // applied separately per hoof, over this base pigment.
    const whitened = THREE.MathUtils.smoothstep(hair.g, 0.24, 0.54);
    hair.multiply(new THREE.Color(0.77, 0.86, 0.95)).multiplyScalar(0.21 + 0.1 * whitened);
  }
  const varying = "centroid varying vec4 vHoof; centroid varying vec2 vSole; varying float vStocking, vPigment;\n";
  material.onBeforeCompile = shader => {
    centroidColors(shader);
    Object.assign(shader.uniforms, noise3DUniform(), {
      uSocks: { value: socks },
      uSand: sand,
      uSweat: sweat,
      uHair: { value: hair },
      uPigment: { value: (seed * 0.618034) % 1 },
    });
    shader.vertexShader =
      varying +
      "uniform float uSocks, uPigment; attribute vec3 plate;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vHoof = vec4(position, plate.x);
        vSole = plate.yz;
        vPigment = fract(uPigment + 0.382 * float(gl_InstanceID));
        vStocking = step(float(gl_InstanceID) + 0.5, uSocks);`
      );
    shader.fragmentShader =
      varying +
      "uniform vec2 uSand; uniform float uSweat; uniform vec3 uHair;\n" +
      NOISE3D_GLSL +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
        vec3 p = vHoof.xyz;
        float depth = -p.y;
        float pixel = max(0.0001, 0.5 * length(fwidth(p)));
        float detail = 1.0 - smoothstep(0.0007, 0.0034, pixel);
        float mid = 1.0 - smoothstep(0.004, 0.016, pixel);
        // Follow the flaring wall. The darker tubules run from crown
        // to toe and deviate together around the softer heel bulbs.
        vec2 axis = (p.xz - vec2(0.030 + 0.44 * (depth - 0.103), 0.0)) / (0.72 + 2.9 * depth);
        vec4 vein = noise3(vec3(axis * 5.7, depth * 0.46) + vPigment);
        vec4 fibers = noise3(vec3(axis * 21.0 + 0.045 * vein.rg, depth * 0.76) + vPigment);
        vec4 grit = noise3(p * 13.1 + vPigment);
        float stain = noise3(p * 3.8 + vPigment).r;
        float wall = (1.0 - vHoof.w) * (1.0 - vSole.x);
        // The hairline descends behind the quarters. Vary its fringe along
        // the same fibres that run down the wall, fading subpixel detail.
        float heel = 1.0 - smoothstep(-0.034, 0.014, p.x);
        float crown = 0.103 - 0.208 * p.x + 0.009 * heel + 0.011 * (vein.r - 0.5);
        float tufts = mid * (fibers.r - 0.5) + detail * (fibers.g - 0.5);
        float line = depth - crown + 0.010 * (vein.g - 0.5) + 0.012 * tufts;
        float fringe = 1.0 - smoothstep(-0.005 - pixel, 0.004 + pixel, line);
        float rim = 1.0 - smoothstep(0.001, 0.012 + pixel, abs(line - 0.003));
        float mud = smoothstep(0.139, 0.177, depth + uSand.x * 0.041 + 0.058 * (stain - 0.5) + 0.014 * (grit.g - 0.5));
        // The exposed outer bevel catches a silver glint. The recessed
        // channel can still carry wet dirt when the bottom is worn clean.
        // The raised heads sit just below the two rails. Keep their ends
        // distinct from the bevels without inserting extra loops of metal.
        float head = vHoof.w * smoothstep(0.72, 0.98, vSole.y) * smoothstep(0.1716, 0.1724, depth);
        float groove = smoothstep(0.11, 0.94, vSole.y + 0.32 * mid * (grit.r - 0.5)) * (1.0 - head);
        float polish = smoothstep(0.165, 0.172, depth) * (1.0 - 0.87 * groove);
        float metal = vHoof.w * (1.0 - 0.57 * groove) * (1.0 - 0.46 * mud * (1.0 - polish));
        // Growth bands follow the slope of the coronet and flatten as
        // they approach the shoe. Vary spacing rather than drawing rings.
        float growth = (depth - crown) / max(0.025, 0.164 - crown);
        vec2 bands = noise3(vec3(axis * 2.4, growth * 0.43 + 0.053 * vein.r + vPigment)).rg - 0.5;
        float stria = mid * (0.44 * (vein.g - 0.5) + 0.34 * (fibers.r - 0.5)) + detail * 0.87 * (fibers.g - 0.5);
        float clearHorn = smoothstep(0.015, 0.056, line) * (1.0 - smoothstep(0.136, 0.162, depth));
        float pigment = smoothstep(0.29, 0.75, vein.r + 0.28 * stria);
        // The outer horn near the hairline is moist. Lower down, one
        // weathered arc follows the older growth towards the heel.
        float arc = growth - 0.42 - 0.17 * vPigment - 0.072 * vein.r + 0.031 * stain;
        float wear = mid * smoothstep(0.31, 0.66, vein.g + 0.12 * stain)
          * (1.0 - smoothstep(0.008, 0.068, abs(arc)));
        // A narrow waxy bloom below the coronet gives way to worn,
        // paler horn at the bearing edge, broken by individual tubules.
        float bloom = 1.0 - smoothstep(0.002, 0.010 + pixel, abs(line - 0.009));
        float scuff = smoothstep(0.131, 0.162, depth + 0.018 * stria + 0.017 * bands.r);
        diffuseColor.rgb *= 1.0 + wall * (vStocking * vec3(1.48, 1.03, 0.65)
          + 0.46 * (vPigment - 0.5) + 0.56 * (pigment - 0.5) + 0.63 * bands.r + 0.21 * detail * bands.g - 0.24 * wear
          + vec3(0.51, 0.33, 0.13) * (bloom + scuff));
        diffuseColor.rgb *= max(0.24, 0.58 + 0.77 * stain + wall * (stria + 0.28 * clearHorn)
          + detail * 0.42 * (grit.g - 0.5));
        // The fringe is the last few millimetres of the same white marking,
        // darkening towards the heel on the same stride as the pastern.
        vec3 white = mix(vec3(0.69, 0.66, 0.60), vec3(0.52, 0.435, 0.339), uSweat);
        vec3 hair = mix(uHair, white, vStocking);
        float highlight = 0.70 - 0.24 * rim + 0.91 * stria + 0.39 * (grit.r - 0.5);
        highlight *= 1.0 - 0.22 * heel;
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.31 * rim), hair * max(0.12, highlight), fringe);
        // Follow the four nail heads on each branch up the sloping wall.
        // A little horn darkens around the folded shank.
        float run = p.x - 0.004 + 0.22 * (depth - 0.141) + 0.005 * (vein.r - 0.5);
        float seat = wall * step(0.0, run) * step(run, 0.084) * mid;
        float tilt = sin(floor(run / 0.021) * 7.38 + vPigment * 6.28);
        float nailX = mod(run, 0.021) - 0.0105 + 0.0016 * tilt;
        float nailY = depth - 0.143 + 0.108 * (p.x - 0.066) + 0.0024 * tilt + 0.27 * tilt * nailX;
        float nail = max(abs(nailX) * 0.70, abs(nailY));
        float clinch = seat * (1.0 - smoothstep(0.0004, 0.0016 + pixel, nail)) * min(1.0, 0.0015 / pixel);
        diffuseColor.rgb *= 1.0 - 0.53 * seat * (1.0 - smoothstep(0.001, 0.0033 + pixel, nail));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.21, 0.20, 0.18) * clamp(0.86 - 550.0 * nailY, 0.25, 1.8), clinch);
        metal += 0.62 * clinch;
        // Mud also coats the hair over the wall. The same kickback and
        // droplet scale as the pastern keep a wet white leg from ending
        // in a clean, bright cuff. The plate still wears through at ground level.
        float deposit = mud * 0.57 * (1.0 - vHoof.w * (0.26 + 0.66 * polish));
        // Packed soil stays in the fullering and between the bars. The
        // polished running edges are scraped almost clean each stride.
        float clods = (1.0 - smoothstep(0.13, 0.52, grit.b + 0.32 * stain - 0.18 * grit.a)) * mid;
        deposit += (0.34 + 0.51 * uSand.x) * (groove + 0.61 * clods * vSole.x) * (0.36 + 0.73 * grit.r);
        deposit += vHoof.w * clods * (0.44 - 0.32 * polish);
        if (uSand.x > 0.0) {
          vec4 spatter = noise3(p * vec3(4.6,3.2,4.6) + vPigment);
          float spots = 1.0 - smoothstep(0.08,0.25,spatter.b + 0.18 * stria - 0.092 * spatter.a);
          float splash = 0.25 + 0.63 * spatter.r + 0.21 * fibers.r + (0.19 + 0.65 * uSand.y) * spots;
          float stuck = uSand.x * min(0.94,splash) * max(fringe,0.71 * wall);
          deposit = max(deposit, stuck);
        }
        vec3 dust = mix(vec3(0.34, 0.232, 0.136), vec3(0.095, 0.058, 0.036), uSand.y);
        vec3 soil = mix(vec3(0.091, 0.066, 0.036), dust, uSand.x);
        deposit = min(0.97, deposit);
        diffuseColor.rgb = mix(diffuseColor.rgb, soil * (grit.g + 0.48), deposit) * (1.0 - 0.44 * groove);
        diffuseColor.rgb *= 1.0 + vSole.x * mid * (1.36 * (grit.r - 0.5) + 0.39 * (grit.a - 0.5));
        float shoeEdge = (1.0 - vSole.x) * (1.0 - smoothstep(0.0004, 0.0031 + 0.54 * pixel, abs(depth - 0.163)));
        diffuseColor.rgb *= 1.0 - 0.56 * shoeEdge;
        diffuseColor.rgb += vec3(0.075, 0.069, 0.062) * polish * vHoof.w;
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
        // Ridges grow across the horn fibres. Follow the curved surface
        // in view space and fade them out with the same footprint as the
        // clinches, before a galloping foot covers only a few pixels.
        float relief = wall * (0.00081 * bands.r + 0.00014 * bands.g + 0.00023 * vein.g + 0.00018 * fibers.r
          - 0.00031 * wear + 0.00045 * bloom + 0.00042 * clinch);
        relief += (0.00023 * vHoof.w + 0.0016 * vSole.x + 0.00041 * deposit) * (grit.r - 0.5);
        relief += 0.0011 * clods * vSole.x;
        vec3 ex = dFdx(-vViewPosition), ey = dFdy(-vViewPosition);
        vec3 bx = cross(ey, normal), by = cross(normal, ex);
        float det = dot(ex, bx);
        vec3 slope = bx * dFdx(relief) + by * dFdy(relief);
        normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * slope * mid * (1.0 - fringe));
      `
        )
        .replace(
          "#include <opaque_fragment>",
          `
        // The smooth keratin catches a soft sky reflection above the
        // abraded wall. Flecks of mud break it up just above the plate.
        float sky = dot(reflect(-normalize(vViewPosition), normal), viewMatrix[1].xyz);
        float gleam = smoothstep(-0.23, 0.29, sky) * (1.0 - smoothstep(0.25, 0.94, sky));
        float sheen = wall * (1.0 - fringe) * (1.0 - deposit) * (0.36 + clearHorn + stria + 0.47 * bloom);
        outgoingLight += vec3(0.022, 0.024, 0.026) * gleam * max(0.0, sheen);
        // At broadcast distance the bevel is narrower than a pixel.
        // Retain its diffuse sky reflection as the shoe tips away.
        float glint = 0.34 + 0.46 * smoothstep(-0.18, 0.28, sky) + 0.30 * gleam + 0.65 * mid * (grit.r - 0.5);
        outgoingLight += vec3(0.059, 0.064, 0.069) * metal * (0.22 + 0.78 * polish) * glint * (1.0 - deposit);
        #include <opaque_fragment>
        // Same HDR coverage tag as the bottom of the cannon in horseCoat.
        gl_FragColor.a = 0.0;
      `
        )
        .replace(
          "#include <metalnessmap_fragment>",
          "#include <metalnessmap_fragment>\nmetalnessFactor = 0.68 * metal;"
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
        roughnessFactor += 0.21 * deposit - 0.18 * metal + 0.14 * (stain - 0.5) + 0.28 * fringe
          + wall * (0.16 * stria - 0.11 * clearHorn + 0.04 * wear + 0.12 * scuff) + 0.23 * vSole.x;
      `
        );
  };
  return material;
}
