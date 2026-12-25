import { type FC } from "react";
import { useTranslation } from "react-i18next";
import { preloadHorseRaceOnIntent } from "../utils/preloadHorseRace";

export type AppMode = "roulette" | "grouping" | "battle" | "horseRace" | "pachinko";

const TABS: readonly { mode: AppMode; icon: string }[] = [
  { mode: "roulette", icon: "🎯" },
  { mode: "grouping", icon: "👥" },
  { mode: "battle", icon: "⚔️" },
  { mode: "horseRace", icon: "🏇" },
  { mode: "pachinko", icon: "🎰" },
];

interface ModeSwitcherProps {
  mode: AppMode;
  onChange: (mode: AppMode) => void;
  disabled?: boolean;
}

export const ModeSwitcher: FC<ModeSwitcherProps> = ({ mode, onChange, disabled = false }) => {
  const { t } = useTranslation();

  return (
    <div className="mode-switcher">
      {TABS.map(tab => (
        <button
          key={tab.mode}
          type="button"
          className={`mode-switcher-tab ${mode === tab.mode ? "active" : ""}`}
          onClick={() => onChange(tab.mode)}
          // 押せない間も、ポインターが通れば届く。ルーレットが回っている間に読み込むと、アニメーションが引っかかる
          onPointerEnter={tab.mode === "horseRace" && !disabled ? preloadHorseRaceOnIntent : undefined}
          onFocus={tab.mode === "horseRace" ? preloadHorseRaceOnIntent : undefined}
          disabled={disabled}
          aria-pressed={mode === tab.mode}
        >
          <span className="mode-switcher-icon" aria-hidden="true">
            {tab.icon}
          </span>
          <span>{t(`mode.${tab.mode}`)}</span>
        </button>
      ))}
    </div>
  );
};
