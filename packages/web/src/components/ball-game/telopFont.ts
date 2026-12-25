// テロップと当選名に使う極太の書体。日本語は字数が多く、使う字を含む分割ファイルだけが読み込まれる。
// ほかのモードの表示を遅らせないよう、球のゲームを開いたときに初めて読む。オフラインなどで読めなければ端末の太字で出る。

const FAMILY = "Dela Gothic One";
const STYLESHEET = "https://fonts.googleapis.com/css2?family=Dela+Gothic+One&display=swap";

let stylesheet: Promise<void> | null = null;

const loadStylesheet = () => {
  stylesheet ??= new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = STYLESHEET;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      // 次に開いたときに読み直す
      stylesheet = null;
      reject(new Error("telop font stylesheet is unavailable"));
    };
    document.head.append(link);
  });
  return stylesheet;
};

/** 演出の途中で書体が切り替わらないよう、出す予定の文字を先に読んでおく */
export const preloadTelopFont = (text: string) => {
  loadStylesheet()
    .then(() => document.fonts.load(`1em "${FAMILY}"`, text))
    .catch(() => {
      // 端末の書体で表示できるので、知らせない
    });
};
