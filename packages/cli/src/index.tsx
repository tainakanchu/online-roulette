import { render } from "ink";
import { App } from "./App.js";
import { parseCli } from "./lib/cli.js";
import { resolveConfig, validateItems } from "./lib/config.js";
import { parseItemLines, readStdin } from "./lib/input.js";
import { runPlain } from "./lib/plain.js";

const cli = parseCli(import.meta);

const fail = (message: string): never => {
  process.stderr.write(`roulette: ${message}\n`);
  process.exit(1);
};

const main = async () => {
  const resolved = resolveConfig(cli.flags, {
    stdinIsTTY: Boolean(process.stdin.isTTY),
    stdoutIsTTY: Boolean(process.stdout.isTTY),
  });
  if (!resolved.ok) return fail(resolved.error);
  const { mode, output, settings } = resolved.value;

  let items = cli.input;
  // 引数が足りず、標準入力がパイプなら 1 行 1 項目として読む
  if (items.length < 2 && !process.stdin.isTTY) {
    items = [...items, ...parseItemLines(await readStdin())];
  }

  if (output === "interactive") {
    const app = render(<App mode={mode} options={items} settings={settings} />);
    await app.waitUntilExit();
    return;
  }

  const error = validateItems(mode, items, settings);
  if (error) return fail(error);

  const result = runPlain(mode, items, settings);
  process.stdout.write(
    output === "json" ? `${JSON.stringify(result.json, null, 2)}\n` : `${result.text}\n`
  );
};

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
