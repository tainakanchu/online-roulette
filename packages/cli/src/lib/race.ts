import {
  COLORS,
  computeRating,
  estimateWinProbabilities,
  marksFromProbabilities,
  oddsFromProbability,
  popularityRanks,
  raceTarget,
  runningPositionAt,
  runningStyleFor,
  simulateHorseRace,
  strengthFromRating,
  winnerTime,
  type RaceSimulation,
  type RunningStyle,
} from "@tainakanchu/roulette-core";
import { maxDisplayWidth, ordinal, padEndDisplay, padStartDisplay } from "./text.js";

export const STYLE_LABELS: Record<RunningStyle, string> = {
  front: "Front",
  stalker: "Stalker",
  closer: "Closer",
  deep: "Deep closer",
};

/** 脚質の列の幅 */
export const STYLE_WIDTH = Math.max(...Object.values(STYLE_LABELS).map((label) => label.length));

export interface RaceEntry {
  index: number;
  number: number;
  name: string;
  color: string;
  style: RunningStyle;
  rating: number;
  strength: number;
  probability: number;
  odds: number;
  mark: string;
  popularity: number;
}

/**
 * 出走表を作る。CLI には近走成績や GitHub の調教データがないので能力値は全頭同じ（70）で、
 * 違いは馬名で決まる脚質だけ。オッズはそれをモンテカルロで見積もったもの。
 */
export const buildRaceField = (
  names: string[],
  distance: number,
  trials = names.length > 10 ? 500 : 900
): RaceEntry[] => {
  const rating = computeRating(null, null);
  const strength = strengthFromRating(rating);
  const styles = names.map((name) => runningStyleFor(name));
  const probabilities = estimateWinProbabilities(
    names.map(() => strength),
    styles,
    raceTarget(distance),
    trials
  );
  const marks = marksFromProbabilities(probabilities);
  const ranks = popularityRanks(probabilities);
  return names.map((name, index) => ({
    index,
    number: index + 1,
    name,
    color: COLORS[index % COLORS.length],
    style: styles[index],
    rating,
    strength,
    probability: probabilities[index] ?? 0,
    odds: oddsFromProbability(probabilities[index] ?? 0),
    mark: marks[index] ?? "",
    popularity: ranks[index] ?? 0,
  }));
};

/** レースを 1 回走らせる（勝ち馬・着順は core の simulateHorseRace の結果そのまま） */
export const runRace = (
  field: RaceEntry[],
  distance: number,
  random?: () => number
): RaceSimulation =>
  simulateHorseRace({
    strengths: field.map((e) => e.strength),
    styles: field.map((e) => e.style),
    target: raceTarget(distance),
    random,
  });

/** 出走表の各行 */
export const formatRaceCard = (field: RaceEntry[]): string[] => {
  const nameWidth = Math.max(4, maxDisplayWidth(field.map((e) => e.name)));
  const header = `No  Mk  ${padEndDisplay("Name", nameWidth)}  ${padEndDisplay("Style", STYLE_WIDTH)}   Odds  Pop`;
  return [
    header,
    ...field.map(
      (e) =>
        `${padStartDisplay(String(e.number), 2)}  ${padEndDisplay(e.mark, 2)}  ${padEndDisplay(e.name, nameWidth)}  ${padEndDisplay(STYLE_LABELS[e.style], STYLE_WIDTH)}  ${padStartDisplay(e.odds.toFixed(1), 5)}  ${padStartDisplay(String(e.popularity), 3)}`
    ),
  ];
};

/** 着順の各行 */
export const formatRaceResult = (field: RaceEntry[], race: RaceSimulation): string[] => {
  const nameWidth = maxDisplayWidth(field.map((e) => e.name));
  return race.order.map((horse, rank) => {
    const e = field[horse];
    return `${padStartDisplay(ordinal(rank + 1), 4)}  ${padStartDisplay(String(e.number), 2)}  ${padEndDisplay(e.name, nameWidth)}  ${padStartDisplay(e.odds.toFixed(1), 5)}x  (${ordinal(e.popularity)} favorite)`;
  });
};

/** 非対話モードの競馬の出力 */
export const formatRace = (
  field: RaceEntry[],
  race: RaceSimulation,
  distance: number,
  overflow = 0
): string => {
  const lines = [`Horse race: ${distance}m, ${field.length} runners`];
  if (overflow > 0) lines.push(`(${overflow} entr${overflow === 1 ? "y" : "ies"} over the limit did not run)`);
  lines.push("", ...formatRaceCard(field), "", "Result:", ...formatRaceResult(field, race));
  lines.push("", `Winner: ${field[race.winner]?.name ?? "-"}`);
  return lines.join("\n");
};

/** 勝ち馬のゴール時刻（アニメーションではここで先頭がゴール板に届く） */
export const raceFinishTime = (race: RaceSimulation): number => winnerTime(race);

/** 後続の入線を待つ上限（勝ち馬のゴール時刻に対する倍率） */
export const MAX_TAIL_FACTOR = 1.3;

/**
 * 時刻 t での各馬の進み具合（0..1）。
 * 端末の 1 文字は粗いので、馬群を詰めすぎない runningPositionAt を使う。
 * 勝ち馬は winnerTime でちょうど 1 になり、各時刻の並びは抽選の結果どおり。
 */
export const progressAt = (race: RaceSimulation, t: number): number[] =>
  race.samples.map((_, horse) =>
    Math.min(1, Math.max(0, runningPositionAt(race, horse, t) / race.target))
  );

/** アニメーションを止める時刻か（全馬が入線したか、待つ上限を過ぎた） */
export const raceAnimationDone = (race: RaceSimulation, t: number): boolean =>
  t >= raceFinishTime(race) * MAX_TAIL_FACTOR || progressAt(race, t).every((p) => p >= 1);

/** 時刻 t での並び（先頭から馬 index）。入線した馬は着順どおり */
export const runningOrderAt = (race: RaceSimulation, t: number): number[] => {
  const progress = progressAt(race, t);
  const place = new Map(race.order.map((horse, rank) => [horse, rank]));
  return progress
    .map((_, i) => i)
    .sort((a, b) => {
      const fa = progress[a] >= 1;
      const fb = progress[b] >= 1;
      if (fa && fb) return (place.get(a) ?? 0) - (place.get(b) ?? 0);
      if (fa !== fb) return fa ? -1 : 1;
      return progress[b] - progress[a] || a - b;
    });
};

/**
 * コース 1 本分の文字数の割り当て。馬（表示幅 horseWidth）を進み具合に応じて置く。
 * 返り値は馬より前（走ってきた側）と後ろの文字数。
 */
export const laneLayout = (
  progress: number,
  width: number,
  horseWidth = 2
): { before: number; after: number } => {
  const room = Math.max(0, width - horseWidth);
  const before = Math.round(Math.min(1, Math.max(0, progress)) * room);
  return { before, after: room - before };
};
