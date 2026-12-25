import * as THREE from "three";
import { chaseBeamHeight, chaseRailPosts } from "./infieldLayout";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { BUMP_GLSL, type CourseUniforms } from "./surfaceCommon";
import { cullRow } from "./viewCulling";

const POST = 0,
  FOOT = 1,
  SLEEVE = 2,
  BEAM = 3;
const varyings = /* glsl */ `
  centroid varying vec4 vTube;
  centroid varying vec4 vStation;
`;

const finish = /* glsl */ `
  // Work in metres along each cylinder, independent of the chord
  // length on bends. Filter the narrow seams on a moving long lens.
  float axial = vTube.y * vStation.w;
  float rim = 0.5 * vStation.w - abs(axial);
  float pixel = max(0.001, fwidth(axial));
  float edge = 1.0 - smoothstep(0.0, 0.013 + pixel, rim);
  vec2 wear = noise3(vStation.xyz * vec3(2.7, 1.9, 2.7)).rg;
  float metal = 0.0;
  float exposed = 1.0;
  float relief = 0.0;
  diffuseColor.rgb *= 0.91 + 0.18 * wear.g;
  if (vTube.w < ${POST}.5) {
    // Shade beneath the clamp and a dark seal above the socket.
    float y = axial + 0.44;
    float clean = smoothstep(0.106, 0.17 + 0.114 * wear.r, y);
    float crown = 1.0 - smoothstep(0.73, 0.847, y);
    exposed = (0.39 + 0.61 * clean) * (0.46 + 0.54 * crown);
    diffuseColor.rgb = mix(vec3(0.071,0.055,0.023), diffuseColor.rgb, 0.44 + 0.56 * clean);
  } else if (vTube.w < ${FOOT}.5) {
    // The dark socket sits partly below grade. Dirt catches on its
    // lower wall, while the raised lip wears through to a lighter edge.
    float y = axial + 0.041;
    float clean = smoothstep(0.006, 0.068, y + (wear.g - 0.5) * 0.082);
    exposed = 0.27 + 0.73 * smoothstep(-0.014,0.086,y);
    diffuseColor.rgb *= mix(vec3(1.01,0.78,0.48), vec3(1.0), clean);
    float bead = railBand(rim - 0.013, 0.005, pixel);
    diffuseColor.rgb *= 1.0 - 0.61 * bead;
    float lip = smoothstep(0.34, 0.48, length(vTube.xz));
    metal = 0.46 * edge * lip;
    exposed *= 1.0 - 0.59 * (1.0 - lip);
    relief = -0.0021 * (1.0 - smoothstep(0.001, 0.007, abs(rim - 0.013)));
  } else if (vTube.w < ${SLEEVE}.5) {
    // The clamp has a narrow return at each end and two recessed
    // retaining heads on the sides. Let them merge before they flicker.
    vec2 fastener = vec2(abs(axial) - 0.044, vTube.x * 0.151);
    float d = length(fastener);
    float footprint = max(0.001, length(fwidth(fastener)));
    float socket = railBand(d, 0.014, footprint);
    float head = railBand(d, 0.009, footprint);
    float groove = railBand(rim - 0.016, 0.003, pixel);
    diffuseColor.rgb *= 1.0 - 0.48 * groove - 0.78 * socket;
    metal = 0.65 * edge + head * (0.78 - 0.20 * clamp(fastener.y * 130.0, -1.0, 1.0));
    // Differentiate the physical profile, never the screen-filtered
    // edges above. Seat the convex head inside a shallow countersink.
    relief = 0.005 * (1.0 - smoothstep(0.0, 0.010, d))
      - 0.002 * (1.0 - smoothstep(0.010, 0.015, d))
      - 0.002 * (1.0 - smoothstep(0.0, 0.004, abs(rim - 0.016)));
  } else {
    // Return a hint of reflected green on the underside of the white pipe.
    float up = 0.5 - vTube.x;
    exposed = (0.70 + 0.30 * smoothstep(0.10, 0.164, rim)) * (0.69 + 0.31 * up);
    diffuseColor.rgb *= mix(vec3(0.87,0.93,0.73), vec3(1.0), up);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.31,0.35,0.34), metal)
    * exposed * (1.0 - 0.14 * uWetness);
`;

function enamel(uniforms: CourseUniforms) {
  const paint = new THREE.MeshStandardMaterial({ roughness: 0.51 });
  paint.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), { uWetness: uniforms.uWetness });
    shader.vertexShader =
      "attribute float fitting;\n" +
      varyings +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
        #include <begin_vertex>
        if (fitting == ${FOOT}.0) transformed.xz *= 0.90 - 0.20 * position.y;
        vTube = vec4(position, fitting);
        vStation = vec4((instanceMatrix * vec4(transformed, 1.0)).xyz, length(instanceMatrix[1].xyz));
      `
      );
    shader.fragmentShader =
      varyings +
      NOISE3D_GLSL +
      BUMP_GLSL +
      `
      uniform float uWetness;
      float railBand(float offset, float width, float pixel) {
        return (1.0 - smoothstep(width - pixel, width + pixel, abs(offset))) * min(1.0, width / pixel);
      }
    ` +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + finish)
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
        roughnessFactor += 0.24 * (1.0 - exposed) - 0.13 * uWetness - 0.17 * metal;`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
        float fine = 1.0 - smoothstep(0.0035, 0.018, pixel);
        normal = normalize(mix(normal, bumpNormal(-vViewPosition, normal, relief), fine));`
        )
        .replace(
          "#include <opaque_fragment>",
          `
        outgoingLight -= totalSpecular * (1.0 - exposed);
        #include <opaque_fragment>`
        );
  };
  return paint;
}

/** One batch of closed tubes. The end caps show at every turnout. */
export function createChaseRail(groundAt: (x: number, z: number) => number, uniforms: CourseUniforms) {
  const stations = [...chaseRailPosts()];
  const count = stations.reduce((n, { next }) => n + (next ? 4 : 3), 0);
  const tube = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
  const kind = new THREE.InstancedBufferAttribute(new Uint8Array(count), 1);
  tube.setAttribute("fitting", kind);
  const mesh = new THREE.InstancedMesh(tube, enamel(uniforms), count);
  mesh.name = "Chase course return rail";
  mesh.receiveShadow = true;
  const pose = new THREE.Object3D();
  const color = new THREE.Color();
  let i = 0;
  function add(
    part: number,
    x: number,
    y: number,
    z: number,
    length: number,
    diameter: number,
    yaw: number,
    roll: number,
    tint: string,
    fading: number
  ) {
    pose.position.set(x, y, z);
    pose.rotation.set(0, yaw, roll, "YXZ");
    pose.scale.set(diameter, length, diameter);
    pose.updateMatrix();
    mesh.setMatrixAt(i, pose.matrix);
    mesh.setColorAt(i, color.set(tint).multiplyScalar(fading));
    kind.setX(i++, part);
  }
  for (const { post: a, next: b } of stations) {
    const y = groundAt(a.x, a.z);
    const yaw = Math.atan2(-a.dirZ, a.dirX);
    const age = Math.cos(a.x * 1.31 - a.z * 2.49);
    add(POST, a.x, y + 0.44, a.z, 0.94, 0.111, yaw, 0, "#346454", 1 + 0.11 * age);
    add(FOOT, a.x, y + 0.041, a.z, 0.164, 0.194, yaw, 0, "#555c50", 1 - 0.14 * age);
    add(SLEEVE, a.x, y + chaseBeamHeight, a.z, 0.214, 0.151, yaw, -Math.PI / 2, "#c5cbc1", 1 + 0.08 * age);
    if (!b) continue;
    const h = groundAt(b.x, b.z),
      dx = b.x - a.x,
      dz = b.z - a.z;
    // The cylinder axis is local Y. Orient it exactly between the two
    // sleeve centres, including on sloping sections and short chords.
    add(
      BEAM,
      (a.x + b.x) / 2,
      (y + h) / 2 + chaseBeamHeight,
      (a.z + b.z) / 2,
      Math.hypot(dx, h - y, dz),
      0.112,
      Math.atan2(-dz, dx),
      Math.atan2(h - y, Math.hypot(dx, dz)) - Math.PI / 2,
      "#e2e0d7",
      1 + 0.037 * age
    );
  }
  mesh.computeBoundingSphere();
  cullRow(mesh, 0);
  return mesh;
}
