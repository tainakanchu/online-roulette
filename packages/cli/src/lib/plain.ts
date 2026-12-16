import {
  createDefaultRouletteLogic,
  divideIntoGroups,
  shuffleArray,
} from "@tainakanchu/roulette-core";
import { groupCountFor, limitHorses, type Mode, type Settings } from "./config.js";
import { formatBattle, runBattle } from "./battle.js";
import { formatGroups } from "./group.js";
import { buildRaceField, formatRace, runRace } from "./race.js";

export interface PlainResult {
  text: string;
  json: unknown;
}

/** --shuffle の指定どおりに項目を並べ替える */
export const applyShuffle = (items: string[], settings: Settings): string[] => {
  if (!settings.shuffle) return items;
  let shuffled = items;
  for (let i = 0; i < settings.shuffleCount; i += 1) shuffled = shuffleArray(shuffled);
  return shuffled;
};

/** ルーレットを 1 回まわした結果（アニメーションと同じ core のロジック） */
export const spinRoulette = (items: string[]): number => {
  const logic = createDefaultRouletteLogic();
  const { totalRotation } = logic.calculateRotation();
  return logic.calculateSelectedIndex(items, totalRotation);
};

/** アニメーションなしで各モードを実行する */
export const runPlain = (mode: Mode, inputItems: string[], settings: Settings): PlainResult => {
  const items = applyShuffle(inputItems, settings);
  switch (mode) {
    case "roulette": {
      const index = spinRoulette(items);
      return { text: items[index], json: { mode, items, result: items[index] } };
    }
    case "group": {
      const groups = divideIntoGroups(items, groupCountFor(items.length, settings), settings.theme);
      return { text: formatGroups(groups), json: { mode, theme: settings.theme, groups } };
    }
    case "battle": {
      const outcome = runBattle(items.length, settings.draws);
      return {
        text: formatBattle(items, outcome, settings.draws),
        json: {
          mode,
          draws: settings.draws,
          counts: Object.fromEntries(items.map((item, i) => [item, outcome.counts[i]])),
          suddenDeath: outcome.suddenDeath,
          winner: items[outcome.winner],
        },
      };
    }
    case "race": {
      const { names, overflow } = limitHorses(items);
      const field = buildRaceField(names, settings.distance);
      const race = runRace(field, settings.distance);
      return {
        text: formatRace(field, race, settings.distance, overflow),
        json: {
          mode,
          distance: settings.distance,
          excluded: items.slice(names.length),
          order: race.order.map((horse, rank) => ({
            position: rank + 1,
            number: field[horse].number,
            name: field[horse].name,
            style: field[horse].style,
            odds: field[horse].odds,
            popularity: field[horse].popularity,
          })),
          winner: field[race.winner]?.name ?? null,
        },
      };
    }
  }
};
