import { MathUtils, type Vector3 } from "three";
import type { NewsSegment } from "../../../utils/raceNews";
import type { AnchorRole } from "./newsAnchors";
import { greetingSeconds } from "./newsCameras";
import { speechTrack } from "./newsSpeech";

const { smoothstep } = MathUtils;
const hold = (t: number, a: number, b: number, c: number, d: number) => smoothstep(t, a, b) * (1 - smoothstep(t, c, d));

/** 本番のカット内時刻から演技を引く。確認画面での手動操作や実測ダンスとは独立。 */
export function directSegment(segment: NewsSegment, caption?: string) {
  const { id, speaker } = segment;
  const closing = id === "closing";
  const line = caption?.trim();
  const speech = line ? speechTrack(line, closing ? greetingSeconds : segment.seconds) : undefined;

  return (role: AnchorRole, t: number, camera: Vector3) => {
    const main = role === "main";
    const speaking = role === speaker && (!closing || t < greetingSeconds);
    const comment = id === "comment";
    const introduction = id === "headline" && speaker === "main";
    const preview = id === "headline" && !speaker && !segment.script;
    const atCamera = !preview && segment.shot !== "blooper" && segment.shot !== "wall";
    const bow = closing ? smoothstep(t, greetingSeconds, greetingSeconds + 0.47) * (1 - smoothstep(t, 4.08, 4.67)) : 0;
    const listener = comment && !main;
    // 目が先に相手に移り、肩は首より遅れて動く。挨拶を映す直前に正面を向き直る。
    const turnAway: [number, number, number, number] = main ? [0.99, 1.52, 2.43, 3.1] : [0.018, 0.53, 2.55, 3.18];
    const turn = (time: number) => hold(time, ...turnAway);
    const other = comment ? turn(t) : 0;
    const facing = (main ? 0.827 : -0.769) * other;
    const look = comment ? (main ? 1.276 : -1.242) * turn(t + (main ? 0.075 : 0.127)) : 0;
    const shoulders = comment ? (main ? 0.265 : -0.262) * turn(t - 0.18) : 0;
    const notes = main && introduction ? hold(t, 2.28, 2.49, 2.6, 2.9) : 0;
    const checking = segment.shot === "wall" || (id === "opening" && !main);
    const paper = checking ? hold(t, 0.08, 0.46, 0.88, 1.295) : notes;
    const eyesOnPaper = checking
      ? hold(t, 0.04, 0.19, 0.987, 1.204)
      : main && introduction
        ? hold(t, 2.2, 2.29, 2.708, 2.891)
        : 0;
    const listeningNod = listener
      ? 0.058 * hold(t, 1.36, 1.54, 1.6, 1.93) + 0.024 * hold(t, 1.93, 2.05, 2.09, 2.31)
      : 0;
    const agree = listener ? 0.35 * hold(t, 1.25, 1.9, 2.51, 3.18) : 0;
    const closingSmile = closing && !main ? 0.23 * hold(t, 0.06, 0.62, 1.86, 2.29) : 0;
    // あいさつ冒頭の間で目を細め、次の文節で眉を上げる。
    // 音節ごとの開口量を眉に直結すると、母音の速さで顔全体が震える。
    const greeting = closing && !main;
    const pause = greeting ? hold(t, 0.293, 0.44, 0.479, 0.656) : 0;
    const stress = greeting ? hold(t, 0.553, 0.821, 0.998, 1.329) : 0;
    const finish = closing ? 0.039 * hold(t, 1.49, 1.73, 1.79, 1.99) : 0;
    const settle = speaking ? 0.027 * hold(t, 0.093, 0.28, 0.31, 0.61) : 0;
    const rhythm = main ? t : t + 0.76;
    const prompter =
      atCamera && speaking
        ? 0.013 * hold(rhythm, 0.37, 0.46, 0.78, 0.84) -
          0.014 * hold(rhythm, 1.14, 1.22, 1.51, 1.59) +
          0.011 * hold(rhythm, 3.53, 3.62, 3.87, 3.93)
        : 0;
    const returning = main ? 0.004 : -0.009;
    const pitch = finish + settle + listeningNod + 0.176 * paper + (main ? 0.016 : -0.034) * other;
    const soft = 1 - 0.74 * bow;
    return {
      camera: atCamera ? camera : null,
      voice: speaking ? speech?.(t) : undefined,
      yaw: facing + returning * soft,
      roll: (main ? -0.012 : 0.014) * soft + (listener ? 0.033 : -0.019) * other,
      pitch: pitch + 0.045 * pause - 0.01 * stress,
      pause,
      stress,
      turn: shoulders,
      lean: 0.026 * paper + 0.3 * listeningNod + 0.019 * other,
      gazeYaw: look + prompter,
      gazeDown: 0.327 * eyesOnPaper + 0.17 * bow + ((main ? 0.002 : -0.031) - listeningNod) * other,
      lookAway: Math.max(other, eyesOnPaper, bow),
      smile: (agree + closingSmile) * soft,
      soften: bow,
      reading: paper,
    };
  };
}

export type Direction = ReturnType<ReturnType<typeof directSegment>>;
