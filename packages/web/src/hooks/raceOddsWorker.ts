import type { RunningStyle } from "@tainakanchu/roulette-core";

export type OddsInput = [strengths: number[], styles: RunningStyle[], target: number, trials: number];

/** 発走後、次走の新聞に必要な試行だけを描画スレッドから切り離す。 */
export function prepareOdds(input: OddsInput, receive: (values: number[]) => void) {
  let worker: Worker | undefined;
  const stop = () => worker?.terminate();
  try {
    worker = new Worker(new URL("./raceOdds.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<number[]>) => {
      stop();
      receive(data);
    };
    worker.onerror = worker.onmessageerror = stop;
    worker.postMessage(input);
  } catch {
    // Worker を起動できなくても確定時に通常の計算ができる。
    stop();
  }
  return stop;
}
