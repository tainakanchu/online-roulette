import { estimateWinProbabilities } from "@tainakanchu/roulette-core";
import type { OddsInput } from "./raceOddsWorker";

self.onmessage = ({ data }: MessageEvent<OddsInput>) => {
  self.postMessage(estimateWinProbabilities(...data));
};
