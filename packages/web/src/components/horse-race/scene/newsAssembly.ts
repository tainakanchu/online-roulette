export type Schedule = (work: Generator<void>) => void;

/** 部品を途中でシーンに渡すと、まだ骨が入っていない服も描かれる。 */
export function* assemble<T>(create: (schedule: Schedule) => T): Generator<void, T> {
  const stages: Generator<void>[] = [];
  const item = create(stage => stages.push(stage));
  for (const stage of stages) yield* stage;
  return item;
}

/** 試着・ダンスのプレイヤーは同じ手順を最初のカットまでにすべて済ませる。 */
export function complete<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

// 入線後も中継の描画と共存する。軽い小物にまで一コマずつ使うと放送に間に合わない。
const SLICE_MS = 6;

export function* betweenFrames<T>(work: Generator<void, T>): Generator<void, T> {
  let start = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    const timeLeft = performance.now() - start < SLICE_MS;
    if (timeLeft) continue;
    yield;
    start = performance.now();
  }
}
