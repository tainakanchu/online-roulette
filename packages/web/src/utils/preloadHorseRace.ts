import { sculptHorseSkin } from "../components/horse-race/scene/horseSkinStore";

// 競馬モードは別チャンクなので、開きそうになった時点で先に取りに行く。

/** 開いた直後に要るモデル（パドックは course-extras の読み込みを待つ）。馬は Worker が自分で読む */
const FIRST_MODELS = ["paddock.glb", "paddock-groom.glb", "course-extras.glb"];
const RELOADED_KEY = "roulette-chunk-reload";

let started = false;

export const preloadHorseRace = () => {
  if (started) return;
  started = true;
  // 失敗はここでは扱わない。モードを開くときの読み込みがもう一度失敗して、そちらで扱う
  const ignore = () => {};
  import("../components/horse-race/HorseRaceMode").catch(ignore);
  import("../components/horse-race/scene/RaceScene").catch(ignore);
  // 使うのはレース後でも、開いている間に再デプロイがあるとサーバーから消えるので、ここで取っておく
  import("../components/horse-race/scene/newsStudio").catch(ignore);
  sculptHorseSkin().catch(ignore);
  import("../components/horse-race/scene/models")
    .then(({ loadModel }) => Promise.all(FIRST_MODELS.map(loadModel)))
    .catch(ignore);
  fetch(`${import.meta.env.BASE_URL}textures/race/daylight.hdr`)
    .then(response => response.blob())
    .catch(ignore);
};

/** ボタンに触れただけの段階の先読み。データ節約の設定では、押されるまで何も取らない */
export const preloadHorseRaceOnIntent = () => {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (!connection?.saveData) preloadHorseRace();
};

let reloading = false;

/**
 * 再デプロイで古いチャンクが消えたタブを読み直す。読み直しを始めたか、すでに始めていれば true。
 * 読み直しても足りないときに繰り返さないよう、チャンクがそろうまではタブごとに 1 回だけにする。
 * 記録できないときとオフラインでは読み直さない
 */
export const reloadForStaleChunk = () => {
  if (reloading) return true;
  try {
    if (!navigator.onLine || sessionStorage.getItem(RELOADED_KEY)) return false;
    sessionStorage.setItem(RELOADED_KEY, "1");
  } catch {
    return false;
  }
  reloading = true;
  window.location.reload();
  return true;
};

/** チャンクがそろったら呼ぶ。開いたままのタブでも、次の再デプロイでまた読み直せるようにする */
export const allowAnotherReload = () => {
  try {
    sessionStorage.removeItem(RELOADED_KEY);
  } catch {
    // 記録できないときは、読み直してもいない
  }
};
