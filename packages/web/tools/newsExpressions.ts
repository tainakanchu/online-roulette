import { MathUtils } from "three";
import { blinkWeight, type Articulation } from "../src/components/horse-race/scene/newsHead";

interface Expression extends Articulation {
  jaw?: number;
  smile?: number;
}

const soft = { smile: 0.48, cheek: 0.33, brows: 0.09 };
const smile = { jaw: 0.39, smile: 0.87, reveal: 0.67, cheek: 0.81, brows: 0.14, tighten: 0.1 };
const laugh = { jaw: 0.71, smile: 1, cheek: 1, reveal: 0.83, brows: 0.05, tighten: 0.51 };
const focus = { brows: -0.91, tighten: 0.66 };
const surprise = { jaw: 0.52, lips: 0.38, brows: 1, alert: 0.94 };
const concern = { concern: 0.94, brows: -0.27, tighten: 0.17 };
const open = { jaw: 0.76, lips: 0.06, brows: 0.31 };
const wide = { jaw: 0.36, lips: -0.86, brows: 0.19 };
const round = { jaw: 0.21, lips: 0.97 };
const poses: Record<string, Expression> = {
  neutral: {},
  soft,
  smile,
  laugh,
  focus,
  surprise,
  concern,
  brow: { brows: 0.98, alert: 0.37 },
  open,
  wide,
  round,
};

// 目元は少し早く反応し、発声で笑っている間は口角を緩める。
// 発音ごとに感情を立て直すと、口が閉じるたび頬まで落ちる。
const sequence: [number, Expression][] = [
  [0, {}],
  [0.32, {}],
  [0.86, soft],
  [1.18, soft],
  [1.65, smile],
  [2.03, smile],
  [2.38, laugh],
  [2.58, { ...laugh, jaw: 0.39, tighten: 0.48 }],
  [2.76, { ...laugh, jaw: 0.61 }],
  [3.19, soft],
  [3.53, {}],
  [3.9, focus],
  [4.25, focus],
  [4.63, concern],
  [4.98, concern],
  [5.23, surprise],
  [5.56, { ...surprise, jaw: 0.33, brows: 0.71, alert: 0.67 }],
  [5.94, {}],
  [6.18, open],
  [6.36, { jaw: 0.1, brows: 0.25 }],
  [6.53, wide],
  [6.69, { jaw: 0.12, lips: -0.41 }],
  [6.87, round],
  [7.06, { lips: 0.3 }],
  [7.25, { jaw: 0.54, smile: 0.47, cheek: 0.57, lips: -0.48, brows: 0.29 }],
  [7.44, { smile: 0.43, cheek: 0.48 }],
  [7.62, { ...soft, jaw: 0.61, lips: 0.43 }],
  [7.84, soft],
  [8.22, smile],
  [8.52, soft],
  [9, {}],
];
export const reelSeconds = sequence[sequence.length - 1][0];
const { clamp, lerp, smoothstep, euclideanModulo } = MathUtils;

function transition(t: number) {
  const end = sequence.findIndex(([time]) => time > t);
  const [a, from] = sequence[end - 1],
    [b, to] = sequence[end];
  const ratio = smoothstep(t, a, b);
  return (part: keyof Expression) => lerp(from[part] ?? 0, to[part] ?? 0, ratio);
}

export function sampleExpression(choice: string, seconds: number, intensity = 1, blink = false) {
  const reel = choice === "reel";
  const time = euclideanModulo(seconds, reelSeconds);
  const strength = clamp(intensity, 0, 1);
  const pose = poses[choice] ?? {};
  const fixed = (part: keyof Expression) => pose[part] ?? 0;
  const mouth = reel ? transition(time) : fixed;
  const eyes = reel ? transition(Math.min(time + 0.068, reelSeconds - 0.0001)) : fixed;
  const closure = reel ? Math.max(...[1.24, 3.36, 5.78, 7.72].map(at => blinkWeight(time - at))) : Number(blink);
  return {
    jaw: strength * mouth("jaw"),
    smile: strength * mouth("smile"),
    closure,
    articulation: {
      lips: strength * mouth("lips"),
      reveal: strength * mouth("reveal"),
      concern: strength * mouth("concern"),
      brows: strength * eyes("brows"),
      cheek: strength * eyes("cheek"),
      tighten: strength * eyes("tighten"),
      alert: strength * eyes("alert"),
    },
  };
}
