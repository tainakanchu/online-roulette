import * as THREE from "three";
import type { CourseUniforms } from "./surfaceCommon";

interface Area { x: number; z: number; halfX: number; halfZ: number }
interface Tree { x: number; z: number; height: number; width: number; tile: number; variation: number }

/** The same planted trees are seen from either side of the oval. Their
 * upright cutouts preserve thousands of small gaps between twigs in long shots,
 * with one instance per crown and one culled batch per perimeter side. */
export function createBoundaryTrees(paddock: Area, uniforms: CourseUniforms, detailed: boolean) {
  const perimeter = new THREE.Group(), grove = new THREE.Group();
  const atlas = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/trees.webp`);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.28, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `attribute vec2 variety;
      uniform float uTime;
      uniform float uWindStrength;
      varying float vShade;\n` + shader.vertexShader
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        float u = mix(uv.x, 1.0 - uv.x, step(0.5, variety.y));
        vMapUv = (vec2(mod(variety.x, 2.0), 1.0 - floor(variety.x * 0.5)) + vec2(u, uv.y)) * 0.5;
        vShade = (0.82 + 0.19 * variety.y) * mix(0.85, 1.03, uv.y);`)
      .replace("#include <project_vertex>", `
        mat4 world = modelMatrix * instanceMatrix;
        vec3 p = world[3].xyz;
        vec2 direction = normalize(cameraPosition.xz - p.xz + vec2(0.001, 0.0));
        float sway = sin(uTime * 0.9 + p.x * 0.17) * uWindStrength * uv.y * uv.y;
        p.xz += vec2(direction.y, -direction.x) * (position.x * length(world[0].xyz) + sway * 0.085);
        p.y += (position.y - 0.017) * length(world[1].xyz);
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;`);
    shader.fragmentShader = "varying float vShade;\n" + shader.fragmentShader.replace("#include <color_fragment>",
      "#include <color_fragment>\n diffuseColor.rgb *= vShade;");
  };
  let seed = 55614;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const makeTree = (x: number, z: number, smaller: boolean): Tree => {
    const roll = random();
    const tile = roll < 0.28 ? 0 : roll < 0.68 ? 1 : roll < 0.83 ? 2 : 3;
    const height = (smaller ? 6.5 : 8.5) + random() * (smaller ? 6 : 11);
    return { x, z, height, width: height * (0.90 + random() * 0.33), tile, variation: random() };
  };
  const resources: { dispose(): void }[] = [atlas, material];
  const makeBatch = (trees: Tree[], destination: THREE.Group) => {
    const geometry = new THREE.PlaneGeometry(1, 1, 1, 2).translate(0, 0.5, 0);
    const variety = new THREE.InstancedBufferAttribute(new Float32Array(trees.length * 2), 2);
    geometry.setAttribute("variety", variety);
    const batch = new THREE.InstancedMesh(geometry, material, trees.length);
    const matrix = new THREE.Matrix4();
    trees.forEach((tree, i) => {
      // A radial tree can face either axis. Use a cubic instance scale for culling too.
      batch.setMatrixAt(i, matrix.makeScale(tree.width, tree.height, tree.width).setPosition(tree.x, 0, tree.z));
      variety.setXY(i, tree.tile, tree.variation);
    });
    batch.computeBoundingSphere();
    resources.push(batch, geometry);
    destination.add(batch);
  };
  for (let side = 0; side < 4; side++) {
    const trees = [];
    const count = detailed ? 115 : 77;
    for (let i = 0; i < count; i++) {
      const along = i / count + random() * 0.011;
      const depth = random() * 38;
      const x = side < 2 ? -297 + along * 864 : side === 2 ? -249 - depth : 570 + depth;
      const z = side < 2 ? (side === 0 ? 511 + depth : -219 - depth) : -176 + along * 705;
      trees.push(makeTree(x, z, false));
    }
    makeBatch(trees, perimeter);
  }
  const rear = paddock.z + paddock.halfZ;
  const trees = [];
  for (let i = 0; i < (detailed ? 72 : 48); i++) {
    const cluster = i % 8;
    const x = paddock.x - paddock.halfX - 9 + cluster * (paddock.halfX + 9) * 2 / 7 + (random() - 0.5) * 17;
    trees.push(makeTree(x, rear + 8 + random() * 17, true));
  }
  makeBatch(trees, grove);
  return { perimeter, grove, dispose: () => resources.forEach(resource => resource.dispose()) };
}
