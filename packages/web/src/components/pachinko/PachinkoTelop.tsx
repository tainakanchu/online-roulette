import { type CSSProperties, type FC } from "react";

interface PachinkoTelopProps {
  kind: "reach" | "hot";
  text: string;
}

/** 最後の字が出始めるまでの時間の上限（ミリ秒） */
const SLAM_MS = 220;

/** 文字列の幅の見込み（全角 1 字 = 1）。1 行に収まる大きさを決めるのに使う */
const estimateWidth = (letters: readonly string[]) =>
  letters.reduce((width, letter) => width + (/[\u0020-\u024f]/.test(letter) ? 0.72 : 1.02), 0);

/** 斜めの帯に載せ、1 字ずつ叩きつける文字。球の動きに合わせた演出なので読み上げない */
export const PachinkoTelop: FC<PachinkoTelopProps> = ({ kind, text }) => {
  const letters = Array.from(text);
  const style = {
    "--width": estimateWidth(letters),
    "--step": `${Math.min(45, SLAM_MS / letters.length)}ms`,
  } as CSSProperties;
  return (
    <div className={`pachinko-telop pachinko-telop--${kind}`} style={style} aria-hidden="true">
      <div className="pachinko-telop__band">
        <span className="pachinko-telop__text">
          {letters.map((letter, i) => (
            <span key={i} className="pachinko-telop__letter" style={{ "--i": i } as CSSProperties}>
              {letter}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
};
