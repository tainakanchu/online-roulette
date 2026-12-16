import * as THREE from "three";
import type { RaceWind } from "../../../utils/raceWind";
import type { CourseUniforms } from "./surfaceCommon";

// 競馬場に吹く風。向きと平均の強さ（utils/raceWind.ts）から、時刻と場所ごとの風を求める。
// 旗と馬の尾はここで求めた風を受け、芝と木のシェーダーには向きと強さを渡す。
//
// 風は一定ではなく、
// - 突風（強弱のうねり）は風下へ流れていくので、風上の旗ほど先にはためき、少し遅れて風下の旗が続く
// - 向きもゆっくり振れる
// - 細かな乱れが横と上下に混じる

/** The course, flags and horses use metres. */
export const DEFAULT_WIND_SPEED = 3;
export const gustDelay = (speed: number) => 1 / (speed + 2);

export class CourseWind {
  /** 風が吹いていく向き（x-z 平面。+X がゴールへ向かう向き、+Z が内馬場） */
  private readonly direction: THREE.Vector2;
  /** 平均の風速（ワールド単位/秒） */
  private speed = DEFAULT_WIND_SPEED;

  constructor(private readonly uniforms: CourseUniforms) {
    this.direction = uniforms.uWindDir.value;
  }

  set(wind: RaceWind) {
    const rad = THREE.MathUtils.degToRad(wind.directionDeg);
    this.direction.set(Math.cos(rad), Math.sin(rad));
    this.speed = wind.speedMps;
    this.uniforms.uGustDelay.value = gustDelay(this.speed);
    this.uniforms.uWindStrength.value = Math.min(2.4, this.speed / DEFAULT_WIND_SPEED);
  }

  /**
   * 時刻 time・位置 position の風（ワールド単位/秒）
   */
  sample(position: THREE.Vector3Like, time: number, out: THREE.Vector3) {
    const along = position.x * this.direction.x + position.z * this.direction.y;
    const across = -position.x * this.direction.y + position.z * this.direction.x;
    const t = time - along * this.uniforms.uGustDelay.value;
    // Small waves leave quiet intervals. Overlapping crests and troughs
    // smoothly bring in a gust or lull without changing the forecast wind.
    const wave = Math.sin(0.42 * t) + 0.58 * Math.sin(0.79 * t + 0.9) + 0.24 * Math.sin(0.17 * t - 1.2);
    const pulse = Math.sign(wave) * THREE.MathUtils.smoothstep(Math.abs(wave), 0.55, 1.45);
    const speed = this.speed * (1 + 0.64 * pulse + 0.045 * Math.sin(0.74 * t + 0.9));
    const veer =
      0.08 * Math.sin(0.21 * t) + 0.25 * pulse * Math.sin(0.19 * t + 1.1) + 0.038 * Math.sin(1.15 * t + across * 0.07);
    const cos = Math.cos(veer);
    const sin = Math.sin(veer);
    const dx = this.direction.x * cos - this.direction.y * sin;
    const dz = this.direction.x * sin + this.direction.y * cos;
    const lift = speed * 0.06 * Math.sin(t * 1.7 + across * 0.13);
    return out.set(dx * speed, lift, dz * speed);
  }
}
