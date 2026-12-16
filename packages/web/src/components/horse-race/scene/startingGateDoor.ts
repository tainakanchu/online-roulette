import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { centroidColors } from "./centroidColors";

// Each post carries two separate hinge pins. A shared pivot would swap
// adjacent leaves through one another as they open. Dimensions are measured
// from the centre of the partition before adapting the stall pitch.
export const GATE_PIN = { forward: 0.145, lateral: 0.084, heights: [0.83, 2.18] } as const;

/** Use hinge-local metres so the wear stays on the steel throughout the
 * swing. Adjacent leaves sample different slices of the gate paint volume. */
export function gateLeafFinish(detail: THREE.Data3DTexture) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.51, metalness: 0.22 });
  material.onBeforeCompile = shader => {
    centroidColors(shader);
    shader.uniforms.uLeaf = { value: detail };
    const coord = "centroid varying vec4 vLeaf;\n";
    shader.vertexShader =
      coord +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vLeaf = vec4(position, instanceMatrix[3].z);
    `
      );
    shader.fragmentShader =
      coord +
      "uniform sampler3D uLeaf;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        vec4 wear = texture(uLeaf, vec3(vLeaf.z, vLeaf.y * 0.78, vLeaf.x + vLeaf.w * 0.37));
        float latch = 1.0 - smoothstep(0.036, 0.144, length(vec2(abs(vLeaf.z) - 0.67, vLeaf.y - 1.415)));
        float grime = smoothstep(0.24, 0.78, wear.b) * (0.36 + 0.43 * latch + 0.51 * (1.0 - smoothstep(0.48, 1.2, vLeaf.y)));
        float split = abs(abs(vLeaf.z) - 0.35);
        float plate = 1.0 - smoothstep(0.12, 0.15, abs(vLeaf.y - 1.414));
        float edge = 1.0 - smoothstep(0.0, 0.054, min(0.327 - split, 0.136 - abs(vLeaf.y - 1.414)));
        float recess = plate * (0.36 * edge + 0.34 * latch);
        float scuff = smoothstep(0.54, 0.82, wear.r);
        diffuseColor.rgb *= (1.0 - recess - 0.18 * scuff) * (1.0 - vec3(0.18, 0.25, 0.34) * grime);
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor += 0.26 * grime - 0.13 * scuff;
      `
        );
  };
  return material;
}

// The closed leaf extends towards the stall centre (+Z for the left hinge).
// Bake the colours and occlusion into a single mesh for each instanced leaf.
export function gateLeaf(side: number) {
  const pieces: THREE.BufferGeometry[] = [];
  const trim = "#a4aba7",
    frame = "#667070",
    dark = "#303636",
    seal = "#242929";

  const part = (geometry: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    g.deleteAttribute("uv");
    g.translate(x, y, z * side);
    const base = new THREE.Color(color);
    const p = g.getAttribute("position");
    const colors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const shade =
        (0.53 + 0.47 * THREE.MathUtils.smoothstep(p.getX(i), 0.05, 0.143)) *
        (0.79 + 0.21 * THREE.MathUtils.smoothstep(p.getY(i), 0.55, 1.72));
      colors.set([base.r * shade, base.g * shade, base.b * shade], 3 * i);
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    pieces.push(g);
  };
  function box(x: number, y: number, z: number, d: number, h: number, w: number, color: string, radius = 0) {
    const g = radius ? new RoundedBoxGeometry(d, h, w, 1, radius) : new THREE.BoxGeometry(d, h, w);
    part(g, color, x, y, z);
  }
  function fastener(y: number, z: number, radius: number, color: string, x = 0.151) {
    part(new THREE.CylinderGeometry(radius, radius, 0.023, 8).rotateZ(Math.PI / 2), color, x, y, z);
  }

  // Pressed steel surround, rubber edge and two hinge collars.
  for (const z of [0.085, 0.788]) box(0.089, 1.532, z, 0.105, 2.02, 0.065, trim, 0.018);
  // The leading corner describes an arc slightly wider than the closed
  // leaf. Leave clearance even for a narrow stall and its opposing seal.
  box(0.101, 1.522, 0.817, 0.064, 2.1, 0.033, seal, 0.016);
  for (const y of GATE_PIN.heights) {
    box(0.111, y, 0.107, 0.09, 0.127, 0.11, frame, 0.013);
    part(new THREE.CylinderGeometry(0.036, 0.036, 0.216, 12), trim, GATE_PIN.forward, y, GATE_PIN.lateral);
    for (const end of [-1, 1]) {
      part(
        new THREE.CylinderGeometry(0.039, 0.039, 0.024, 12),
        dark,
        GATE_PIN.forward,
        y + end * 0.091,
        GATE_PIN.lateral
      );
    }
  }
  for (const y of [0.563, 1.245, 1.582, 2.396, 2.515]) {
    box(0.09, y, 0.435, 0.114, 0.062, 0.699, trim, 0.014);
  }
  // JSS50 lower mesh (https://j-s-s.jp/history.html). Clip the diagonals
  // at the surround and alternate depth so the wire casts real shadows.
  const steps = 10,
    height = 0.63,
    width = 0.65;
  for (const slope of [-1, 1]) {
    for (let j = 1 - steps; j < steps; j++) {
      const run = 1 - Math.abs(j) / steps;
      const length = Math.hypot(height, width) * run;
      const wire = new THREE.BoxGeometry(0.009, 0.012, length);
      wire.rotateX(-side * slope * Math.atan2(height, width));
      part(
        wire,
        slope > 0 ? "#343b39" : "#454c4b",
        0.085 + slope * 0.0045,
        0.905 + (j * height) / (2 * steps),
        0.436 - (slope * j * width) / (2 * steps)
      );
    }
  }
  for (const y of [0.593, 1.214]) box(0.088, y, 0.434, 0.073, 0.035, 0.66, dark);
  for (const z of [0.121, 0.749]) box(0.087, 0.906, z, 0.073, 0.65, 0.029, dark);
  // A pressed return at the edges of the white plate and a latch shoe.
  box(0.087, 1.414, 0.435, 0.093, 0.275, 0.666, "#d4d5ca", 0.016);
  for (const y of [1.291, 1.534]) box(0.13, y, 0.435, 0.024, 0.02, 0.657, trim);
  for (const z of [0.132, 0.72]) {
    box(0.132, 1.414, z, 0.017, 0.223, 0.027, trim);
    for (const y of [1.329, 1.499]) fastener(y, z, 0.013, frame, 0.14);
  }
  box(0.143, 1.415, 0.767, 0.037, 0.173, 0.111, frame, 0.012);
  box(0.159, 1.415, 0.796, 0.033, 0.078, 0.093, dark);
  for (const y of [1.366, 1.463]) fastener(y, 0.744, 0.016, trim, 0.16);
  box(0.084, 2.461, 0.435, 0.117, 0.129, 0.64, frame);
  box(0.15, 2.459, 0.436, 0.016, 0.091, 0.356, seal);
  for (const z of [0.164, 0.706]) {
    fastener(2.463, z, 0.039, dark);
    fastener(0.56, z, 0.024, frame);
    for (const y of [1.285, 1.542]) fastener(y, z, 0.018, trim);
  }
  // The horse's face remains visible through the upper grille.
  for (let i = 0; i < 8; i++) box(0.084, 1.992, 0.162 + 0.078 * i, 0.021, 0.78, 0.016, frame);
  for (let i = 0; i < 5; i++) box(0.078, 1.727 + 0.133 * i, 0.435, 0.018, 0.012, 0.645, dark);
  const merged = mergeGeometries(pieces)!;
  pieces.forEach(g => g.dispose());
  return merged.translate(-GATE_PIN.forward, 0, -side * GATE_PIN.lateral);
}
