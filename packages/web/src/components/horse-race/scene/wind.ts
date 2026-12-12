import * as THREE from "three";
import type { RaceWind } from "../../../utils/raceWind";
import type { CourseUniforms } from "./surfaceCommon";

// Grass and tree vertices sample the same travelling gusts as the horse and
// flags below. Using course time makes the wind reproducible on a replay seek.
export const WIND_GLSL = /* glsl */ `
  vec2 courseWindXZ(vec2 p) {
    vec2 acrossDir = vec2(-uWindDir.y, uWindDir.x);
    float across = dot(p, acrossDir);
    float t = uTime - dot(p, uWindDir) / (3.0 * uWindStrength + 2.0);
    float wave = sin(0.42 * t) + 0.58 * sin(0.79 * t + 0.9) + 0.24 * sin(0.17 * t - 1.2);
    float pulse = sign(wave) * smoothstep(0.55, 1.45, abs(wave));
    float strength = uWindStrength * (1.0 + 0.64 * pulse + 0.045 * sin(0.74 * t + 0.9));
    float angle = 0.08 * sin(0.21 * t) + 0.25 * pulse * sin(0.19 * t + 1.1) + 0.038 * sin(1.15 * t + across * 0.07);
    return strength * (uWindDir * cos(angle) + acrossDir * sin(angle));
  }
`;

export class CourseWind {
  /** 風が吹いていく向き（x-z 平面。+X がゴールへ向かう向き、+Z が内馬場） */
  private readonly direction = new THREE.Vector2(1, 0);
  /** 平均の風速（ワールド単位/秒） */
  private speed = 3;

  constructor(private readonly uniforms: CourseUniforms) {}

  set(wind: RaceWind) {
    const rad = THREE.MathUtils.degToRad(wind.directionDeg);
    this.direction.set(Math.cos(rad), Math.sin(rad));
    this.speed = wind.speedMps; // The track and horse rig are metre-scale.
    this.uniforms.uWindDir.value.copy(this.direction);
    this.uniforms.uWindStrength.value = this.speed / 3;
  }

  /**
   * 時刻 time・位置 position の風（ワールド単位/秒）
   */
  sample(position: THREE.Vector3Like, time: number, out: THREE.Vector3) {
    const along = position.x * this.direction.x + position.z * this.direction.y;
    const across = -position.x * this.direction.y + position.z * this.direction.x;
    const t = time - along / (this.speed + 2);
    // Small waves leave quiet intervals. Overlapping crests and troughs
    // smoothly bring in a gust or lull without changing the forecast wind.
    const wave = Math.sin(0.42 * t) + 0.58 * Math.sin(0.79 * t + 0.9) + 0.24 * Math.sin(0.17 * t - 1.2);
    const pulse = Math.sign(wave) * THREE.MathUtils.smoothstep(Math.abs(wave), 0.55, 1.45);
    const speed = this.speed * (1 + 0.64 * pulse + 0.045 * Math.sin(0.74 * t + 0.9));
    const veer = 0.08 * Math.sin(0.21 * t) + 0.25 * pulse * Math.sin(0.19 * t + 1.1) + 0.038 * Math.sin(1.15 * t + across * 0.07);
    const cos = Math.cos(veer);
    const sin = Math.sin(veer);
    const dx = this.direction.x * cos - this.direction.y * sin;
    const dz = this.direction.x * sin + this.direction.y * cos;
    const lift = speed * 0.06 * Math.sin(t * 1.7 + across * 0.13);
    return out.set(dx * speed, lift, dz * speed);
  }
}
