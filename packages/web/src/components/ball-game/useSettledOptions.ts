import { useState } from "react";

/** シャッフルは 5ms ごとに選択肢を並べ替える。そのたびに 3D の台を作り直すと固まるので、落ち着くまで前の並びを返す */
export const useSettledOptions = (options: string[], isUnsettled: boolean): string[] => {
  const [settled, setSettled] = useState(options);
  if (isUnsettled || settled === options) return settled;
  setSettled(options);
  return options;
};
