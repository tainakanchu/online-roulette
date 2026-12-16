import {
  DEFAULT_DISTANCE,
  GROUPING_METHODS,
  MAX_HORSES,
  isValidGroupingMethod,
  parseDistance,
  type GroupingMethod,
} from "@tainakanchu/roulette-core";

export type Mode = "roulette" | "group" | "battle" | "race";

export const MODES: Mode[] = ["roulette", "group", "battle", "race"];

const MODE_ALIASES: Record<string, Mode> = {
  roulette: "roulette",
  spin: "roulette",
  r: "roulette",
  group: "group",
  groups: "group",
  grouping: "group",
  g: "group",
  battle: "battle",
  b: "battle",
  race: "race",
  horse: "race",
  "horse-race": "race",
  horserace: "race",
  keiba: "race",
};

/** モード名（別名を含む）を正規化する。知らない名前なら null */
export const parseMode = (value: string): Mode | null =>
  Object.prototype.hasOwnProperty.call(MODE_ALIASES, value.toLowerCase())
    ? MODE_ALIASES[value.toLowerCase()]
    : null;

export const DEFAULT_DRAWS = 100;
export const MAX_DRAWS = 1_000_000_000;
export const DEFAULT_GROUP_COUNT = 2;

export type OutputStyle = "interactive" | "plain" | "json";

/** meow から受け取るフラグ（未指定は undefined） */
export interface RawFlags {
  mode?: string;
  quick?: boolean;
  shuffle?: boolean;
  shuffleCount?: number;
  groups?: number;
  size?: number;
  theme?: string;
  draws?: number;
  distance?: string;
  plain?: boolean;
  json?: boolean;
}

export interface Settings {
  quick: boolean;
  shuffle: boolean;
  shuffleCount: number;
  /** グループ数（groupSize と排他） */
  groupCount?: number;
  /** 1 グループの人数（groupCount と排他） */
  groupSize?: number;
  theme: GroupingMethod;
  draws: number;
  /** 競馬の距離（m） */
  distance: number;
}

export interface Config {
  mode: Mode;
  output: OutputStyle;
  settings: Settings;
}

export interface TerminalInfo {
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
}

export type Resolved<T> = { ok: true; value: T } | { ok: false; error: string };

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

/** フラグを検証して設定にまとめる。項目数に依存する検証は validateItems で行う */
export const resolveConfig = (
  flags: RawFlags,
  terminal: TerminalInfo
): Resolved<Config> => {
  const mode = parseMode(flags.mode ?? "roulette");
  if (!mode) {
    return {
      ok: false,
      error: `Unknown mode "${flags.mode}". Use one of: ${MODES.join(", ")}`,
    };
  }

  if (flags.groups !== undefined && flags.size !== undefined) {
    return { ok: false, error: "--groups and --size cannot be used together" };
  }
  if (flags.groups !== undefined && (!isPositiveInteger(flags.groups) || flags.groups < 2)) {
    return { ok: false, error: "--groups must be an integer of 2 or more" };
  }
  if (flags.size !== undefined && !isPositiveInteger(flags.size)) {
    return { ok: false, error: "--size must be a positive integer" };
  }

  const theme = flags.theme ?? "random";
  if (!isValidGroupingMethod(theme)) {
    return {
      ok: false,
      error: `Unknown theme "${theme}". Use one of: ${GROUPING_METHODS.join(", ")}`,
    };
  }

  const draws = flags.draws ?? DEFAULT_DRAWS;
  if (!isPositiveInteger(draws) || draws > MAX_DRAWS) {
    return {
      ok: false,
      error: `--draws must be an integer between 1 and ${MAX_DRAWS.toLocaleString("en-US")}`,
    };
  }

  let distance = DEFAULT_DISTANCE;
  if (flags.distance !== undefined) {
    const parsed = parseDistance(flags.distance.replace(/m$/i, ""));
    if (parsed === null) {
      return {
        ok: false,
        error: `Invalid --distance "${flags.distance}". Use meters (e.g. 1600) or sprint, mile, long`,
      };
    }
    distance = parsed;
  }

  const shuffleCount = flags.shuffleCount ?? 1;
  const interactive =
    !flags.plain && !flags.json && terminal.stdinIsTTY && terminal.stdoutIsTTY;

  return {
    ok: true,
    value: {
      mode,
      output: flags.json ? "json" : interactive ? "interactive" : "plain",
      settings: {
        quick: flags.quick ?? false,
        shuffle: flags.shuffle ?? false,
        shuffleCount: Number.isFinite(shuffleCount) ? Math.max(1, Math.floor(shuffleCount)) : 1,
        groupCount: flags.groups,
        groupSize: flags.size,
        theme,
        draws,
        distance,
      },
    },
  };
};

/** グループ数を決める（--size 指定時は人数から切り上げ） */
export const groupCountFor = (itemCount: number, settings: Settings): number => {
  if (settings.groupSize !== undefined) {
    return Math.ceil(itemCount / settings.groupSize);
  }
  return settings.groupCount ?? DEFAULT_GROUP_COUNT;
};

/** そのモードで必要な最小の項目数 */
export const minItemsFor = (mode: Mode, settings: Settings): number => {
  if (mode === "group") {
    // --size N なら N+1 人で 2 グループになる
    return settings.groupSize !== undefined
      ? settings.groupSize + 1
      : (settings.groupCount ?? DEFAULT_GROUP_COUNT);
  }
  return 2;
};

/** 項目数がモードの条件を満たすか。満たさなければエラーメッセージ */
export const validateItems = (
  mode: Mode,
  items: string[],
  settings: Settings
): string | null => {
  const min = Math.max(2, minItemsFor(mode, settings));
  if (items.length < min) {
    if (mode === "group") {
      return settings.groupSize !== undefined
        ? `Group size ${settings.groupSize} needs at least ${min} items (got ${items.length})`
        : `${groupCountFor(items.length, settings)} groups need at least ${min} items (got ${items.length})`;
    }
    return `At least ${min} items are required (got ${items.length})`;
  }
  return null;
};

/** 競馬に出走できる頭数に切り詰める。あふれた数も返す */
export const limitHorses = (items: string[]): { names: string[]; overflow: number } => ({
  names: items.slice(0, MAX_HORSES),
  overflow: Math.max(0, items.length - MAX_HORSES),
});
