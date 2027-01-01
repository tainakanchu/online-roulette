import * as THREE from "three";
import type { Person } from "./newsHead";
import { flexFingers, type Hand, type Fingering } from "./newsHandPose";

const rad = Math.PI / 180;
const boardTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -10 * rad);

function cardPose(hand: Hand, crew: boolean) {
  const { sign, palm } = hand;
  // 左右の前腕から中指にかけて角度を連続させる。原寸の台本は厚みが
  // 違うため、カメラに対して一様に開くと端を小指が突き抜ける。
  const isLeft = sign > 0;
  if (crew) {
    // 高い方の手は薬指と小指を寄せる。低い方の小指は深めに曲げ、
    // 指腹の接点は上側より少し外へずらす。
    const right: Fingering = [
      [-13, 11.6, 29.5, 9.5],
      [2.35, 62.42, 41, 19],
      [-1.8, 81.78, 23, 5],
      [5, 80.15, 25, 8.5],
      [11.8, 77.18, 23, 14],
    ];
    const left: Fingering = [
      [-13, 15.16, 30, 9],
      [0.3, 76.59, 26, 8],
      [-1.6, 82.52, 21, 8.5],
      [6.3, 79.52, 20, 13.5],
      [9.4, 62.71, 38, 18],
    ];
    const [yaw, pitch, roll] = isLeft ? [-82.9, -10.7, -77.9] : [-82, -0.2, -68.7];
    const wrist = new THREE.Quaternion()
      .setFromEuler(new THREE.Euler(pitch * rad, yaw * sign * rad, roll * sign * rad, "YXZ"))
      .multiply(palm)
      // ADのモデルだけ、紙の傾きがグループではなく形状に焼き込まれている。
      .premultiply(boardTilt);
    return { wrist, fingers: flexFingers(hand, isLeft ? left : right, true) };
  }
  // 指腹は紙面、親指は裏表紙に接する。
  // 小指は中央の節を深く曲げ、爪先を付けた時に指の根元が紙の縁に食い込むのを防ぐ。
  const right: Fingering = [
    [-12, 12.11, 44, 15.4],
    [-4.5, 68.34, 39, 19],
    [-1.25, 67.92, 39, 20],
    [0.7, 58.8, 43, 23],
    [2.35, 37.45, 50.5, 34],
  ];
  const left: Fingering = [
    [-12, 11.78, 44, 15.4],
    [-1.9, 68.73, 39, 19],
    [-0.4, 68.32, 39, 20],
    [1.4, 58.52, 43, 23],
    [4, 36.23, 50.5, 34],
  ];
  const wrist = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(-5 * rad, -73 * sign * rad, -90 * sign * rad, "YXZ"))
    .multiply(palm);
  const fingers = flexFingers(hand, sign > 0 ? left : right);
  return { wrist, fingers };
}

export function gripCueCard(hand: Hand, role: Person) {
  const crew = role === "AD";
  const sub = role === "AnchorF";
  const pose = cardPose(hand, crew);
  const scale = sub ? 0.86 / 0.94 : 1;
  // 高い側で支え、低い側は少し下から押さえる。めくっても手の位置は紙面基準。
  const offset = sub ? 0.013 : -0.016;
  const isLeft = hand.sign > 0;
  const x = crew ? (isLeft ? 0.0095 : 0.0137) : 0.0036;
  const height = crew ? (isLeft ? -0.07 : -0.025) : -0.026 + hand.sign * offset;
  const z = crew ? (isLeft ? -0.0754 : -0.0724) : -0.09;
  const local = crew ? boardTilt.clone().invert().multiply(pose.wrist) : pose.wrist;
  return {
    crew,
    plane: new THREE.Matrix4().makeRotationFromQuaternion(local),
    pressure: 0,
    size: 1,
    hold(card: THREE.Group, goal: THREE.Vector3, rotation: THREE.Quaternion) {
      // 紙の幅が変わっても、指の長さと手首から端までの距離は変えない。
      goal.set(hand.sign * (0.2 * card.scale.x + x * scale), height * scale, z * scale);
      this.size = card.scale.x;
      this.plane.setPosition(goal);
      if (crew) goal.applyQuaternion(boardTilt);
      goal.applyQuaternion(card.quaternion).add(card.position);
      rotation.multiplyQuaternions(card.quaternion, pose.wrist);
      return pose.fingers;
    },
  };
}
