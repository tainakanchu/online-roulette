// 中山でのパンフォローの作例（映像情報メディア学会、JRA撮影協力）。
// https://www.ite.or.jp/contents/chart/manual-rev1.3.pdf#page=38
// 発走、3・4コーナー、スタンド、決勝線と1コーナーの撮り分けは、
// 中央競馬ピーアール・センターによる東京競馬場の中継解説を参考にしている。
// https://www.prcenter.jp/project-story/vol02.html

import {
  DIRT_CHUTE,
  FINISH_S,
  nearestCoursePoint,
  tracksideOffset,
  type CoursePath,
  type TrackPoint,
} from "./trackPath";

interface Point3 {
  x: number;
  y: number;
  z: number;
}
export type RaceShot =
  | "start"
  | "breakaway"
  | "standPass"
  | "main"
  | "firstTurn"
  | "backstretch"
  | "backstretchClose"
  | "thirdTurn"
  | "fourthTurn"
  | "headOn"
  | "home"
  | "finish"
  | "winner"
  | "pullUp";

export interface BroadcastCut {
  shot: RaceShot;
  from: number;
  position: Point3;
}

// 3角の合流を見下ろすスタンド上の中継席。内馬場の植栽も同じ視線に合わせる。
export const THIRD_TURN_CAMERA = { x: FINISH_S - 184, y: 34, z: -24 } as const;

/** 進路と残距離から中継区間を決める。途中の決勝線通過はスタンドを背景にした引きで見せる。 */
function sector(p: TrackPoint, start: number, s: number, line: TrackPoint): RaceShot {
  if (s - start < 19) return "start";
  if (s - start < 65) return "breakaway";
  const remaining = FINISH_S - s;
  if (remaining <= 68) return "finish";
  // 正面の望遠で直線への進入を捉え、残り200mの攻防の前にスタンドの引きに戻す。
  if (remaining <= 212) return "home";
  if (remaining <= 310 || (remaining < 340 && p.dirX > 0.97)) return "headOn";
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

// Sight the stalls along the launch tangent, not the first bend. A
// short tripod position outside the rail leaves the plates readable
// and lets the field open into a three-quarter view as it runs past.
function startCamera(course: CoursePath, start: number): Point3 {
  const p = course.pointAt(start);
  // 1,200mでは発馬と次のパンを内馬場側でつなぐ。外回りと
  // ダートの引込線ではラチの位置が違うので、後者は遠くから狙う。
  const sprint = course === DIRT_CHUTE ? [110, 35, 8.5] : [58, 37, 6.4];
  const stations = [
    ...(start === FINISH_S - 1200 ? [sprint] : []),
    [58, -18, 6],
    [58, 18, 6],
    // At a junction the near positions can both land on a second track.
    [86, -27, 7.7],
    [86, 27, 7.7],
    [86, 15, 7.7],
    [86, -18, 7.7],
    [86, 22, 7.7],
  ];
  for (const [ahead, offset, height] of stations) {
    const x = p.x + ahead * p.dirX - offset * p.dirZ;
    const z = p.z + ahead * p.dirZ + offset * p.dirX;
    if (nearestCoursePoint(x, z).clearance > 2) return { x, y: p.y + height, z };
  }
  return tripod(course, start + 86, tracksideOffset(course, start + 86, -23, 2), 7.7);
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
  // スタンド通過後に直線が数十mだけ残る場合は、同じカメラで見送る。
  for (let i = sections.length - 2; i > 0; i--) {
    if (
      sections[i - 1].shot === "standPass" &&
      sections[i].shot === "main" &&
      sections[i + 1].from - sections[i].from < 60
    )
      sections.splice(i, 1);
  }
  // 外回りの向正面は緩く曲がり、3コーナー扱いの区間だけで約480mある。
  // 合流の前で引きに戻すまで、内馬場の望遠から先頭争いを追う。
  for (let i = sections.length - 1; i >= 0; i--) {
    const { shot, from } = sections[i];
    const end = sections[i + 1]?.from ?? FINISH_S;
    if (shot === "thirdTurn" && end - from >= 400) {
      sections.splice(i, 1, { shot: "backstretchClose", from }, { shot, from: end - 272 });
    } else if (shot === "backstretch" && end - from >= 230 && sections[i + 1]?.shot !== "backstretchClose") {
      sections.splice(i + 1, 0, { from: from + (end - from) * 0.48, shot: "backstretchClose" });
    }
  }
  // 最後の直線は下段スタンドから水平に近い角度で追う。多頭数では
  // 手前の騎手で奥の馬が隠れにくいよう、発走前に一段高い位置を選ぶ。
  const extraHeight = Math.min(1.4, Math.max(0, fieldSize - 8) * 0.14);
  const cuts: BroadcastCut[] = sections.map(({ shot, from }, index) => {
    const until = sections[index + 1]?.from ?? FINISH_S;
    const stationS = from + (until - from) * 0.72;
    let position: Point3;
    switch (shot) {
      case "start":
        position = startCamera(course, start);
        break;
      case "breakaway": {
        // At a chute the inside of the next bend can occupy the entire
        // sightline. Move down-course instead of filming across the oval.
        const base = course.pointAt(start + 46, 53);
        const s = start + (nearestCoursePoint(base.x, base.z).clearance > 2 ? 46 : 72);
        const offset = tracksideOffset(course, s, 53, 2);
        position = tripod(course, s, offset, 5.6 + (offset - 53) * 0.14);
        break;
      }
      // 芝・ダート共通で、ターフビジョンより手前の撮影台からスタンドを入れる。
      case "standPass":
        position = { x: line.x - 70, y: line.y + 9.5, z: 71 };
        break;
      case "backstretch":
        position = tripod(course, stationS, 57, 10);
        break;
      case "backstretchClose":
        position = tripod(course, (from + until) * 0.5 + 26, 59, 5.6);
        break;
      case "firstTurn":
        position = tripod(course, stationS, -28, 9.4);
        break;
      // 2023年スプリンターズSの残り600m付近。向正面と同じ進行方向の
      // まま、スタンドの4角寄りから外回りの合流と後続まで見渡す。
      case "thirdTurn":
        position = { ...THIRD_TURN_CAMERA };
        break;
      case "fourthTurn":
        position = tripod(course, until - 8, -30, 12.5);
        break;
      case "headOn":
        position = tripod(course, FINISH_S - 128, -19.5, 4.9);
        break;
      case "finish":
        position = { x: line.x, y: line.y + 6.25 + extraHeight, z: -29 };
        break;
      case "home":
        position = { x: line.x - 23, y: line.y + 8.2 + extraHeight, z: -29 };
        break;
      default:
        position = { x: line.x - 35, y: line.y + 16, z: -33 };
        break;
    }
    return { shot, from, position };
  });
  // 入線後は1角の内側から正面寄りに迎え、馬が近づくにつれて横顔へ。
  // ダートの内ラチと監視塔の間から撮り、塔の脚を視野に入れない。
  const winner: BroadcastCut = {
    shot: "winner",
    from: FINISH_S,
    position: { x: line.x + 105, y: line.y + 5.35, z: 56.25 },
  };
  const recovery = FINISH_S + 99 + 1.9 * fieldSize;
  const pullUp: BroadcastCut = {
    shot: "pullUp",
    from: FINISH_S,
    position: tripod(course, recovery, -46, fieldSize > 12 ? 29 : 19),
  };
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
  start: [70, 5.7],
  breakaway: [40, 5.6],
  standPass: [40, 11],
  main: [44, 10],
  firstTurn: [44, 11],
  backstretch: [42, 8.8],
  backstretchClose: [8, 4.15],
  thirdTurn: [36, 8.6],
  fourthTurn: [30, 8],
  headOn: [10, 4.8],
  home: [21, 6.2],
  finish: [8, 4.8],
  winner: [0, 4.8],
  pullUp: [Infinity, 6.4],
};

interface BroadcastSubject {
  root: { position: Point3 };
}

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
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
  const [width, minHeight] = framing[cut.shot];
  const leader = distances.reduce((max, s) => Math.max(max, s), -Infinity);
  const finishZoom = cut.shot === "home" ? ease((leader - FINISH_S + 205) / 125) : 0;
  // スタンド前の勝ち馬は、頭と肩、鞍上の表情が見える距離まで寄る。
  // 横位置なら次第に上半身へ、縦位置なら鼻先から後躯まで入る画角を優先。
  const winner = horses[winnerIndex]?.root.position;
  if (cut.shot === "winner" && winner) {
    const close = ease((leader - FINISH_S - 22) / 29);
    const wide = ease((aspect - 0.88) / 0.56);
    const lead = 1.06 + 0.14 * close;
    aim.x = winner.x + lead * subject.dirX;
    aim.y = winner.y + 1.5 + (0.55 + 0.13 * close) * wide;
    aim.z = winner.z + lead * subject.dirZ;
    const distance = Math.max(1, Math.hypot(aim.x - cut.position.x, aim.y - cut.position.y, aim.z - cut.position.z));
    const height = Math.max(2.14 - close * 0.29, (4.05 - 0.88 * wide) / Math.max(0.1, aspect));
    return (2 * Math.atan((height * 0.5) / distance) * 180) / Math.PI;
  }
  const after = cut.shot === "pullUp" || cut.shot === "winner";
  const gate = cut.shot === "start" ? 1 - ease((leader - cut.from - 2) / 20) : 0;
  // 先頭が入れ替わるときは、競り合う馬の中心を基準にする。
  let frontX = 0,
    frontZ = 0,
    frontWeight = 0;
  for (let i = 0; i < horses.length; i++) {
    const w = 1 - ease((leader - distances[i]) / 1.5);
    frontX += horses[i].root.position.x * w;
    frontZ += horses[i].root.position.z * w;
    frontWeight += w;
  }
  frontX /= Math.max(1, frontWeight);
  frontZ /= Math.max(1, frontWeight);
  // 向正面の望遠は、縦に伸びたら先頭の数頭に寄る。横に広がる競り合いは
  // その幅を残し、縦画面では無理に寄らない。
  let span = width - 12 * finishZoom;
  if (cut.shot === "backstretchClose") {
    let spread = 0;
    for (let i = 0; i < horses.length; i++) {
      const p = horses[i].root.position;
      const lateral = (p.z - frontZ) * subject.dirX - (p.x - frontX) * subject.dirZ;
      const near = 1 - ease((leader - distances[i] - width) / 4);
      spread = Math.max(spread, Math.abs(lateral) * near);
    }
    span -= 5.6 * ease((aspect - 0.9) / 0.62) * (1 - ease((spread - 4) / 5));
  }
  // A portrait frame can otherwise spend most of its height on the
  // infield. In pursuit shots protect the first challenge and let the
  // wider cameras on the bends carry the rest of the field.
  if (cut.shot === "home") {
    const narrow = 1 - ease((aspect - 0.48) / 0.58);
    span = Math.max(8, span * (1 - 0.53 * narrow));
  }
  // 画角の境界で最後尾の一頭が出入りしても、パンとズームが同時に跳ねないよう
  // 対象外に離れていく馬の寄与を、位置と画角の両方で徐々にゼロにする。
  const weight = (i: number) =>
    cut.shot === "winner" ? Number(i === winnerIndex) : 1 - ease((leader - distances[i] - span) / 5);
  let xMin = Infinity,
    xMax = -Infinity;
  let zMin = Infinity,
    zMax = -Infinity;
  let ySum = 0;
  let count = 0;
  for (let i = 0; i < horses.length; i++) {
    const w = weight(i);
    if (!w) continue;
    const p = horses[i].root.position;
    const x = frontX + (p.x - frontX) * w;
    const z = frontZ + (p.z - frontZ) * w;
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
    ySum += p.y * w;
    count += w;
  }
  const leadRoom = after ? 1.5 : 1.86 - 1.64 * gate;
  aim.x = (count ? (xMin + xMax) * 0.5 : subject.x) + leadRoom * subject.dirX;
  aim.y = (count ? ySum / count : subject.y) + 1.5 + gate * 0.82;
  aim.z = (count ? (zMin + zMax) * 0.5 : subject.z) + leadRoom * subject.dirZ;

  const camera = cut.position;
  const dx = aim.x - camera.x;
  const dy = aim.y - camera.y;
  const dz = aim.z - camera.z;
  const flat = Math.max(0.01, Math.hypot(dx, dz));
  const distance = Math.hypot(flat, dy);
  const safeAspect = Math.max(0.1, aspect);
  // パンの追従遅れを含め、先頭の鼻先より少し先まで映す。
  const ahead = (subject.dirX * dz - subject.dirZ * dx) / flat;
  let tanHalfFov = (minHeight * 0.5) / distance;
  for (let i = 0; i < horses.length; i++) {
    const w = weight(i);
    if (!w) continue;
    const p = horses[i].root.position;
    const px = p.x - camera.x;
    const py = p.y + 1.5 - camera.y;
    const pz = p.z - camera.z;
    // 雲台の向きに合わせて、胴体の中心をレンズの前方・左右・上下成分に分ける。
    const along = (px * dx + pz * dz) / flat;
    const depth = Math.max(1, (along * flat + py * dy) / distance - 2);
    const side = (px * dz - pz * dx) / flat;
    const up = (py * flat - along * dy) / distance;
    const room = after ? Math.abs(side) + 2.2 : Math.max(Math.abs(side) + 1.82, Math.abs(side + 3.18 * ahead) + 0.32);
    const horizontal = room / safeAspect;
    const vertical = Math.abs(up) + (after ? 2.1 : 1.88);
    tanHalfFov = Math.max(tanHalfFov, (w * Math.max(horizontal, vertical)) / depth);
  }
  const fov = Math.max(0.35, (2 * Math.atan(tanHalfFov * (after ? 1.17 : 1.08)) * 180) / Math.PI);
  // 縦長画面はフルゲートの発走時でも横の画角を確保する。
  const limit = Math.max(88, (2 * Math.atan(0.64 / safeAspect) * 180) / Math.PI);
  return cut.shot === "pullUp" ? fov : Math.min(limit, fov);
}
