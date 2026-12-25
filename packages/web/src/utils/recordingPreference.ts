import { readLocalStorage, writeLocalStorage } from "./localStorage";

// 競馬モードでレースを録画するか。録画は毎フレームの取り込みと圧縮を伴うので、要らない人は切って軽くできる

const RECORDING_KEY = "roulette-horse-race-recording";

/** 自分で切り替えたことのない人のレースを録画するか */
export const RECORD_RACES_BY_DEFAULT = true;

export const loadRecordingPreference = (): boolean => {
  const stored = readLocalStorage(RECORDING_KEY);
  return stored === "on" || stored === "off" ? stored === "on" : RECORD_RACES_BY_DEFAULT;
};

/** 自分で切り替えたときだけ呼ぶ（既定のままの人の分まで保存すると、後で既定を変えても効かない） */
export const saveRecordingPreference = (isOn: boolean) => {
  writeLocalStorage(RECORDING_KEY, isOn ? "on" : "off");
};
