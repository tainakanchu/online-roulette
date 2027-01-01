import { MathUtils, PerspectiveCamera, Vector3, Mesh, type Object3D } from "three";
import { danceEntryDistance, neutral, type NewsPose } from "./newsActions";
import type { NewsStudio } from "./newsStudio";
import { showPerformer } from "./newsInShot";
import { studioAir } from "./newsWind";

const { clamp, lerp, smoothstep, radToDeg } = MathUtils;
// ADが右袖から定位置に着くコマ。試写のループ開始もこの着地点に合わせる。
export const trioStartFrame = 410;

type Frame = [number[], number[], number[], number[]];

export interface Choreography {
  fps: number;
  name: string[];
  footLock: number;
  imageSize: [number, number];
  tracks: Frame[];
  details: number[][][];
}
// 30fpsのサンプル間で左右が入れ替わると、手首の距離だけでは
// すれ違う瞬間を取りこぼす。交点を中心に前後約0.1秒へ逃げを配る。
function handPass(tracks: Frame[], column: number, frame: number) {
  let pass = 0;
  const end = Math.min(tracks.length - 1, frame + 3.5);
  for (let i = Math.max(0, Math.floor(frame - 3.5)); i < end; i++) {
    const a = tracks[i][column],
      b = tracks[i + 1][column];
    const x = a[15] - a[13];
    const next = b[15] - b[13];
    const crosses = x * next <= 0 && Math.abs(next - x) > 17;
    if (!crosses) continue;
    const at = x / (x - next);
    const height = Math.abs(lerp(a[16] - a[14], b[16] - b[14], at));
    const speed = smoothstep(Math.abs(next - x), 17, 27);
    const weight = 1 - smoothstep(Math.abs(frame - i - at), 0.25, 3.5);
    pass = Math.max(pass, weight * speed * (1 - smoothstep(height, 6, 20)));
  }
  return pass;
}

// ADの手が隠れると、先頭の踊り手を基にした補間値に切り替わる。
// 握る途中で人差し指だけが鉤形に残らないよう、欠測した屈曲だけを
// 前後のコマと他の三指から補う。過去の再生状態には依存させない。
function fillHiddenGrip(rows: Choreography["details"], frame: number, side: number, hand: number[]) {
  const flag = 2 << side;
  const first = Math.floor(frame);
  const last = Math.ceil(frame);
  const tracked = (rows[first][2][0] & rows[last][2][0] & flag) !== 0;
  if (tracked) return;

  // 観測フラグ・顔4成分の後、左右各8成分のうち末尾5成分が指の曲げ。
  const start = 5 + side * 8 + 3;
  const curls = [0, 0, 0, 0, 0];
  const span = 4;
  let distance = span;
  for (let i = first - span + 1; i <= first + span; i++) {
    const sample = rows[clamp(i, 0, rows.length - 1)][2];
    const dt = Math.abs(frame - i);
    const observed = (sample[0] & flag) !== 0;
    if (observed) distance = Math.min(distance, dt);
    const weight = (span - dt) / (span * span);
    for (let j = 0; j < curls.length; j++) curls[j] += weight * sample[start + j];
  }
  const others = (curls[2] + curls[3] + curls[4]) / 3;
  const closing = smoothstep(curls[1], 0.19, 0.42) * smoothstep(others, 0.46, 0.74);
  curls[1] += 0.85 * closing * Math.max(0, others - curls[1]);
  const strength = smoothstep(distance, 0, span);
  for (let j = 0; j < curls.length; j++) hand[3 + j] = lerp(hand[3 + j], curls[j], strength);
}

export function sampleFrame(data: Choreography, frame: number) {
  const f = clamp(frame, 0, data.tracks.length - 1);
  const i = Math.floor(f);
  const now = data.tracks[i],
    next = data.tracks[Math.min(i + 1, data.tracks.length - 1)];
  // 先頭の整数は観測フラグ。隣フレームと混ぜる対象から外す。
  const sample = (column: number) =>
    now[column]
      .slice(column === 0 ? 0 : 1, column === 0 ? 3 : 29)
      .map((v, j) => lerp(v, next[column][j + (column === 0 ? 0 : 1)], f - i));
  const actors = [1, 2, 3].map(column => {
    const joints = sample(column);
    const [hx, hy, wx, wy, rx, ry, lx, ly] = joints;
    const shoulders = Math.atan2(ry - ly, Math.max(lx - rx, 28));
    const hips = Math.atan2(joints[17] - joints[19], Math.max(joints[18] - joints[16], 20));
    const sway = Math.atan2(wx - hx, Math.max(wy - hy, 65));
    const bounce = clamp((wy - 125) / 37, 0, 1);
    const enter = column === 1 ? 1 : column === 2 ? smoothstep(f, 38, 82) : smoothstep(f, 352, trioStartFrame);
    // 手が正面を横切る間に、奥行きだけが一コマで反転するのを防ぐ。
    const forward = (left: boolean) => {
      let sum = 0;
      for (let delta = -3; delta <= 3; delta++) {
        const at = (index: number) => {
          const row = data.tracks[clamp(index, 0, data.tracks.length - 1)][column];
          const x = (row[left ? 15 : 13] - row[3]) * (left ? 1 : -1);
          return 1 - smoothstep(x, 6, 46);
        };
        sum += lerp(at(i + delta), at(i + delta + 1), f - i) * (4 - Math.abs(delta));
      }
      return sum / 16;
    };
    const armsForward: [number, number] = [forward(false), forward(true)];
    const detail = data.details[i][column - 1]
      .slice(1)
      .map((value, j) => lerp(value, data.details[Math.min(i + 1, data.details.length - 1)][column - 1][j + 1], f - i));
    const face = detail.slice(0, 4);
    const hands: [number[], number[]] = [detail.slice(4, 12), detail.slice(12, 20)];
    const crew = column === 3;
    if (crew) hands.forEach((hand, side) => fillHiddenGrip(data.details, f, side, hand));
    const dance = {
      face,
      hands,
      expression: detail.slice(20, 23),
      entry: (1 - enter) * danceEntryDistance,
      joints,
      sway,
      shoulders,
      hips,
      bounce,
      armsForward,
      handPass: handPass(data.tracks, column, f),
    };
    const crossing = joints[12] - rx - (lx - joints[14]);
    const pose: NewsPose = {
      ...neutral,
      dance,
      stand: 1,
      lean: 0.046 + 0.083 * bounce,
      turn: clamp(crossing * 0.0045, -0.26, 0.26),
      yaw: face[0],
      pitch: face[1],
      reach: Math.max(0, (wy - Math.min(joints[13], joints[15])) / 77),
    };
    return pose;
  });
  return { actors, camera: sample(0) };
}

// 元の映像枠 864×972 上で、A の足元の投影位置と骨格パネル1pxの拡大率を合わせる。
const unit = 0.00695;
const stage = 0.08;
const lead = -0.79;
export const danceDepth = 1.54;
const distance = 4.72;

export function frameCamera(camera: PerspectiveCamera, optical: number[], wide: boolean) {
  const [x, y, zoom] = optical;
  const size = unit / zoom;
  // 全景は3人の横幅と頭上・靴底の余白を確保する。縦の画角を固定すると、
  // 横長の録画で右袖の待機位置まで映り、肝心の振りが小さくなる。
  const aspectRatio = 864 / 972 / camera.aspect;
  const base = wide ? Math.max(2.24, 3.45 * aspectRatio) : 972 * size * 0.974 * Math.max(1, aspectRatio);
  const cx = wide ? 0 : lead + (432 - x) * size;
  const cy = wide ? 0.9 : (y - 486) * size - 0.052;
  const eye = wide ? 1.22 : 1.5;
  camera.position.set(cx, stage + eye, danceDepth + distance);
  camera.lookAt(cx, stage + cy, danceDepth);
  const focus = Math.hypot(eye - cy, distance);
  camera.fov = radToDeg(2 * Math.atan(base / (2 * focus)));
  camera.updateProjectionMatrix();
  return focus;
}

export function danceOrigin(i: number, entry: number) {
  const x = [lead, 0.026, 0.812][i] + entry;
  const z = danceDepth - [0, 0.018, 0.65][i] - entry * 0.08;
  return new Vector3(x, stage, z);
}

export function placeDancers(
  performers: NewsStudio["performers"],
  actors: NewsPose[],
  dt: number,
  onAirFrame?: number
) {
  for (const [i, actor] of performers.entries()) {
    if (!actor) continue;
    // 横長の放送画面では、元映像の右端の外にも床が映る。藤沢は右袖で
    // 待機し、森下は画面の外から歩き込む。観測開始後は3人とも元の軌跡。
    const live = onAirFrame !== undefined;
    const approach = live && i === 2 ? 3.25 * (1 - smoothstep(onAirFrame, 288, 352)) : 0;
    const entry = actors[i].dance!.entry + approach;
    actor.group.position.copy(danceOrigin(i, entry));
    if (approach) actors[i].dance!.entry = entry;
    const visible = entry < danceEntryDistance || (live && (i === 1 || onAirFrame >= 288));
    const active = showPerformer(actor, visible);
    if (!active) continue;
    actor.group.rotation.y = 0;
    actor.update(dt, actors[i], studioAir);
  }
}

export class DanceDirector {
  readonly first: NewsPose[];
  private readonly restore: Array<() => void> = [];

  constructor(
    private readonly studio: NewsStudio,
    readonly data: Choreography
  ) {
    this.first = sampleFrame(data, 0).actors;
    if (!studio.performers[2]) throw new Error("AD のモデルを読み込めませんでした");
    studio.lightDancers(danceDepth);
    const remember = (node: Object3D) => {
      const { visible } = node;
      const home = node.position.clone();
      const direction = node.quaternion.clone();
      this.restore.push(() => {
        node.position.copy(home);
        node.quaternion.copy(direction);
        node.visible = visible;
      });
    };
    for (const node of studio.scene.children) {
      const inFront = /^(FloorMonitor|StudioCamera)/.test(node.name);
      if (inFront) {
        remember(node);
        node.visible = false;
      }
      const chair = node.name === "ChairL" || node.name === "ChairR";
      if (chair) remember(node);
      const casing = node.name === "Studio_ScreenFrame" || node.name === "Studio_LightBody";
      if (!casing) continue;
      // 筐体だけを退避。元の頂点を毎回書き換えると、再放送するたびにモニターが遠ざかる。
      node.updateWorldMatrix(true, true);
      for (const part of node.children) {
        if (!(part instanceof Mesh)) continue;
        const original = part.geometry;
        const geometry = original.clone();
        const vertices = geometry.attributes.position;
        const point = new Vector3();
        for (let i = 0; i < vertices.count; i++) {
          point.fromBufferAttribute(vertices, i).applyMatrix4(part.matrixWorld);
          const monitor = Math.abs(Math.abs(point.x) - 1.2) < 0.4 && Math.abs(point.z - 2.2) < 0.33 && point.y < 0.62;
          if (monitor) vertices.setX(i, vertices.getX(i) + Math.sign(point.x) * 9.1);
        }
        geometry.computeBoundingSphere();
        part.geometry = geometry;
        this.restore.push(() => {
          part.geometry = original;
          geometry.dispose();
        });
      }
    }
    for (const actor of studio.performers) {
      if (!actor) continue;
      remember(actor.group);
      actor.group.rotation.set(0, 0, 0);
    }
  }

  close() {
    for (const reset of this.restore) reset();
    this.restore.length = 0;
    this.studio.lightDancers(danceDepth, 0);
  }

  pose(frame: number, dt: number, wide: boolean, live = false) {
    const { studio } = this;
    const { actors, camera } = sampleFrame(this.data, frame);
    placeDancers(studio.performers, actors, dt, live ? frame : undefined);
    return frameCamera(studio.camera, camera, wide);
  }

  draw(frame: number, dt: number, wide: boolean) {
    // 横長の試写では元動画の外側にも床が続く。合流の瞬間に人物が出現しないよう放送時の動線を使う。
    const includesWings = this.studio.camera.aspect > 1;
    this.studio.render(this.pose(frame, dt, wide, includesWings));
  }
}
