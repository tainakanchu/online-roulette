import { useEffect } from "react";
import { Box, Text, useApp } from "ink";
import { colorForIndex } from "../lib/color.js";

interface ResultProps {
  result: string;
  options: string[];
}


export const Result = ({ result, options }: ResultProps) => {
  const { exit } = useApp();

  useEffect(() => {
    const timer = setTimeout(() => exit(), 100);
    return () => clearTimeout(timer);
  }, [exit]);

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>🎉 Result:</Text>
      <Box marginTop={1} flexDirection="column">
        {options.map((option, i) => {
          const isWinner = option === result;
          const ansiColor = colorForIndex(i);

          return (
            <Box key={i}>
              <Text color={isWinner ? "white" : "gray"}>
                {isWinner ? " ▶ " : "   "}
              </Text>
              <Text
                bold={isWinner}
                color={isWinner ? ansiColor : "gray"}
                inverse={isWinner}
              >
                {option}
              </Text>
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          Selected: <Text bold color="white">{result}</Text>
        </Text>
      </Box>
    </Box>
  );
};
