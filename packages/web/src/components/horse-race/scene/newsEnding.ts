import type { Choreography } from "./newsDance";

export async function loadChoreography(): Promise<Choreography> {
  const response = await fetch(import.meta.env.BASE_URL + "models/news/dance.json");
  if (!response.ok) throw new Error("dance.json: " + response.status);
  const data: Choreography = await response.json();
  // 一部だけ欠けたモーションで放送が途中停止しないよう、カメラと3人分を入口で検査する。
  const complete = (values: number[], length: number) =>
    Array.isArray(values) && values.length >= length && values.every(Number.isFinite);
  const usable =
    Number.isFinite(data.fps) &&
    data.fps > 0 &&
    Array.isArray(data.tracks) &&
    data.tracks.length > 0 &&
    data.tracks.length === data.details?.length &&
    data.tracks.every(
      (frame, i) =>
        complete(frame[0], 3) &&
        frame[0][2] > 0 &&
        [1, 2, 3].every(j => complete(frame[j], 29) && complete(data.details[i][j - 1], 24))
    );
  if (!usable) throw new Error("Incomplete news choreography");
  return data;
}

// 抽選は放送ごとに一度だけ。読み込みを待って冒頭の映像を止めず、締めに
// 間に合わない場合は通常の尺で終了する。次の放送とは結果を共有しない。
export function planNewsEnding(draw = Math.random(), load = loadChoreography) {
  const selected = draw < 1 / 3;
  let score: Choreography | undefined;
  if (selected) {
    void load()
      .then(data => {
        score = data;
      })
      .catch(error => {
        console.warn("Failed to load news choreography", error);
      });
  }
  return () => score;
}
