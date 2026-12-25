// /* glsl */ を付けたテンプレートから、ビルド時にコメントとインデントを落とす Vite プラグイン。
// minify は文字列の中身に触れないので、そのままだと利用者まで届く。
// 落とすのは空白とコメントだけで、行の区切り（プリプロセッサの指示の終わり）と ${} の式は変えない。
// shader.replace() の検索文字列は、この前後で当たり方が変わらない形にすること（stripGlsl.test.ts）。
import { parseAst, Visitor, type Plugin } from "vite";

/**
 * 1 つのテンプレートの、式で区切られた文字列の並びを削る。
 * 式がコメントの中にあるときや、コメントのまま終わるときは、意味を変えずに削れないので null
 */
export const stripGlsl = (parts: string[]): string[] | null => {
  let comment: "line" | "block" | null = null;
  const stripped: string[] = [];
  for (const [index, part] of parts.entries()) {
    let code = "";
    for (let i = 0; i < part.length; i++) {
      if (comment === "block") {
        if (part.startsWith("*/", i)) {
          comment = null;
          i++;
        }
        continue;
      }
      if (comment === "line") {
        if (part[i] !== "\n") continue;
        comment = null;
      }
      if (part.startsWith("//", i)) comment = "line";
      else if (part.startsWith("/*", i)) {
        // GLSL はブロックコメントを空白 1 つとして扱う
        comment = "block";
        code += " ";
        i++;
      } else code += part[i]!;
    }
    if (comment && (index < parts.length - 1 || comment === "line")) return null;
    stripped.push(
      code
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n[ \t]+/g, "\n")
        .replace(/\n{2,}/g, "\n")
    );
  }
  return stripped;
};

export const stripGlslPlugin = (): Plugin => ({
  name: "strip-glsl",
  apply: "build",
  // TypeScript の変換より前（/* glsl */ の印が残っているうち）に掛ける
  enforce: "pre",
  transform: {
    filter: { id: /\/src\/.*\.ts$/, code: "/* glsl */" },
    handler(code, _id, meta) {
      // rolldown がビルドのときに渡す、試験的な機能。これで書き換えると、ソースマップも合わせて直る
      const magic = meta?.magicString;
      if (!magic) this.error("strip-glsl needs meta.magicString from rolldown");
      new Visitor({
        TemplateLiteral(template) {
          if (!/\/\* glsl \*\/\s*$/.test(code.slice(0, template.start))) return;
          const parts = template.quasis.map(quasi => quasi.value.raw);
          stripGlsl(parts)?.forEach((part, i) => {
            const quasi = template.quasis[i]!;
            // 範囲は文字列の中身か、区切りの ` や ${ } を含むかがパーサーで違うので、中身の位置を探す
            const start = code.indexOf(quasi.value.raw, quasi.start);
            if (part !== quasi.value.raw) magic.overwrite(start, start + quasi.value.raw.length, part);
          });
        },
      }).visit(parseAst(code, { lang: "ts" }));
      return { code: magic };
    },
  },
});
