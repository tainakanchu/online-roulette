import { expect, it } from "vitest";
import { markerLetters } from "../newsMarkerLetters";

const messages = import.meta.glob<{ race: { news: { cue: Record<string, string> } } }>(
  "../../../../i18n/locales/*/translation.json",
  { import: "default", eager: true }
);

it("本番の全言語のカンペ、秒数、よく使う指示に手書きの原画がある", () => {
  const lines = ["まもなく本番", "このあとスタジオから生中継", "0123456789"];
  expect(Object.keys(messages).length).toBeGreaterThanOrEqual(5);
  for (const locale of Object.values(messages)) {
    lines.push(...Object.values(locale.race.news.cue));
  }
  const letters = lines.join("").replaceAll("{{seconds}}", "").replaceAll(" ", "");
  const missing = [...new Set(letters)].filter(key => !markerLetters[key]);
  expect(missing).toEqual([]);
});

it("全てのペン軌跡が100角の絶対座標で一筆ずつ描ける", () => {
  for (const [letter, path] of Object.entries(markerLetters)) {
    expect(Array.from(letter)).toHaveLength(1);
    expect(path, letter).toMatch(/^M(?: \d+){2}(?: (?:[ML](?: \d+){2}|Q(?: \d+){4}|C(?: \d+){6}))+$/);
    const coords = path.split(" ").map(Number).filter(Number.isFinite);
    expect(Math.max(...coords), letter).toBeLessThanOrEqual(100);
  }
});
