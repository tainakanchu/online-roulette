// 中山でのパンフォローの作例（映像情報メディア学会、JRA撮影協力）。
// https://www.ite.or.jp/contents/chart/manual-rev1.3.pdf#page=38
// 発走、3・4コーナー、スタンド、決勝線と1コーナーの撮り分けは、
// 中央競馬ピーアール・センターによる東京競馬場の中継解説を参考にしている。
// https://www.prcenter.jp/project-story/vol02.html

import { FINISH_S, type CoursePath, type TrackPoint } from "./trackPath";

interface Point3 {
  x: number;
  y: number;
  z: number;
}
export type RaceShot = "start" | "standPass" | "main" | "firstTurn" | "backstretch" | "backstretchClose" | "thirdTurn" | "fourthTurn" | "home" | "finish" | "winner" | "pullUp";

export interface BroadcastCut {
  shot: RaceShot;
  from: number;
  position: Point3;
}

/** 進路と残距離から中継区間を決める。途中の決勝線通過はスタンドを背景にした引きで見せる。 */
function sector(p: TrackPoint, start: number, s: number, line: TrackPoint): RaceShot {
  if (s - start < 65) return "start";
  const remaining = FINISH_S - s;
  if (remaining <= 68) return "finish";
  if (remaining <= 310 || (remaining < 340 && p.dirX > 0.97)) return "home";
  if (Math.abs(p.z - line.z) < 36 && p.dirX > 0.85 && p.x > line.x - 165 && p.x < line.x + 64) return "standPass";
  if (p.dirZ < -0.2 && p.dirX < -0.14) return "thirdTurn";
  if (p.dirZ < -0.2) return "fourthTurn";
  if (p.dirX < -0.6) return "backstretch";
  if (p.x > line.x + 60 && p.dirZ > 0.15) return "firstTurn";
  return "main";
}

function tripod(course: CoursePath, s: number, lateral: number, height: number): Point3 {
  const p = course.pointAt(s, lateral);
  return { x: p.x, y: p.y + height, z: p.z };
}

/** 三脚の位置はレース前に決める。カットの途中に動くのは雲台とレンズだけ。 */
export function planBroadcast(course: CoursePath, distance: number, fieldSize = 8) {
  const start = FINISH_S - distance;
  const line = course.pointAt(FINISH_S, 0);
  const sections: Array<{ from: number; shot: RaceShot }> = [];
  for (let s = start; s <= FINISH_S; s += 3) {
    const shot = sector(course.pointAt(s, 0), start, s, line);
    if (shot !== sections[sections.length - 1]?.shot) sections.push({ shot, from: s });
  }
  // The television director returns to the wide camera after a cutaway of the leaders.
  // A long back straight leaves time for both shots without cutting in mid-turn.
  for (let i = sections.length - 1; i >= 0; i--) {
    const { shot, from } = sections[i];
    const end = sections[i + 1]?.from ?? FINISH_S;
    if (shot === "backstretch" && end - from >= 230) {
      sections.splice(i + 1, 0, { from: from + (end - from) * 0.48, shot: "backstretchClose" });
    }
  }
  const cuts: BroadcastCut[] = sections.map(({ shot, from }, index) => {
    const until = sections[index + 1]?.from ?? FINISH_S;
    const stationS = from + (until - from) * 0.72;
    let position: Point3;
    switch (shot) {
      case "start": position = tripod(course, start + 49, -26, 5.4); break;
      // 決勝柱の背面と馬群が重ならないよう、手前側の高い台からスタンドを入れる。
      case "standPass": position = { x: line.x - 63, y: line.y + 14, z: line.z + 23 }; break;
      case "backstretch": position = tripod(course, stationS, 24, 12); break;
      case "backstretchClose": position = tripod(course, stationS + 18, 27, 7.2); break;
      case "firstTurn":
      case "thirdTurn":
      case "fourthTurn": position = tripod(course, stationS, -24, 9.5); break;
      case "finish": position = { x: line.x, y: line.y + 11.4, z: -35.5 }; break;
      default: position = { x: line.x - 65, y: line.y + 28, z: -22 }; break;
    }
    return { shot, from, position };
  });
  // 勝ち馬は1コーナー側から望遠で迎えて、レンズで追う。
  const winner: BroadcastCut = { shot: "winner", from: FINISH_S, position: tripod(course, FINISH_S + 102, -22, 8) };
  const recovery = FINISH_S + 99 + 1.9 * fieldSize;
  const pullUp: BroadcastCut = { shot: "pullUp", from: FINISH_S,
    position: tripod(course, recovery, -46, fieldSize > 12 ? 29 : 19) };
  // A separate long lens on the outside can cover the same field on a tall phone screen.
  const pullUpWide: BroadcastCut = { ...pullUp, position: tripod(course, recovery, -95, 38) };
  return { cuts, winner, pullUp, pullUpWide };
}

export function cutAt(cuts: BroadcastCut[], s: number) {
  const next = cuts.findIndex(cut => cut.from > s);
  return cuts[next < 0 ? cuts.length - 1 : Math.max(0, next - 1)];
}

// 対象馬群の前後幅と、最低限画面内に入れる高さ（m）。
// 向正面では馬群の広がりを、直線では先頭争いと馬の脚元を見せる。
const framing: Record<RaceShot, [number, number]> = {
  start: [70, 6.4], standPass: [52, 13], main: [44, 10], firstTurn: [44, 11], backstretch: [48, 10], backstretchClose: [11, 5.6],
  thirdTurn: [39, 8.8], fourthTurn: [32, 8.2], home: [24, 7], finish: [15, 6.1], winner: [0, 4.8], pullUp: [Infinity, 6.4],
};

interface BroadcastSubject {
  root: { position: Point3 };
}

/** 先頭との差で被写体を選び、レンズから見た各馬の幅・高さ・奥行きから縦画角を求める。 */
export function frameBroadcast(
  cut: BroadcastCut,
  horses: BroadcastSubject[],
  distances: number[],
  subject: TrackPoint,
  aspect: number,
  winnerIndex: number,
  aim: Point3
) {
  const [span, minHeight] = framing[cut.shot];
  const leader = distances.reduce((max, s) => Math.max(max, s), -Infinity);
  const included = (i: number) => cut.shot === "winner" ? i === winnerIndex : distances[i] >= leader - span;
  let xMin = Infinity, xMax = -Infinity;
  let zMin = Infinity, zMax = -Infinity;
  let ySum = 0;
  let count = 0;
  for (let i = 0; i < horses.length; i++) {
    if (!included(i)) continue;
    const p = horses[i].root.position;
    xMin = Math.min(xMin, p.x);
    xMax = Math.max(xMax, p.x);
    zMin = Math.min(zMin, p.z);
    zMax = Math.max(zMax, p.z);
    ySum += p.y;
    count++;
  }
  const leadRoom = cut.shot === "start" ? 0.8 : 1.5;
  aim.x = (count ? (xMin + xMax) * 0.5 : subject.x) + leadRoom * subject.dirX;
  aim.y = (count ? ySum / count : subject.y) + 1.5;
  aim.z = (count ? (zMin + zMax) * 0.5 : subject.z) + leadRoom * subject.dirZ;

  const camera = cut.position;
  const dx = aim.x - camera.x;
  const dy = aim.y - camera.y;
  const dz = aim.z - camera.z;
  const flat = Math.max(0.01, Math.hypot(dx, dz));
  const distance = Math.hypot(flat, dy);
  const safeAspect = Math.max(0.1, aspect);
  let tanHalfFov = minHeight * 0.5 / distance;
  for (let i = 0; i < horses.length; i++) {
    if (!included(i)) continue;
    const p = horses[i].root.position;
    const px = p.x - camera.x;
    const py = p.y + 1.5 - camera.y;
    const pz = p.z - camera.z;
    // 雲台の向きに合わせて、胴体の中心をレンズの前方・左右・上下成分に分ける。
    const along = (px * dx + pz * dz) / flat;
    const depth = Math.max(1, (along * flat + py * dy) / distance - 2);
    const side = (px * dz - pz * dx) / flat;
    const up = (py * flat - along * dy) / distance;
    tanHalfFov = Math.max(tanHalfFov, (Math.abs(side) + 2.2) / (depth * safeAspect), (Math.abs(up) + 2.1) / depth);
  }
  const fov = Math.max(0.35, 2 * Math.atan(tanHalfFov * 1.17) * 180 / Math.PI);
  return cut.shot === "pullUp" ? fov : Math.min(88, fov);
}
