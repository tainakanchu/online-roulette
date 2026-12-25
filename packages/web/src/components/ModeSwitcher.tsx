import { type FC } from "react";
import { useTranslation } from "react-i18next";
import { preloadHorseRaceOnIntent } from "../utils/preloadHorseRace";

export type AppMode = "roulette" | "grouping" | "battle" | "horseRace";

interface ModeSwitcherProps {
  mode: AppMode;
  onChange: (mode: AppMode) => void;
  disabled?: boolean;
}

export const ModeSwitcher: FC<ModeSwitcherProps> = ({ mode, onChange, disabled = false }) => {
  const { t } = useTranslation();

  return (
    <div className="mode-switcher">
      <button
        type="button"
        className={`mode-switcher-tab ${mode === "roulette" ? "active" : ""}`}
        onClick={() => onChange("roulette")}
        disabled={disabled}
      >
        🎯 {t("mode.roulette")}
      </button>
      <button
        type="button"
        className={`mode-switcher-tab ${mode === "grouping" ? "active" : ""}`}
        onClick={() => onChange("grouping")}
        disabled={disabled}
      >
        👥 {t("mode.grouping")}
      </button>
      <button
        type="button"
        className={`mode-switcher-tab ${mode === "battle" ? "active" : ""}`}
        onClick={() => onChange("battle")}
        disabled={disabled}
      >
        ⚔️ {t("mode.battle")}
      </button>
      <button
        type="button"
        className={`mode-switcher-tab ${mode === "horseRace" ? "active" : ""}`}
        onClick={() => onChange("horseRace")}
        // 押せない間も、ポインターが通れば届く。ルーレットが回っている間に読み込むと、アニメーションが引っかかる
        onPointerEnter={disabled ? undefined : preloadHorseRaceOnIntent}
        onFocus={preloadHorseRaceOnIntent}
        disabled={disabled}
      >
        🏇 {t("mode.horseRace")}
      </button>
    </div>
  );
};
