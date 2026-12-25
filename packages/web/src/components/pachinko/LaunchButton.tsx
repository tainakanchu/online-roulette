import { type FC, useRef } from "react";
import { useLaunchCharge } from "../ball-game/useLaunchCharge";

interface LaunchButtonProps {
  label: string;
  powerLabel: string;
  disabled: boolean;
  /** 押した瞬間（音を出す許可を得るため、操作の中で呼ぶ） */
  onPress: () => void;
  onCharge: (power: number) => void;
  onLaunch: (power: number) => void;
}

/** 長押しでためて離すと打ち出すボタン */
export const LaunchButton: FC<LaunchButtonProps> = ({ label, powerLabel, disabled, onPress, onCharge, onLaunch }) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { isCharging, handlers } = useLaunchCharge({
    disabled,
    onGesture: onPress,
    onCharge: power => {
      buttonRef.current?.style.setProperty("--power", power.toFixed(3));
      onCharge(power);
    },
    onLaunch,
  });

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`pachinko-launch${isCharging ? " is-charging" : ""}`}
      disabled={disabled}
      {...handlers}
    >
      <span className="pachinko-launch__gauge" aria-hidden="true" />
      <span className="pachinko-launch__label">{label}</span>
      <span className="pachinko-launch__power" aria-hidden="true">
        {powerLabel}
      </span>
    </button>
  );
};
