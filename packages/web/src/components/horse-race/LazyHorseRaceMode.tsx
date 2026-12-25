import { type ComponentProps, type FC, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { allowAnotherReload, reloadForStaleChunk } from "../../utils/preloadHorseRace";

type HorseRaceModeComponent = typeof import("./HorseRaceMode").HorseRaceMode;

/** 読み込み中と読み込み失敗は、シーンの読み込み中と同じ見た目で出す */
const StageNotice: FC<{ messageKey: "race.loading" | "race.loadError" }> = ({ messageKey }) => {
  const { t } = useTranslation();
  return (
    <div className="horse-race">
      <div className="race-stage-wrap">
        <div className="race-stage-loading">{t(messageKey)}</div>
      </div>
    </div>
  );
};

const LoadError = () => <StageNotice messageKey="race.loadError" />;

const load = (): Promise<HorseRaceModeComponent> => {
  // シーンのチャンクも開いた時点で確かめる（レース中には読み直さない）
  Promise.all([import("./scene/RaceScene"), import("./HorseRaceMode")]).then(allowAnotherReload, reloadForStaleChunk);
  return import("./HorseRaceMode")
    .then(({ HorseRaceMode }) => HorseRaceMode)
    .catch(error => {
      // 読み直す間は読み込み中のまま
      if (reloadForStaleChunk()) return new Promise<never>(() => {});
      console.error("Failed to load horse race mode", error);
      return LoadError;
    });
};

/**
 * 競馬モードを、チャンクを取ってから出す。
 * Why not: Suspense は読み込み中の表示を出すと、届いた後も最大 300ms は切り替えない
 */
export const LazyHorseRaceMode: FC<ComponentProps<HorseRaceModeComponent>> = props => {
  const [Mode, setMode] = useState<HorseRaceModeComponent | null>(null);
  useEffect(() => {
    let isMounted = true;
    void load().then(component => {
      if (isMounted) setMode(() => component);
    });
    return () => {
      isMounted = false;
    };
  }, []);
  return Mode ? <Mode {...props} /> : <StageNotice messageKey="race.loading" />;
};
