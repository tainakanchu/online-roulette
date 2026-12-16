import {
  createBufferedCryptoRandom,
  drawBattleSequence,
  findUniqueTop,
  tallyBattle,
} from "@tainakanchu/roulette-core";
import { formatNumber, formatPercent, maxDisplayWidth, padEndDisplay, padStartDisplay, renderBar } from "./text.js";

/** 1 回にまとめて抽選する最大数（配列の確保をこの大きさに抑える） */
export const BATTLE_CHUNK_SIZE = 100_000;

export interface BattleCounter {
  readonly counts: number[];
  readonly processed: number;
  readonly total: number;
  readonly done: boolean;
  /** 最大 maxDraws 回だけ抽選を進め、実際に進めた回数を返す */
  advance: (maxDraws: number) => number;
}

/**
 * drawCount 回の抽選を少しずつ進めるカウンター。
 * 全抽選を 1 つの配列にしないので、回数が多くてもメモリを食わず、途中で画面を更新できる。
 */
export const createBattleCounter = (
  optionCount: number,
  drawCount: number,
  random: () => number = createBufferedCryptoRandom()
): BattleCounter => {
  const counts = new Array<number>(optionCount).fill(0);
  let processed = 0;
  return {
    counts,
    get processed() {
      return processed;
    },
    total: drawCount,
    get done() {
      return processed >= drawCount;
    },
    advance(maxDraws: number) {
      let remaining = Math.min(Math.max(0, Math.floor(maxDraws)), drawCount - processed);
      const advanced = remaining;
      while (remaining > 0) {
        const size = Math.min(remaining, BATTLE_CHUNK_SIZE);
        const tally = tallyBattle(optionCount, drawBattleSequence(optionCount, size, random));
        for (let i = 0; i < optionCount; i += 1) counts[i] += tally[i];
        remaining -= size;
      }
      processed += advanced;
      return advanced;
    },
  };
};

/** サドンデスの 1 抽選。counts に加算して選ばれた index を返す */
export const suddenDeathDraw = (
  counts: number[],
  random: () => number = createBufferedCryptoRandom()
): number => {
  const [pick] = drawBattleSequence(counts.length, 1, random);
  counts[pick] += 1;
  return pick;
};

export interface BattleOutcome {
  counts: number[];
  winner: number;
  /** 同数トップを決着させるのに要したサドンデスの抽選回数 */
  suddenDeath: number;
}

/** 抽選をすべて同期的に行い、同数ならサドンデスで決着させる（非対話モード用） */
export const runBattle = (
  optionCount: number,
  drawCount: number,
  random: () => number = createBufferedCryptoRandom()
): BattleOutcome => {
  const counter = createBattleCounter(optionCount, drawCount, random);
  counter.advance(drawCount);
  const counts = counter.counts;
  let suddenDeath = 0;
  let winner = findUniqueTop(counts);
  while (winner === null) {
    suddenDeathDraw(counts, random);
    suddenDeath += 1;
    winner = findUniqueTop(counts);
  }
  return { counts, winner, suddenDeath };
};

export interface BattleRow {
  name: string;
  label: string;
  bar: string;
  stats: string;
}

/** バトルの棒グラフ 1 行ずつ（名前・棒・回数と割合） */
export const battleRows = (
  items: string[],
  counts: number[],
  barWidth: number
): BattleRow[] => {
  const max = Math.max(0, ...counts);
  const total = counts.reduce((sum, c) => sum + c, 0);
  const nameWidth = maxDisplayWidth(items);
  const countWidth = Math.max(...counts.map((c) => formatNumber(c).length), 1);
  return items.map((name, i) => ({
    name,
    label: padEndDisplay(name, nameWidth),
    bar: padEndDisplay(renderBar(counts[i] ?? 0, max, barWidth), barWidth),
    stats: `${padStartDisplay(formatNumber(counts[i] ?? 0), countWidth)} ${padStartDisplay(formatPercent(counts[i] ?? 0, total), 6)}`,
  }));
};

/** 非対話モードのバトル結果 */
export const formatBattle = (
  items: string[],
  outcome: BattleOutcome,
  drawCount: number,
  barWidth = 30
): string => {
  const lines = [`Battle: ${formatNumber(drawCount)} draws`, ""];
  battleRows(items, outcome.counts, barWidth).forEach((row, i) => {
    const marker = i === outcome.winner ? "▶" : " ";
    lines.push(`${marker} ${row.label}  ${row.bar}  ${row.stats}`);
  });
  lines.push("");
  if (outcome.suddenDeath > 0) {
    lines.push(`Tie at the top! Decided by sudden death (${outcome.suddenDeath} extra draw${outcome.suddenDeath === 1 ? "" : "s"}).`);
  }
  lines.push(`Winner: ${items[outcome.winner]}`);
  return lines.join("\n");
};
