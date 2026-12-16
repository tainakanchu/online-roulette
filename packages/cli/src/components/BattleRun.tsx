import { useEffect, useRef, useState } from "react";
import { Box, Text, useApp, useWindowSize } from "ink";
import { createBufferedCryptoRandom, findUniqueTop } from "@tainakanchu/roulette-core";
import { battleRows, createBattleCounter, suddenDeathDraw } from "../lib/battle.js";
import { colorForIndex } from "../lib/color.js";
import { formatNumber, maxDisplayWidth } from "../lib/text.js";

interface BattleRunProps {
  options: string[];
  draws: number;
  quickMode: boolean;
}

const FRAME_MS = 33;
const MS_PER_DRAW = 5;
/** 1 フレームで処理する抽選の上限（これを超える分は次のフレームへ回す＝画面は固まらない） */
const MAX_DRAWS_PER_FRAME = 500_000;
const COUNTDOWN_MS = 600;
const SUDDEN_DEATH_INTERVAL_MS = 500;

type Phase = "countdown" | "running" | "suddenDeath" | "done";

/** 抽選回数ぶんの演出時間（web 版と同じく 1 回 5ms、上限あり） */
export const battleDuration = (draws: number, quickMode: boolean): number =>
  Math.min(quickMode ? 2000 : 5000, draws * MS_PER_DRAW);

export const BattleRun = ({ options, draws, quickMode }: BattleRunProps) => {
  const { exit } = useApp();
  const { columns } = useWindowSize();
  const random = useRef(createBufferedCryptoRandom());
  const counter = useRef(createBattleCounter(options.length, draws, random.current));
  const [phase, setPhase] = useState<Phase>(quickMode ? "running" : "countdown");
  const [countdown, setCountdown] = useState(3);
  const [counts, setCounts] = useState<number[]>(() => new Array(options.length).fill(0));
  const [processed, setProcessed] = useState(0);
  const [suddenDeath, setSuddenDeath] = useState(0);
  const [winner, setWinner] = useState<number | null>(null);

  // カウントダウン 3 → 2 → 1 → GO!
  useEffect(() => {
    if (phase !== "countdown") return;
    const timer = setTimeout(() => {
      if (countdown > 0) setCountdown(c => c - 1);
      else setPhase("running");
    }, COUNTDOWN_MS);
    return () => clearTimeout(timer);
  }, [phase, countdown]);

  useEffect(() => {
    if (phase !== "running") return;
    const duration = battleDuration(draws, quickMode);
    const start = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const c = counter.current;
      const progress = duration === 0 ? 1 : Math.min(1, (Date.now() - start) / duration);
      const due = Math.floor(progress * c.total) - c.processed;
      c.advance(Math.min(due, MAX_DRAWS_PER_FRAME));
      setCounts([...c.counts]);
      setProcessed(c.processed);
      if (!c.done) {
        timer = setTimeout(tick, FRAME_MS);
        return;
      }
      const top = findUniqueTop(c.counts);
      if (top === null) {
        setPhase("suddenDeath");
      } else {
        setWinner(top);
        setPhase("done");
      }
    };
    tick();
    return () => clearTimeout(timer);
  }, [phase, draws, quickMode]);

  // 同数トップはサドンデス（1 回ずつゆっくり抽選）
  useEffect(() => {
    if (phase !== "suddenDeath") return;
    const timer = setTimeout(() => {
      const c = counter.current.counts;
      suddenDeathDraw(c, random.current);
      setCounts([...c]);
      setSuddenDeath(n => n + 1);
      const top = findUniqueTop(c);
      if (top !== null) {
        setWinner(top);
        setPhase("done");
      }
    }, SUDDEN_DEATH_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [phase, suddenDeath]);

  useEffect(() => {
    if (phase !== "done") return;
    const timer = setTimeout(() => exit(), 100);
    return () => clearTimeout(timer);
  }, [phase, exit]);

  // 名前・数値の幅を引いた残りを棒に使う
  const statsWidth = formatNumber(draws).length + 8;
  const barWidth = Math.max(10, Math.min(50, columns - maxDisplayWidth(options) - statsWidth - 12));
  const rows = battleRows(options, counts, barWidth);

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>
        {phase === "countdown"
          ? countdown > 0
            ? `⚔️  Battle starts in ${countdown}...`
            : "⚔️  GO!"
          : phase === "suddenDeath"
            ? `⚡ Sudden death! (${suddenDeath})`
            : phase === "done"
              ? "🎉 Result:"
              : "⚔️  Battle!"}
      </Text>
      <Text dimColor>
        Draws: {formatNumber(processed)} / {formatNumber(draws)}
        {suddenDeath > 0 ? ` + ${suddenDeath} sudden death` : ""}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {rows.map((row, i) => {
          const isWinner = i === winner;
          return (
            <Text key={i}>
              <Text color={isWinner ? "white" : "gray"}>{isWinner ? "▶ " : "  "}</Text>
              <Text bold={isWinner} inverse={isWinner} color={colorForIndex(i)}>
                {row.label}
              </Text>
              <Text> </Text>
              <Text color={colorForIndex(i)}>{row.bar}</Text>
              <Text dimColor> {row.stats}</Text>
            </Text>
          );
        })}
      </Box>
      {winner !== null && (
        <Box marginTop={1}>
          <Text dimColor>
            Winner:{" "}
            <Text bold color="white">
              {options[winner]}
            </Text>
          </Text>
        </Box>
      )}
    </Box>
  );
};
