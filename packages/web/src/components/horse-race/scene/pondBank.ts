import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { bankBranches, chaseShrubs } from "./infieldLayout";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import type { CourseUniforms } from "./surfaceCommon";
import { computeVertexNormals } from "./vertexNormals";

// The existing water disc extends under the grass. Keep the lip inside it
// even across the straight chords of its 128-sided outline.
export const bankRadius = 0.854;
export const shoreRadius = (angle: number) =>
  bankRadius + 0.043 * Math.sin(3 * angle + 0.8) + 0.028 * Math.cos(5 * angle) + 0.012 * Math.sin(11 * angle + 0.14);

type Pond = { x: number; z: number; radiusX: number; radiusZ: number };

/** A single culled mesh for the earthwork, bank cover and clipped shrubs.
 * Bake local occlusion into the lower leaves and the damp cut at water level. */
export function createPondBank(
  pond: Pond,
  groundAt: (x: number, z: number) => number,
  uniforms: CourseUniforms,
  flora: THREE.Texture | null = null
) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const sprays: number[] = [];
  const tint = new THREE.Color();
  const vertex = (x: number, y: number, z: number, color: number, shade: number) => {
    positions.push(x, y, z);
    tint.setHex(color).multiplyScalar(shade);
    colors.push(tint.r, tint.g, tint.b);
  };
  const count = 320;
  const rows = 8;
  for (let i = 0; i < count; i++) {
    const a = (2 * Math.PI * i) / count;
    const dx = pond.radiusX * Math.cos(a),
      dz = pond.radiusZ * Math.sin(a);
    const scale = Math.hypot(dx, dz);
    const r = shoreRadius(a);
    const lip = 0.21 + 0.046 * Math.sin(14 * a) + 0.027 * Math.cos(33 * a);
    const crest = 0.53 + 0.12 * Math.cos(4 * a) + 0.086 * Math.sin(9 * a);
    const tone = 0.95 + 0.14 * Math.sin(21 * a) + 0.08 * Math.sin(77 * a);
    // Distances from the toe remain in metres, even at the narrow ends.
    const point = (radius: number, h: number, color: number, lit = 1) =>
      vertex(pond.x + dx * radius, h, pond.z + dz * radius, color, tone * lit);
    point(r - 0.21 / scale, -0.1, 0x302b22);
    point(r, 0.047, 0x403a30, 0.59);
    point(r + 0.17 / scale, lip * 0.68, 0x625b45);
    point(r + 0.32 / scale, lip, 0x888259);
    point(r + 0.57 / scale, lip + 0.06, 0x59683a);
    point(0.5 * (r + 1), crest, 0x4c5d39);
    point(1, 0.19 + 0.17 * crest, 0x4e603a);
    const outside = 1 + (2.32 + 0.29 * Math.cos(a * 17)) / scale;
    point(outside, groundAt(pond.x + dx * outside, pond.z + dz * outside) - 0.15, 0x546b41);
    for (let j = 0; j + 1 < rows; j++) {
      const k = rows * i + j,
        l = rows * ((i + 1) % count) + j;
      indices.push(k, l, k + 1, k + 1, l, l + 1);
    }
  }
  // Pruned evergreen crowns have a short flat skirt, broad shoulders and
  // small protruding sprays.
  const crown = [
    [-0.28, 0.61, 0.21],
    [0.055, 0.81, 0.34],
    [0.24, 1.04, 0.69],
    [0.48, 1, 0.94],
    [0.74, 0.88, 1.12],
    [0.9, 0.67, 1.21],
    [0.98, 0.34, 1.16],
  ];
  // Spend the two intermediate rings of each smaller dome on a separate
  // low shoot. Its outline breaks up the continuous dark base of the row.
  const bough = [crown[0], crown[1], crown[2], crown[4], crown[6]];
  function branch(x: number, z: number, radius: number, h: number, ground: number, sides: number) {
    const skirt = sides === 12 ? crown : bough;
    const base = positions.length / 3;
    const maturity = Math.sin(x * 1.61 + z);
    const green = maturity > 0.45 ? 0x505f2c : maturity < -0.53 ? 0x394d2e : 0x40572c;
    // A main stem and two or three spreading limbs. Keep the same lobes
    // through successive rings so the recesses read as gaps between limbs.
    const lean = -0.24 * maturity;
    const phase = Math.sin(x * 0.71 + z * 2.61) * 0.39;
    for (let j = 0; j < skirt.length; j++) {
      const [up, width, light] = skirt[j];
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides + phase;
        const limb = 0.66 * Math.sin(3 * a + x + up) + 0.34 * Math.cos(2 * a - z);
        const shoot = Math.sin(7 * a + x + j * 1.35);
        // Fan the oldest branches over the ground and keep a younger
        // upright tuft on the opposite shoulder of each crown.
        const fan = Math.cos(a) * maturity;
        const r = radius * width * (0.96 + 0.16 * limb + 0.051 * shoot);
        // The lower branch reaches beyond the upright leader. Carry a
        // continuous hollow up to the fork instead of pinching the root.
        const fork = 0.5 + 0.5 * Math.cos(3 * a + z * 1.39);
        const lift = up * (0.96 - 0.15 * fan + 0.13 * limb - 0.14 * fork) + 0.032 * shoot;
        const dx = r * Math.cos(a) * (1 + 0.12 * fan) + radius * lean * up;
        vertex(
          x + dx,
          ground + h * lift,
          z + 0.92 * r * Math.sin(a),
          green,
          light * (1 + 0.42 * limb + 0.17 * shoot - 0.25 * fork - 0.1 * fan)
        );
        const k = base + j * sides + i,
          l = base + j * sides + ((i + 1) % sides);
        if (j + 1 < skirt.length) indices.push(k, k + sides, l, l, k + sides, l + sides);
        else indices.push(k, base + skirt.length * sides, l);
      }
    }
    vertex(x + radius * lean, ground + h, z, green, 1.13);
    if (!flora) return;
    // Spend the sprays on the shoulders and crest, not on the buried
    // ring. Anchor them between nodes so the tips interrupt the outline
    // of the crown even during a pan along the row.
    const size = Math.min(1.42, 0.65 * radius + 0.35 * h);
    for (let j = 2; j < skirt.length; j++) {
      for (let i = 0; i < sides; i++) {
        const k = 3 * (base + j * sides + i);
        const l = 3 * (base + j * sides + ((i + 1) % sides));
        const t = 0.34 + 0.29 * Math.sin(k * 2.31);
        const px = THREE.MathUtils.lerp(positions[k], positions[l], t);
        const py = THREE.MathUtils.lerp(positions[k + 1], positions[l + 1], t);
        const pz = THREE.MathUtils.lerp(positions[k + 2], positions[l + 2], t);
        const a = (2 * Math.PI * (i + t)) / sides + phase;
        const rx = Math.cos(a),
          rz = Math.sin(a);
        if (j === 2 && sides < 12 && rz > 0.38) continue;
        // Vary the plane of each fan independently of its outward growth.
        // In particular a side shoot must still have breadth in profile.
        const tilt = a + 0.97 * Math.sin(k * 0.83);
        const dx = Math.sin(tilt),
          dz = -Math.cos(tilt);
        const width = size * (0.56 + 0.16 * Math.cos(k * 1.87));
        const reach = width * (0.74 - 0.5 * skirt[j][0]);
        const lift = width * (0.23 + 0.28 * skirt[j][0] + 0.13 * Math.cos(k * 0.74));
        const roll = 0.15 * width * Math.sin(k * 1.21);
        const first = positions.length / 3;
        const light = (0.92 + 0.26 * Math.cos(x + k)) * skirt[j][2];
        sprays.push(k / 3, first);
        for (const side of [-1, 1]) {
          vertex(
            px + side * width * 0.28 * dx - 0.067 * rx,
            py - width * 0.22,
            pz + side * width * 0.28 * dz - 0.067 * rz,
            green,
            0.51 * light
          );
          vertex(
            px + side * width * 0.54 * dx + reach * rx,
            py + lift + roll * side,
            pz + side * width * 0.54 * dz + reach * rz,
            green,
            1.18 * light
          );
        }
        indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
      }
    }
  }
  function shrub(x: number, z: number, radius: number, h: number, spread: number, onLip = false) {
    const limbs = bankBranches(x, z, radius, h, spread, !onLip || z < pond.z - 0.35 * pond.radiusZ);
    limbs.forEach((limb, i) => {
      const bed = onLip ? 0.01 : groundAt(limb.x, limb.z);
      branch(limb.x, limb.z, limb.radius, limb.height, bed, i === 0 ? 12 : i === 1 ? 8 : 6);
    });
    return limbs;
  }
  for (const { x, z, radius, height, spread } of chaseShrubs) shrub(x, z, radius, height, spread);
  for (let i = 0; i < 60; i++) {
    const a = (2 * Math.PI * i) / 60;
    const x = pond.x + pond.radiusX * Math.cos(a),
      z = pond.z + pond.radiusZ * Math.sin(a);
    // Keep some sight lines over the near bank. Group the lower growth
    // on the shoulders, leaving the service corridor clear.
    const patch = Math.sin(5 * a + 0.53) + 0.38 * Math.cos(12 * a);
    if (patch < -0.15 || (Math.sin(a) < -0.35 && patch < 0.52)) continue;
    // Mature crowns on the long banks run together along the shoreline.
    // Keep the narrower ends inside the earthwork by shortening the limbs.
    const spread = 1.04 + 0.76 * Math.sin(a) ** 2;
    const radius = 1.41 + 0.33 * Math.sin(i * 3.76);
    const limbs = shrub(x, z, radius, 0.81 + 0.43 * patch, spread, true);
    // The pond lip has its own geometry above the course shadow texture.
    // Bake the contact into the grass rings, excluding the cut by the water.
    for (let j = 0; j < count; j++) {
      for (let row = 4; row < rows; row++) {
        const k = 3 * (rows * j + row);
        let distance = Infinity;
        for (const limb of limbs) {
          const dx = positions[k] - limb.x,
            dz = positions[k + 2] - limb.z;
          distance = Math.min(distance, (dx * dx + dz * dz) / (limb.radius * limb.radius));
        }
        if (distance > 2.9) continue;
        const shade = 0.28 + 0.72 * THREE.MathUtils.smoothstep(distance, 0.22, 2.9);
        colors[k] *= shade;
        colors[k + 1] *= shade;
        colors[k + 2] *= shade;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  computeVertexNormals(geometry);
  // Thin leaves transmit light from the whole crown. Follow its local
  // normal so a steep leaf does not turn into a black fleck during a pan.
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
  // Reuse the evergreen in the last tile of the flower beds' atlas.
  // UV zero identifies solid bank and canopy vertices in this same draw.
  const uv = new THREE.Uint16BufferAttribute(normal.count * 2, 2, true);
  const direction = new THREE.Vector3();
  for (let i = 0; i < sprays.length; i += 2) {
    const root = sprays[i],
      start = sprays[i + 1];
    direction.fromBufferAttribute(normal, root);
    direction.y = 0.32 + 0.68 * Math.max(0, direction.y);
    direction.normalize();
    const sign = Math.sin(root * 14.7) < 0 ? -1 : 1;
    for (let j = 0; j < 4; j++) {
      normal.setXYZ(start + j, direction.x, direction.y, direction.z);
      uv.setXY(start + j, 0.875 + (j < 2 ? -0.121 : 0.121) * sign, j % 2 ? 0.49 : 0.12);
    }
  }
  geometry.setAttribute("uv", uv);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.91,
    map: flora,
    alphaTest: 0.23,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = shader => {
    centroidColors(shader);
    Object.assign(shader.uniforms, noise3DUniform(), { uWetness: uniforms.uWetness });
    const varyings = "centroid varying vec3 vBank; centroid varying vec2 vLeafSpray;\n";
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBank = position; vLeafSpray = uv;"
      );
    shader.fragmentShader =
      NOISE3D_GLSL +
      varyings +
      "uniform float uWetness;\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
        #ifdef USE_MAP
          if (vLeafSpray.x > 0.7) {
            vec4 tuft = texture2D(map, vLeafSpray);
            diffuseColor.a *= tuft.a;
            diffuseColor.rgb *= clamp(0.37 + 5.6 * tuft.g, 0.44, 1.53);
          }
        #endif
      `
        )
        .replace(
          "#include <normal_fragment_begin>",
          `
        #include <normal_fragment_begin>
        // The shared canopy normal lights both sides of a thin spray.
        normal *= faceDirection;
      `
        )
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        // Keep leaf clumps visible through the lens, but average the
        // smaller shoots within a pixel when the camera pulls back.
        // Cross the planted row obliquely. A single axis-aligned slice
        // repeats every metre along the bank in the tracking shot.
        vec2 row = mat2(0.83, 0.56, -0.56, 0.83) * vBank.xz;
        vec3 growth = noise3(vec3(row * vec2(0.53, 0.71), vBank.y * 1.14)).rgb - 0.5;
        float detail = 1.0 - smoothstep(0.018, 0.11, length(fwidth(vBank)));
        // Larger sprays overlap around shaded forks. Resolve those
        // hollows after the individual tips merge in a tracking shot.
        vec3 spray = noise3(vec3(row * vec2(0.13, 0.18), vBank.y * 0.27)).rgb - 0.5;
        float hollow = smoothstep(-0.18, 0.25, spray.z - 0.57 * spray.x + 0.28 * growth.z);
        float exposed = smoothstep(-0.21, 0.34, growth.x - 0.51 * growth.z + 0.43 * spray.x);
        diffuseColor.rgb *= mix(vec3(0.54, 0.64, 0.82), vec3(1.46, 1.32, 1.13), exposed)
          * (1.21 - 0.55 * hollow)
          * (1.0 + 0.86 * growth.y * detail) * (1.0 - 0.24 * uWetness);
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor -= exposed * (1.0 - hollow) * (0.12 + 0.21 * uWetness);
      `
        );
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Infield earthwork and topiary";
  mesh.receiveShadow = true;
  return mesh;
}
