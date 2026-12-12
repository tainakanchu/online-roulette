import * as THREE from "three";
import type { CourseUniforms } from "./surfaceCommon";
import { WIND_GLSL } from "./wind";

interface Tree { x: number; z: number; height: number; width: number; tile: number; variation: number }

/** The same planted trees are seen from either side of the oval. Their
 * upright cutouts preserve thousands of small gaps between twigs in long shots,
 * with one instance per crown and one culled batch per perimeter side. */
export function createBoundaryTrees(uniforms: CourseUniforms, detailed: boolean) {
  const perimeter = new THREE.Group(), grove = new THREE.Group();
  const atlas = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/trees.webp`);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.28, side: THREE.DoubleSide });
  const depth = new THREE.MeshDepthMaterial({ map: atlas, alphaTest: material.alphaTest, side: material.side });
  const applyTreeVertices = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `attribute vec2 variety;
      uniform float uTime;
      uniform float uWindStrength;
      uniform vec2 uWindDir;
      ${WIND_GLSL}
      varying float vShade;\n` + shader.vertexShader
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        float u = mix(uv.x, 1.0 - uv.x, step(0.5, variety.y));
        vMapUv = (vec2(mod(variety.x, 2.0), 1.0 - floor(variety.x * 0.5)) + vec2(u, uv.y)) * 0.5;
        vShade = (0.82 + 0.19 * variety.y) * mix(0.85, 1.03, uv.y);`)
      .replace("#include <project_vertex>", `
        mat4 world = modelMatrix * instanceMatrix;
        vec3 p = world[3].xyz;
        // Orthographic shadow rays are parallel across the entire tree line.
        vec2 facing = projectionMatrix[3][3] == 1.0 ? vec2(viewMatrix[0].z, viewMatrix[2].z) : cameraPosition.xz - p.xz;
        vec2 direction = normalize(facing + vec2(0.001, 0.0));
        vec2 sway = courseWindXZ(p.xz) * uv.y * uv.y * length(world[1].xyz) * 0.018;
        p.xz += vec2(direction.y, -direction.x) * position.x * length(world[0].xyz) + sway;
        p.y += (position.y - 0.017) * length(world[1].xyz);
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;`);
  };
  depth.onBeforeCompile = applyTreeVertices;
  material.onBeforeCompile = shader => {
    applyTreeVertices(shader);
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
  const resources: { dispose(): void }[] = [atlas, material, depth];
  const makeBatch = (trees: Tree[], destination: THREE.Group) => {
    const geometry = new THREE.PlaneGeometry(1, 1, 1, 2).translate(0, 0.5, 0);
    const variety = new THREE.InstancedBufferAttribute(new Float32Array(trees.length * 2), 2);
    geometry.setAttribute("variety", variety);
    const batch = new THREE.InstancedMesh(geometry, material, trees.length);
    batch.castShadow = true;
    batch.customDepthMaterial = depth;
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
  // 航空写真で樹林が続く外回りの斜面と両コーナー。駐車場・正門前は開けておく。
  type Point = [number, number];
  function avenue(path: Point[], spread: number, spacing: number, smaller: boolean) {
    const trees: Tree[] = [];
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1], [u, v] = path[i];
      const count = Math.ceil(Math.hypot(x - u, z - v) / spacing * (detailed ? 1 : 0.7));
      for (let k = 0; k < count; k++) {
        const t = (k + random() * 0.45) / count;
        const jitter = () => (random() - 0.5) * spread;
        trees.push(makeTree(x + (u - x) * t + jitter(), z + (v - z) * t + jitter(), smaller));
      }
    }
    makeBatch(trees, smaller ? grove : perimeter);
  }
  avenue([[-177, 37], [-219, 118], [-216, 226], [-160, 318], [-44, 399], [54, 452]], 22, 3.4, false);
  avenue([[54, 452], [165, 487], [290, 502], [376, 490], [469, 413]], 19, 3.2, false);
  avenue([[536, 282], [527, 178], [530, 89], [521, 41], [447, -24]], 14, 4.5, false);
  avenue([[150, -144], [155, -147], [170, -150], [182, -151]], 2.5, 4, true);
  avenue([[196, -154], [211, -156], [239, -159]], 3, 5.5, true);
  avenue([[164, -174], [243, -191]], 1.8, 8, true);
  avenue([[10, -195], [148, -225], [241, -245]], 6, 6.5, true);
  avenue([[-150, -250], [-40, -208], [20, -204], [142, -235]], 9, 5, true);
  avenue([[164, -188], [155, -230], [184, -236], [197, -200]], 4, 6, true);
  avenue([[390, -216], [444, -236], [464, -314]], 6, 6, true);
  avenue([[-330, -173], [-242, -164], [-201, -205]], 6, 6, true);
  avenue([[245, -158], [253, -148], [266, -143]], 3, 5, true);
  avenue([[316, -174], [363, -143], [394, -103]], 9, 5, true);
  avenue([[-95, -88], [-116, -85], [-151, -47]], 9, 6, true);
  return { perimeter, grove, dispose: () => resources.forEach(resource => resource.dispose()) };
}
