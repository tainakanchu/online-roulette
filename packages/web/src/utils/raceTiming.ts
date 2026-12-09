// レースを実際の走破タイムで再生するときの、時間に関わる決まり。
// 割合（先頭の進み具合 0..1）で決めると、長い距離ほど同じ演出が何倍も長く続いてしまうので、
// ゴールまでの残り距離（m）と実時間（秒）で決める。three.js に依存しないので、ここでテストする。

/** 着順掲示板を映している間、まだゴールしていない後続の馬を早送りする倍率（画面には映らない） */
export const POST_FINISH_FAST_FORWARD = 8;

/** 勝ち馬のゴールから、何があっても確定させるまでの時間（実時間の秒。念のための上限） */
export const MAX_POST_FINISH_SECONDS = 30;

/** 発走から入線までは実時間で進める。描画・物理演算の刻みとは独立させる。 */
export const liveRaceStep = (elapsedSeconds: number, showingBoard: boolean, allFinished: boolean) =>
  Math.max(0, elapsedSeconds) * (showingBoard && !allFinished ? POST_FINISH_FAST_FORWARD : 1);

/** ニュースの尺に入線後の2秒を含め、発走からの実時計をそのまま再生する。 */
export const replayStartTime = (finishTime: number, seconds: number, realRate: number) => {
  const tail = Math.min(2, Math.max(0, seconds) / 4);
  return Math.max(0, finishTime - Math.max(0, seconds - tail) * realRate);
};

/**
 * 録画のビットレート。長いレースでも、ファイルの大きさがおおよそ maxBytes に収まるように下げる
 * （チャンクをメモリにためるので、大きすぎるとスマホのブラウザが落ちる）
 */
export const recordingBitsPerSecond = (
  expectedSeconds: number,
  maxBitsPerSecond = 8_000_000,
  maxBytes = 90 * 1024 * 1024,
  minBitsPerSecond = 2_500_000
): number => {
  const budget = (maxBytes * 8) / Math.max(1, expectedSeconds);
  return Math.round(Math.max(minBitsPerSecond, Math.min(maxBitsPerSecond, budget)));
};
