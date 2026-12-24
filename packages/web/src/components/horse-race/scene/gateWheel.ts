import * as THREE from "three";
import { computeVertexNormals } from "./vertexNormals";

// The axle and painted steel hub belong to the gate GLB. The tread's crown,
// folded wheel rim and the recessed shoulders share a single lathed mesh.
export const axleHeight = 0.56;
export const axleOffset = 0.77;

export function gateWheel() {
  // Cross section from centreline to sidewall, in metres. Three rain
  // channels separate the worn running bands; the two faces are mirrored.
  const half: [number, number, string][] = [
    [0, 0.547, "#1a1a19"],
    [0.008, 0.551, "#252526"],
    [0.015, 0.561, "#51504b"],
    [0.067, 0.56, "#4a4945"],
    [0.073, 0.558, "#444440"],
    [0.079, 0.544, "#171818"],
    [0.088, 0.544, "#202121"],
    [0.095, 0.556, "#444340"],
    [0.143, 0.553, "#484945"],
    [0.166, 0.547, "#41423f"],
    [0.186, 0.531, "#353635"],
    [0.2, 0.507, "#303131"],
    [0.213, 0.457, "#282a29"],
    [0.219, 0.406, "#2e2f2e"],
    [0.214, 0.353, "#242625"],
    [0.198, 0.305, "#31312f"],
    [0.181, 0.29, "#181a19"],
    [0.18, 0.284, "#232322"],
    [0.19, 0.282, "#919286"],
    [0.196, 0.271, "#ded9c9"],
    [0.19, 0.262, "#b6b3a9"],
    [0.169, 0.248, "#626a67"],
  ];
  const profile = half
    .slice(1)
    .reverse()
    .map(([z, r, tint]) => [-z, r, tint] as const)
    .concat(half);
  const rings = 112;
  const wheel = new THREE.LatheGeometry(
    profile.map(([z, r]) => new THREE.Vector2(r, z)),
    rings
  );
  wheel.rotateX(Math.PI / 2);
  const p = wheel.getAttribute("position");
  const colors = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
  const paint = profile.map(([, , color]) => new THREE.Color(color));
  for (let i = 0; i < p.count; i++) {
    const section = i % profile.length;
    const [z, radius] = profile[section];
    const step = Math.floor(i / profile.length) % rings;
    // Alternate the transverse cuts on the two shoulders so that the
    // grooves wrap around the tyre without forming one repeating stripe.
    const tread = Math.abs(z);
    const cut = radius > 0.5 && tread >= 0.095 && (step + (z > 0 ? 2 : 0) + (tread >= 0.166 ? 1 : 0)) % 4 === 0;
    const sipe = radius > 0.55 && tread <= 0.073 && (step + (z > 0 ? 1 : 3)) % 4 === 0;
    const scale = cut ? 0.978 : sipe ? 0.992 : 1;
    // The loaded carcass spreads just above the grass. Flatten the four
    // running bands together, keeping the grooves open below the axle.
    const load = 1 - THREE.MathUtils.smoothstep(p.getY(i) + axleHeight, 0.015, 0.165);
    const flat = THREE.MathUtils.smoothstep(radius, 0.54, 0.556) * load;
    const y = Math.max(-axleHeight, p.getY(i) * scale - (cut || sipe ? 0.004 : 0.014) * flat);
    const bulge = THREE.MathUtils.smoothstep(tread, 0.135, 0.21) * load;
    p.setXYZ(i, p.getX(i) * scale, y, z + Math.sign(z) * bulge * 0.008);
    const contact = THREE.MathUtils.smoothstep(y + axleHeight, 0, 0.24);
    const scuff =
      radius < 0.29 ? 1 : 0.93 + 0.11 * Math.sin(step * 1.39 + tread * 28.5) + 0.08 * Math.cos(step * 3.29 + z * 11);
    const shade = (cut ? 0.39 : sipe ? 0.59 : 1) * (0.26 + 0.74 * contact) * scuff;
    const { r, g, b } = paint[section];
    colors.setXYZ(i, r * shade, g * shade, b * shade);
  }
  wheel.setAttribute("color", colors);
  computeVertexNormals(wheel);
  return wheel;
}
