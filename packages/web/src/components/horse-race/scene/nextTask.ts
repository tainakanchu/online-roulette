// 重い仕事を分けて進める合間に、入力と描画へ譲る。
// setTimeout を重ねると 1 回ごとに 4ms 待たされ、裏のタブでは 1 秒おきになる。React の scheduler と同じく、
// メッセージで次のタスクを始める。Node（テスト）には setImmediate があるので、そちらを使う。

let channel: MessageChannel | undefined;
const waiting: Array<() => void> = [];

export const nextTask = () =>
  new Promise<void>(resolve => {
    const { setImmediate } = globalThis as { setImmediate?: (run: () => void) => void };
    if (setImmediate) {
      setImmediate(resolve);
      return;
    }
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });
