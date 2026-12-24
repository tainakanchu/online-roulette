import { describe, expect, it } from "vitest";
import en from "../locales/en/translation.json";
import id from "../locales/id/translation.json";
import ja from "../locales/ja/translation.json";
import zhHK from "../locales/zh-HK/translation.json";
import zhTW from "../locales/zh-TW/translation.json";

type Messages = { [key: string]: string | Messages };

const flatten = (messages: Messages, prefix = ""): [string, string][] =>
  Object.entries(messages).flatMap(([key, value]): [string, string][] =>
    typeof value === "string" ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`)
  );

const placeholders = (text: string) => [...new Set(text.match(/\{\{\w+\}\}/g) ?? [])].sort();

const base = new Map(flatten(ja));

describe.each([
  ["en", en],
  ["zh-TW", zhTW],
  ["zh-HK", zhHK],
  ["id", id],
])("locale %s", (_, messages) => {
  const locale = new Map(flatten(messages));

  it("has the same keys as ja", () => {
    expect([...locale.keys()].sort()).toEqual([...base.keys()].sort());
  });

  it("uses the same placeholders as ja", () => {
    const mismatched = [...base].filter(
      ([key, text]) => placeholders(text).join() !== placeholders(locale.get(key) ?? "").join()
    );
    expect(mismatched.map(([key]) => key)).toEqual([]);
  });
});
