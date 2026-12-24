import { type FC } from "react";
import { useTranslation } from "react-i18next";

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
