import { CatmullRomCurve3, MathUtils, Vector3 } from "three";
import { cycleSeconds, sampleAction, stride, type NewsPose } from "./newsActions";
import { danceDepth, danceOrigin } from "./newsDance";
import type { NewsStudio } from "./newsStudio";
import { walkOnFov } from "./newsCameras";
import { showPerformer } from "./newsInShot";
import { studioAir } from "./newsWind";

const { lerp, smoothstep, radToDeg } = MathUtils;
export const walkOnSeconds = 7.4;
export const lastPoseSeconds = 1.1;

// 机の天板は幅4.2m、奥側の端は中央が z=-0.43、両端が z=-0.785。
// 左右とも角を十分に回ってから、元映像の先頭の立ち位置に合わせる。
function path(side: number) {
  const points = [
    [0.85, -0.84],
    [1.44, -1.01],
    [2.1, -1.1],
    [2.49, -0.91],
    [2.61, -0.38],
    [2.59, 0.45],
    ...(side < 0
      ? [
          [2.31, 1.08],
          [1.7, 1.38],
          [0.94, 1.49],
        ]
      : [
          [2.5, 0.97],
          [2.23, 1.29],
        ]),
  ];
  return new CatmullRomCurve3(points.map(([x, z]) => new Vector3(side * x, 0.08, z)));
}
const routes = [path(-1), path(1)];

export function walkOnPose(index: number, time: number, first?: NewsPose) {
  const route = routes[index];
  const t = time - index * 0.21;
  const pull = smoothstep(t, 0, 0.75);
  const riseStart = 0.53;
  const rise = smoothstep(t, riseStart, 1.62);
  const duration = walkOnSeconds - 2.32 - index * 0.21;
  // 等速区間を長く取り、発進と停止だけを緩める。距離で歩数を決めないと
  // 机の角を回る間に足裏が床を滑る。
  const seconds = MathUtils.clamp(t - 1.73, 0, duration);
  const ramp = 0.46;
  const start = Math.max(0, ramp - seconds);
  const stop = Math.max(0, ramp + seconds - duration);
  const u = (seconds - ramp / 2 + (start * start - stop * stop) / (2 * ramp)) / (duration - ramp);
  const position = route.getPointAt(MathUtils.clamp(u, 0, 1));
  const direction = route.getTangentAt(MathUtils.clamp(u, 0, 1));
  const yaw = Math.atan2(direction.x, direction.z) * smoothstep(t, 1.18, 2.11) * (1 - smoothstep(u, 0.87, 1));
  const distance = route.getLength() * u;
  const walking = seconds > 0 && seconds < duration;
  const strideWeight = smoothstep(seconds, 0, 0.39) * (1 - smoothstep(seconds, duration - 0.39, duration));
  const pose = sampleAction(walking ? "walk" : "stand", (distance / stride) * cycleSeconds);
  pose.turn *= strideWeight;
  pose.shift *= strideWeight;
  pose.lean *= strideWeight;
  pose.stand = rise;
  pose.lean += 0.31 * smoothstep(t, 0.18, 0.86) * (1 - smoothstep(t, 0.93, 1.57));
  pose.pitch = -0.32 * pose.lean;
  pose.yaw = 0.23 * Math.sin(yaw) * (1 - smoothstep(u, 0.1, 0.47)) - yaw * 0.31 * smoothstep(u, 0.5, 0.92);
  // リグの原点は椅子の中心。立つと腰が足首の真上へ約38cm進む。
  const advance = rise * (index === 1 ? 0.395 - 0.018 * strideWeight : 0.377);
  position.x -= Math.sin(yaw) * advance;
  position.z += (1 - pull) * 0.29 - Math.cos(yaw) * advance;
  // 立ち始めは足を腰の下へ引く。椅子の動きが遅れると、両者とも踵が前輪に当たる。
  const chairZ = -0.55 - 0.29 * pull - 0.62 * smoothstep(t, riseStart, 1.69);
  const ready = smoothstep(time, walkOnSeconds - 0.57, walkOnSeconds);
  if (first?.dance && ready) position.lerp(danceOrigin(index, first.dance.entry), ready);
  pose.walkOn = { strideWeight, ready, first };
  return { position, yaw, chairZ, pose };
}

export function walkOn(studio: NewsStudio, time: number, dt: number, wide: boolean, first: NewsPose[]) {
  const [main, sub, crew] = studio.performers;
  if (crew) crew.group.visible = false;
  for (const [i, actor] of [main, sub].entries()) {
    const { position, yaw, chairZ, pose } = walkOnPose(i, time, first[i]);
    const chair = studio.scene.getObjectByName(i === 0 ? "ChairL" : "ChairR");
    if (chair) chair.position.z = chairZ;
    showPerformer(actor, true);
    actor.group.position.copy(position);
    actor.group.rotation.y = yaw;
    actor.update(dt, pose, studioAir);
  }
  studio.lightDancers(danceDepth, smoothstep(time, 3.2, walkOnSeconds));
  const camera = studio.camera;
  const pull = wide ? 1 : smoothstep(time, 0, 4.5);
  const pan = wide ? 0 : smoothstep(time, 5.5, walkOnSeconds);
  const target = new Vector3(-0.93 * pan, lerp(1.31, 1.06, pull) - 0.16 * pan, lerp(-0.93, 0.58, pull) + 0.96 * pan);
  camera.position.set(-0.93 * pan, 1.71 + 0.68 * pull - 0.81 * pan, 4.72 + 2.78 * pull - 1.24 * pan);
  camera.lookAt(target);
  const focus = camera.position.distanceTo(target);
  const across = radToDeg(2 * Math.atan(3.85 / (5.85 * camera.aspect)));
  const wideFov = Math.max(34, across);
  const openFov = walkOnFov(camera.aspect);
  camera.fov = lerp(lerp(openFov, wideFov, pull), 44, pan);
  camera.updateProjectionMatrix();
  return focus;
}
