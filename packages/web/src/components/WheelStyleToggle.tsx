import type { FC } from "react";
import { useTranslation } from "react-i18next";
import { WHEEL_STYLES, type WheelStyle } from "../utils/wheelStyle";

interface WheelStyleToggleProps {
  value: WheelStyle;
  onChange: (style: WheelStyle) => void;
  disabled?: boolean;
}

// 見た目はセグメントボタンだが、矢印キーでの移動と読み上げをブラウザに任せるため中身はラジオボタンにする
export const WheelStyleToggle: FC<WheelStyleToggleProps> = ({ value, onChange, disabled = false }) => {
  const { t } = useTranslation();

  return (
    <fieldset className="wheel-style-toggle" disabled={disabled}>
      <legend className="wheel-style-legend">{t("wheelStyle.label")}</legend>
      {WHEEL_STYLES.map(style => (
        <label key={style} className="wheel-style-option">
          <input
            type="radio"
            name="wheel-style"
            className="wheel-style-input"
            value={style}
            checked={value === style}
            onChange={() => onChange(style)}
          />
          <span className="wheel-style-text">{t(`wheelStyle.${style}`)}</span>
        </label>
      ))}
    </fieldset>
  );
};
