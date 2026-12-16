import type { ReactNode } from "react";
import { Box, Text, useInput } from "ink";
import { shuffleArray } from "@tainakanchu/roulette-core";
import { colorForIndex } from "../lib/color.js";

interface ConfirmSpinProps {
  options: string[];
  onShuffle: (shuffled: string[]) => void;
  onSpin: () => void;
  /** Enter で何をするか（例: "spin", "start the race"） */
  actionLabel?: string;
  /** 一覧の代わりに表示するもの（競馬の出走表など） */
  renderOptions?: (options: string[]) => ReactNode;
}

export const ConfirmSpin = ({
  options,
  onShuffle,
  onSpin,
  actionLabel = "spin",
  renderOptions,
}: ConfirmSpinProps) => {
  useInput((input, key) => {
    if (input === "s" || input === "S") {
      onShuffle(shuffleArray(options));
      return;
    }
    if (key.return) onSpin();
  });

  return (
    <Box flexDirection="column" marginTop={1}>
      {renderOptions ? (
        renderOptions(options)
      ) : (
        <Box flexDirection="column">
          {options.map((option, i) => (
            <Text key={i} color={colorForIndex(i)}>
              {i + 1}. {option}
            </Text>
          ))}
        </Box>
      )}
      <Box marginTop={1}>
        <Text dimColor>(Enter to {actionLabel}, S to shuffle)</Text>
      </Box>
    </Box>
  );
};
