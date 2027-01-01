// 映っている画を止めずに、次に映るものを用意するための列。
// 1 フレームに 1 歩ずつ進め、間に合わなければ finish() で残りをその場で済ませる。

/** 用意するもの 1 つ分の手順。重いものは途中で yield すると、続きは次の歩に回る */
type Work = () => void | Iterator<void>;
type Ticket = { work: Work; onDiscard?: () => void };

export class StepQueue {
  private readonly waiting = new Map<string, Ticket>();
  private current: { name: string; rest: Iterator<void>; onDiscard?: () => void } | null = null;

  get isEmpty() {
    return !this.current && this.waiting.size === 0;
  }

  /**
   * 列の最後に加える。同じ名前のものが残っていれば、やりかけでも捨てて入れ替える。
   * 設定を続けて変えられても、最後の設定で 1 回だけ組めばよいため
   */
  add(name: string, work: Work, onDiscard?: () => void) {
    const running = this.current?.name === name;
    const replaced = running ? this.current : this.waiting.get(name);
    if (running) this.current = null;
    this.waiting.delete(name);
    this.waiting.set(name, { work, onDiscard });
    replaced?.onDiscard?.();
  }

  /** 1 歩進める。失敗したものは飛ばす（1 つ欠けても、ほかは仮の形のままにせず用意する） */
  step() {
    const [next] = this.waiting;
    const name = this.current?.name ?? next?.[0];
    if (name === undefined) return;
    try {
      if (!this.current) {
        this.waiting.delete(name);
        const { work, onDiscard } = next[1];
        const rest = work();
        if (!rest) return;
        this.current = { name, rest, onDiscard };
      }
      // 自分を入れ替えた手順の続きは捨てる
      const { current } = this;
      if (current.rest.next().done && this.current === current) this.current = null;
    } catch (error) {
      console.warn(`Failed to prepare ${name}`, error);
      if (this.current?.name === name) this.current = null;
    }
  }

  finish() {
    while (!this.isEmpty) this.step();
  }

  clear() {
    // 消したタスクの中でしか結果を返せない場合、キューを空にするだけでは呼び手が待ち続ける。
    const pending = [...this.waiting.values()];
    const current = this.current;
    this.waiting.clear();
    this.current = null;
    current?.onDiscard?.();
    for (const task of pending) task.onDiscard?.();
  }
}
