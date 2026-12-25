import { expect, it } from "vitest";
import { stripGlsl } from "../../tools/stripGlsl";

it("drops comments and indentation but keeps the line ends that close directives", () => {
  expect(
    stripGlsl(["\n    // note\n    #define A 1 // one\n\n    float/* x */a = A;\n    vec2 b = ", ";\n  "])
  ).toEqual(["\n#define A 1\nfloat a = A;\nvec2 b = ", ";\n"]);
  // 式をまたぐブロックコメントや、コメント内の式は、文の一部を失うのでそのまま残す
  expect(stripGlsl(["// scale by ", "\nfloat a;"])).toBeNull();
  expect(stripGlsl(["/* ", " */"])).toBeNull();
  expect(stripGlsl(["a(); // tail"])).toBeNull();
});

const scenes = import.meta.glob<string>("../components/horse-race/scene/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});

it("leaves shader.replace() search strings matching the stripped templates", () => {
  // 検索文字列が 1 行で前後に空白やコメントが無ければ、削る前後で当たり方は変わらない
  const patterns = Object.values(scenes).flatMap(source =>
    [...source.matchAll(/\.replace(?:All)?\(\s*("(?:[^"\\\n]|\\.)*"|`[^`$]*`)\s*,/g)].map(match =>
      match[1]!.slice(1, -1)
    )
  );
  expect(patterns.length).toBeGreaterThan(100);
  for (const pattern of patterns) {
    expect(pattern).toBe(pattern.trim());
    expect(pattern).not.toMatch(/\n|\\n|\/\/|\/\*/);
  }
});
