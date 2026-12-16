import { useState, useEffect, useRef } from "react";
import { Box, Text } from "ink";
import { shuffleArray } from "@tainakanchu/roulette-core";
import { colorForIndex } from "../lib/color.js";

interface ShuffleAnimationProps {
  options: string[];
  shuffleCount: number;
  onComplete: (shuffled: string[]) => void;
}

export const ShuffleAnimation = ({ options, shuffleCount, onComplete }: ShuffleAnimationProps) => {
  const [current, setCurrent] = useState<string[]>(options);
  const [step, setStep] = useState(0);
  const completeCalled = useRef(false);
  const totalSteps = shuffleCount * 5;

  useEffect(() => {
    if (step >= totalSteps) {
      if (!completeCalled.current) {
        completeCalled.current = true;
        setTimeout(() => onComplete(current), 300);
      }
      return;
    }

    const timer = setTimeout(
      () => {
        setCurrent(prev => {
          const next = shuffleArray(prev);
          setStep(s => s + 1);
          return next;
        });
      },
      50 + step * 10
    );

    return () => clearTimeout(timer);
  }, [step, totalSteps, onComplete, current]);

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>
        🔀 Shuffling... ({step}/{totalSteps})
      </Text>
      <Box marginTop={1} flexDirection="column">
        {current.map((option, i) => {
          return (
            <Text key={i} color={colorForIndex(i)}>
              {i + 1}. {option}
            </Text>
          );
        })}
      </Box>
    </Box>
  );
};
