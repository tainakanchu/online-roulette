import { useEffect, useState } from "react";
import { Box, Text, useApp } from "ink";
import {
  divideIntoGroups,
  shuffleArray,
  type GroupResult,
  type GroupingMethod,
} from "@tainakanchu/roulette-core";
import { colorForIndex, toTerminalColor } from "../lib/color.js";

interface GroupDivisionProps {
  options: string[];
  groupCount: number;
  theme: GroupingMethod;
  quickMode: boolean;
}

/** シャッフルの演出のあとに、core の divideIntoGroups で決めたグループを表示する */
export const GroupDivision = ({ options, groupCount, theme, quickMode }: GroupDivisionProps) => {
  const { exit } = useApp();
  // 結果は最初に決めておく（演出は見た目だけ）
  const [groups] = useState<GroupResult[]>(() => divideIntoGroups(options, groupCount, theme));
  const [current, setCurrent] = useState(options);
  const [step, setStep] = useState(0);
  const totalSteps = quickMode ? 8 : 20;
  const done = step >= totalSteps;

  useEffect(() => {
    if (done) {
      const timer = setTimeout(() => exit(), 100);
      return () => clearTimeout(timer);
    }
    const delay = quickMode ? 30 + step * 5 : 50 + step * 15;
    const timer = setTimeout(() => {
      setCurrent((prev) => shuffleArray(prev));
      setStep((s) => s + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [step, done, quickMode, exit]);

  if (!done) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Text>
          🔀 Dividing into {groupCount} groups... ({step}/{totalSteps})
        </Text>
        <Box marginTop={1} flexDirection="column">
          {current.map((option, i) => (
            <Text key={i} color={colorForIndex(i)}>
              {i + 1}. {option}
            </Text>
          ))}
        </Box>
      </Box>
    );
  }

  return <GroupList groups={groups} />;
};

export const GroupList = ({ groups }: { groups: GroupResult[] }) => (
  <Box flexDirection="column" marginTop={1}>
    <Text>🎉 Groups:</Text>
    <Box marginTop={1} flexDirection="row" flexWrap="wrap" columnGap={4}>
      {groups.map((group) => (
        <Box key={group.label} flexDirection="column" marginBottom={1}>
          <Text bold color={toTerminalColor(group.color)}>
            {group.label} ({group.items.length})
          </Text>
          {group.items.map((item, i) => (
            <Text key={i}> • {item}</Text>
          ))}
        </Box>
      ))}
    </Box>
  </Box>
);
