import { useEffect, useState } from "react";
import { Box, Text, useApp, useWindowSize } from "ink";
import type { RaceSimulation } from "@tainakanchu/roulette-core";
import { toTerminalColor } from "../lib/color.js";
import {
  STYLE_LABELS,
  STYLE_WIDTH,
  laneLayout,
  progressAt,
  raceAnimationDone,
  raceFinishTime,
  runRace,
  runningOrderAt,
  type RaceEntry,
} from "../lib/race.js";
import { maxDisplayWidth, padEndDisplay, padStartDisplay } from "../lib/text.js";

const FRAME_MS = 50;
const HORSE = "🏇";
const HORSE_WIDTH = 2;

interface HorseRaceProps {
  field: RaceEntry[];
  distance: number;
  quickMode: boolean;
}

/** 出走表（発走前の確認画面に出す） */
export const RaceCard = ({
  field,
  distance,
  overflow = 0,
}: {
  field: RaceEntry[];
  distance: number;
  overflow?: number;
}) => {
  const nameWidth = Math.max(4, maxDisplayWidth(field.map(e => e.name)));
  return (
    <Box flexDirection="column">
      <Text bold>
        🏇 {distance}m · {field.length} runners
      </Text>
      {overflow > 0 && (
        <Text color="yellow">
          ({overflow} entr{overflow === 1 ? "y" : "ies"} over the limit of {field.length} will not run)
        </Text>
      )}
      <Text
        dimColor
      >{`No  Mk  ${padEndDisplay("Name", nameWidth)}  ${padEndDisplay("Style", STYLE_WIDTH)}   Odds  Pop`}</Text>
      {field.map(e => (
        <Text key={e.index}>
          <Text>{padStartDisplay(String(e.number), 2)} </Text>
          <Text color="red">{padEndDisplay(e.mark, 2)}</Text>
          <Text> </Text>
          <Text color={toTerminalColor(e.color)}>{padEndDisplay(e.name, nameWidth)}</Text>
          <Text dimColor> {padEndDisplay(STYLE_LABELS[e.style], STYLE_WIDTH)}</Text>
          <Text> {padStartDisplay(e.odds.toFixed(1), 5)}</Text>
          <Text dimColor> {padStartDisplay(String(e.popularity), 3)}</Text>
        </Text>
      ))}
    </Box>
  );
};

/** core の simulateHorseRace の記録を時間どおりに再生する。勝ち馬・着順は記録のまま */
export const HorseRace = ({ field, distance, quickMode }: HorseRaceProps) => {
  const { exit } = useApp();
  const { columns } = useWindowSize();
  const [race] = useState<RaceSimulation>(() => runRace(field, distance));
  const [t, setT] = useState(0);
  const [finished, setFinished] = useState(false);
  const finishT = raceFinishTime(race);

  // 勝ち馬が duration ミリ秒でゴールする速さで再生し、後続の入線まで続ける
  useEffect(() => {
    const duration = quickMode ? 3500 : 9000;
    const start = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const next = ((Date.now() - start) / duration) * finishT;
      setT(next);
      if (raceAnimationDone(race, next)) setFinished(true);
      else timer = setTimeout(tick, FRAME_MS);
    };
    tick();
    return () => clearTimeout(timer);
  }, [race, finishT, quickMode]);

  useEffect(() => {
    if (!finished) return;
    const timer = setTimeout(() => exit(), 100);
    return () => clearTimeout(timer);
  }, [finished, exit]);

  const nameWidth = maxDisplayWidth(field.map(e => e.name));
  const laneWidth = Math.max(10, Math.min(60, columns - nameWidth - 14));
  const progress = progressAt(race, t);
  const order = runningOrderAt(race, t);
  const rankOf = new Map(order.map((horse, rank) => [horse, rank + 1]));
  const leader = field[order[0]];
  const winnerDecided = t >= finishT;

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>
        {winnerDecided ? "🏁 Finish!" : "🏇 And they're off!"}{" "}
        <Text dimColor>
          {Math.round(Math.min(1, progress[race.winner] ?? 0) * distance)}m / {distance}m
        </Text>
      </Text>
      <Box marginTop={1} flexDirection="column">
        {field.map((e, i) => {
          const { before, after } = laneLayout(progress[i], laneWidth, HORSE_WIDTH);
          return (
            <Text key={e.index}>
              <Text dimColor>{padStartDisplay(String(rankOf.get(i) ?? ""), 2)} </Text>
              <Text color={toTerminalColor(e.color)}>
                {padStartDisplay(String(e.number), 2)} {padEndDisplay(e.name, nameWidth)}
              </Text>
              <Text dimColor> |{"·".repeat(before)}</Text>
              <Text>{HORSE}</Text>
              <Text>{" ".repeat(after)}</Text>
              <Text color="red">|</Text>
            </Text>
          );
        })}
      </Box>
      <Box marginTop={1} flexDirection="column">
        {!finished ? (
          <Text dimColor>
            Leader: <Text bold>{leader?.name}</Text>
          </Text>
        ) : (
          <>
            <Text>🎉 Result:</Text>
            {race.order.slice(0, 3).map((horse, rank) => (
              <Text key={horse} bold={rank === 0} color={rank === 0 ? "yellow" : undefined}>
                {["🥇", "🥈", "🥉"][rank]} {field[horse].number} {field[horse].name}{" "}
                <Text dimColor>({field[horse].odds.toFixed(1)}x)</Text>
              </Text>
            ))}
            {race.order.length > 3 && (
              <Text dimColor>
                {race.order
                  .slice(3)
                  .map((horse, k) => `${k + 4}. ${field[horse].name}`)
                  .join("  ")}
              </Text>
            )}
            <Box marginTop={1}>
              <Text dimColor>
                Winner:{" "}
                <Text bold color="white">
                  {field[race.winner]?.name}
                </Text>
              </Text>
            </Box>
          </>
        )}
      </Box>
    </Box>
  );
};
