import { useState, useCallback, useMemo } from "react";
import { Box, Text } from "ink";
import { OptionsInput } from "./components/OptionsInput.js";
import { ConfirmSpin } from "./components/ConfirmSpin.js";
import { ShuffleAnimation } from "./components/ShuffleAnimation.js";
import { RouletteSpinner } from "./components/RouletteSpinner.js";
import { Result } from "./components/Result.js";
import { GroupDivision } from "./components/GroupDivision.js";
import { BattleRun } from "./components/BattleRun.js";
import { HorseRace, RaceCard } from "./components/HorseRace.js";
import {
  groupCountFor,
  limitHorses,
  minItemsFor,
  type Mode,
  type Settings,
} from "./lib/config.js";
import { buildRaceField } from "./lib/race.js";

type Phase = "input" | "confirm" | "shuffling" | "running" | "result";

const TITLES: Record<Mode, string> = {
  roulette: "🎯 Lucky Roulette",
  group: "👥 Group Maker",
  battle: "⚔️  Roulette Battle",
  race: "🏇 Roulette Derby",
};

const ACTION_LABELS: Record<Mode, string> = {
  roulette: "spin",
  group: "divide",
  battle: "start the battle",
  race: "start the race",
};

interface AppProps {
  mode: Mode;
  options: string[];
  settings: Settings;
}

export const App = ({ mode, options: initialOptions, settings }: AppProps) => {
  const { quick: quickMode, shuffle, shuffleCount } = settings;
  const minItems = Math.max(2, minItemsFor(mode, settings));
  const needsInput = initialOptions.length < minItems;
  const initialPhase: Phase = needsInput ? "input" : shuffle ? "shuffling" : "confirm";
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [options, setOptions] = useState<string[]>(initialOptions);
  const [result, setResult] = useState("");

  const handleOptionsSubmit = (submitted: string[]) => {
    setOptions(submitted);
    setPhase(shuffle ? "shuffling" : "confirm");
  };

  const handleConfirmShuffle = useCallback((shuffled: string[]) => {
    setOptions(shuffled);
  }, []);

  const handleConfirmStart = useCallback(() => {
    setPhase("running");
  }, []);

  const handleShuffleComplete = useCallback((shuffled: string[]) => {
    setOptions(shuffled);
    setPhase("confirm");
  }, []);

  const handleSpinComplete = (selected: string) => {
    setResult(selected);
    setPhase("result");
  };

  // 競馬の出走表（オッズの見積もりに少し時間がかかるので、並びが変わったときだけ作り直す）
  const { names: raceNames, overflow: raceOverflow } = limitHorses(options);
  const raceKey = raceNames.join("\u0000");
  const raceField = useMemo(
    () => (mode === "race" && phase !== "input" ? buildRaceField(raceNames, settings.distance) : []),
    // raceKey は raceNames を表す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, phase === "input", raceKey, settings.distance]
  );

  return (
    <Box flexDirection="column" padding={1}>
      <Text bold color="cyan">
        {TITLES[mode]}
      </Text>
      <Text dimColor>─────────────────</Text>

      {phase === "input" && (
        <OptionsInput
          initialItems={initialOptions}
          onSubmit={handleOptionsSubmit}
          minItems={minItems}
          actionLabel={ACTION_LABELS[mode]}
        />
      )}

      {phase === "confirm" && (
        <ConfirmSpin
          options={options}
          onShuffle={handleConfirmShuffle}
          onSpin={handleConfirmStart}
          actionLabel={ACTION_LABELS[mode]}
          renderOptions={
            mode === "race"
              ? () => (
                  <RaceCard field={raceField} distance={settings.distance} overflow={raceOverflow} />
                )
              : undefined
          }
        />
      )}

      {phase === "shuffling" && (
        <ShuffleAnimation
          options={options}
          shuffleCount={shuffleCount}
          onComplete={handleShuffleComplete}
        />
      )}

      {phase === "running" && mode === "roulette" && (
        <RouletteSpinner options={options} quickMode={quickMode} onComplete={handleSpinComplete} />
      )}

      {phase === "running" && mode === "group" && (
        <GroupDivision
          options={options}
          groupCount={groupCountFor(options.length, settings)}
          theme={settings.theme}
          quickMode={quickMode}
        />
      )}

      {phase === "running" && mode === "battle" && (
        <BattleRun options={options} draws={settings.draws} quickMode={quickMode} />
      )}

      {phase === "running" && mode === "race" && (
        <HorseRace field={raceField} distance={settings.distance} quickMode={quickMode} />
      )}

      {phase === "result" && <Result result={result} options={options} />}
    </Box>
  );
};
