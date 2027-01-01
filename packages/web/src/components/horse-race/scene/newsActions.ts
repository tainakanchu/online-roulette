import { MathUtils } from "three";

export type NewsAction =
  | "program"
  | "sequence"
  | "turn"
  | "read"
  | "bow"
  | "explain"
  | "raise"
  | "cue"
  | "shift"
  | "tpose"
  | "stand"
  | "walk"
  | "sit";

export const stride = 0.82;
export const cycleSeconds = 1.16;
export const danceEntryDistance = 2.35;

export const neutral = {
  stand: -1,
  tpose: false,
  cycles: 0,
  walking: false,
  pitch: 0,
  yaw: 0,
  lean: 0,
  turn: 0,
  shift: 0,
  reach: 0,
  raise: 0,
  cue: 0,
  down: 0,
};
// 画面左は演者の右。点は参照映像のカメラ補正後の座標。
export interface DancePose {
  entry: number;
  face: number[];
  expression: number[];
  hands: [number[], number[]];
  joints: number[];
  armsForward: [number, number];
  handPass: number;
  sway: number;
  shoulders: number;
  hips: number;
  bounce: number;
}
export type NewsPose = typeof neutral & {
  dance?: DancePose;
  // 立ち座りテストの椅子は演者のローカル原点に固定。本番では離席と同時に椅子が動く。
  chair?: boolean;
  roll?: number;
  holdCard?: boolean;
  walkOn?: { strideWeight: number; ready: number; first?: NewsPose };
};

const envelope = (t: number, inStart: number, inEnd: number, outStart: number, outEnd: number) =>
  MathUtils.smootherstep(t, inStart, inEnd) * (1 - MathUtils.smootherstep(t, outStart, outEnd));

// 最初と最後を静止姿勢にそろえる。切り替えた瞬間に袖や髪が跳ねるのを防ぐ。
export function sampleAction(action: NewsAction, time: number, crew = false): NewsPose {
  if (action === "program") return neutral;
  const sequence: NewsAction[] = crew ? ["cue", "turn", "raise", "shift"] : ["turn", "read", "explain", "raise", "bow"];
  const key = action === "sequence" ? sequence[Math.floor(time / 3) % sequence.length] : action;
  const t = time % 3;
  const ease = envelope(t, 0.16, 1, 1.95, 2.88);
  const pose: NewsPose = { ...neutral };
  switch (key) {
    case "tpose":
      pose.stand = 1;
      pose.tpose = true;
      break;
    case "stand":
      pose.stand = 1;
      break;
    case "walk": {
      const cycles = time / cycleSeconds;
      pose.walking = true;
      pose.cycles = cycles;
      pose.stand = 1;
      pose.turn = 0.085 * Math.cos(cycles * Math.PI * 2);
      pose.shift = 0.024 * Math.sin(cycles * Math.PI * 2);
      pose.lean = 0.043;
      break;
    }
    case "sit": {
      pose.chair = true;
      const seconds = time % 5.8;
      const sit = envelope(seconds, 0.48, 2.12, 3.62, 5.36);
      const bend = envelope(seconds, 0.26, 1.21, 1.52, 2.48) + envelope(seconds, 3.24, 4.05, 4.3, 5.56);
      pose.stand = 1 - sit;
      pose.lean = 0.36 * bend + 0.045 * sit;
      pose.pitch = -0.14 * bend;
      pose.down = bend * 0.42;
      break;
    }
    case "turn":
      pose.yaw = 0.57 * (envelope(t, 0.1, 0.65, 0.91, 1.73) - envelope(t, 1.12, 1.93, 2.24, 2.94));
      pose.turn = pose.yaw * 0.17;
      break;
    case "read":
      pose.down = ease;
      pose.pitch = 0.35 * ease;
      pose.lean = 0.077 * ease;
      pose.yaw = 0.097 * ease * Math.sin(4 * t);
      break;
    case "bow":
      pose.pitch = 0.245 * envelope(t, 0.1, 0.93, 1.93, 2.79);
      pose.lean = (crew ? 0.1 : 0.23) * ease;
      pose.down = ease;
      break;
    case "explain":
      pose.yaw = -0.21 * ease;
      pose.turn = -0.06 * ease;
      pose.reach = ease * (0.84 + 0.16 * Math.cos(7 * t));
      break;
    case "raise":
      pose.raise = ease;
      pose.yaw = 0.14 * ease;
      pose.turn = 0.056 * ease;
      pose.shift = -0.009 * ease;
      break;
    case "cue":
      // 上げ下げの両端では cue はゼロになるが、両手は紙から離さない。
      pose.holdCard = true;
      pose.cue = ease;
      pose.pitch = 0.17 * ease;
      break;
    case "shift":
      pose.shift = 0.028 * ease;
      pose.turn = -0.085 * ease;
      pose.yaw = 0.25 * ease;
      break;
  }
  return pose;
}
