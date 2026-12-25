import { useCallback, useState } from "react";
import { readLocalStorage, writeLocalStorage } from "../../utils/localStorage";

// 遊ぶ人が選べる物理の設定。どの選択肢にも同じ条件でかかるので、公平さは変わらない。
// 組み合わせをすべてテストできるように、数値ではなく決まった種類から選ばせる。

/** 球の種類。鋼の球が標準。違いは弾み方で、値は各ゲームの素材の表で決める */
export const BALL_KINDS = ["steel", "super", "heavy"] as const;
export type BallKind = (typeof BALL_KINDS)[number];

/** 重力。ガチルーレットだけで選べる */
export const GRAVITY_KINDS = ["mars", "earth", "jupiter"] as const;
export type GravityKind = (typeof GRAVITY_KINDS)[number];

/** m/s² */
export const GRAVITY: Record<GravityKind, number> = { mars: 3.72, earth: 9.81, jupiter: 24.79 };

const useStoredChoice = <T extends string>(key: string, choices: readonly T[], initial: T) => {
  const [value, setValue] = useState<T>(() => {
    const stored = readLocalStorage(key);
    return choices.find(choice => choice === stored) ?? initial;
  });
  const choose = useCallback(
    (next: T) => {
      setValue(next);
      writeLocalStorage(key, next);
    },
    [key]
  );
  return [value, choose] as const;
};

/** 両ゲーム共通で、localStorage に保存する */
export const useBallKind = () => useStoredChoice<BallKind>("ball-game-ball", BALL_KINDS, "steel");

export const useGravityKind = () => useStoredChoice<GravityKind>("ball-game-gravity", GRAVITY_KINDS, "earth");
