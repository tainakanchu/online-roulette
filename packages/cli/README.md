# @tainakanchu/roulette-cli

Terminal roulette for quick random decisions: spin a roulette, split people into groups, run a draw battle or a horse race.

Requires Node.js 22 or later.

## Install

```bash
npm install -g @tainakanchu/roulette-cli
```

Or run it without installing:

```bash
npx @tainakanchu/roulette-cli "A" "B" "C"
```

## Modes

Pick a mode with `--mode` (`-m`). Without it, the CLI spins the roulette as before.

| Mode       | Aliases                        | What it does                                                  |
| ---------- | ------------------------------ | ------------------------------------------------------------- |
| `roulette` | `spin`, `r`                    | Spin and pick one item (default)                              |
| `group`    | `grouping`, `groups`, `g`      | Split the items into random groups                            |
| `battle`   | `b`                            | Draw N times and show who got picked the most                 |
| `race`     | `horse`, `horse-race`, `keiba` | Horse race: the items run as horses, first past the post wins |

### Roulette (default)

```bash
roulette "Pizza" "Sushi" "Ramen" "Curry"

# Quick mode (shorter animation)
roulette -q Apple Banana Cherry

# Shuffle 3 times before spinning
roulette -s --shuffle-count 3 A B C D
```

### Group

Split items into `--groups` groups (default: 2) or into groups of `--size` members. When the items do not divide evenly, the first groups get one extra member.

```bash
roulette -m group -g 3 Alice Bob Carol Dave Erin Frank Grace
roulette -m group --size 2 --theme zodiac A B C D E
```

`--theme` names the groups: `random` (Group 1, Group 2, ...), `zodiac`, `element` or `color`.

```
$ roulette -m group -g 3 --plain Alice Bob Carol Dave Erin Frank Grace
Group 1 (3)
  - Erin
  - Alice
  - Frank

Group 2 (2)
  - Bob
  - Grace

Group 3 (2)
  - Carol
  - Dave
```

### Battle

Draw `--draws` times (default: 100, up to 1,000,000,000) and count the picks per item. The item with the most picks wins; a tie at the top goes to sudden death, one draw at a time. Large counts are drawn in chunks, so the screen keeps updating.

```
$ roulette -m battle -n 100000 --plain Red Blue Green
Battle: 100,000 draws

  Red    █████████████████████████████▌  33,105  33.1%
  Blue   █████████████████████████████▋  33,249  33.2%
▶ Green  ██████████████████████████████  33,646  33.6%

Winner: Green
```

### Race

The items run as horses (up to 18; extra items do not run). Each horse gets a running style from its name (front runner, stalker, closer or deep closer), and the race card shows odds estimated by simulation. The race is decided by the same simulation as the web app's horse race mode, and plays back as an animation in the terminal.

```bash
roulette -m race -d 2400 Deep Gold Orfevre Kitasan
```

`--distance` (`-d`) takes meters from 1000 to 3600 (default: 1600), or `sprint`, `mile`, `long`.

```
$ roulette -m race -d 2400 --plain Deep Gold Orfevre Kitasan
Horse race: 2400m, 4 runners

No  Mk  Name     Style         Odds  Pop
 1  ▲   Deep     Deep closer    3.4    3
 2      Gold     Deep closer    3.9    4
 3  ◎   Orfevre  Front          2.7    1
 4  ○   Kitasan  Front          2.9    2

Result:
 1st   1  Deep       3.4x  (3rd favorite)
 2nd   4  Kitasan    2.9x  (2nd favorite)
 3rd   2  Gold       3.9x  (4th favorite)
 4th   3  Orfevre    2.7x  (1st favorite)

Winner: Deep
```

## Interactive mode

In a terminal, every mode is animated. Run without items (or with too few) to type them one by one; press Enter on an empty line to continue. Multi-line paste is supported.

Before starting, press `S` to shuffle the order or `Enter` to start.

```
> Pizza
> Sushi
> Ramen
> (Enter to spin, S to shuffle)
```

## Scripts and pipes

With `--plain`, or when stdin or stdout is not a terminal (pipes, CI), the result is printed without animation. `--json` prints it as JSON. Items can also be piped in, one per line.

```bash
roulette --plain Pizza Sushi Ramen        # prints just the selected item
cat members.txt | roulette -m group -g 4 --json
```

## Options

| Flag                        | Description                                       |
| --------------------------- | ------------------------------------------------- |
| `--mode`, `-m <mode>`       | `roulette` (default), `group`, `battle` or `race` |
| `--quick`, `-q`             | Quick mode (shorter animation)                    |
| `--shuffle`, `-s`           | Shuffle items first                               |
| `--shuffle-count <n>`       | Number of shuffles (default: 1)                   |
| `--groups`, `-g <n>`        | Group: number of groups (default: 2)              |
| `--size <n>`                | Group: members per group (instead of `--groups`)  |
| `--theme`, `-t <theme>`     | Group: `random`, `zodiac`, `element` or `color`   |
| `--draws`, `-n <n>`         | Battle: number of draws (default: 100)            |
| `--distance`, `-d <meters>` | Race: distance, 1000-3600 (default: 1600)         |
| `--plain`                   | Print the result without animation                |
| `--json`                    | Print the result as JSON                          |
| `--help`                    | Show help                                         |
| `--version`                 | Show the version                                  |

## Development

```bash
pnpm cli -m race A B C         # run from source (repository root)
pnpm --filter @tainakanchu/roulette-cli test
pnpm --filter @tainakanchu/roulette-cli build
```
