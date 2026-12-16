import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { pavilion } from "./infieldLayout";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { pavilionSpectators } from "./pavilionSpectators";
import type { CourseUniforms } from "./surfaceCommon";

// Keep the bodies aligned to the same gaps and entrances as the real
// spectators. Two bands at different depths, each in one channel, let
// the reflection follow the lens without rendering a second scene.
const lawnLeft = pavilion.x - pavilion.width / 2;
const lawnHeight = 2.4;
function reflectedSpectators(groundAt: (x: number, z: number) => number) {
  const { models, portraits } = pavilionSpectators(groundAt);
  const width = 1024,
    height = 24,
    pixels = new Uint8Array(width * height * 2);
  const dx = pavilion.width / width;
  for (const spectator of [...portraits, ...models]) {
    const depth = pavilion.z - pavilion.depth / 2 - spectator.z;
    if (depth < 2.33) continue;
    const band = depth < 5.6 ? 0 : 1;
    const x = (spectator.x - lawnLeft) / dx;
    const stature = "height" in spectator ? spectator.height : 1;
    const shoulder = 1.41 * stature + groundAt(spectator.x, spectator.z);
    const lean = Math.sin(spectator.phase);
    const strength = 0.64 + spectator.energy * 0.35;
    for (let row = 0; row < height; row++) {
      const y = ((row + 0.5) * lawnHeight) / height - shoulder;
      if (y > 0.47) break;
      for (let col = Math.max(0, Math.floor(x) - 4); col < Math.min(width, x + 4); col++) {
        const side = (col + 0.5 - x) * dx - (y + 0.24) * lean * 0.11;
        const head = Math.hypot(side, (y - 0.16) * 0.83) - 0.12;
        const coat = Math.hypot(side, Math.max(0, y + 0.22)) - 0.25;
        const soft = Math.min(1, Math.max(0, 0.5 - Math.min(head, coat) * 4.4));
        const index = 2 * (row * width + col) + band;
        pixels[index] = Math.max(pixels[index], 255 * soft * strength);
      }
    }
  }
  const map = new THREE.DataTexture(pixels, width, height, THREE.RGFormat);
  map.generateMipmaps = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

// The same box batch contains individual windows, the long strip above
// the terrace, and the returns around the corners of the stair towers.
const GLASS_VARYINGS = /* glsl */ `
  centroid varying vec4 vWindow;
  centroid varying vec4 vWindowRay;
  varying float vShopfront;
`;

const GLASS_VERTEX = /* glsl */ `
  #include <begin_vertex>
  mat4 frame = modelMatrix * instanceMatrix;
  vec3 pane = (frame * vec4(transformed, 1.0)).xyz;
  vec3 sight = pane - cameraPosition;
  bool side = abs(normal.x) > 0.5;
  float span = side ? length(frame[2].xyz) : length(frame[0].xyz);
  float divisions = max(1.0, floor(span / 1.45 + 0.5));
  vWindow = vec4(side ? pane.z : pane.x, pane.y,
    ((side ? position.z : position.x) + 0.5) * divisions, position.y + 0.5);
  vWindowRay = vec4(side ? sight.zyx : sight, span / divisions);
  // The tall glazed entrances and the service buildings share one batch.
  vShopfront = step(2.3, length(frame[1].xyz));
`;

const GLAZING = /* glsl */ `
  // The view through the shopfront reaches a counter a few metres back.
  // The reflected lawn and tree line move at different rates in a pan.
  vec2 slope = vWindowRay.xy / max(1.0, abs(vWindowRay.z));
  vec2 hall = vWindow.xy + slope * 3.6;
  vec2 grove = vWindow.xy + slope * 14.0;
  vec2 apron = vWindow.xy + slope * 6.3;
  vec4 pixel = max(fwidth(vWindow), vec4(0.0001));
  float panel = vWindow.x - vWindowRay.w * (fract(vWindow.z) - 0.5);
  float tint = 0.5 + 0.3 * sin(3.29 * panel) + 0.2 * cos(0.65 * panel);
  float bend = (tint - 0.5) * 0.37;
  float edge = min(fract(vWindow.z), 1.0 - fract(vWindow.z));
  float seal = windowLine(edge, 0.015, pixel.z);
  float rebate = 1.0 - smoothstep(0.008, 0.079, edge);
  float shade = smoothstep(0.58, 1.0, vWindow.w);
  float base = 1.0 - smoothstep(0.0, 0.16, vWindow.w);

  // Recessed bays and fluorescent strips on the ceiling. Filter these
  // before the highlights become narrower than one pixel on a long lens.
  vec2 span = max(fwidth(hall), vec2(0.001));
  float bay = floor(hall.x / 2.9);
  float open = smoothstep(-0.55, 0.55, sin(bay * 2.1) + 0.62 * sin(bay * 1.37));
  float room = 1.0 - smoothstep(0.91, 1.38, abs(mod(hall.x, 2.9) - 1.45));
  float lamp = windowLine(hall.y - 2.26, 0.038, span.y)
    * (1.0 - smoothstep(0.44, 0.76, abs(mod(hall.x, 2.9) - 1.45)));
  float counter = windowLine(hall.y - 1.03, 0.043, span.y);
  float interior = 0.18 + 0.49 * room + 0.54 * tint;
  vec3 behind = vec3(0.047, 0.039, 0.031) * room * counter * open
    + vec3(0.31, 0.29, 0.243) * lamp * (0.09 + 0.89 * open);

  // Dark foliage against pale sky, broken by the boles and the low rail.
  vec2 woods = noise3(vec3(grove * vec2(0.029, 0.062), 0.14)).rg;
  float horizon = smoothstep(-0.41, 1.63, grove.y + bend);
  float crown = smoothstep(0.31, 0.71, woods.r + 0.46 * (woods.g - 0.5));
  float trunk = windowLine(mod(grove.x + 1.8 * woods.r, 6.3) - 3.15, 0.18, 0.22);
  float veil = mix(0.69 * trunk, crown, smoothstep(0.16, 1.86, grove.y));
  float rail = windowLine(apron.y + bend - 0.86, 0.044, max(0.086, fwidth(apron.y)));
  // Reflections of the near row of spectators interrupt the low rail.
  // Unresolved figures merge into a single, soft band of shade.
  vec2 yard = vWindow.xy - vec2(${lawnLeft.toFixed(2)}, 0.0);
  vec2 size = vec2(${pavilion.width.toFixed(2)}, ${lawnHeight.toFixed(2)});
  float nearRow = texture2D(uLawn, (yard + slope*4.45) / size).r;
  float farRow = texture2D(uLawn, (yard + slope*6.82) / size).g;
  float visitors = max(nearRow, 0.78 * farRow) * vShopfront;
  vec3 sky = uSkyHorizon * (0.14 + 0.17 * tint);
  vec3 reflected = mix(vec3(0.026, 0.047, 0.039), sky, horizon);
  reflected *= (1.0 - 0.57 * veil) * (0.81 + 0.35 * woods.g);
  reflected += uSkyHorizon * rail * 0.058;
  reflected *= (1.0 - 0.46 * visitors);
  // In the service bays the partly lowered blinds sit behind the glass.
  // Fade their slats to a solid tone when the camera pulls back.
  float blindEdge = hall.y - (2.31 - 0.93 * open);
  float slat = windowLine(mod(blindEdge, 0.114)-0.057, 0.023, span.y);
  float blind = (1.0-vShopfront) * (1.0-smoothstep(2.7, 3.3, vWindow.y))
    * smoothstep(-0.04, 0.04, blindEdge);
  behind = mix(behind, vec3(0.077, 0.085, 0.078) * (0.8 + 0.41*slat), blind);
  float glancing = 1.0 - abs(normalize(vWindowRay.xyz).z);
  vec3 view = outgoingLight * interior * 0.42 + behind
    + reflected * (0.55 + 0.14 * vShopfront + 0.57 * glancing + 0.12 * uWetness);
  outgoingLight = view * (1.0 - 0.51 * shade - 0.27 * base) * (1.0 - 0.37 * rebate - 0.37 * seal);
  #include <opaque_fragment>
`;

export function infieldGlass(uniforms: CourseUniforms, groundAt: (x: number, z: number) => number) {
  const glass = new THREE.MeshStandardMaterial({ roughness: 0.29, metalness: 0.4 });
  const lawn = reflectedSpectators(groundAt);
  glass.addEventListener("dispose", () => lawn.dispose());
  glass.onBeforeCompile = shader => {
    centroidColors(shader);
    shader.uniforms.uLawn = { value: lawn };
    Object.assign(shader.uniforms, noise3DUniform(), {
      uSkyHorizon: uniforms.uSkyHorizon,
      uWetness: uniforms.uWetness,
    });
    shader.vertexShader = GLASS_VARYINGS + shader.vertexShader.replace("#include <begin_vertex>", GLASS_VERTEX);
    shader.fragmentShader =
      GLASS_VARYINGS +
      NOISE3D_GLSL +
      `
      uniform vec3 uSkyHorizon;
      uniform float uWetness;
      uniform sampler2D uLawn;
      float windowLine(float d, float radius, float pixel) {
        return (1.0 - smoothstep(radius - pixel, radius + pixel, abs(d))) * min(1.0, radius / pixel);
      }
    ` +
      shader.fragmentShader.replace("#include <opaque_fragment>", GLAZING);
  };
  return glass;
}
