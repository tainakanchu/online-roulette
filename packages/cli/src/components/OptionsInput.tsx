import { useState } from "react";
import { Box, Text, useInput, usePaste } from "ink";
import { shuffleArray } from "@tainakanchu/roulette-core";
import { parseItemLines } from "../lib/input.js";

interface OptionsInputProps {
  /** 引数で渡された項目（足りないときに続きを入力してもらう） */
  initialItems?: string[];
  onSubmit: (options: string[]) => void;
  /** 決定に必要な最小の項目数 */
  minItems?: number;
  /** Enter で何をするか（例: "spin", "start the race"） */
  actionLabel?: string;
}

export const OptionsInput = ({
  initialItems = [],
  onSubmit,
  minItems = 2,
  actionLabel = "spin",
}: OptionsInputProps) => {
  const [items, setItems] = useState<string[]>(initialItems);
  const [current, setCurrent] = useState("");
  const required = Math.max(2, minItems);

  // 複数行の貼り付けは 1 行 1 項目。末尾が改行でなければ最後の行は入力中のまま残す
  const addLines = (text: string) => {
    const lines = parseItemLines(current + text);
    if (lines.length === 0) return;
    if (/[\r\n]$/.test(text)) {
      setItems((prev) => [...prev, ...lines]);
      setCurrent("");
    } else {
      setItems((prev) => [...prev, ...lines.slice(0, -1)]);
      setCurrent(lines[lines.length - 1]);
    }
  };

  usePaste(addLines);

  useInput((input, key) => {
    // 速い入力やブラケットペースト非対応の端末では、改行を含む文字列がまとめて届く
    if (input.length > 1 && /[\r\n]/.test(input)) {
      addLines(input);
      return;
    }

    if (key.return) {
      const value = current.trim();
      if (value) {
        setItems((prev) => [...prev, value]);
        setCurrent("");
      } else if (items.length >= required) {
        onSubmit(items);
      }
      return;
    }

    if (key.backspace || key.delete) {
      setCurrent((prev) => prev.slice(0, -1));
      return;
    }

    // 入力が空のときの S はシャッフル
    if ((input === "s" || input === "S") && current === "") {
      if (items.length >= 2) setItems((prev) => shuffleArray(prev));
      return;
    }

    if (key.ctrl || key.meta || key.escape || key.tab) return;
    if (input) setCurrent((prev) => prev + input);
  });

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>Enter options one by one, then press Enter on an empty line to {actionLabel}:</Text>
      <Text dimColor>(You can also paste multiple lines)</Text>
      <Box marginTop={1} flexDirection="column">
        {items.map((item, i) => (
          <Text key={i} color="green">
            {i + 1}. {item}
          </Text>
        ))}
        <Text>
          <Text color="yellow">{"> "}</Text>
          <Text>{current}</Text>
          <Text color="gray">█</Text>
        </Text>
      </Box>
      <Box marginTop={1}>
        {items.length < required ? (
          <Text dimColor>(At least {required} options required)</Text>
        ) : (
          <Text dimColor>(Enter to {actionLabel}, S to shuffle)</Text>
        )}
      </Box>
    </Box>
  );
};
