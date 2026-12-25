import type { FC } from "react";
import { useTranslation } from "react-i18next";
import { WHEEL_STYLES, type WheelStyle } from "../utils/wheelStyle";
import { ChoiceToggle } from "./ball-game/ChoiceToggle";

interface WheelStyleToggleProps {
  value: WheelStyle;
  onChange: (style: WheelStyle) => void;
  disabled?: boolean;
}

export const WheelStyleToggle: FC<WheelStyleToggleProps> = ({ value, onChange, disabled = false }) => {
  const { t } = useTranslation();

  return (
    <ChoiceToggle
      size="large"
      label={t("wheelStyle.label")}
      choices={WHEEL_STYLES}
      value={value}
      textOf={style => t(`wheelStyle.${style}`)}
      onChange={onChange}
      disabled={disabled}
    />
  );
};
