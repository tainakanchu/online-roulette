import * as THREE from "three";
import type { Hand } from "./newsHandPose";

const { lerp, smoothstep } = THREE.MathUtils;
const forward = new THREE.Vector3(0, 0, 1);

// 掌を開いた座標系で母指の付け根から順に回す。各ベクトルの長さが角度（rad）。
// ADとキャスターでは母指の初期方向が異なり、同じ回転では人差し指の爪に当たる。
function foldedThumb(palm: THREE.Quaternion, open: THREE.Quaternion[], side: number, presenter: boolean) {
  const frame = palm.clone();
  const rotation = presenter
    ? [
        [0.1168, -0.0908, -0.0176],
        [0.0468, -0.7984, 0.5304],
        [-0.348, -1.0592, 0.2854],
      ]
    : [
        [0.1938, -0.23267, 0.0677],
        [-0.05574, -0.8774, 0.39315],
        [-0.70173, -1.38831, 0.10735],
      ];
  return rotation.map(([x, y, z], i) => {
    const axis = new THREE.Vector3(x, -side * y, -side * z);
    const angle = axis.length();
    axis.normalize().applyQuaternion(frame.clone().invert());
    frame.multiply(open[i]);
    return new THREE.Quaternion().setFromAxisAngle(axis, angle).multiply(open[i]);
  });
}

// 指腹と掌の間隔は母指球側が最も狭い。4本を同じ角度で曲げると爪が食い込む。
const fistBend = [
  [1.321, 1.31, 1.122],
  [1.372, 1.375, 1.187],
  [1.414, 1.43, 1.174],
  [1.391, 1.415, 1.155],
];
// 四指を一律に寄せると小指が掌に潜るため、隙間の大きい中指と薬指を中心に寄せる。
const fistYaw = [-0.1825, -0.0555, 0.1645, 0.3155];
// 握り切りでも収録した指ごとの動きを残す。
const maxFold = 0.97;
const thumbTuck = [0, 0.38, 0.88];

export function danceGrip({ sign: side, palm, open }: Hand, presenter: boolean) {
  const thumb = foldedThumb(palm, open, side, presenter);
  const toWrist = palm.clone().invert();
  const thumbAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(toWrist);
  // 先端を人差し指へ直進させると輪を作るため、付け根から指の側面へ沿わせる。
  const thumbRest = new THREE.Vector3(-0.43, 0, -side * 0.14).applyQuaternion(toWrist);
  const restAngle = thumbRest.length();
  thumbRest.normalize();
  const knuckleAxis = new THREE.Vector3(0, -side, 0).applyQuaternion(toWrist);
  const turn = new THREE.Quaternion();
  // 開いた手の第2関節は指の開きを含まず、長さが違う3節で屈曲軸を共有できる。
  const axes = [4, 7, 10, 13].map(i => {
    const { x, y, z } = open[i];
    return new THREE.Vector3(x, y, z).normalize();
  });
  return (fingers: THREE.Bone[], hand: number[], relaxed = 0) => {
    const spread = hand[2];
    // 親指だけ伸びた検出値で拳を開かず、人差し指を立てた動きでは握り込まない。
    const average = (hand[4] + hand[5] + hand[6] + hand[7]) / 4;
    const limited = Math.min(average, hand[4] + 0.2);
    // 三指を握ったとき、示指の浅い曲がりだけで制限すると母指と輪を作る。
    // 示指が曲がり始めるまでは四指の平均に戻さず、開いた手を保つ。
    const gather = presenter ? 0 : smoothstep(Math.min(hand[5], hand[6], hand[7]), 0.76, 0.98);
    const fist = gather * smoothstep(hand[4], 0.302, 0.53);
    const grasp = lerp(limited, average, 0.9 * fist);
    const measured = maxFold * smoothstep(grasp, 0.4, 0.875);
    const close = measured + relaxed * Math.max(0, 0.765 - measured);
    const rest = relaxed * (1 - smoothstep(grasp, 0.45, 0.725));
    const oppose = maxFold * smoothstep(grasp, presenter ? 0.45 : 0.4, 0.915);
    // 示指と同時に曲げると母指の先端が反るため、末節から順に丸める。
    const tuck = gather * smoothstep(hand[4], 0.2, 0.36) * (1 - smoothstep(oppose, 0.36, 0.84));
    for (const [i, joint] of fingers.entries()) {
      const digit = Math.floor(i / 3);
      const curl = hand[3 + digit];
      const isThumb = i < 3;
      if (isThumb) {
        const phase = i === 2 && !presenter ? oppose + 0.78 * oppose * (maxFold - oppose) : oppose;
        joint.quaternion
          .identity()
          .slerp(open[i], 1 - 0.95 * curl)
          .slerp(thumb[i], lerp(phase, maxFold, tuck * thumbTuck[i]));
        const rise = i === 0 && close > 0;
        if (rise) {
          // 直線的に閉じると人差し指の爪を貫くため、握る途中だけ母指を外へ逃がす。
          const clearance = presenter ? 0.43 : 0.25 + 0.05 * fist + 0.14 * tuck;
          const arc = clearance * smoothstep(grasp, 0.4, 0.675) * ((presenter ? 1 : maxFold) - oppose);
          joint.quaternion.premultiply(turn.setFromAxisAngle(thumbAxis, arc));
          if (rest) joint.quaternion.premultiply(turn.setFromAxisAngle(thumbRest, restAngle * rest));
        }
        continue;
      }
      const axis = axes[digit - 1];
      // 握り込むほど付け根も屈曲する。曲げ角の合計を保ったまま
      // 中節の圧縮を減らして、拳の内側の面の反転を防ぐ。
      const share = 0.2 * smoothstep(curl, 0.47, 1);
      const bend = (i % 3 === 0 ? 1.03 + share : i % 3 === 1 ? 1.46 - share : 0.85) * curl;
      joint.quaternion.copy(open[i]);
      // 薬指と小指は握りかけで少し先行する。
      const baseFold = digit === 1 ? close * (1 - 0.16 * relaxed) : close;
      const fold = baseFold + 0.13 * (digit - 1) * close * (maxFold - close);
      const angle = lerp(bend, fistBend[digit - 1][i % 3], fold);
      joint.quaternion.premultiply(turn.setFromAxisAngle(axis, -angle));
      const base = i % 3 === 0;
      if (!base) continue;
      const fan = side * (digit - 2.5) * spread * 0.105 * (1 - fold);
      joint.quaternion.premultiply(turn.setFromAxisAngle(forward, fan));
      const yaw = fistYaw[digit - 1] * fold;
      joint.quaternion.premultiply(turn.setFromAxisAngle(knuckleAxis, yaw));
    }
    // 握り込むと親指が掌へ回り込み、開くと親指の爪が外を向く。
    return lerp(1.08 * (1 - smoothstep(hand[3], 0, 0.85)), presenter ? 0.5184 : 0.31958, oppose);
  };
}
