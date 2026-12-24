/**
 * Worker から続けて seconds 秒のあいだ何も届かなければ、giveUp を呼ぶ。
 * スクリプトや素材の読み込みが途中で止まると、Worker は答えもせず、失敗も知らせてこない。
 * Why not: 経過時間で決めると、シーンの組み立てで描画スレッドが塞がっていた間に届いた分まで捨ててしまう。
 * 1 秒ごとに数えれば、塞がっていた間は 1 回にしかならない
 */
export function watchWorker(seconds: number, giveUp: () => void) {
  let quiet = 0;
  const timer = setInterval(() => {
    if (++quiet === seconds) giveUp();
  }, 1000);
  return {
    /** 何か届いたら、数え直す */
    heard() {
      quiet = 0;
    },
    stop() {
      clearInterval(timer);
    },
  };
}
