import meow from "meow";

export const HELP = `
  Usage
    $ roulette [options] [items...]

  Modes (--mode, -m)
    roulette   Spin and pick one item (default)
    group      Split items into random groups
    battle     Draw many times and see who gets picked the most
    race       Horse race: items run as horses, first past the post wins

  Options
    --mode, -m <mode>        roulette | group | battle | race
    --quick, -q              Quick mode (shorter animation)
    --shuffle, -s            Shuffle items first
    --shuffle-count <n>      Number of shuffles (default: 1)

  Group mode
    --groups, -g <n>         Number of groups (default: 2)
    --size <n>               Members per group (instead of --groups)
    --theme, -t <theme>      random | zodiac | element | color (default: random)

  Battle mode
    --draws, -n <n>          Number of draws (default: 100)

  Race mode
    --distance, -d <meters>  Race distance, 1000-3600 (default: 1600)

  Output
    --plain                  Print the result without animation
    --json                   Print the result as JSON
    Without a TTY (pipes, CI) the result is printed without animation.
    Items can also be piped in, one per line.

  Examples
    $ roulette "Pizza" "Sushi" "Ramen" "Curry"
    $ roulette -q Apple Banana Cherry
    $ roulette -s --shuffle-count 3 A B C D
    $ roulette -m group -g 3 Alice Bob Carol Dave Erin Frank
    $ roulette -m group --size 2 --theme zodiac A B C D E
    $ roulette -m battle -n 100000 Red Blue Green
    $ roulette -m race -d 2400 Deep Gold Orfevre Kitasan
    $ cat members.txt | roulette -m group -g 4 --json
`;

export const FLAGS = {
  mode: { type: "string", shortFlag: "m" },
  quick: { type: "boolean", shortFlag: "q", default: false },
  shuffle: { type: "boolean", shortFlag: "s", default: false },
  shuffleCount: { type: "number", default: 1 },
  groups: { type: "number", shortFlag: "g" },
  size: { type: "number" },
  theme: { type: "string", shortFlag: "t" },
  draws: { type: "number", shortFlag: "n" },
  distance: { type: "string", shortFlag: "d" },
  plain: { type: "boolean", default: false },
  json: { type: "boolean", default: false },
} as const;

/** コマンドライン引数を解析する（argv を渡すとテストで使える） */
export const parseCli = (importMeta: ImportMeta, argv: string[] = process.argv.slice(2)) =>
  meow(HELP, {
    importMeta,
    argv,
    flags: FLAGS,
  });
