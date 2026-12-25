import { useId } from "react";

interface ChoiceToggleProps<T extends string> {
  label: string;
  choices: readonly T[];
  value: T;
  textOf: (choice: T) => string;
  onChange: (choice: T) => void;
  disabled: boolean;
  /** large: ひとまわり大きくし、見出しは読み上げにだけ使う */
  size?: "small" | "large";
}

// 見た目はセグメントボタンだが、矢印キーでの移動と読み上げをブラウザに任せるため中身はラジオボタンにする
export const ChoiceToggle = <T extends string>({
  label,
  choices,
  value,
  textOf,
  onChange,
  disabled,
  size = "small",
}: ChoiceToggleProps<T>) => {
  const id = useId();
  return (
    <fieldset className={`choice-toggle choice-toggle--${size}`} disabled={disabled} aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="choice-toggle-label">
        {label}
      </span>
      <div className="choice-toggle-options">
        {choices.map(choice => (
          <label key={choice} className="choice-toggle-option">
            <input
              type="radio"
              name={id}
              className="choice-toggle-input"
              value={choice}
              checked={value === choice}
              onChange={() => onChange(choice)}
            />
            <span className="choice-toggle-text">{textOf(choice)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
};
