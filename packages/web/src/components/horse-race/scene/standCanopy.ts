import * as THREE from "three";
import { STANDS } from "./nakayamaLayout";
import { getNoise3D, NOISE3D_GLSL } from "./noise3d";
import { CLOUD_GLSL, type CourseUniforms } from "./surfaceCommon";

/** Low afternoon sun. The shadow of the roof clears the inner turf
 * rail at the line, leaving the far dirt track in sunlight. */
export const SUN_DIRECTION = new THREE.Vector3(-0.53, 0.34, -0.47).normalize();
export { STANDS };
export const ROOF = {
  back: STANDS.front - 25,
  span: (STANDS.end - STANDS.start) / 2 + 1.5,
  height: 4.1,
  rise: 1.7,
  sweep: 4.6,
  depth: 23,
  lip: { y: 25.06, z: 22.78, height: 0.16, depth: 0.95 },
};

// Project both the receiver and the roof onto the plane y=0 along
// parallel rays. The moving shadow camera only covers the runners. Its
// tight crop must never truncate the shadow of the 250 metre stand.
const sx = -SUN_DIRECTION.x / SUN_DIRECTION.y;
const sz = -SUN_DIRECTION.z / SUN_DIRECTION.y;
const height = ROOF.height + ROOF.lip.y + ROOF.lip.height / 2;
const depth = ROOF.lip.z + ROOF.lip.depth / 2;
const footprint = {
  center: (STANDS.start + STANDS.end) / 2 + sx * height,
  front: ROOF.back + depth + sz * height,
  bowX: (sx * ROOF.rise * depth) / ROOF.depth,
  bowZ: ((ROOF.sweep + sz * ROOF.rise) * depth) / ROOF.depth,
};

/** Half the width of the penumbra of the lip. */
export const LIP_PENUMBRA = 0.46;

// Signed distance at the metering point. The iris averages several lanes
// while fragments use the much narrower penumbra of the actual lip.
export function standShadeMargin(p: THREE.Vector3) {
  const u = (p.x + p.y * sx - footprint.center) / ROOF.span;
  const t = u - ((1 - u * u) * footprint.bowX) / ROOF.span;
  const edge = footprint.front + footprint.bowZ * (1 - t * t);
  return Math.min(p.z - STANDS.front, (1 - Math.abs(u)) * ROOF.span, edge - p.z - p.y * sz);
}

const gl = (n: number) => n.toFixed(7);
const visibility = `
  float cloudVisibility(vec3 world) {
    vec3 sun = vec3(${SUN_DIRECTION.toArray().map(gl).join(", ")});
    float cover = cloudMass(cloudPlane(world, sun));
    return 1.0 - uCloudDrift.w * smoothstep(0.52, 0.655, cover);
  }

  float standVisibility(vec3 p) {
    if (p.z < ${gl(STANDS.front - LIP_PENUMBRA)} || p.z > ${gl(footprint.front + footprint.bowZ + 5)}) return 1.0;
    vec2 point = p.xz + p.y * vec2(${gl(sx)}, ${gl(sz)});
    float u = (point.x - ${gl(footprint.center)}) / ${gl(ROOF.span)};
    // Invert the small sideways displacement caused by the rising lip.
    float t = u - (1.0 - u*u) * ${gl(footprint.bowX / ROOF.span)};
    float edge = ${gl(footprint.front)} + ${gl(footprint.bowZ)} * (1.0 - t*t);
    float inside = min(p.z - (${gl(STANDS.front)}), min((1.0 - abs(u)) * ${gl(ROOF.span)}, edge - point.y));
    return 1.0 - smoothstep(${gl(-LIP_PENUMBRA)}, ${gl(LIP_PENUMBRA)}, inside);
  }
`;

// Three only reads the shadow map for a light that is visible.
const lights = THREE.ShaderChunk.lights_fragment_begin.replace(
  "getDirectionalLightInfo( directionalLight, directLight );",
  "$&\n directLight.color *= standSun;\n directLight.visible = standSun > 0.0;"
);
const receivers = new WeakSet<THREE.Material>();

// Keep skylight, wet reflections and lights on the finish board intact.
// The tack and eyes also have small solar glints outside Three's BRDF.
function receive(material: THREE.Material, weather: CourseUniforms) {
  if (
    receivers.has(material) ||
    !(
      material instanceof THREE.MeshStandardMaterial ||
      material instanceof THREE.MeshPhongMaterial ||
      material instanceof THREE.MeshLambertMaterial
    )
  )
    return;
  receivers.add(material);
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + "-stand";
  material.onBeforeCompile = function (shader, renderer) {
    prepare.call(this, shader, renderer);
    // Reuse the volume already bound for the coat, wood and turf.
    // Sample at the lit surface, before reflections and emission are added.
    shader.uniforms.uCloudDrift = weather.uCloudDrift;
    shader.uniforms.uNoise3D ??= { value: getNoise3D() };
    shader.fragmentShader =
      NOISE3D_GLSL +
      CLOUD_GLSL +
      visibility +
      shader.fragmentShader
        .replace(NOISE3D_GLSL, "")
        .replace(/directionalLights\[0\]\.color/g, "(directionalLights[0].color * standSun)")
        .replace(
          "#include <lights_fragment_begin>",
          `
        vec3 litPoint = cameraPosition - vViewPosition * mat3(viewMatrix);
        float standSun = standVisibility(litPoint) * cloudVisibility(litPoint);
        ${lights}`
        );
  };
}

export function receiveStandShadow(root: THREE.Object3D, weather: CourseUniforms) {
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    if (Array.isArray(object.material)) object.material.forEach(material => receive(material, weather));
    else receive(object.material, weather);
  });
}
