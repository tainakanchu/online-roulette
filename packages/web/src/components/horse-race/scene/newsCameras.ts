import * as THREE from "three";
import type { NewsSegment, NewsShot } from "../../../utils/raceNews";

export const greetingSeconds = 1.9;
const closeSeconds = 5 - greetingSeconds;

interface CameraPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** 縦の画角（度） */
  fov: number;
}

export const cameraPose = (
  position: [number, number, number],
  target: [number, number, number],
  fov: number
): CameraPose => ({
  position: new THREE.Vector3(...position),
  target: new THREE.Vector3(...target),
  fov,
});

const lerpPose = (a: CameraPose, b: CameraPose, t: number, out: CameraPose) => {
  out.position.lerpVectors(a.position, b.position, t);
  out.target.lerpVectors(a.target, b.target, t);
  out.fov = THREE.MathUtils.lerp(a.fov, b.fov, t);
  return out;
};

const easeInOut = (t: number) => {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * カットごとのカメラ。スタジオカメラ（ペデスタル）の前から望遠で撮る。カットの間はゆっくり寄る・引く。
 * [始まり, 終わり, 動きにかける秒数]
 */
const SHOTS: Record<Exclude<NewsShot, "vtr">, [CameraPose, CameraPose, number]> = {
  // 番組の頭: クレーンで高い所から降りてくる
  opening: [cameraPose([0.14, 1.93, 4.72], [0, 1.36, -1.1], 40), cameraPose([0, 1.57, 4.32], [0, 1.27, -0.92], 36), 3],
  // メインキャスターを画面の左 1/3 に置き、右側にレース写真を出す
  mainSingle: [
    cameraPose([-0.92, 1.37, 3.89], [-0.668, 1.201, -0.46], 9.2),
    cameraPose([-0.92, 1.365, 3.81], [-0.679, 1.211, -0.46], 8.78),
    6,
  ],
  // 締めの挨拶では肩越しの写真を出さない。お辞儀まで視線を中央に置く。
  subSingle: [
    cameraPose([0.94, 1.32, 3.93], [0.847, 1.149, -0.47], 8.52),
    cameraPose([0.94, 1.318, 3.91], [0.847, 1.152, -0.47], 8.38),
    greetingSeconds,
  ],
  // 2 人の頭が画面の上 1/3 に来るよう、少し上から
  twoShot: [
    cameraPose([0.22, 1.47, 4.28], [0.025, 1.094, -0.5], 20.35),
    cameraPose([0.16, 1.44, 4.22], [0.015, 1.075, -0.5], 19.65),
    3.2,
  ],
  sideTwoShot: [cameraPose([3.0, 1.6, 3.6], [-0.2, 1.2, -1], 30), cameraPose([2.8, 1.55, 3.4], [-0.2, 1.2, -1], 29), 5],
  // 背後の大型ビジョンを正面から（下の縁に 2 人の頭が少し入る）
  wall: [cameraPose([0, 2.1, 2.7], [0, 2.1, -3.2], 33), cameraPose([0, 2.12, 2.3], [0, 2.12, -3.2], 31), 6],
  // 切り替えの手違い: メインキャスターの左後ろから、スタジオカメラとカンペを掲げる AD を撮ってしまう（慌ててズームする）
  blooper: [
    cameraPose([-1.77, 1.66, -1.25], [-0.72, 1.38, 4.05], 12.6),
    cameraPose([-1.72, 1.65, -1.2], [-0.75, 1.408, 4.05], 7.65),
    1.6,
  ],
  // 番組の終わり: ツーショットから引いて、スタジオ全体へ
  closing: [
    cameraPose([0, 1.53, 4.34], [0, 1.132, -0.55], 22.2),
    cameraPose([0, 1.71, 4.72], [0, 1.31, -0.93], 37),
    closeSeconds,
  ],
};

const { radToDeg, smoothstep, lerp } = THREE.MathUtils;

// 縦長では椅子側の肩までを収める最小画角を求める。画面比による一律の倍率では、
// 横幅の変化だけで寄りが急に引きになり、さらに細い画面では肩が切れる。
function fitWidth(fov: number, aspect: number, distance: number, width: number) {
  const minimum = radToDeg(2 * Math.atan(width / (2 * distance * aspect)));
  return Math.max(fov, minimum);
}

function deskFov(pose: CameraPose, aspect: number) {
  return fitWidth(pose.fov, aspect, pose.position.z + 0.32, 2.7);
}

/** クレーンの引きと、二人が立ち上がる瞬間の画角を揃える。 */
export const walkOnFov = (aspect: number) => deskFov(SHOTS.closing[1], aspect);

export function studioView(segment: NewsSegment | null, t: number, aspect: number, out: CameraPose): NewsShot {
  const greeting = segment?.shot === "closing" && segment.speaker === "sub";
  const closeUp = greeting && t < greetingSeconds;
  const shot = closeUp ? "subSingle" : (segment?.shot ?? "opening");
  if (shot === "vtr") return shot;
  const [from, to, seconds] = SHOTS[shot];
  const elapsed = greeting && !closeUp ? t - greetingSeconds : t;
  const duration = shot === "closing" && !greeting ? (segment?.seconds ?? 5) : seconds;
  lerpPose(from, to, easeInOut(elapsed / duration), out);
  const main = shot === "mainSingle";
  const single = main || shot === "subSingle";
  const reverse = shot === "blooper";
  const desk = shot === "opening" || shot === "closing" || shot === "twoShot";
  if (single) {
    // 肩パネルは 1.15 以下で消える。縦長では右の空きを取らず頭を中央に戻す。
    const space = main ? smoothstep(aspect, 1.05, 1.36) : 0;
    const portrait = 1 - smoothstep(aspect, 0.46, 1);
    if (main) out.target.x = lerp(-0.85, out.target.x, space);
    // 縦画面下端のわずかなロゴ枠を避けるぶんだけ、顔を内側に寄せる。
    out.target.x += portrait * (main ? -0.015 : 0.015);
    out.target.y -= portrait * (main ? 0.105 : 0.093);
    out.fov = fitWidth(out.fov, aspect, out.position.z + 0.33, 0.645 + space * 0.19 - portrait * 0.061);
  } else if (desk) {
    out.fov = deskFov(out, aspect);
  } else if (reverse) {
    const portrait = 1 - smoothstep(aspect, 0.46, 1);
    out.target.y -= 0.087 * portrait;
    out.fov = fitWidth(out.fov, aspect, 4.05 - out.position.z, 0.79 - 0.085 * portrait);
  } else if (shot === "sideTwoShot") {
    out.fov = fitWidth(out.fov, aspect, out.position.distanceTo(out.target), 3.1);
  }
  return shot;
}
