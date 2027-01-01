import * as THREE from "three";

export interface Hand {
  sign: number;
  palm: THREE.Quaternion;
  open: THREE.Quaternion[];
}

// 指は親指から小指の順。伸ばした掌を基準にした開きと3関節の曲げ角（度）。
type Digit = readonly [spread: number, base: number, middle: number, tip: number];
export type Fingering = readonly [Digit, Digit, Digit, Digit, Digit];

export function flexFingers({ sign, palm, open }: Hand, angles: Fingering, closed = false) {
  const rad = Math.PI / 180;
  const frame = palm.clone();
  return open.map((rotation, i) => {
    const base = i % 3 === 0;
    if (base) frame.copy(palm);
    const digit = angles[Math.floor(i / 3)];
    const bend = digit[1 + (i % 3)];
    // 台本の縁を深く包む4指は握った後で紙面に沿って開く。
    const order = closed && i >= 3 ? "XZY" : "ZXY";
    const turn = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(bend * rad, 0, base ? sign * digit[0] * rad : 0, order)
    );
    // 握った手が初期姿勢なので、親節を伸ばした座標系に戻してから各節を曲げる。
    const joint = frame.clone().invert().multiply(turn);
    return joint.multiply(frame.multiply(rotation));
  });
}

export const scriptTop = 0.82675;

// 机の上の原稿を支える姿勢。手首だけ傾けると親指の付け根が紙に潜るので、
// GNMの指腹を個々に計測し、掌の回内と各指の屈曲を一緒に決める。
interface DeskPose {
  // 原稿の上面からの高さと、体軸・机の中心からの距離（mm）
  wrist: [x: number, height: number, z: number];
  // 正面を向いた掌からの旋回、伏せ角、前腕の長軸まわりの傾き（度）
  angles: [yaw: number, pitch: number, tilt: number];
  thumbRoll: number;
  fingers: Fingering;
}

const scriptRight: DeskPose = {
  wrist: [-85, 32, -169],
  angles: [-24, 95, -4],
  thumbRoll: 85,
  fingers: [
    [5, -26.04, 6, 7],
    [-2.9, 12.82, 3, 3],
    [-1, 8.21, 7, 5],
    [0.6, 7.06, 9, 7],
    [1.9, 7.15, 11, 7],
  ],
};

const scriptLeft: DeskPose = {
  wrist: [105, 30, -202],
  angles: [-22, 94, -12],
  thumbRoll: 76,
  fingers: [
    [-5, -21.11, 6, 3],
    [-1.2, 8.87, 17, 9],
    [0, 6.53, 13, 7],
    [1.6, 2.59, 16, 8],
    [4, -1.52, 20, 9],
  ],
};

// 男性は右手を原稿につけ、左手の指腹をその甲に載せる。説明や挙手で
// 動かす側を上にして、指が反対の手をすり抜けないようにする。
const stackedRight: DeskPose = {
  wrist: [-87, 32, -192],
  angles: [-47, 90, -17],
  thumbRoll: 60,
  fingers: [
    [-5, -16.55, 14, 9],
    [-2.5, 21.55, 14, 8],
    [-0.9, 12.67, 17, 8],
    [0.6, 8.18, 18, 9],
    [1.6, 3.5, 19, 10],
  ],
};

const stackedLeft: DeskPose = {
  wrist: [89, 39, -161],
  angles: [-50, 84, -24],
  thumbRoll: 84,
  fingers: [
    [5, -28.48, 5, 6],
    [0.5, 27.98, 14.5, 2.5],
    [0.1, 32.93, 12, 4],
    [0.4, 31.64, 15, 7],
    [0.85, 26.67, 18, 8],
  ],
};

export function deskPose(hand: Hand, sub: boolean) {
  const { sign, palm } = hand;
  const pose = sub ? (sign > 0 ? scriptLeft : scriptRight) : sign > 0 ? stackedLeft : stackedRight;
  const [x, height, z] = pose.wrist;
  const [yaw, pitch, tilt] = pose.angles;
  const rad = Math.PI / 180;
  // 原稿4枚目の表面は床から826.75 mm。手首の目標は椅子の原点に直す。
  const goal = new THREE.Vector3(x * 0.001, scriptTop + height * 0.001 - 0.08, z * 0.001 + 0.55);
  const wrist = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(pitch * rad, sign * yaw * rad, 0, "YXZ"))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sign * tilt * rad))
    .multiply(palm);
  return { goal, wrist, fingers: flexFingers(hand, pose.fingers), thumbRoll: pose.thumbRoll * rad };
}
