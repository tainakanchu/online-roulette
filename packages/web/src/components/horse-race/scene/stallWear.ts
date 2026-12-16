import type { Object3D } from "three";
import type { CourseUniforms } from "./surfaceCommon";
import { axleOffset } from "./gateWheel";

// The stalls are straight even on a bend. Use the same frame as the
// apparatus, including its offset from the centreline. The depressions
// stay on the ground after the gate is towed away.
export function placeStallWear(uniforms: CourseUniforms, gate: Object3D, lanes: readonly number[], pitch: number) {
  const count = lanes.length;
  const offset = count ? (lanes[0] + lanes[count - 1]) * 0.5 : 0;
  const x = Math.cos(gate.rotation.y),
    z = -Math.sin(gate.rotation.y);
  uniforms.uStallFrame.value.set(gate.position.x - z * offset, gate.position.z + x * offset, x, z);
  uniforms.uStallGrid.value.set(count * pitch * 0.5, count ? 1 / pitch : 0);
}

export const STALL_WEAR_GLSL = /* glsl */ `
  uniform vec4 uStallFrame;
  uniform vec2 uStallGrid;

  // Old prints run up to each partition in pairs. The attendants
  // flatten a wider broken apron behind the line. Leave intact strips
  // under the dividers, and taper off before reaching the racing line.
  float stallWear(vec2 xz, vec2 roots) {
    vec2 v = xz - uStallFrame.xy;
    float halfSpan = uStallGrid.x;
    if (halfSpan <= 0.0 || dot(v,v) > 576.0) return 0.0;
    float along = dot(v, uStallFrame.zw);
    float side = dot(v, vec2(-uStallFrame.w, uStallFrame.z));
    float edge = abs(side) - halfSpan;
    vec2 scatter = roots - 0.5;
    float station = along + scatter.x * 1.36;
    float lane = abs(fract((side + halfSpan + scatter.y * 0.24) * uStallGrid.y) - 0.5);
    float feet = 1.0 - smoothstep(0.048, 0.23, abs(lane - 0.123));
    float prints = feet * (1.0 - smoothstep(1.2, 4.9, abs(station)));
    float apron = 1.0 - smoothstep(0.76, 4.2, abs(station + 3.5));
    float loaded = max(prints, 0.62 * apron) * (1.0 - smoothstep(-0.32, 0.03, edge));
    float wheel = (1.0 - smoothstep(0.12, 0.34, abs(edge - ${axleOffset} + scatter.y * 0.1)))
                * (1.0 - smoothstep(1.8, 3.9, abs(along)));
    return max(loaded, wheel) * (0.63 + 0.54 * scatter.x + 0.14 * scatter.y);
  }
`;
