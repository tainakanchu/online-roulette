// 映っている画を止めずに、次に映るものを用意するための列。
// 1 フレームに 1 歩ずつ進め、間に合わなければ finish() で残りをその場で済ませる。

/** 用意するもの 1 つ分の手順。重いものは途中で yield すると、続きは次の歩に回る */
type Work = () => void | Iterator<void>;

export class StepQueue {
  private readonly waiting = new Map<string, Work>();
  private current: { name: string; rest: Iterator<void> } | null = null;

  get isEmpty() {
    return !this.current && this.waiting.size === 0;
  }

  /**
   * 列の最後に加える。同じ名前のものが残っていれば、やりかけでも捨てて入れ替える。
   * 設定を続けて変えられても、最後の設定で 1 回だけ組めばよいため
   */
  add(name: string, work: Work) {
    if (this.current?.name === name) this.current = null;
    this.waiting.delete(name);
    this.waiting.set(name, work);
  }

  /** 1 歩進める。失敗したものは飛ばす（1 つ欠けても、ほかは仮の形のままにせず用意する） */
  step() {
    const [next] = this.waiting;
    const name = this.current?.name ?? next?.[0];
    if (name === undefined) return;
    try {
      if (!this.current) {
        this.waiting.delete(name);
        const rest = next[1]();
        if (!rest) return;
        this.current = { name, rest };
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
    this.waiting.clear();
    this.current = null;
  }
}
