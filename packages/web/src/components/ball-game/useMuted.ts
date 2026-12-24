import { useCallback, useState } from "react";
import { readLocalStorage, writeLocalStorage } from "../../utils/localStorage";

const MUTED_KEY = "ball-game-muted";

/** 効果音のミュート（両ゲーム共通、localStorage に保存）。useState と同じ形で返す */
export const useMuted = (): readonly [muted: boolean, setMuted: (muted: boolean) => void] => {
  const [muted, setMutedState] = useState(() => readLocalStorage(MUTED_KEY) === "true");
  const setMuted = useCallback((next: boolean) => {
    setMutedState(next);
    writeLocalStorage(MUTED_KEY, String(next));
  }, []);
  return [muted, setMuted];
};
