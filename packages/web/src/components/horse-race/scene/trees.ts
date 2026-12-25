import * as THREE from "three";
import { createCourseWoods, CROWN_BOUNDS } from "./courseWoods";
import { vergeGardens } from "./courseBoundary";
import { cullByFootprint } from "./viewCulling";
import { canopyExposure, createSceneryShade } from "./sceneryShade";
import { COURSE_UNIFORMS_GLSL, WIND_GLSL, type CourseUniforms } from "./surfaceCommon";
import { LEAF_EDGE_GLSL, TREE_CROWN_GLSL } from "./treeCrown";
import { loadRacePhoto } from "./racePhotos";

interface Area {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
}
interface Tree {
  x: number;
  z: number;
  height: number;
  width: number;
  tile: number;
  variation: number;
  shrub?: boolean;
}

/** The same planted trees are seen from either side of the oval. Their
 * upright cutouts preserve thousands of small gaps between twigs in long shots,
 * with one instance per crown and one culled batch per perimeter side. */
export function createBoundaryTrees(
  paddock: Area,
  uniforms: CourseUniforms,
  detailed: boolean,
  groundAt: (x: number, z: number) => number
) {
  const perimeter = new THREE.Group(),
    grove = new THREE.Group();
  const atlas = loadRacePhoto("trees");
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({
    map: atlas,
    alphaTest: 0.28,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      COURSE_UNIFORMS_GLSL +
      WIND_GLSL +
      TREE_CROWN_GLSL +
      `attribute vec4 variety;
      varying vec2 vTip;
      varying vec3 vShade;\n` +
      shader.vertexShader
        .replace(
          "#include <uv_vertex>",
          `#include <uv_vertex>
        float u = mix(uv.x, 1.0 - uv.x, step(0.5, fract(variety.y * 17.0)));
        vec2 tile = vec2(mod(variety.x, 2.0), 1.0 - floor(variety.x * 0.5));
        vTip = uv * 2.0 - 1.0;
        vMapUv = (tile + 0.006 + 0.988 * vec2(u, uv.y)) * 0.5;`
        )
        .replace(
          "#include <project_vertex>",
          `
        mat4 world = modelMatrix * instanceMatrix;
        vec3 p = world[3].xyz;
        vec2 direction = normalize(cameraPosition.xz - p.xz + vec2(0.001, 0.0));
        vec2 right = vec2(direction.y, -direction.x);
        // Bend the crown while keeping the photographed roots pinned.
        float growth = uv.y * uv.y;
        float lean = fract(variety.y * 5.3) - 0.5;
        float slope = fract(variety.y * 23.4) - 0.5;
        vec3 lobe = crownRelief(uv, variety.y);
        vec2 c = vec2(2.0 * position.x, 2.55 * uv.y - 1.47);
        float front = max(0.0, 1.0 - dot(c, c));
        float gust = uWindStrength * windStrength(p.xz);
        p.xz += length(world[0].xyz) * (right * (position.x + lobe.x + 0.18 * lean * growth)
              + direction * (0.18 * front * (1.0 + 0.36 * lobe.z))) + uWindDir * gust * growth * 0.17;
        p.y += (position.y - 0.023 + lobe.y + 0.26 * position.x * slope * growth) * length(world[1].xyz);
        vec2 outward = right * (c.x - lobe.x) + direction * (front + 0.14);
        vec3 facing = normalize(vec3(outward.x, c.y + 0.24 * lobe.z, outward.y));
        float sun = max(0.0, dot(facing, uSunDir));
        float rim = max(0.0, -dot(direction, uSunDir.xz)) * (1.0 - front);
        float open = mix(variety.z, variety.w, smoothstep(0.18, 0.89, uv.y));
        float direct = open * (0.69 * sun + 0.31 * rim) * (1.0 - uCloudCover);
        float sky = (0.22 + 0.54 * uv.y) * (0.49 + 0.51 * open);
        vec3 tint = mix(vec3(0.61, 0.83, 1.03), vec3(1.09, 1.04, 0.77), variety.y);
        vShade = tint * (1.0 - 0.17 * uWetness) * (vec3(0.87, 0.96, 1.11) * sky
          + vec3(1.19, 1.09, 0.78) * direct * (0.89 + 0.41 * lobe.z));
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;`
        );
    shader.fragmentShader =
      "varying vec3 vShade;\nvarying vec2 vTip;\nconst float vCrown = 1.0;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
        diffuseColor.a *= 1.0 - smoothstep(0.91, 1.0, max(abs(vTip.x), vTip.y));
        diffuseColor.rgb *= vShade;`
        )
        .replace("#include <alphatest_fragment>", LEAF_EDGE_GLSL);
  };
  let seed = 55614;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const makeTree = (x: number, z: number, smaller: boolean): Tree => {
    const roll = random();
    const tile = roll < 0.13 ? 0 : roll < 0.64 ? 1 : roll < 0.72 ? 2 : 3;
    const height = (smaller ? 6.5 : 8.5) + random() * (smaller ? 6 : 11);
    return { x, z, height, width: height * (0.9 + random() * 0.33), tile, variation: random() };
  };
  const resources: { dispose(): void }[] = [atlas, material];
  const makeBatch = (trees: Tree[], destination: THREE.Group) => {
    const geometry = new THREE.PlaneGeometry(1, 1, detailed ? 4 : 2, 3).translate(0, 0.5, 0);
    const exposure = canopyExposure(trees, uniforms.uSunDir.value, groundAt);
    const variety = new THREE.InstancedBufferAttribute(new Float32Array(trees.length * 4), 4);
    geometry.setAttribute("variety", variety);
    const batch = new THREE.InstancedMesh(geometry, material, trees.length);
    const canopyCount = trees.some(tree => tree.shrub) ? trees.filter(tree => !tree.shrub).length : 0;
    const shade = createSceneryShade(trees.length + canopyCount, destination === perimeter ? 0.54 : 0.32);
    let projected = trees.length;
    const sun = uniforms.uSunDir.value,
      scales = new THREE.Vector3();
    const azimuth = Math.atan2(-sun.z, sun.x);
    const matrix = new THREE.Matrix4();
    trees.forEach((tree, i) => {
      // A radial tree can face either axis. Use a cubic instance scale for culling too.
      const y = groundAt(tree.x, tree.z);
      const root = tree.shrub ? y - tree.height * 0.31 : y;
      batch.setMatrixAt(i, matrix.makeScale(tree.width, tree.height, tree.width).setPosition(tree.x, root, tree.z));
      const span = tree.width * 0.82;
      shade.setMatrixAt(i, matrix.makeScale(span, 1, span * 0.92).setPosition(tree.x, y + 0.008, tree.z));
      if (canopyCount && !tree.shrub) {
        // The sunlit edge of the site lies outside the dynamic shadow
        // camera. Lay the crown shade along the sun axis in the same batch.
        const reach = (tree.height * 0.48) / Math.max(0.32, sun.y);
        matrix.makeRotationY(azimuth).scale(scales.set(1.42 * span, 1, span));
        shade.setMatrixAt(projected++, matrix.setPosition(tree.x - sun.x * reach, y + 0.023, tree.z - sun.z * reach));
      }
      variety.setXYZW(
        i,
        tree.tile,
        tree.variation,
        exposure(tree, tree.x, y + tree.height * 0.32, tree.z),
        exposure(tree, tree.x, y + tree.height * 0.89, tree.z)
      );
    });
    batch.computeBoundingSphere();
    geometry.boundingBox = CROWN_BOUNDS;
    cullByFootprint(batch, 0.5);
    cullByFootprint(shade);
    resources.push(batch, geometry, shade);
    destination.add(batch, shade);
  };
  for (let side = 0; side < 4; side++) {
    const trees = [];
    const count = detailed ? 115 : 77;
    for (let i = 0; i < count; i++) {
      const along = i / count + random() * 0.011;
      const depth = random() * 38;
      const x = side < 2 ? -297 + along * 864 : side === 2 ? -249 - depth : 570 + depth;
      const z = side < 2 ? (side === 0 ? 556 + depth : -219 - depth) : -176 + along * 705;
      trees.push(makeTree(x, z, false));
    }
    // Place undergrowth on both sides of the wall, leaving entrances
    // clear. A separate phase keeps the established trees unchanged.
    for (const { x, z, dx, dz, width } of vergeGardens(side)) {
      for (let s = 1.8; s < width - 1; s += 2.9 + 1.5 * Math.cos(s + z)) {
        const phase = x + z + s * 7.9;
        const depth = Math.sin(phase) > 0.33 ? -2.3 - 1.1 * Math.cos(phase) : 2.1 + Math.cos(phase);
        const height = 4.3 + 2 * Math.sin(phase * 0.69);
        trees.push({
          x: x + dx * s - dz * depth,
          z: z + dz * s + dx * depth,
          height,
          width: height * (1.5 + 0.33 * Math.cos(phase)),
          tile: Math.sin(s + x) > 0 ? 1 : 3,
          variation: 0.5 + 0.48 * Math.cos(phase * 3.15),
          shrub: true,
        });
      }
      // The service lane lies midway between the rows of housing. Its
      // lower trees and the skyline trees are staggered so their crowns
      // separate when the camera pans across a gap between apartments.
      for (let u = 2; u < width; u += 10.5) {
        const seed = Math.sin(x * 0.36 + z * 0.45 + u);
        const lane = 72 + seed * 1.7;
        const rise = 6.3 + 1.6 * Math.cos(z + x + u);
        trees.push({
          x: x + dx * u - dz * lane,
          z: z + dz * u + dx * lane,
          height: rise,
          width: rise * 1.53,
          tile: seed < 0 ? 1 : 3,
          variation: 0.54 - 0.33 * seed,
          shrub: true,
        });
        const depth = 144 + 10 * seed;
        const height = 8.8 + 3.3 * Math.cos(u + x + z);
        trees.push({
          x: x + dx * u - dz * depth,
          z: z + dz * u + dx * depth,
          height,
          width: height * 1.46,
          tile: seed > 0 ? 1 : 3,
          variation: 0.5 + 0.45 * seed,
        });
      }
    }
    makeBatch(trees, perimeter);
  }
  const rear = paddock.z + paddock.halfZ;
  const trees = [];
  for (let i = 0; i < (detailed ? 72 : 48); i++) {
    const cluster = i % 8;
    const x = paddock.x - paddock.halfX - 9 + (cluster * (paddock.halfX + 9) * 2) / 7 + (random() - 0.5) * 17;
    trees.push(makeTree(x, rear + 8 + random() * 17, true));
  }
  // Mature canopies rise behind the gallery. Keep a lower belt by the plaza,
  // and leave breaks along the sides instead of making a uniform green wall.
  const count = detailed ? 48 : 32;
  for (let i = 0; i < count; i++) {
    const x = paddock.x + (i / count - 0.5) * 260 + random() * 6;
    const tree = makeTree(x, rear + 21 + random() * 6, false);
    const size = 1.28 + 0.23 * Math.sin(i * 0.82);
    tree.height *= size;
    tree.width *= size;
    trees.push(tree);
    for (const sign of [-1, 1]) {
      if (i % 12 < 3) continue;
      const side = paddock.x + sign * (paddock.halfX + 12 + random() * 24);
      trees.push(makeTree(side, rear - (i / count) * 127 + random() * 9, random() < 0.51));
    }
  }
  makeBatch(trees, grove);
  const woods = createCourseWoods(atlas, uniforms, detailed, groundAt);
  resources.push(woods);
  return { perimeter, grove, race: woods.group, dispose: () => resources.forEach(resource => resource.dispose()) };
}
